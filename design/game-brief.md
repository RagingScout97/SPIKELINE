# Spikeline — Game Brief

**Title:** Spikeline (renamed from working title "Blockfront")
**Genre:** 5v5 tactical round-based FPS (attack / defense, plant / defuse)
**Platform:** Desktop browser (Three.js + TypeScript + Vite)
**Visual style:** Low-poly, colorful, blocky. All art is primitive geometry (boxes,
cylinders, spheres, capsules) until gameplay is complete. No external models.

## Pillars
1. **Tactical, not arcade.** One life per round, economy, information and utility matter.
2. **Readable at a glance.** Team colours (Attackers orange/red, Defenders blue/cyan),
   flat colours per map zone, clear HUD.
3. **Every system is real.** No decorative placeholders: if it's on screen, it works.
4. **Built to grow.** Modular, data-driven systems so agents, weapons, maps can be added
   without rewriting core code.

## Identity
Original game. Inspired by the *structure* of tactical shooters (rounds, sites, buy
phase, role-based agents) — no names, characters, art, maps, or exact ability designs
are copied. Agents: Phantom, Vortex, Echo, Rift, Mist, Tempest, Aegis, Trapper.

## Core loop
Agent select → Buy phase → Round (attack / defend a site) → Round result & economy →
… → Side switch at half → Match end (first to N rounds).

## Source requirements
The full requirement list is tracked in `production/checklist.md`.
