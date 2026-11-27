import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { copilotStatus, handleCopilot } from './server/copilot.js';

// Serves /api/copilot from the Vite dev/preview server with the same handler the
// Vercel function uses, so `npm run dev` gives the full app locally.
function copilotApi(): Plugin {
  const mount = (server: { middlewares: { use: (path: string, fn: (req: any, res: any) => void) => void } }) => {
    server.middlewares.use('/api/copilot', async (req, res) => {
      const key = (req.headers['x-session-key'] as string | undefined) ?? null;
      let out;
      if (req.method === 'GET') out = copilotStatus(key);
      else if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        out = await handleCopilot(Buffer.concat(chunks).toString('utf8'), key);
      } else out = { status: 405, body: { error: 'method' } };
      res.statusCode = out.status;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(out.body));
    });
  };
  return { name: 'copilot-api', configureServer: mount, configurePreviewServer: mount };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  for (const k of ['ANTHROPIC_API_KEY', 'COPILOT_MODEL']) if (env[k] && !process.env[k]) process.env[k] = env[k];
  return {
    plugins: [react(), copilotApi()],
    server: { port: 5173 },
    build: { chunkSizeWarningLimit: 1600 },
  };
});
