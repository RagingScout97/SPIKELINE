# SPIKELINE account server

Accounts (username + password), profile stats and published maps, kept in one
SQLite file. It uses plain Node 22.5 or later with no npm packages, so it runs
on a PC, a phone (Termux) or a VM.

```sh
PORT=8787 DB=./spikeline.db ORIGINS=https://spikeline.vercel.app node server/index.mjs
```

- Listens on 127.0.0.1 only. Expose it with Cloudflare Tunnel
  (`cloudflared tunnel --url http://127.0.0.1:8787`, or a named tunnel on your domain).
- The game finds the server from `VITE_ACCOUNT_API` at build time (for example
  `https://api.example.com`), or from `?api=` in the page URL for tests. With
  neither set, everyone plays as a guest and the Log in entry is hidden.
- Back up `spikeline.db`. It is the only copy of every account.

The rules (username format, the 0 / 1 / 3 / 15-day rename cooldown, stat
limits, map size) are in `rules.mjs`.

Stats are reported by the game client. The server rejects impossible totals,
duplicate matches and reports closer than 20 s apart, but a modified client
could still send made-up numbers. Server-verified stats would need matches to
be hosted on the server.
