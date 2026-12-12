/**
 * Agent skins: per-agent colour schemes and small kit variations that unlock
 * with the player's level (src/gameplay/Progression.ts). The player's choice
 * is saved by src/gameplay/SkinChoice.ts; bots wear random skins.
 *
 * In menus and portraits a skin paints the whole body (primary / secondary /
 * accent). In matches the team colour stays the body colour so sides stay
 * readable; the skin then changes the kit: glow colour, gear colour, face,
 * eyes and any headgear / back / shoulder swap in `kit`.
 */
import { AGENTS, agentById } from './agents';
import { kitFor, type CharacterKit, type KitShape } from './characterKits';

export interface AgentSkin {
  /** Unique id, `<agentId>.<name>` (e.g. 'phantom.default'). */
  id: string;
  agentId: string;
  name: string;
  /** Player level that unlocks it (1 = always). */
  level: number;
  /** Body colours in menus / portraits. */
  primary: string;
  secondary: string;
  accent: string;
  /** Kit glow colour (menus and matches). */
  glow: string;
  /** Kit overrides on top of the agent's kit (menus and matches). */
  kit?: Partial<KitShape>;
}

/** Mixes two #rrggbb colours (t = 0 → a, 1 → b). */
function mix(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  let out = 0;
  for (const sh of [16, 8, 0]) {
    const ca = (pa >> sh) & 255, cb = (pb >> sh) & 255;
    out |= Math.round(ca + (cb - ca) * t) << sh;
  }
  return `#${out.toString(16).padStart(6, '0')}`;
}

type Variant = Omit<AgentSkin, 'id' | 'agentId' | 'secondary' | 'glow'> & { secondary?: string; glow?: string };

/** Variants after each agent's default skin (default = the agent's signature colours). */
const VARIANTS: Record<string, Variant[]> = {
  phantom: [
    { name: 'Nightshade', level: 4, primary: '#4a2f66', secondary: '#1c1426', accent: '#c77dff', kit: { eyes: null } },
    { name: 'Ember', level: 9, primary: '#6b3420', secondary: '#2a1610', accent: '#ff8a3d', kit: { face: 'goggles', gear: '#3a2418' } },
    { name: 'Ghost', level: 18, primary: '#c9d2dd', secondary: '#38414d', accent: '#7ff0ff', kit: { face: 'visor', gear: '#dfe6ee' } },
  ],
  vortex: [
    { name: 'Riptide', level: 3, primary: '#1f6470', secondary: '#12262b', accent: '#4ff2e0' },
    { name: 'Solar', level: 10, primary: '#7a5516', secondary: '#2a1f0e', accent: '#ffcf3d', kit: { back: 'coil', face: 'goggles' } },
    { name: 'Void', level: 20, primary: '#24242e', secondary: '#0e0e14', accent: '#ff3d6e', kit: { face: 'eyes', eyes: null, shoulders: 'heavy' } },
  ],
  echo: [
    { name: 'Static', level: 5, primary: '#55555e', secondary: '#1e1e24', accent: '#ffe14d' },
    { name: 'Arctic', level: 11, primary: '#c3d1e0', secondary: '#4a5a6a', accent: '#5cb8ff', kit: { head: 'cap', gear: '#e6edf4' } },
    { name: 'Signal', level: 22, primary: '#3a2152', secondary: '#140c1e', accent: '#ff5ad1', kit: { face: 'visor', back: 'spools' } },
  ],
  rift: [
    { name: 'Magma', level: 6, primary: '#5a1d12', secondary: '#1e0c08', accent: '#ff3d1c', kit: { face: 'eyes', eyes: null } },
    { name: 'Jade', level: 12, primary: '#215438', secondary: '#0e2018', accent: '#6dff9e', kit: { head: 'crest', face: 'eyes' } },
    { name: 'Obsidian', level: 24, primary: '#22222a', secondary: '#0a0a0e', accent: '#ffd166', kit: { face: 'visor', shoulders: 'heavy' } },
  ],
  mist: [
    { name: 'Toxin', level: 4, primary: '#45571f', secondary: '#1a220c', accent: '#b6ff3d', kit: { eyes: '#3d5a1a' } },
    { name: 'Dusk', level: 13, primary: '#5a3358', secondary: '#1e121e', accent: '#ff9ad5', kit: { face: 'goggles' } },
    { name: 'Wraith', level: 26, primary: '#d5dbe2', secondary: '#5b6673', accent: '#5ff2e6', kit: { back: 'cape', eyes: null, gear: '#e4e9ef' } },
  ],
  aegis: [
    { name: 'Bastion', level: 5, primary: '#2e4260', secondary: '#141c28', accent: '#5cb8ff' },
    { name: 'Verdant', level: 14, primary: '#2f5530', secondary: '#122012', accent: '#9dff5d', kit: { face: 'eyes' } },
    { name: 'Crimson Guard', level: 30, primary: '#6a1724', secondary: '#24080c', accent: '#ff3d4d', kit: { face: 'goggles', back: 'pack' } },
  ],
};

const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

function defaultSkin(agentId: string, color: string): AgentSkin {
  return {
    id: `${agentId}.default`, agentId, name: 'Standard', level: 1,
    primary: mix(color, '#3a4150', 0.55), secondary: '#262b33', accent: color, glow: color,
  };
}

/** Every agent's skins, default first. */
export const AGENT_SKINS: Readonly<Record<string, readonly AgentSkin[]>> = Object.fromEntries(AGENTS.map(a => [a.id, [
  defaultSkin(a.id, a.color),
  ...(VARIANTS[a.id] ?? []).map(v => ({
    ...v, id: `${a.id}.${slug(v.name)}`, agentId: a.id, secondary: v.secondary ?? '#262b33', glow: v.glow ?? v.accent,
  })),
]]));

/** An agent's skins (default first; [] for unknown agents). */
export function skinsFor(agentId: string): readonly AgentSkin[] { return AGENT_SKINS[agentId] ?? []; }

/** A skin by id, or undefined. */
export function skinById(id: string | null | undefined): AgentSkin | undefined {
  if (!id) return undefined;
  return skinsFor(id.split('.')[0]).find(s => s.id === id);
}

/** The agent's default skin (undefined for unknown agents). */
export function defaultSkinFor(agentId: string): AgentSkin | undefined { return skinsFor(agentId)[0]; }

/** `skinId` if it belongs to `agentId`, else the agent's default skin. */
export function resolveSkin(agentId: string, skinId: string | null | undefined): AgentSkin | undefined {
  const s = skinById(skinId);
  return s && s.agentId === agentId ? s : defaultSkinFor(agentId);
}

/** Whether a skin is unlocked at `level`. */
export function skinUnlocked(skin: AgentSkin, level: number): boolean { return level >= skin.level; }

/** A random skin of the agent (any level: bots), from `rand` in [0, 1). */
export function randomSkin(agentId: string, rand: () => number = Math.random): AgentSkin | undefined {
  const list = skinsFor(agentId);
  return list.length ? list[Math.min(list.length - 1, Math.floor(rand() * list.length))] : undefined;
}

/** The kit an agent wears in a skin (the plain agent kit when the skin is missing or another agent's). */
export function kitForSkin(agentId: string | null | undefined, skinId: string | null | undefined): CharacterKit {
  const base = kitFor(agentId);
  if (!agentId || !agentById(agentId)) return base;
  const s = resolveSkin(agentId, skinId);
  if (!s) return base;
  return { ...base, ...s.kit, glow: s.glow };
}
