/**
 * The spike (bomb) objective. Pure logic — no three.js; SpikeView renders it.
 *
 * States: carried → (planting) → planted → (defusing) → defused | detonated,
 * plus dropped (carrier died) and picked up again by any living attacker.
 * Plant: carrier inside a site, grounded, nearly still, holding interact for plantTime.
 * Defuse: living defender within range of the planted spike, nearly still, holding
 * interact for defuseTime; past the checkpoint (50 %) progress is kept on interrupt.
 */
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';
import type { Combatant } from '../entities/Combatant';
import type { MapSiteDef } from '../map/MapTypes';
import { RULES, type Rules } from '../data/rules';
import type { V3 } from '../utils/math';
import { horizontalSpeed } from '../player/Movement';

export type SpikePhase = 'none' | 'carried' | 'dropped' | 'planted' | 'defused' | 'detonated';

/** Read-only view of the spike for HUD and bots. */
export interface SpikeInfo {
  phase: SpikePhase;
  carrierId: number;
  /** World position (carrier position while carried). */
  pos: V3;
  /** Site the spike is planted at (or null). */
  site: 'A' | 'B' | null;
  /** 0..1 while someone is planting, else 0. */
  plantProgress: number;
  plantingId: number;
  /** 0..1 defuse progress (kept past the checkpoint). */
  defuseProgress: number;
  defusingId: number;
  /** Seconds until detonation while planted. */
  timer: number;
}

export class SpikeSystem implements SpikeInfo {
  phase: SpikePhase = 'none';
  carrierId = -1;
  pos: V3 = { x: 0, y: 0, z: 0 };
  site: 'A' | 'B' | null = null;
  plantProgress = 0;
  plantingId = -1;
  defuseProgress = 0;
  defusingId = -1;
  timer = 0;

  constructor(private sites: readonly MapSiteDef[], private bus: EventBus<GameEvents>, private rules: Rules = RULES) {}

  /** Round start: hand the spike to a carrier (an attacker). */
  reset(carrier: Combatant | null): void {
    this.phase = carrier ? 'carried' : 'none';
    this.carrierId = carrier?.id ?? -1;
    if (carrier) this.copyPos(carrier.pos);
    this.site = null;
    this.plantProgress = 0; this.plantingId = -1;
    this.defuseProgress = 0; this.defusingId = -1;
    this.timer = 0;
  }

  /** Which site footprint contains `p` (or null). */
  siteAt(p: V3): MapSiteDef | null {
    for (const s of this.sites) {
      if (p.x >= s.min[0] && p.x <= s.max[0] && p.z >= s.min[1] && p.z <= s.max[1] && Math.abs(p.y - s.y) < 1.5) return s;
    }
    return null;
  }

  /** True when `c` could start/continue planting right now (ignoring the key). */
  canPlant(c: Combatant): boolean {
    return this.phase === 'carried' && c.id === this.carrierId && c.alive && c.mover.body.grounded &&
      this.siteAt(c.pos) !== null && horizontalSpeed(c.mover) <= this.rules.interactMoveTolerance;
  }

  /** True when `c` could start/continue defusing right now (ignoring the key). */
  canDefuse(c: Combatant): boolean {
    if (this.phase !== 'planted' || !c.alive || c.team !== 'defenders') return false;
    const d = Math.hypot(c.pos.x - this.pos.x, c.pos.z - this.pos.z);
    return d <= this.rules.spikeInteractRange && Math.abs(c.pos.y - this.pos.y) < 1.5 &&
      horizontalSpeed(c.mover) <= this.rules.interactMoveTolerance;
  }

  /**
   * Advances the spike. `live` is false during buy phase / round end (no planting).
   * Returns nothing; outcomes are emitted on the bus and visible via `phase`.
   */
  update(dt: number, combatants: readonly Combatant[], live: boolean): void {
    if (this.phase === 'carried') {
      const carrier = combatants.find(c => c.id === this.carrierId);
      if (!carrier || !carrier.alive) {
        // Drop where the carrier fell.
        this.phase = 'dropped';
        this.plantProgress = 0; this.plantingId = -1;
        this.bus.emit('spike', { kind: 'dropped', id: this.carrierId, pos: { ...this.pos } });
        this.carrierId = -1;
        return;
      }
      this.copyPos(carrier.pos);
      if (live && carrier.interact && this.canPlant(carrier)) {
        if (this.plantingId !== carrier.id) { this.plantingId = carrier.id; this.bus.emit('spike', { kind: 'plantStart', id: carrier.id, pos: { ...this.pos } }); }
        this.plantProgress += dt / this.rules.plantTime;
        if (this.plantProgress >= 1) {
          this.phase = 'planted';
          this.site = this.siteAt(carrier.pos)!.id;
          this.timer = this.rules.spikeTimer;
          this.plantProgress = 0; this.plantingId = -1;
          this.carrierId = -1;
          this.bus.emit('spike', { kind: 'planted', id: carrier.id, pos: { ...this.pos }, site: this.site });
        }
      } else if (this.plantingId !== -1) {
        this.bus.emit('spike', { kind: 'plantCancel', id: this.plantingId, pos: { ...this.pos } });
        this.plantProgress = 0; this.plantingId = -1;
      }
    } else if (this.phase === 'dropped') {
      for (const c of combatants) {
        if (!c.alive || c.team !== 'attackers') continue;
        if (Math.hypot(c.pos.x - this.pos.x, c.pos.z - this.pos.z) <= this.rules.spikeInteractRange && Math.abs(c.pos.y - this.pos.y) < 1.8) {
          this.phase = 'carried'; this.carrierId = c.id;
          this.bus.emit('spike', { kind: 'pickedUp', id: c.id, pos: { ...this.pos } });
          break;
        }
      }
    } else if (this.phase === 'planted') {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.timer = 0;
        this.phase = 'detonated';
        this.bus.emit('spike', { kind: 'detonated', id: -1, pos: { ...this.pos }, site: this.site ?? undefined });
        return;
      }
      // Only one defuser at a time; the current one keeps priority.
      let defuser: Combatant | null = null;
      const current = combatants.find(c => c.id === this.defusingId);
      if (current && current.interact && this.canDefuse(current)) defuser = current;
      else for (const c of combatants) if (c.interact && this.canDefuse(c)) { defuser = c; break; }
      if (defuser) {
        if (this.defusingId !== defuser.id) { this.defusingId = defuser.id; this.bus.emit('spike', { kind: 'defuseStart', id: defuser.id, pos: { ...this.pos } }); }
        this.defuseProgress += dt / this.rules.defuseTime;
        if (this.defuseProgress >= 1) {
          this.defuseProgress = 1;
          this.phase = 'defused';
          this.bus.emit('spike', { kind: 'defused', id: defuser.id, pos: { ...this.pos }, site: this.site ?? undefined });
          this.defusingId = -1;
        }
      } else if (this.defusingId !== -1) {
        this.bus.emit('spike', { kind: 'defuseCancel', id: this.defusingId, pos: { ...this.pos } });
        this.defusingId = -1;
        this.defuseProgress = this.defuseProgress >= this.rules.defuseCheckpoint ? this.rules.defuseCheckpoint : 0;
      }
    }
  }

  private copyPos(p: V3): void { this.pos.x = p.x; this.pos.y = p.y; this.pos.z = p.z; }
}
