/**
 * Ability behaviour registry. Each file in abilities/kinds/ registers its
 * behaviours at import time; abilities/kinds/index.ts imports them all.
 *
 * @example
 *   registerKind('smokeOrb', { activate(sys, user, def) { ...; return true; } });
 */
import type { AbilityKind } from './types';

const KINDS = new Map<string, AbilityKind>();

export function registerKind(id: string, kind: AbilityKind): void {
  if (KINDS.has(id)) throw new Error(`ability kind "${id}" registered twice`);
  KINDS.set(id, kind);
}

export function getKind(id: string): AbilityKind | undefined { return KINDS.get(id); }

/** Registered kind ids (tests use this to check every AbilityDef has a behaviour). */
export function kindIds(): string[] { return [...KINDS.keys()]; }
