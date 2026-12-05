# SPIKELINE

A browser-based 5v5 tactical shooter built from blocky primitive geometry: Three.js + TypeScript + Vite.
You and four bot teammates attack or defend two bomb sites against five bots. Plant or defuse the spike,
win rounds, swap sides at the half, first to 7.

**Play:** https://spikeline.ragingscout97.in

## Features
- First-person movement: run / walk (quiet) / crouch / jump, step-up, ramps, stairs
- Hitscan weapons with spread, recoil patterns, ADS, scoped sniper, shotgun pellets, knife backstabs
- Head / body / leg hitboxes, armour, damage falloff
- Original map **Foundry**: two sites, mid, connectors, elevation
- Round system: buy phase → live → spike planted → round end → side swap → match end
- Spike carry / drop / pick-up / plant / defuse with progress bars and a beeping fuse
- Bot AI: A* navigation, team tactics (staging, executes, site holds, rotations, retakes),
  vision cone + hearing, human-like reaction time and aim error, cover seeking
- Scoreboard (Tab), kill feed, spectating after death, training range

## Controls
| Key | Action |
|---|---|
| WASD | Move |
| Mouse | Look · LMB fire · RMB aim |
| Space | Jump |
| Shift | Walk (silent) |
| Ctrl / C | Crouch |
| R | Reload |
| 1 / 2 / 3 / 4 | Primary / sidearm / knife / spike |
| F (hold) | Plant / defuse |
| Tab | Scoreboard |
| Esc | Pause |

## Develop
Requires Node 20+.
```bash
npm install
npm run dev        # http://localhost:5173  (?scene=training for the range)
npm run build      # static build in dist/
npm run test:unit  # unit tests (Vitest)
npm run test:e2e   # browser tests (Playwright)
```

## Roadmap
- Stage 3: credits & economy, buy menu, bots buying
- Stage 3b: agents & abilities (Smoke Orb, Flash Burst, Recon Scanner, Dash, …)
- Stage 4: audio, polish

Built with the [Claude Code Game Studios](https://github.com/donchitos/claude-code-game-studios) template
(MIT; see `docs/STUDIO-TEMPLATE.md`).
