/**
 * Per-agent character kits: what each agent wears on top of the shared soldier
 * body, so agents are recognisable by silhouette while the team colour stays
 * the dominant colour. Gear stays inside the shared hitboxes (every agent has
 * the same target size; tests/unit/entities/hitboxes.test.ts checks every kit).
 */
import { agentById } from './agents';

export type Headgear = 'helmet' | 'heavy' | 'hood' | 'dome' | 'comms' | 'cap' | 'crest' | 'horns' | 'respirator';
export type BackGear = 'pack' | 'cape' | 'tanks' | 'shield' | 'coil' | 'radio' | 'spools' | 'orb';
export type ShoulderGear = 'pads' | 'heavy' | 'light';

export interface CharacterKit {
  head: Headgear;
  back: BackGear;
  shoulders: ShoulderGear;
  /** Colour of the glowing kit details (the agent's signature colour); null = the team accent. */
  glow: string | null;
}

type KitShape = Omit<CharacterKit, 'glow'>;

/** Kit for bodies without an agent (training dummies, before agent select). */
export const DEFAULT_KIT: CharacterKit = { head: 'helmet', back: 'pack', shoulders: 'pads', glow: null };

/** Agent id -> kit; the glow colour comes from the agent's signature colour. */
export const CHARACTER_KITS: Record<string, KitShape> = {
  phantom: { head: 'hood', back: 'cape', shoulders: 'light' },
  vortex: { head: 'dome', back: 'orb', shoulders: 'pads' },
  echo: { head: 'comms', back: 'radio', shoulders: 'pads' },
  rift: { head: 'horns', back: 'pack', shoulders: 'light' },
  mist: { head: 'respirator', back: 'tanks', shoulders: 'pads' },
  tempest: { head: 'crest', back: 'coil', shoulders: 'light' },
  aegis: { head: 'heavy', back: 'shield', shoulders: 'heavy' },
  trapper: { head: 'cap', back: 'spools', shoulders: 'pads' },
};

/** The kit an agent wears (DEFAULT_KIT for unknown / empty ids). */
export function kitFor(agentId: string | null | undefined): CharacterKit {
  const shape = agentId ? CHARACTER_KITS[agentId] : undefined;
  if (!shape) return DEFAULT_KIT;
  return { ...shape, glow: agentById(agentId!)?.color ?? null };
}
