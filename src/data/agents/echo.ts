import type { AgentDef } from '../../abilities/types';
import { ability } from './helpers';

const C = '#3dd6c6';
/** Echo — Initiator. Information gatherer: scans, drones and tags. */
export const ECHO: AgentDef = {
  id: 'echo', name: 'Echo', role: 'Initiator', color: C,
  bio: 'Recon specialist. Finds enemies before the team commits and keeps them tracked.',
  abilities: [
    ability('ability1', 'reconDrone', 'Recon Drone', 'reconDrone', 'Launch a drone that glides forward along your aim and reveals enemies it sees.',
      { max: 1, free: 0, price: 300, color: C, params: { speed: 7, life: 5, scanRange: 14, reveal: 2, hp: 60, scanInterval: 0.25 } }),
    ability('ability2', 'reconScanner', 'Scanner Pulse', 'reconScanner', 'Fire a recon bolt that sticks where it lands and pulses twice, revealing enemies in its line of sight.',
      { max: 2, free: 1, price: 200, color: '#7ff6ff', params: { speed: 42, gravity: 6, radius: 20, pulses: 2, interval: 1.2, reveal: 2.5, hp: 40 } }),
    ability('signature', 'trackingDart', 'Tracking Dart', 'trackingDart', 'Fire a dart; the first enemy it hits is revealed to your team for a while.',
      { max: 1, recharge: 35, color: '#b6fff6', params: { speed: 60, range: 50, reveal: 6 } }),
    ability('ultimate', 'surveillanceGrid', 'Surveillance Grid', 'surveillanceGrid', 'Reveal every enemy on the map in three pulses.',
      { ult: 7, color: '#00f0ff', params: { pulses: 3, interval: 2, reveal: 1.5 } }),
  ],
};
