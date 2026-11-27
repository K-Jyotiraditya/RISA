// Free LLM router. Server-side only: API keys are read from environment
// variables (.env locally, project env vars on Vercel) and never reach the browser.
//
// Every provider here speaks the OpenAI-compatible chat-completions format, so one
// request shape covers all of them. The router walks an ordered list of
// (provider, model) pairs and moves to the next one when a model is rate-limited,
// unavailable, times out or returns an unusable reply. Models that just returned
// 429 are skipped for a cool-down period while this server instance stays warm.

export type ProviderId = 'groq' | 'gemini' | 'openrouter';

export interface RouteEntry {
  provider: ProviderId;
  model: string;
}

interface ProviderSpec {
  keyEnv: string;
  modelsEnv: string;
  baseUrl: string;
  defaults: string[];
  extraBody?: Record<string, unknown>;
}

export const PROVIDERS: Record<ProviderId, ProviderSpec> = {
  groq: {
    keyEnv: 'GROQ_API_KEY',
    modelsEnv: 'GROQ_MODELS',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaults: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile'],
  },
  gemini: {
    keyEnv: 'GEMINI_API_KEY',
    modelsEnv: 'GEMINI_MODELS',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaults: ['gemini-flash-latest', 'gemini-flash-lite-latest'],
  },
  openrouter: {
    keyEnv: 'OPENROUTER_API_KEY',
    modelsEnv: 'OPENROUTER_MODELS',
    baseUrl: 'https://openrouter.ai/api/v1',
    // Free models with tool calling listed by OpenRouter's /models API (Nov 2026);
    // openrouter/free is OpenRouter's own router across whatever free models are up.
    defaults: [
      'google/gemma-4-31b-it:free',
      'baidu/ernie-5.5-flash-preview:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'nvidia/nemotron-3.5-super-vl:free',
      'openrouter/free',
    ],
    extraBody: { reasoning: { effort: 'low', exclude: true } },
  },
};

const DEFAULT_ORDER: ProviderId[] = ['groq', 'gemini', 'openrouter'];

type Env = Record<string, string | undefined>;

export function buildRoute(env: Env = process.env): RouteEntry[] {
  const order = (env.LLM_PROVIDER_ORDER ?? DEFAULT_ORDER.join(','))
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is ProviderId => s in PROVIDERS);
  const route: RouteEntry[] = [];
  for (const p of order) {
    const spec = PROVIDERS[p];
    if (!env[spec.keyEnv]) continue;
    const models = (env[spec.modelsEnv] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    for (const model of models.length ? models : spec.defaults) route.push({ provider: p, model });
  }
  return route;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

export interface Attempt {
  provider: ProviderId;
  model: string;
  status: number | 'timeout' | 'error' | 'skipped' | 'unusable' | 'ok';
  detail?: string;
  ms?: number;
}

export interface RouteResult {
  ok: boolean;
  message?: ChatMessage;
  finishReason?: string;
  provider?: ProviderId;
  model?: string;
  attempts: Attempt[];
}

const cooldown = new Map<string, number>(); // `${provider}|${model}` -> epoch ms until which it is skipped
const COOLDOWN_MS = 60_000;

export function resetCooldowns() {
  cooldown.clear();
}

function trim(s: string, n = 180) {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

export async function routeChat(
  messages: ChatMessage[],
  tools: unknown[] | undefined,
  opts: { env?: Env; route?: RouteEntry[]; perAttemptMs?: number; deadlineMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<RouteResult> {
  const env = opts.env ?? process.env;
  const route = opts.route ?? buildRoute(env);
  const doFetch = opts.fetchImpl ?? fetch;
  const started = Date.now();
  const deadline = started + (opts.deadlineMs ?? 50_000);
  const attempts: Attempt[] = [];

  for (const r of route) {
    const key = `${r.provider}|${r.model}`;
    if ((cooldown.get(key) ?? 0) > Date.now()) {
      attempts.push({ ...r, status: 'skipped', detail: 'cooling down after a rate limit' });
      continue;
    }
    const remaining = deadline - Date.now();
    if (remaining < 4_000) break;
    const spec = PROVIDERS[r.provider];
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(opts.perAttemptMs ?? 28_000, remaining));
    const t0 = Date.now();
    try {
      const res = await doFetch(`${spec.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env[spec.keyEnv]}` },
        body: JSON.stringify({
          model: r.model,
          messages,
          ...(tools && tools.length ? { tools, tool_choice: 'auto' } : {}),
          temperature: 0.2,
          max_tokens: 2048,
          ...(spec.extraBody ?? {}),
        }),
        signal: ctrl.signal,
      });
      const ms = Date.now() - t0;
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        if (res.status === 429) cooldown.set(key, Date.now() + COOLDOWN_MS);
        attempts.push({ ...r, status: res.status, detail: trim(text.replace(/\s+/g, ' ')), ms });
        continue;
      }
      const body = (await res.json()) as { choices?: { message?: ChatMessage; finish_reason?: string }[]; error?: { message?: string } };
      const choice = body.choices?.[0];
      const msg = choice?.message;
      const hasTools = !!msg?.tool_calls?.length;
      const text = typeof msg?.content === 'string' ? msg.content.trim() : '';
      if (!msg || (!hasTools && !text)) {
        attempts.push({ ...r, status: 'unusable', detail: trim(body.error?.message ?? 'empty reply'), ms });
        continue;
      }
      attempts.push({ ...r, status: 'ok', ms });
      return {
        ok: true,
        message: { role: 'assistant', content: msg.content ?? null, tool_calls: hasTools ? msg.tool_calls : undefined },
        finishReason: choice?.finish_reason,
        provider: r.provider,
        model: r.model,
        attempts,
      };
    } catch (e) {
      const aborted = e instanceof Error && e.name === 'AbortError';
      attempts.push({ ...r, status: aborted ? 'timeout' : 'error', detail: aborted ? 'no reply in time' : trim(String(e)), ms: Date.now() - t0 });
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, attempts };
}
