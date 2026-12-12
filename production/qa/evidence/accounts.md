# Accounts, profiles, published maps

**Server:** `server/`. Plain Node with SQLite and no packages, meant to run on the
phone (Termux) behind Cloudflare Tunnel. Rules are in `server/rules.mjs`:
- **Usernames:** 3-16 characters (letters, digits, `_`), unique ignoring case.
  `guestN`, `botN`, `admin`, `host` and `player` are reserved.
- **Passwords:** 8-72 characters, stored as scrypt hashes.
- **Sessions:** a random token, stored as a SHA-256 hash, valid for 60 days.
- **Rate limits:** login 20 per 10 min and register 5 per hour, per address.
- **Username changes:** the first is free at any time; after that the wait is 1 day,
  then 3 days, then 15 days for every later change. The server enforces this.
- **Stats:** two lines, Online and Vs bots: matches, wins, kills, deaths, assists
  and headshots. Each match is counted once. Totals of 0-150 per match are
  accepted, with headshots no higher than kills and reports at least 20 s apart.
- **Maps:** up to 25 published per account, 256 KB each. Anyone can list and
  download them; only the author can update or delete one.

**Game:**
- **Main menu:** a Log in / Register entry, or Profile when signed in. It is hidden
  when no account server is configured.
- **Profile:** stats table with K/D and headshot %, username change with the time
  left on the cooldown, the player's published maps with Unpublish, and Log out.
- **Names:** play screens say "Playing as <name>" and the free-text callsign box is
  gone. In rooms the host names guests Guest 1, Guest 2… (lowest free number), and
  signed-in players appear under their username.
- **Match stats:** reported at match end for spike, TDM/FFA and 1v1. A match is
  counted as online if it is a net room or 1v1, otherwise as vs bots. Training and
  editor test games are not counted.
- **Map editor:** a Publish button (needs an account) and a Community maps list in
  the Open dialog (anyone can download).

**Tests:**
- `tests/unit/server/accounts.test.ts` (13)
- `tests/unit/net/account.test.ts` (8): guest numbering, client against the
  in-memory server
- `tests/integration/accounts.spec.ts` (3): real server process, register, profile,
  rename cooldown, reload, log out and in, a match reported from FFA end, and
  publish then download between two browsers
- Full suites: 472 unit, 72 e2e passed.
- Screenshots: `accounts-register.png`, `accounts-profile.png`,
  `accounts-community-maps.png`.

**Limits:**
- Stats come from the game client, so a modified client can fake them.
- In peer-to-peer rooms the host takes the name a player sends without checking it
  against the account server, so a modified client could use someone else's name.
- Offline scoreboards still say "You".
