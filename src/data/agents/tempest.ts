import type { AgentDef } from '../../abilities/types';
import { ability } from './helpers';

const C = '#4cc9f0';
/** Tempest — Controller. Elemental zones: fire, ice and storms. */
export const TEMPEST: AgentDef = {
  id: 'tempest', name: 'Tempest', role: 'Controller', color: C,
  bio: 'Elemental controller. Denies ground with fire, ice and storm.',
  abilities: [
    ability('ability1', 'flameZone', 'Flame Zone', 'flameZone', 'Throw a fire flask; the area burns, damaging anyone standing in it.',
      { max: 1, free: 0, price: 250, color: '#ff7b00', params: { speed: 15, lob: 3, maxFlight: 2.5, radius: 3.5, duration: 6, dps: 40 } }),
    ability('ability2', 'iceWall', 'Ice Wall', 'iceWall', 'Raise a destructible wall of ice across your aim point.',
      { max: 1, free: 0, price: 300, color: '#bdefff', params: { range: 20, width: 7, height: 3.2, thickness: 0.6, hp: 600, duration: 20 } }),
    ability('signature', 'slowField', 'Slow Field', 'slowField', 'Throw a frost orb that creates a field slowing everyone inside.',
      { max: 1, recharge: 35, color: '#9be7ff', params: { speed: 15, lob: 3, maxFlight: 2.5, radius: 5, duration: 6, slow: 0.5 } }),
    ability('ultimate', 'stormField', 'Storm Field', 'stormField', 'Call a storm at your aim point: everyone inside is slowed, nearsighted and takes damage.',
      { ult: 8, color: '#4361ee', params: { range: 45, radius: 10, duration: 8, dps: 15, slow: 0.35, nearsight: 1 } }),
  ],
};
