/**
 * Starts the account server.
 *   PORT=8787 DB=./spikeline.db ORIGINS=https://spikeline.vercel.app node server/index.mjs
 * ORIGINS: comma-separated sites allowed to call it from a browser.
 * BACKUP_DIR (optional): a copy of the database is written there 60 s after
 * start and then every 24 h; the newest BACKUP_KEEP (default 14) are kept.
 */
import { createServer } from 'node:http';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from './app.mjs';

const port = Number(process.env.PORT) || 8787;
const origins = (process.env.ORIGINS ?? 'https://spikeline.vercel.app,http://localhost:5173')
  .split(',').map((s) => s.trim()).filter(Boolean);
// TURN relay for online play (Cloudflare Realtime): CF_TURN_KEY_ID + CF_TURN_KEY_API_TOKEN.
const turn = process.env.CF_TURN_KEY_ID && process.env.CF_TURN_KEY_API_TOKEN
  ? { keyId: process.env.CF_TURN_KEY_ID, token: process.env.CF_TURN_KEY_API_TOKEN } : undefined;
const { handle, db } = createApp({ dbPath: process.env.DB ?? './spikeline.db', origins, turn });

createServer(handle).listen(port, '127.0.0.1', () => {
  console.log(`${new Date().toISOString()} account server on http://127.0.0.1:${port} (origins: ${origins.join(', ')}; TURN ${turn ? 'on' : 'off'})`);
});

const backupDir = process.env.BACKUP_DIR;
if (backupDir) {
  const keep = Number(process.env.BACKUP_KEEP) || 14;
  const backup = () => {
    try {
      mkdirSync(backupDir, { recursive: true });
      const file = join(backupDir, `spikeline-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
      db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
      const old = readdirSync(backupDir).filter((f) => /^spikeline-.*\.db$/.test(f)).sort().slice(0, -keep);
      for (const f of old) rmSync(join(backupDir, f));
      console.log(`${new Date().toISOString()} backup ${file}`);
    } catch (e) { console.error('backup failed:', e.message); }
  };
  setTimeout(backup, 60_000).unref();
  setInterval(backup, 24 * 60 * 60 * 1000).unref();
}
