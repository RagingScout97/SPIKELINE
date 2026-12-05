import type { AgentDef } from '../../abilities/types';
import { ability } from './helpers';

const C = '#ff5a5f';
/** Phantom — Duelist. Blinds, repositions and takes the first fight. */
export const PHANTOM: AgentDef = {
  id: 'phantom', name: 'Phantom', role: 'Duelist', color: C,
  bio: 'Entry fragger. Pops a flash, dashes through the gap and wins the first duel.',
  abilities: [
    ability('ability1', 'flashBurst', 'Flash Burst', 'flashBurst', 'Throw a bouncing flash that bursts after a short fuse, blinding anyone looking at it.',
      { max: 2, free: 1, price: 200, color: '#fff4b0', params: { speed: 17, lob: 2, fuse: 0.6, range: 40, blindFull: 2.0, blindPartial: 0.6, fullAngleDeg: 65, partialAngleDeg: 110 } }),
    ability('ability2', 'dash', 'Dash', 'dash', 'Instantly dash a few metres in the direction you are moving.',
      { max: 2, free: 1, price: 150, color: C, params: { speed: 18, time: 0.2 } }),
    ability('signature', 'combatStim', 'Combat Stim', 'combatStim', 'Inject a stim: you and nearby allies move and fire faster for a few seconds.',
      { color: '#ffb347', params: { radius: 6, duration: 6, haste: 0.15, fireRate: 0.15 } }),
    ability('ultimate', 'overdrive', 'Overdrive', 'overdrive', 'Go into overdrive: faster movement, faster fire rate and damage reduction; kills restore health.',
      { ult: 7, color: '#ff2f5f', params: { duration: 10, haste: 0.2, fireRate: 0.25, dmgReduce: 0.25, healOnKill: 50 } }),
  ],
};
