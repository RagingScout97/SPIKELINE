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
/**
 * How the face reads: 'eyes' = whites, irises and brows (plus nose and mouth
 * unless the headgear covers them), 'visor' = a dark glass band with two
 * glowing eye slits, 'goggles' = two framed glowing lenses on a strap.
 */
export type FaceStyle = 'eyes' | 'visor' | 'goggles';

export interface CharacterKit {
  head: Headgear;
  back: BackGear;
  shoulders: ShoulderGear;
  /** Colour of the glowing kit details (the agent's signature colour); null = the team accent. */
  glow: string | null;
  /** Face style; default per headgear (FACE_FOR_HEAD). */
  face?: FaceStyle;
  /** Iris colour for 'eyes' faces; null = glowing in the kit glow colour. Default dark. */
  eyes?: string | null;
  /** Brow colour. Default near-black brown. */
  hair?: string;
  /** Colour of cloth / plated kit pieces (hood, ear plates, packs); default the palette secondary. */
  gear?: string;
}

/** Face each headgear shows unless the kit (or skin) picks another. */
export const FACE_FOR_HEAD: Record<Headgear, FaceStyle> = {
  helmet: 'eyes', heavy: 'visor', hood: 'eyes', dome: 'visor', comms: 'eyes',
  cap: 'eyes', crest: 'eyes', horns: 'goggles', respirator: 'eyes',
};

export type KitShape = Omit<CharacterKit, 'glow'>;

/** Kit for bodies without an agent (training dummies, before agent select). */
export const DEFAULT_KIT: CharacterKit = { head: 'helmet', back: 'pack', shoulders: 'pads', glow: null };

/** Agent id -> kit; the glow colour comes from the agent's signature colour. */
export const CHARACTER_KITS: Record<string, KitShape> = {
  phantom: { head: 'hood', back: 'cape', shoulders: 'light' },
  vortex: { head: 'dome', back: 'orb', shoulders: 'pads' },
  echo: { head: 'comms', back: 'radio', shoulders: 'pads' },
  rift: { head: 'horns', back: 'pack', shoulders: 'light' },
  mist: { head: 'respirator', back: 'tanks', shoulders: 'pads' },
  aegis: { head: 'heavy', back: 'shield', shoulders: 'heavy' },
};

/** The kit an agent wears (DEFAULT_KIT for unknown / empty ids). */
export function kitFor(agentId: string | null | undefined): CharacterKit {
  const shape = agentId ? CHARACTER_KITS[agentId] : undefined;
  if (!shape) return DEFAULT_KIT;
  return { ...shape, glow: agentById(agentId!)?.color ?? null };
}
