/** All agents (Stage 3b). Two per role. Order = agent select screen order. */
import type { AgentDef } from '../../abilities/types';
import { PHANTOM } from './phantom';
import { VORTEX } from './vortex';
import { ECHO } from './echo';
import { RIFT } from './rift';
import { MIST } from './mist';
import { TEMPEST } from './tempest';
import { AEGIS } from './aegis';
import { TRAPPER } from './trapper';

export const AGENTS: readonly AgentDef[] = [PHANTOM, VORTEX, ECHO, RIFT, MIST, TEMPEST, AEGIS, TRAPPER];

export function agentById(id: string): AgentDef | undefined { return AGENTS.find(a => a.id === id); }
