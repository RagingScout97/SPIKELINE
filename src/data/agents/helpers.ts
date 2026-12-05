import type { AbilityDef, AbilitySlot } from '../../abilities/types';

/** Compact AbilityDef builder for the agent data files. */
export function ability(slot: AbilitySlot, id: string, name: string, kind: string, description: string,
  o: { max?: number; free?: number; price?: number; recharge?: number; ult?: number; color: string; params: Record<string, number> }): AbilityDef {
  const isUlt = slot === 'ultimate';
  return {
    id, name, slot, kind, description,
    maxCharges: isUlt ? 1 : o.max ?? 1,
    freeCharges: isUlt ? 0 : o.free ?? (slot === 'signature' ? 1 : 0),
    price: isUlt || slot === 'signature' ? 0 : o.price ?? 200,
    recharge: o.recharge ?? 0,
    ultPoints: isUlt ? o.ult ?? 7 : undefined,
    params: o.params,
    color: o.color,
  };
}
