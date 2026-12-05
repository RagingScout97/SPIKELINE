import type { AgentDef } from '../../abilities/types';
import { ability } from './helpers';

const C = '#ffd166';
/** Aegis — Sentinel. Protects the team: walls, heals, warnings. */
export const AEGIS: AgentDef = {
  id: 'aegis', name: 'Aegis', role: 'Sentinel', color: C,
  bio: 'Guardian sentinel. Walls off pushes, heals the team and warns of flanks.',
  abilities: [
    ability('ability1', 'barrierWall', 'Barrier Wall', 'barrierWall', 'Raise a solid barrier in front of you that blocks movement and bullets until destroyed.',
      { max: 1, free: 0, price: 300, color: C, params: { distance: 3, width: 5, height: 2.6, thickness: 0.5, hp: 800, duration: 25 } }),
    ability('ability2', 'healingPulse', 'Healing Pulse', 'healingPulse', 'Emit a pulse that heals you and nearby allies over a few seconds.',
      { max: 1, free: 0, price: 200, color: '#5dff9d', params: { radius: 7, total: 60, duration: 4 } }),
    ability('signature', 'defensiveSensor', 'Defensive Sensor', 'defensiveSensor', 'Place a sensor that reveals enemies who come near it.',
      { max: 1, recharge: 0, color: C, params: { range: 4, radius: 10, reveal: 3, hp: 40, cooldown: 2 } }),
    ability('ultimate', 'fortress', 'Fortress', 'fortress', 'Project a dome: allies inside take reduced damage and enemies inside are slowed.',
      { ult: 7, color: '#ffe08a', params: { radius: 8, duration: 8, dmgReduce: 0.4, slow: 0.3 } }),
  ],
};
