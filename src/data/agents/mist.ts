import type { AgentDef } from '../../abilities/types';
import { ability } from './helpers';

const C = '#8fa3b8';
/** Mist — Controller. Cuts sightlines with smoke. */
export const MIST: AgentDef = {
  id: 'mist', name: 'Mist', role: 'Controller', color: C,
  bio: 'Smoke controller. Blocks sightlines so the team can cross and take space.',
  abilities: [
    ability('ability1', 'smokeOrb', 'Smoke Orb', 'smokeOrb', 'Lob a smoke orb; where it lands it becomes a dense sphere of smoke that blocks vision.',
      { max: 2, free: 1, price: 100, color: '#b8c4d4', params: { speed: 15, lob: 3, maxFlight: 2.2, radius: 4.5, duration: 14, grow: 0.6 } }),
    ability('ability2', 'smokeWall', 'Smoke Wall', 'smokeWall', 'Raise a line of smoke from you along your aim, cutting a long sightline.',
      { max: 1, free: 0, price: 300, color: '#b8c4d4', params: { length: 16, puffs: 6, radius: 2.2, duration: 10, grow: 0.5, stagger: 0.08 } }),
    ability('signature', 'toxicZone', 'Toxic Zone', 'toxicZone', 'Throw a canister that releases a toxic cloud: it damages and nearsights enemies inside.',
      { max: 1, recharge: 40, color: '#7bd389', params: { speed: 14, lob: 3, maxFlight: 2.5, radius: 4, duration: 8, dps: 12, nearsight: 1 } }),
    ability('ultimate', 'blackout', 'Blackout', 'blackout', 'Nearsight every enemy on the map for a few seconds.',
      { ult: 7, color: '#3a4a5c', params: { delay: 1, nearsight: 6 } }),
  ],
};
