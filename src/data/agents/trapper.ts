import type { AgentDef } from '../../abilities/types';
import { ability } from './helpers';

const C = '#c0ff3d';
/** Trapper — Sentinel. Locks down flanks and sites with traps. */
export const TRAPPER: AgentDef = {
  id: 'trapper', name: 'Trapper', role: 'Sentinel', color: C,
  bio: 'Trap-setting sentinel. Wires flanks, mines chokes and watches sites with cameras.',
  abilities: [
    ability('ability1', 'tripwire', 'Tripwire', 'tripwire', 'Stretch a hidden wire across a gap; enemies who cross it are slowed and revealed.',
      { max: 1, free: 0, price: 200, color: C, params: { range: 12, maxLength: 12, slow: 0.6, duration: 2.5, reveal: 3, hp: 30 } }),
    ability('ability2', 'proximityMine', 'Proximity Mine', 'proximityMine', 'Throw a mine that arms on the floor and explodes when an enemy comes close.',
      { max: 2, free: 0, price: 200, color: '#e0ff70', params: { speed: 12, lob: 2, armTime: 1.5, triggerRadius: 2.5, radius: 4, damage: 80, hp: 30 } }),
    ability('signature', 'reconCamera', 'Recon Camera', 'reconCamera', 'Mount a camera on a wall; it reveals enemies it can see every few seconds.',
      { max: 1, recharge: 0, color: C, params: { range: 6, viewRange: 30, interval: 3, reveal: 1.5, hp: 50 } }),
    ability('ultimate', 'lockdownTrap', 'Lockdown Trap', 'lockdownTrap', 'Deploy a device that, after a wind-up, heavily slows every enemy inside a large area.',
      { ult: 8, color: '#a0ff00', params: { range: 8, radius: 14, windup: 3, duration: 6, slow: 0.7, hp: 150 } }),
  ],
};
