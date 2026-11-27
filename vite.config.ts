import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { copilotStatus, handleCopilot } from './server/copilot.js';

// Serves /api/copilot from the Vite dev/preview server with the same handler the
// Vercel function uses, so `npm run dev` gives the full app locally.
function copilotApi(): Plugin {
  const mount = (server: { middlewares: { use: (path: string, fn: (req: any, res: any) => void) => void } }) => {
    server.middlewares.use('/api/copilot', async (req, res) => {
      let out;
      if (req.method === 'GET') out = copilotStatus();
      else if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        out = await handleCopilot(Buffer.concat(chunks).toString('utf8'));
      } else out = { status: 405, body: { error: 'method' } };
      res.statusCode = out.status;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(out.body));
    });
  };
  return { name: 'copilot-api', configureServer: mount, configurePreviewServer: mount };
}

// LLM keys and routing settings are read from .env into the SERVER process only.
// None of them has the VITE_ prefix, so Vite never embeds them in the browser bundle.
const SERVER_ENV = ['OPENROUTER_API_KEY', 'OPENROUTER_MODELS', 'GEMINI_API_KEY', 'GEMINI_MODELS', 'GROQ_API_KEY', 'GROQ_MODELS', 'LLM_PROVIDER_ORDER'];

export default defineConfig(({ mode }) => {
  // Vite restarts when .env changes; forget values we copied last time so edits take effect.
  for (const k of (process.env.__SCC_FROM_DOTENV ?? '').split(',').filter(Boolean)) delete process.env[k];
  const env = loadEnv(mode, process.cwd(), '');
  const copied: string[] = [];
  for (const k of SERVER_ENV)
    if (env[k] && !process.env[k]) {
      process.env[k] = env[k];
      copied.push(k);
    }
  process.env.__SCC_FROM_DOTENV = copied.join(',');
  return {
    plugins: [react(), copilotApi()],
    server: { port: 5173 },
    build: { chunkSizeWarningLimit: 1600 },
  };
});
