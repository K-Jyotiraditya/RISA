import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildRoute, resetCooldowns } from '../../server/llm';
import { copilotStatus, handleCopilot } from '../../server/copilot';
import { askLLM, compactForLLM, LlmError } from './llmClient';
import { store } from '../store/store';
import { confirmPending } from './tools';

// A scripted fake provider stands in for the free models, so the whole loop
// (browser loop -> /api/copilot -> router -> provider -> tool execution) runs offline.

type Reply = { status: number; body: unknown } | ((req: { model: string; messages: any[]; tools?: unknown[] }) => { status: number; body: unknown });
let script: Reply[] = [];
const seen: { url: string; model: string; hasTools: boolean; auth: string }[] = [];

const ok = (message: unknown) => ({ status: 200, body: { choices: [{ message, finish_reason: 'stop' }] } });
const toolCall = (id: string, name: string, args: object) => ok({ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });

beforeEach(() => {
  resetCooldowns();
  store.reset();
  script = [];
  seen.length = 0;
  process.env.OPENROUTER_API_KEY = 'or-test-secret';
  process.env.OPENROUTER_MODELS = 'model-a:free,model-b:free';
  delete process.env.GEMINI_API_KEY;
  delete process.env.GROQ_API_KEY;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/copilot')) {
      const out = init?.method === 'POST' ? await handleCopilot(String(init.body)) : copilotStatus();
      return new Response(JSON.stringify(out.body), { status: out.status });
    }
    const req = JSON.parse(String(init?.body));
    seen.push({ url, model: req.model, hasTools: !!req.tools, auth: String((init?.headers as Record<string, string>).authorization) });
    const next = script.shift();
    if (!next) return new Response('{"error":"no script"}', { status: 500 });
    const r = typeof next === 'function' ? next(req) : next;
    return new Response(JSON.stringify(r.body), { status: r.status });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('free LLM router', () => {
  it('builds the route from whichever keys are set, in provider order', () => {
    const r = buildRoute({ OPENROUTER_API_KEY: 'x', GROQ_API_KEY: 'y' });
    expect(r[0].provider).toBe('groq');
    expect(r.some((x) => x.provider === 'gemini')).toBe(false);
    expect(r.filter((x) => x.provider === 'openrouter').length).toBeGreaterThan(1);
    expect(buildRoute({})).toEqual([]);
  });

  it('status never exposes keys', () => {
    const s = JSON.stringify(copilotStatus().body);
    expect(s).not.toContain('or-test-secret');
    expect(s).toContain('openrouter:model-a:free');
  });

  it('runs the tool loop: skips a rate-limited model, executes the tool, returns the answer', async () => {
    script = [
      { status: 429, body: { error: { message: 'Rate limit exceeded' } } }, // model-a
      toolCall('c1', 'get_funnel', { campaign: 'linkedin' }), // model-b asks for data
      (req) => {
        // the tool result must be in the conversation the model sees next
        const tool = req.messages.find((m: any) => m.role === 'tool');
        expect(tool.content).toContain('Proposals sent');
        return ok({ role: 'assistant', content: 'LinkedIn sent 8 proposals and signed 0. Source: get_funnel (dataset).' });
      },
    ];
    const turn = await askLLM([], 'How is LinkedIn doing?', 'operating date 2025-04-11');
    expect(turn.text).toMatch(/8 proposals/);
    expect(turn.calls.map((c) => c.name)).toEqual(['get_funnel']);
    expect(turn.model).toBe('model-b:free');
    expect(seen[0].model).toBe('model-a:free');
    expect(seen.every((s) => s.auth === 'Bearer or-test-secret')).toBe(true); // key used server-side only
  });

  it('a proposed change waits for confirmation', async () => {
    const before = store.getState().plan.tasks.length;
    script = [
      toolCall('c1', 'propose_action', { action_type: 'create_task', params: { title: 'Chase Beardo advance', owner: 'Meera', due: '2025-04-11', priority: 'high' }, rationale: 'overdue' }),
      ok({ role: 'assistant', content: 'I prepared a task for Meera; confirm it on the card.' }),
    ];
    const turn = await askLLM([], 'Create a task for Meera to chase the Beardo advance', 'operating date 2025-04-11');
    expect(turn.pendingIds.length).toBe(1);
    expect(store.getState().plan.tasks.length).toBe(before);
    expect(confirmPending(turn.pendingIds[0]).status).toBe('confirmed');
    expect(store.getState().plan.tasks.length).toBe(before + 1);
  });

  it('a reply that claims a preview without calling propose_action is sent back once', async () => {
    script = [
      ok({ role: 'assistant', content: 'Preview card is ready for your confirmation.' }), // claims, no tool call
      (req) => {
        expect(req.messages[req.messages.length - 1].content).toMatch(/did not call propose_action/);
        return toolCall('c1', 'propose_action', { action_type: 'update_campaign', params: { campaign: 'SC01', status: 'stop' }, rationale: '0 of 7 signed' });
      },
      ok({ role: 'assistant', content: 'Done: the preview card to stop Brand Discovery Email is ready to confirm.' }),
    ];
    const turn = await askLLM([], 'yes, prepare it', 'ctx');
    expect(turn.pendingIds.length).toBe(1);
    expect(store.getState().plan.campaignPlans.find((p) => p.campaignId === 'SC01')!.status).toBe('active'); // not applied yet
  });

  it('bad tool arguments come back to the model as an error instead of crashing', async () => {
    script = [
      ok({ role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_overview', arguments: '{oops' } }] }),
      (req) => {
        expect(req.messages.find((m: any) => m.role === 'tool').content).toMatch(/not valid JSON/);
        return ok({ role: 'assistant', content: 'Retried without that call.' });
      },
    ];
    const turn = await askLLM([], 'overview', 'ctx');
    expect(turn.text).toBe('Retried without that call.');
  });

  it('when every model fails the client gets the attempt log', async () => {
    script = [
      { status: 429, body: {} },
      { status: 503, body: {} },
    ];
    await expect(askLLM([], 'hi', 'ctx')).rejects.toBeInstanceOf(LlmError);
  });

  it('reports not_configured when no key is set', async () => {
    delete process.env.OPENROUTER_API_KEY;
    const out = await handleCopilot(JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }));
    expect(out.status).toBe(503);
  });

  it('compacts large tool results', () => {
    const big = { rows: Array.from({ length: 200 }, (_, i) => ({ id: i, note: 'x'.repeat(40), empty: null })) };
    const s = compactForLLM(big, 3000);
    expect(s.length).toBeLessThanOrEqual(3020);
    expect(s).not.toContain('empty');
    expect(s).toContain('more_rows_not_shown');
  });
});
