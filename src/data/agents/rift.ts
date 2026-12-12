import type { AgentDef } from '../../abilities/types';
import { ability } from './helpers';

const C = '#ff9f1c';
/** Rift — Initiator. Breaks sites open with blasts through walls. */
export const RIFT: AgentDef = {
  id: 'rift', name: 'Rift', role: 'Initiator', color: C,
  bio: 'Demolitions initiator. Fires shock blasts through walls to dislodge defenders.',
  abilities: [
    ability('ability1', 'breachWave', 'Breach Wave', 'breachWave', 'Send a wave through walls in a line; enemies it passes are blinded.',
      { max: 1, free: 0, price: 250, color: C, params: { length: 22, width: 4, delay: 0.6, blind: 1.8 } }),
    ability('ability2', 'seeker', 'Seeker', 'seeker', 'Release a seeker that hunts the nearest enemy and nearsights them on contact.',
      { max: 1, free: 0, price: 250, color: '#ffd166', params: { speed: 9, life: 6, seekRange: 25, turnRate: 4, nearsight: 3, hp: 40 } }),
    ability('signature', 'launchPad', 'Launch Pad', 'launchPad', 'Drop a launch pad where you aim: anyone who steps on it is thrown high and forward. Opens new angles for the whole team.',
      { max: 1, recharge: 30, color: '#ffb347', params: { range: 8, radius: 1.1, duration: 25, up: 11.5, push: 7 } }),
    ability('ultimate', 'earthbreaker', 'Earthbreaker', 'earthbreaker', 'Smash the ground: a huge wave rolls forward through walls, concussing and knocking up everyone in it.',
      { ult: 8, color: '#ff6a00', params: { length: 30, width: 12, delay: 1.2, concuss: 4, knockUp: 6 } }),
  ],
};
