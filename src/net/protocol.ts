import { GUEST_PREFIX } from '../data/account';
/**
 * Duel wire protocol (JSON over the NetLink). Every message has a short `t`.
 * Bump PROTOCOL_VERSION whenever a message changes shape: players on different
 * versions are told to refresh instead of desyncing.
 *
 * Authority:
 *  - Each client simulates its own player and streams its state ('s').
 *  - The shooter decides bullet hits ('h'); the victim applies them.
 *  - Each client decides ability damage to its own player and reports its death ('d').
 *  - The host runs the round flow ('ph').
 */
import type { AbilitySlot } from '../abilities/types';
import type { HitZone } from '../weapons/WeaponLogic';

export const PROTOCOL_VERSION = 1;

export type DuelPhase = 'waiting' | 'pre' | 'live' | 'end' | 'matchEnd' | 'disconnected';

/** Who killed the sender, from the sender's point of view. */
export type KillerRef = 'you' | 'self' | 'world';

export type NetMsg =
  | { t: 'hello'; v: number; name: string; agent: string; skin?: string; wskins?: unknown }
  /** Player state: pos, vel, yaw, pitch, crouch, grounded, weapon, ads, hp. */
  | { t: 's'; p: [number, number, number]; v: [number, number, number]; y: number; pi: number; c: number; g: number; w: string; a: number; hp: number }
  /** Shot fired: weapon, aim yaw/pitch. */
  | { t: 'f'; w: string; y: number; pi: number }
  /** Bullet hit on the receiver. */
  | { t: 'h'; dmg: number; z: HitZone; pen: number; w: string }
  /** The sender died. */
  | { t: 'd'; k: KillerRef; w: string; hs: number }
  /** Ability cast with the caster's pose. */
  | { t: 'a'; s: AbilitySlot; p: [number, number, number]; y: number; pi: number }
  /** Round flow (host → guest). score = [host, guest]; winner: 0 host, 1 guest, -1 draw. */
  | { t: 'ph'; ph: DuelPhase; r: number; sc: [number, number]; tl: number; win: number }
  | { t: 'rm' }
  | { t: 'pi'; ts: number }
  | { t: 'po'; ts: number }
  | { t: 'bye' };

const ZONES = new Set(['head', 'body', 'legs']);
const SLOTS = new Set(['ability1', 'ability2', 'signature', 'ultimate']);
const PHASES = new Set(['waiting', 'pre', 'live', 'end', 'matchEnd', 'disconnected']);
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const str = (x: unknown, max = 40): x is string => typeof x === 'string' && x.length <= max;
const vec = (x: unknown): x is [number, number, number] => Array.isArray(x) && x.length === 3 && x.every(num);

/** Returns the message if it is well-formed, else null (never trust the wire). */
export function parseMsg(raw: unknown): NetMsg | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  switch (m.t) {
    case 'hello': return num(m.v) && str(m.name, 64) && str(m.agent) ? m as NetMsg : null;
    case 's': return vec(m.p) && vec(m.v) && num(m.y) && num(m.pi) && num(m.c) && num(m.g) && str(m.w) && num(m.a) && num(m.hp) ? m as NetMsg : null;
    case 'f': return str(m.w) && num(m.y) && num(m.pi) ? m as NetMsg : null;
    case 'h': return num(m.dmg) && m.dmg >= 0 && m.dmg <= 500 && ZONES.has(m.z as string) && num(m.pen) && str(m.w) ? m as NetMsg : null;
    case 'd': return (m.k === 'you' || m.k === 'self' || m.k === 'world') && str(m.w) && num(m.hs) ? m as NetMsg : null;
    case 'a': return SLOTS.has(m.s as string) && vec(m.p) && num(m.y) && num(m.pi) ? m as NetMsg : null;
    case 'ph': return PHASES.has(m.ph as string) && num(m.r) && Array.isArray(m.sc) && m.sc.length === 2 && m.sc.every(num) && num(m.tl) && num(m.win) ? m as NetMsg : null;
    case 'pi': case 'po': return num(m.ts) ? m as NetMsg : null;
    case 'rm': case 'bye': return m as NetMsg;
    default: return null;
  }
}

/** Display names: printable, trimmed, at most 16 characters ('' if nothing is left). */
export function cleanName(s: string): string {
  return s.replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, 16);
}

/**
 * The name a player gets in a room. Signed-in players send their username;
 * guests send '' and are numbered Guest 1, Guest 2... (the lowest number not
 * in use). A name already in the room gets " 2", " 3"... added.
 */
export function rosterName(sent: string, taken: readonly string[]): string {
  const lower = new Set(taken.map(n => n.toLowerCase()));
  const name = cleanName(sent);
  if (!name || new RegExp(`^${GUEST_PREFIX}\\b`, 'i').test(name)) {
    let k = 1;
    while (lower.has(`${GUEST_PREFIX} ${k}`.toLowerCase())) k++;
    return `${GUEST_PREFIX} ${k}`;
  }
  let n = name, k = 2;
  while (lower.has(n.toLowerCase())) n = `${name.slice(0, 13)} ${k++}`;
  return n;
}
