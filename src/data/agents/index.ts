/** All agents. Order = agent select screen order (duelists, initiators, controller, sentinel). */
import type { AgentDef } from '../../abilities/types';
import { PHANTOM } from './phantom';
import { VORTEX } from './vortex';
import { ECHO } from './echo';
import { RIFT } from './rift';
import { MIST } from './mist';
import { AEGIS } from './aegis';

export const AGENTS: readonly AgentDef[] = [PHANTOM, VORTEX, ECHO, RIFT, MIST, AEGIS];

export function agentById(id: string): AgentDef | undefined { return AGENTS.find(a => a.id === id); }
