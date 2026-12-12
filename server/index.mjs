/**
 * Starts the account server.
 *   PORT=8787 DB=./spikeline.db ORIGINS=https://spikeline.vercel.app node server/index.mjs
 * ORIGINS: comma-separated sites allowed to call it from a browser.
 */
import { createServer } from 'node:http';
import { createApp } from './app.mjs';

const port = Number(process.env.PORT) || 8787;
const origins = (process.env.ORIGINS ?? 'https://spikeline.vercel.app,http://localhost:5173')
  .split(',').map((s) => s.trim()).filter(Boolean);
const { handle } = createApp({ dbPath: process.env.DB ?? './spikeline.db', origins });

createServer(handle).listen(port, '127.0.0.1', () => {
  console.log(`account server on http://127.0.0.1:${port} (origins: ${origins.join(', ')})`);
});
