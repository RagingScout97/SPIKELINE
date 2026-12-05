import type { AgentDef } from '../../abilities/types';
import { ability } from './helpers';

const C = '#a07bff';
/** Vortex — Duelist. Gravity bender: displaces enemies and blinks into position. */
export const VORTEX: AgentDef = {
  id: 'vortex', name: 'Vortex', role: 'Duelist', color: C,
  bio: 'Gravity bender. Knocks enemies off angles, drags them out of cover and blinks across gaps.',
  abilities: [
    ability('ability1', 'shockwave', 'Shockwave', 'shockwave', 'Release a short-range blast in front of you that knocks enemies back and concusses them.',
      { max: 1, free: 0, price: 200, color: C, params: { range: 9, coneDeg: 70, knockback: 12, pushTime: 0.3, hop: 3, concuss: 2.5, damage: 15 } }),
    ability('ability2', 'gravityPull', 'Gravity Pull', 'gravityPull', 'Throw a gravity orb that drags nearby enemies toward its centre and slows them.',
      { max: 1, free: 0, price: 250, color: C, params: { speed: 15, lob: 3, fuse: 1.2, radius: 7, pull: 7, duration: 1.5, slow: 0.4 } }),
    ability('signature', 'phaseStep', 'Phase Step', 'phaseStep', 'Blink to the point you are aiming at (short range).',
      { max: 1, recharge: 30, color: '#d6c8ff', params: { range: 9, windup: 0.25 } }),
    ability('ultimate', 'cataclysm', 'Cataclysm', 'cataclysm', 'Collapse a gravity well at your aim point that drags enemies in, slows them and crushes them.',
      { ult: 8, color: '#6a3dff', params: { range: 40, radius: 9, duration: 4, pull: 5, dps: 30, tick: 0.5, slow: 0.5 } }),
  ],
};
