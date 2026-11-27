import { SYSTEM_PROMPT, TOOL_DEFS } from '../src/copilot/toolDefs.js';
import { buildRoute, routeChat, type ChatMessage } from './llm.js';

// Server half of the analyst. The agent loop runs in the browser because the
// tools read the browser's live state; this handler performs one routed LLM call
// per loop step. Keys live only in server environment variables (.env locally,
// project env vars on Vercel); nothing secret is ever returned to the client.
// Used by the Vite dev middleware and by the Vercel function in /api.

const MAX_BODY = 400_000; // characters; the client condenses history, so real turns are far smaller

export interface ProxyResponse {
  status: number;
  body: unknown;
}

const OPENAI_TOOLS = TOOL_DEFS.map((t) => ({
  type: 'function',
  function: { name: t.name, description: t.description, parameters: t.input_schema },
}));

export function copilotStatus(): ProxyResponse {
  const route = buildRoute();
  return {
    status: 200,
    body: {
      configured: route.length > 0,
      providers: [...new Set(route.map((r) => r.provider))],
      route: route.map((r) => `${r.provider}:${r.model}`),
    },
  };
}

export async function handleCopilot(rawBody: string): Promise<ProxyResponse> {
  const route = buildRoute();
  if (!route.length)
    return {
      status: 503,
      body: { error: 'not_configured', message: 'No LLM provider key is set on the server (OPENROUTER_API_KEY, GEMINI_API_KEY or GROQ_API_KEY).' },
    };
  if (rawBody.length > MAX_BODY) return { status: 413, body: { error: 'too_large', message: 'Conversation too long; clear the chat to continue.' } };

  let messages: ChatMessage[];
  let final = false;
  try {
    const parsed = JSON.parse(rawBody) as { messages?: unknown; final?: boolean };
    if (!Array.isArray(parsed.messages) || !parsed.messages.length) throw new Error('messages must be a non-empty array');
    for (const m of parsed.messages as { role?: string }[])
      if (m.role !== 'user' && m.role !== 'assistant' && m.role !== 'tool') throw new Error('invalid role');
    messages = parsed.messages as ChatMessage[];
    final = parsed.final === true;
  } catch (e) {
    return { status: 400, body: { error: 'bad_request', message: e instanceof Error ? e.message : 'Invalid JSON' } };
  }

  // `final` asks for a plain answer from what has been gathered (no more tool calls).
  const result = await routeChat([{ role: 'system', content: SYSTEM_PROMPT }, ...messages], final ? undefined : OPENAI_TOOLS, { route });
  const attempts = result.attempts.map((a) => ({ provider: a.provider, model: a.model, status: a.status, detail: a.detail, ms: a.ms }));
  if (!result.ok)
    return {
      status: 502,
      body: { error: 'all_models_failed', message: 'Every free model in the route is rate-limited, unavailable or returned an unusable reply.', attempts },
    };
  return {
    status: 200,
    body: { message: result.message, finish_reason: result.finishReason, provider: result.provider, model: result.model, attempts },
  };
}
