import type { AgentDef } from '../../abilities/types';
import { ability } from './helpers';

const C = '#ff5a5f';
/** Phantom — Duelist. Blinds, repositions and takes the first fight. */
export const PHANTOM: AgentDef = {
  id: 'phantom', name: 'Phantom', role: 'Duelist', color: C,
  bio: 'Entry fragger. Pops a flash, grapples to an off-angle and wins the first duel.',
  abilities: [
    ability('ability1', 'flashBurst', 'Flash Burst', 'flashBurst', 'Throw a glowing flash that bursts after a short fuse, blinding anyone looking at it when it pops. It flares and whines just before: look away to dodge it.',
      { max: 2, free: 1, price: 200, color: '#fff4b0', params: { speed: 17, lob: 2, fuse: 0.75, windup: 0.3, range: 40, blindFull: 2.0, blindPartial: 0.6, fullAngleDeg: 65, partialAngleDeg: 110 } }),
    ability('ability2', 'dash', 'Dash', 'dash', 'Instantly dash a few metres in the direction you are moving.',
      { max: 2, free: 1, price: 150, color: C, params: { speed: 18, time: 0.2 } }),
    ability('signature', 'grappleHook', 'Grapple Hook', 'grappleHook', 'Fire a hook at any surface in range and reel yourself to it, hopping over the lip at the end.',
      { max: 2, recharge: 12, color: '#ffb347', params: { range: 28, pull: 21, maxTime: 1.2, hop: 6.5 } }),
    ability('ultimate', 'overdrive', 'Overdrive', 'overdrive', 'Go into overdrive: faster movement, faster fire rate and damage reduction; kills restore health.',
      { ult: 7, color: '#ff2f5f', params: { duration: 10, haste: 0.2, fireRate: 0.25, dmgReduce: 0.25, healOnKill: 50 } }),
  ],
};
