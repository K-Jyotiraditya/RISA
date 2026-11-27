import Anthropic from '@anthropic-ai/sdk';
import { SYSTEM_PROMPT, TOOL_DEFS } from '../src/copilot/toolDefs.js';

// Thin server-side proxy for the Claude-powered copilot. The agent loop runs in
// the browser because the tools execute against the browser's live state; this
// handler performs exactly one Messages API call per loop iteration so the API
// key never reaches the client. Used by the Vite dev middleware and by the
// Vercel function in /api.

export const DEFAULT_MODEL = 'claude-opus-5-5';
const MAX_BODY = 600_000; // characters; keeps a runaway conversation from being proxied

export interface ProxyResponse {
  status: number;
  body: unknown;
}

function keyFrom(headerKey?: string | null): string | null {
  return process.env.ANTHROPIC_API_KEY || (headerKey && headerKey.startsWith('sk-ant-') ? headerKey : null);
}

export function copilotStatus(headerKey?: string | null): ProxyResponse {
  const key = keyFrom(headerKey);
  return {
    status: 200,
    body: {
      configured: !!key,
      source: process.env.ANTHROPIC_API_KEY ? 'server' : key ? 'browser-session' : null,
      model: process.env.COPILOT_MODEL || DEFAULT_MODEL,
    },
  };
}

export async function handleCopilot(rawBody: string, headerKey?: string | null): Promise<ProxyResponse> {
  const apiKey = keyFrom(headerKey);
  if (!apiKey) return { status: 503, body: { error: 'not_configured', message: 'No ANTHROPIC_API_KEY on the server and no session key supplied.' } };
  if (rawBody.length > MAX_BODY) return { status: 413, body: { error: 'too_large', message: 'Conversation too long; clear the chat to continue.' } };

  let messages: Anthropic.Beta.BetaMessageParam[];
  try {
    const parsed = JSON.parse(rawBody) as { messages?: unknown };
    if (!Array.isArray(parsed.messages) || !parsed.messages.length) throw new Error('messages must be a non-empty array');
    for (const m of parsed.messages as { role?: string }[]) if (m.role !== 'user' && m.role !== 'assistant') throw new Error('invalid role');
    messages = parsed.messages as Anthropic.Beta.BetaMessageParam[];
  } catch (e) {
    return { status: 400, body: { error: 'bad_request', message: e instanceof Error ? e.message : 'Invalid JSON' } };
  }

  const client = new Anthropic({ apiKey });
  try {
    const res = await client.beta.messages.create({
      model: process.env.COPILOT_MODEL || DEFAULT_MODEL,
      max_tokens: 16000,
      // Refusal fallback: on a policy decline the API retries on the server-defined fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium' },
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      tools: TOOL_DEFS as unknown as Anthropic.Beta.BetaTool[],
      cache_control: { type: 'ephemeral' },
      messages,
    });
    return {
      status: 200,
      body: {
        content: res.content,
        stop_reason: res.stop_reason,
        stop_details: res.stop_details ?? null,
        model: res.model,
        usage: res.usage,
      },
    };
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) return { status: 401, body: { error: 'auth', message: 'Invalid Anthropic API key.' } };
    if (error instanceof Anthropic.RateLimitError) return { status: 429, body: { error: 'rate_limited', message: 'Rate limited by the Claude API; try again shortly.' } };
    if (error instanceof Anthropic.BadRequestError) return { status: 400, body: { error: 'bad_request', message: error.message } };
    if (error instanceof Anthropic.APIError) return { status: 502, body: { error: 'upstream', message: `Claude API error ${error.status ?? ''}: ${error.message}` } };
    return { status: 500, body: { error: 'internal', message: error instanceof Error ? error.message : String(error) } };
  }
}
