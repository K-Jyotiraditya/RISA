import type { IncomingMessage, ServerResponse } from 'node:http';
import { copilotStatus, handleCopilot } from '../server/copilot.js';

// Vercel Node.js function: GET -> status, POST -> one Claude Messages call.
async function readBody(req: IncomingMessage & { body?: unknown }): Promise<string> {
  if (req.body !== undefined) return typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  const key = (req.headers['x-session-key'] as string | undefined) ?? null;
  const out = req.method === 'GET' ? copilotStatus(key) : req.method === 'POST' ? await handleCopilot(await readBody(req), key) : { status: 405, body: { error: 'method' } };
  res.statusCode = out.status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(out.body));
}
