# Stage 6 CP1 — fair bots: before / after (2026-12-09)

Headless FFA, 8 players, human standing idle at spawn (never fights back, so the
numbers are worst-case), 300 s per run, `countdown: 0`, seeds 1–3.

| Map / seed | Before: deaths · <3 s · <5 s · median life | After (normal): deaths · <3 s · <5 s · median life |
|---|---|---|
| Lantern Yard 1 | 28 · 6 · 17 · 4.8 s | 17 · 0 · 3 · 6.6 s |
| Lantern Yard 2 | 25 · 7 · 12 · 5.7 s | 28 · 0 · 9 · 6.4 s |
| Lantern Yard 3 | 36 · 16 · 22 · 3.2 s | 22 · 0 · 5 · 9.6 s |
| Coral Point 1 | 31 · 10 · 15 · 5.0 s | 23 · 0 · 3 · 7.2 s |
| Coral Point 2 | 29 · 11 · 16 · 4.7 s | 24 · 0 · 6 · 8.4 s |
| Coral Point 3 | 29 · 8 · 14 · 5.2 s | 20 · 0 · 4 · 7.4 s |
| **Total** | **178 · 58 · 96** | **134 · 0 · 30** |

Deaths within 3 s of spawning: 58 → 0. Within 5 s: 96 → 30.
Regression test: `tests/unit/ai/fairness.test.ts` (FFA idle-human, both small maps).
