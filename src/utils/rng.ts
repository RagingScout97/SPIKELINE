/**
 * Seeded random number generator (mulberry32). Gameplay randomness (spread, bot
 * decisions) reads one of these so a seeded run repeats exactly.
 */
export type Rng = () => number;

/** Creates a seeded RNG returning floats in [0, 1). */
export function makeRng(seed: number): Rng {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
