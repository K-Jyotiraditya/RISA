import { executeTool } from './tools';
import type { ToolCall } from './localAnalyst';

// Browser half of the LLM agent loop (OpenAI-compatible chat format).
// Each step posts the conversation to /api/copilot, which routes it to a free
// model using keys held only on the server. Tool calls the model makes are run
// here, against the live in-browser state, and their results are sent back.

export interface ChatMsg {
  role: 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

export interface Attempt {
  provider: string;
  model: string;
  status: number | string;
  detail?: string;
  ms?: number;
}

export interface LlmTurn {
  text: string;
  calls: ToolCall[];
  pendingIds: string[];
  model?: string;
  provider?: string;
  rounds: number;
  skipped: Attempt[]; // models tried and passed over during this turn
}

export class LlmError extends Error {
  constructor(
    message: string,
    public attempts: Attempt[] = [],
  ) {
    super(message);
  }
}

export interface LlmStatus {
  configured: boolean;
  providers?: string[];
  route?: string[];
}

export async function llmStatus(): Promise<LlmStatus> {
  try {
    const r = await fetch('/api/copilot');
    if (!r.ok) return { configured: false };
    return (await r.json()) as LlmStatus;
  } catch {
    return { configured: false };
  }
}

/** Drop empty fields, round decimals and shorten long lists so tool results stay small. */
export function compactForLLM(value: unknown, maxChars = 6000): string {
  const clean = (v: unknown): unknown => {
    if (v === null || v === undefined || v === '') return undefined;
    if (typeof v === 'number') return Number.isInteger(v) ? v : Math.round(v * 1000) / 1000;
    if (Array.isArray(v)) return v.map(clean).filter((x) => x !== undefined);
    if (typeof v === 'object') {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        const c = clean(x);
        if (c !== undefined && !(Array.isArray(c) && !c.length)) o[k] = c;
      }
      return o;
    }
    return v;
  };
  const cut = (v: unknown, n: number): unknown => {
    if (Array.isArray(v)) {
      const head = v.slice(0, n).map((x) => cut(x, n));
      return v.length > n ? [...head, { more_rows_not_shown: v.length - n }] : head;
    }
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cut(x, n)]));
    return v;
  };
  const base = clean(value);
  let s = JSON.stringify(base);
  for (let n = 30; s.length > maxChars && n >= 3; n = Math.floor(n * 0.6)) s = JSON.stringify(cut(base, n));
  return s.length > maxChars ? `${s.slice(0, maxChars)}…(truncated)` : s;
}

function cleanText(t: string | null | undefined): string {
  return (t ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^\s*<\|[^>]*\|>\s*/g, '')
    .trim();
}

async function post(messages: ChatMsg[], final: boolean) {
  let r: Response;
  try {
    r = await fetch('/api/copilot', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages, final }) });
  } catch (e) {
    throw new LlmError(`Network error: ${e instanceof Error ? e.message : String(e)}`);
  }
  const body = (await r.json().catch(() => ({}))) as { message?: ChatMsg; model?: string; provider?: string; error?: string; message_text?: string; attempts?: Attempt[] } & Record<string, unknown>;
  if (!r.ok || !body.message) {
    const msg = typeof body.message === 'string' ? body.message : body.error ?? `HTTP ${r.status}`;
    throw new LlmError(String(msg), body.attempts ?? []);
  }
  return body as { message: ChatMsg; model?: string; provider?: string; attempts?: Attempt[] };
}

const MAX_ROUNDS = 6;

/** Does the reply tell the user a change/preview is ready for confirmation? */
export function claimsPreparedChange(text: string): boolean {
  return /\b(preview( card)?|card) (is )?(ready|prepared|created|above|below)|ready for your confirmation|(prepared|created|drafted|queued) (a |the )?(preview|change|task|card)|click confirm|confirm (it )?(on|in) the card/i.test(text);
}

export async function askLLM(history: ChatMsg[], userText: string, context: string, onProgress?: (s: string) => void): Promise<LlmTurn> {
  const messages: ChatMsg[] = [...history, { role: 'user', content: `[App context: ${context}]\n\n${userText}` }];
  const calls: ToolCall[] = [];
  const pendingIds: string[] = [];
  let model: string | undefined;
  let provider: string | undefined;
  const skipped: Attempt[] = [];
  let nudged = false;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const final = round === MAX_ROUNDS - 1;
    onProgress?.(round === 0 ? 'Asking the model…' : `Model is analysing (${calls.length} tool call${calls.length === 1 ? '' : 's'} so far)…`);
    const res = await post(messages, final);
    model = res.model;
    provider = res.provider;
    skipped.push(...(res.attempts ?? []).filter((a) => a.status !== 'ok'));
    const tc = final ? undefined : res.message.tool_calls?.filter((t) => t?.function?.name);
    messages.push({ role: 'assistant', content: tc?.length ? res.message.content || null : res.message.content ?? '', ...(tc?.length ? { tool_calls: tc } : {}) });
    if (!tc?.length) {
      const text = cleanText(res.message.content);
      // Guard: a reply that claims a change was prepared without calling propose_action
      // would show the user a card that does not exist. Send the model back once.
      if (!final && !nudged && claimsPreparedChange(text) && !calls.some((c) => c.name === 'propose_action' && c.result.ok)) {
        nudged = true;
        messages.push({
          role: 'user',
          content:
            '[App check] Your reply says a change is prepared, but you did not call propose_action, so no preview card exists. Call propose_action now with the exact parameters, or tell the user plainly that nothing was prepared.',
        });
        continue;
      }
      return { text: text || '(The model returned an empty answer.)', calls, pendingIds, model, provider, rounds: round + 1, skipped };
    }
    for (const t of tc) {
      let input: Record<string, unknown> = {};
      let parseError: string | null = null;
      try {
        input = t.function.arguments ? (JSON.parse(t.function.arguments) as Record<string, unknown>) : {};
      } catch {
        parseError = `Arguments were not valid JSON: ${t.function.arguments?.slice(0, 200)}`;
      }
      const result = parseError ? { ok: false, data: null, provenance: [], error: parseError } : executeTool(t.function.name, input);
      calls.push({ name: t.function.name, input, result });
      if (t.function.name === 'propose_action' && result.ok) pendingIds.push((result.data as { preview_id: string }).preview_id);
      messages.push({
        role: 'tool',
        tool_call_id: t.id,
        content: compactForLLM(result.ok ? { provenance: result.provenance, ...(result.data as object) } : { error: result.error }),
      });
    }
  }
  return { text: '(The model did not finish within the step limit.)', calls, pendingIds, model, provider, rounds: MAX_ROUNDS, skipped };
}
