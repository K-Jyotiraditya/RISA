import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// The strategy deck runs on its own dev server, separate from the command center.
// `npm run deck` serves it; `npm run slides:pdf` starts it, prints the PDF and stops.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  server: { port: 5174, strictPort: false },
});
