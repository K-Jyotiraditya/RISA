import type Anthropic from '@anthropic-ai/sdk';
import { executeTool } from './tools';
import type { ToolCall } from './localAnalyst';

// Browser half of the Claude agent loop. Each iteration posts the full,
// append-only conversation to /api/copilot (one Messages API call), executes any
// tool_use blocks locally against live state, and appends tool_result blocks.
// Assistant content (including thinking blocks) is stored exactly as returned.

type Msg = Anthropic.Beta.BetaMessageParam;
type Block = Anthropic.Beta.BetaContentBlock;

export interface LlmTurn {
  text: string;
  calls: ToolCall[];
  pendingIds: string[];
  messages: Msg[];
  model?: string;
}

const SESSION_KEY = 'scc.session-anthropic-key';

export function getSessionKey(): string {
  try {
    return sessionStorage.getItem(SESSION_KEY) ?? '';
  } catch {
    return '';
  }
}
export function setSessionKey(k: string) {
  try {
    if (k) sessionStorage.setItem(SESSION_KEY, k);
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage blocked: key lives only for this call */
  }
}

function headers(): Record<string, string> {
  const h: Record<string, string> = { 'content-type': 'application/json' };
  const k = getSessionKey();
  if (k) h['x-session-key'] = k;
  return h;
}

export async function llmStatus(): Promise<{ configured: boolean; model?: string; source?: string | null }> {
  try {
    const r = await fetch('/api/copilot', { headers: headers() });
    if (!r.ok) return { configured: false };
    return await r.json();
  } catch {
    return { configured: false };
  }
}

export async function askClaude(history: Msg[], userText: string, context: string, onProgress?: (s: string) => void): Promise<LlmTurn> {
  const messages: Msg[] = [...history, { role: 'user', content: `[App context: ${context}]\n\n${userText}` }];
  const calls: ToolCall[] = [];
  const pendingIds: string[] = [];
  let model: string | undefined;
  let finalText = '';
  for (let iter = 0; iter < 10; iter++) {
    onProgress?.(iter === 0 ? 'Thinking…' : `Running analysis (${calls.length} tool call${calls.length === 1 ? '' : 's'})…`);
    const r = await fetch('/api/copilot', { method: 'POST', headers: headers(), body: JSON.stringify({ messages }) });
    const body = (await r.json()) as { content?: Block[]; stop_reason?: string; model?: string; message?: string; error?: string; stop_details?: { explanation?: string } };
    if (!r.ok || !body.content) throw new Error(body.message ?? body.error ?? `HTTP ${r.status}`);
    model = body.model;
    messages.push({ role: 'assistant', content: body.content as unknown as Anthropic.Beta.BetaContentBlockParam[] });
    const text = body.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text).join('\n');
    if (text) finalText = text;
    if (body.stop_reason === 'refusal') {
      finalText = `The model declined this request${body.stop_details?.explanation ? `: ${body.stop_details.explanation}` : '.'}`;
      break;
    }
    if (body.stop_reason === 'pause_turn') continue;
    const uses = body.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
    if (body.stop_reason !== 'tool_use' || !uses.length) break;
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = uses.map((u) => {
      const res = executeTool(u.name, u.input);
      calls.push({ name: u.name, input: (u.input as Record<string, unknown>) ?? {}, result: res });
      if (u.name === 'propose_action' && res.ok) pendingIds.push((res.data as { preview_id: string }).preview_id);
      return {
        type: 'tool_result',
        tool_use_id: u.id,
        is_error: !res.ok,
        content: JSON.stringify(res.ok ? { provenance: res.provenance, ...((res.data as object) ?? {}) } : { error: res.error }),
      };
    });
    messages.push({ role: 'user', content: results });
  }
  return { text: finalText || '(no answer)', calls, pendingIds, messages, model };
}
