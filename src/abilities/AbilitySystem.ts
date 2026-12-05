/**
 * Runs agents' abilities (Stage 3b): per-combatant charges, signature
 * recharge, ultimate points and ult orbs, activation, ability entities
 * (projectiles, smokes, walls, traps…), status-effect timers, vision blocking.
 * Pure logic: AbilityView renders `entities`, the HUD reads `stateOf`.
 *
 * Frame order (MatchController): preMove → movement (player + bots) → update.
 *
 * Rules:
 *  - Abilities can be used only while `enabled` (live round / planted / round end).
 *  - Ability 1 & 2: charges, bought in the buy phase at `price`; unused charges carry over.
 *  - Signature: `freeCharges` refilled every round; recharges every `recharge` s if set.
 *  - Ultimate: costs `ultPoints`. Points: kill +1, death +1, plant +1, defuse +1, ult orb +1.
 */
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';
import type { Combatant } from '../entities/Combatant';
import { CollisionWorld, MASK, type Box } from '../physics/CollisionWorld';
import type { ShootingSystem } from '../weapons/ShootingSystem';
import type { Rng } from '../utils/rng';
import type { V3 } from '../utils/math';
import type { Economy } from '../gameplay/Economy';
import { AGENTS, agentById } from '../data/agents';
import { ABILITY_TUNING } from '../data/abilities';
import { getKind } from './registry';
import type { AbilityDef, AbilityEntity, AbilityPhase, AbilitySlot, AgentDef, BotSituation, ShapeDesc } from './types';
import { ABILITY_SLOTS } from './types';
import './kinds';

const SLOT_INDEX: Record<AbilitySlot, number> = { ability1: 0, ability2: 1, signature: 2, ultimate: 3 };

export interface AbilityState {
  agent: AgentDef;
  charges: [number, number, number, number];
  /** Signature recharge countdown (s); 0 = not recharging. */
  recharge: number;
  ult: number;
  /** Charges bought this round per slot (refundable). */
  bought: [number, number, number, number];
}

export type UseResult = 'ok' | 'disabled' | 'dead' | 'empty' | 'ult' | 'refused';

const tmpA: V3 = { x: 0, y: 0, z: 0 };
const tmpD: V3 = { x: 0, y: 0, z: 0 };

export class AbilitySystem {
  readonly entities: AbilityEntity[] = [];
  /** True while abilities may be cast (set by MatchController from the round phase). */
  enabled = false;
  private states = new Map<number, AbilityState>();
  private nextUid = 1;
  private unsub: (() => void)[] = [];

  constructor(readonly world: CollisionWorld, readonly bus: EventBus<GameEvents>, readonly rng: Rng,
    readonly shooting: ShootingSystem, readonly combatants: () => readonly Combatant[], private orbSpots: readonly V3[] = []) {
    this.unsub.push(bus.on('kill', e => {
      const k = this.byId(e.killerId), v = this.byId(e.victimId);
      if (k && v && k !== v && k.squad !== v.squad) this.addUlt(k, ABILITY_TUNING.ultPerKill);
      if (v) { this.addUlt(v, ABILITY_TUNING.ultPerDeath); v.status.clear(); }
    }));
    this.unsub.push(bus.on('spike', e => {
      if (e.kind === 'planted' || e.kind === 'defused') { const c = this.byId(e.id); if (c) this.addUlt(c, ABILITY_TUNING.ultPerObjective); }
    }));
    this.unsub.push(bus.on('impact', e => {
      const ent = e.owner as AbilityEntity | undefined;
      if (!ent || typeof ent !== 'object' || !('uid' in ent) || ent.dead || ent.hp <= 0) return;
      this.damageEntity(ent, e.damage ?? 0, e.shooterId ?? -1);
    }));
  }

  // ------------------------------------------------------------ agents & charges
  /** Assigns an agent; charges start at each ability's free count. */
  setAgent(c: Combatant, agentId: string): void {
    const agent = agentById(agentId) ?? AGENTS[0];
    c.agentId = agent.id;
    const free = agent.abilities.map(a => a.freeCharges) as [number, number, number, number];
    this.states.set(c.id, { agent, charges: free, recharge: 0, ult: 0, bought: [0, 0, 0, 0] });
  }

  stateOf(c: Combatant): AbilityState | undefined { return this.states.get(c.id); }
  defOf(c: Combatant, slot: AbilitySlot): AbilityDef | undefined { return this.states.get(c.id)?.agent.abilities[SLOT_INDEX[slot]]; }

  /** New half: free charges only, ult points kept (they carry over like credits do not). */
  resetHalf(): void {
    for (const st of this.states.values()) {
      st.agent.abilities.forEach((a, i) => { st.charges[i] = a.freeCharges; });
    }
  }

  /** New round: clear entities & statuses, refill signatures, reset refund records, place ult orbs. */
  beginRound(): void {
    for (const e of this.entities) this.dropEntity(e);
    this.entities.length = 0;
    for (const c of this.combatants()) c.status.clear();
    for (const st of this.states.values()) {
      st.bought.fill(0);
      const sig = st.agent.abilities[2];
      st.charges[2] = Math.max(st.charges[2], sig.freeCharges);
      st.recharge = 0;
    }
    for (const p of this.orbSpots) {
      this.spawn(null, 'ultOrb', 'ultOrb', p, { radius: ABILITY_TUNING.orbPickupRadius, life: Infinity,
        shape: { type: 'orb', color: '#c78bff', opacity: 0.95, size: { x: 0.45, y: 0.45, z: 0.45 }, glow: true, pulse: 2 } });
    }
  }

  addUlt(c: Combatant, n: number): void {
    const st = this.states.get(c.id);
    if (!st) return;
    const cost = st.agent.abilities[3].ultPoints ?? 7;
    const was = st.ult;
    st.ult = Math.min(cost, st.ult + n);
    if (was < cost && st.ult >= cost) this.emit(c.id, st.agent.abilities[3].id, 'ultReady');
  }

  /** Whether `c` could use `slot` right now. */
  check(c: Combatant, slot: AbilitySlot): UseResult {
    const st = this.states.get(c.id);
    if (!st) return 'empty';
    if (!this.enabled) return 'disabled';
    if (!c.alive) return 'dead';
    const i = SLOT_INDEX[slot];
    if (slot === 'ultimate') return st.ult >= (st.agent.abilities[3].ultPoints ?? 7) ? 'ok' : 'ult';
    return st.charges[i] > 0 ? 'ok' : 'empty';
  }

  /** Uses an ability: runs its behaviour and spends a charge / the ult on success. */
  activate(c: Combatant, slot: AbilitySlot): UseResult {
    const r = this.check(c, slot);
    const st = this.states.get(c.id);
    if (r !== 'ok' || !st) return r;
    const i = SLOT_INDEX[slot];
    const def = st.agent.abilities[i];
    const kind = getKind(def.kind);
    if (!kind || !kind.activate(this, c, def)) { this.emit(c.id, def.id, 'deny'); return 'refused'; }
    if (slot === 'ultimate') st.ult = 0;
    else {
      st.charges[i]--;
      if (slot === 'signature' && def.recharge > 0 && st.recharge <= 0) st.recharge = def.recharge;
    }
    this.emit(c.id, def.id, 'cast', c.pos);
    return 'ok';
  }

  /** Buys one charge of a purchasable ability (buy phase). */
  buyCharge(c: Combatant, slot: AbilitySlot, eco: Economy): boolean {
    const st = this.states.get(c.id), i = SLOT_INDEX[slot];
    if (!st || !eco.open || !c.alive) return false;
    const def = st.agent.abilities[i];
    if (def.price <= 0 || st.charges[i] >= def.maxCharges || eco.get(c.id) < def.price) return false;
    eco.add(c.id, -def.price);
    st.charges[i]++; st.bought[i]++;
    return true;
  }

  /** Refunds a charge bought this round. */
  sellCharge(c: Combatant, slot: AbilitySlot, eco: Economy): boolean {
    const st = this.states.get(c.id), i = SLOT_INDEX[slot];
    if (!st || !eco.open || st.bought[i] <= 0 || st.charges[i] <= 0) return false;
    const def = st.agent.abilities[i];
    eco.add(c.id, def.price);
    st.charges[i]--; st.bought[i]--;
    return true;
  }

  // ------------------------------------------------------------ frame
  /** Applies velocity overrides (dash, pulls, knockback) before movement runs. */
  preMove(): void {
    for (const c of this.combatants()) {
      const s = c.status;
      if (!c.alive || s.move <= 0) continue;
      const v = c.mover.body.vel;
      v.x = s.moveVel.x; v.z = s.moveVel.z;
      if (s.moveVyPending) { v.y = s.moveVel.y; c.mover.body.grounded = false; s.moveVyPending = false; }
    }
  }

  update(dt: number): void {
    for (const c of this.combatants()) {
      c.status.update(dt);
      c.health.damageTakenMult = c.status.damageMult();
      const rm = c.status.rateMult();
      for (const k of ['primary', 'secondary', 'melee'] as const) { const w = c.loadout[k]; if (w) w.rateMult = rm; }
      const st = this.states.get(c.id);
      if (st && st.recharge > 0) {
        st.recharge -= dt;
        if (st.recharge <= 0) {
          const sig = st.agent.abilities[2];
          st.charges[2] = Math.min(sig.maxCharges, st.charges[2] + 1);
          st.recharge = st.charges[2] < sig.maxCharges ? sig.recharge : 0;
        }
      }
    }
    for (let i = 0; i < this.entities.length; i++) {
      const e = this.entities[i];
      if (e.dead) continue;
      e.age += dt;
      if (e.kind === 'ultOrb') this.updateOrb(e);
      else getKind(e.kind)?.update?.(this, e, dt);
      if (e.age >= e.life && !e.dead) { e.dead = true; this.emit(e.ownerId, e.abilityId, 'expire', e.pos); }
    }
    let w = 0;
    for (let i = 0; i < this.entities.length; i++) {
      const e = this.entities[i];
      if (e.dead) this.dropEntity(e); else this.entities[w++] = e;
    }
    this.entities.length = w;
  }

  private updateOrb(e: AbilityEntity): void {
    for (const c of this.combatants()) {
      if (!c.alive) continue;
      const dx = c.pos.x - e.pos.x, dz = c.pos.z - e.pos.z;
      if (dx * dx + dz * dz <= e.radius * e.radius && Math.abs(c.pos.y - e.pos.y) < 2) {
        this.addUlt(c, ABILITY_TUNING.ultPerOrb);
        this.emit(c.id, 'ultOrb', 'orb', e.pos);
        e.dead = true;
        return;
      }
    }
  }

  // ------------------------------------------------------------ vision
  /** True if a sight-blocking entity (smoke) crosses the segment a→b. */
  blocksSight(a: V3, b: V3): boolean {
    for (const e of this.entities) {
      if (!e.blocksSight || e.dead) continue;
      if (segmentSphere(a, b, e.pos, e.radius)) return true;
    }
    return false;
  }

  /** World + smoke line of sight (what bots and abilities use for "can see"). */
  canSee(a: V3, b: V3): boolean {
    return this.world.lineClear(a, b, MASK.VISION) && !this.blocksSight(a, b);
  }

  // ------------------------------------------------------------ helpers for kinds
  byId(id: number): Combatant | undefined {
    for (const c of this.combatants()) if (c.id === id) return c;
    return undefined;
  }

  /** Creates an entity (owner null = neutral, e.g. ult orbs). */
  spawn(owner: Combatant | null, kind: string, abilityId: string, pos: V3,
    opts: { vel?: V3; radius?: number; life?: number; state?: string; shape?: ShapeDesc | null; blocksSight?: boolean; hp?: number; data?: Record<string, number> } = {}): AbilityEntity {
    const e: AbilityEntity = {
      uid: this.nextUid++, kind, abilityId, ownerId: owner?.id ?? -1, squad: owner?.squad ?? 0,
      pos: { x: pos.x, y: pos.y, z: pos.z }, vel: { x: opts.vel?.x ?? 0, y: opts.vel?.y ?? 0, z: opts.vel?.z ?? 0 },
      radius: opts.radius ?? 0.2, age: 0, life: opts.life ?? 10, state: opts.state ?? '', data: { ...(opts.data ?? {}) },
      blocksSight: opts.blocksSight ?? false, hp: opts.hp ?? 0, shape: opts.shape ?? null, colliders: [], dead: false,
    };
    this.entities.push(e);
    return e;
  }

  /** Eye position and look direction of `c` into the given vectors. */
  aim(c: Combatant, origin: V3, dir: V3): void {
    c.eye(origin);
    c.forward(dir);
  }

  /** Point where `c`'s crosshair meets the world (or max range). */
  aimPoint(c: Combatant, maxDist: number, out: V3): V3 {
    this.aim(c, tmpA, tmpD);
    const hit = this.world.raycast(tmpA, tmpD, maxDist, MASK.BULLET);
    const d = hit ? Math.max(0, hit.distance - 0.1) : maxDist;
    out.x = tmpA.x + tmpD.x * d; out.y = tmpA.y + tmpD.y * d; out.z = tmpA.z + tmpD.z * d;
    return out;
  }

  /** Launches a projectile entity from `c`'s eye along its view at `speed` (+ upward lob). */
  throwFrom(c: Combatant, def: AbilityDef, kind: string, speed: number, lob: number, opts: Parameters<AbilitySystem['spawn']>[4] = {}): AbilityEntity {
    this.aim(c, tmpA, tmpD);
    const start = { x: tmpA.x + tmpD.x * 0.4, y: tmpA.y - 0.1 + tmpD.y * 0.4, z: tmpA.z + tmpD.z * 0.4 };
    return this.spawn(c, kind, def.id, start, { ...opts, vel: { x: tmpD.x * speed, y: tmpD.y * speed + lob, z: tmpD.z * speed } });
  }

  /**
   * Moves a projectile with gravity, bouncing off world geometry.
   * Returns 'fly', 'bounce' (hit something this step) or 'rest' (stopped on the ground).
   */
  stepProjectile(e: AbilityEntity, dt: number, gravity: number, bounciness: number): 'fly' | 'bounce' | 'rest' {
    const v = e.vel;
    v.y -= gravity * dt;
    const len = Math.hypot(v.x, v.y, v.z) * dt;
    if (len < 1e-5) return 'rest';
    tmpD.x = v.x * dt / len; tmpD.y = v.y * dt / len; tmpD.z = v.z * dt / len;
    const hit = this.world.raycast(e.pos, tmpD, len + e.radius, MASK.MOVE | MASK.BULLET);
    if (!hit) { e.pos.x += v.x * dt; e.pos.y += v.y * dt; e.pos.z += v.z * dt; return 'fly'; }
    const d = Math.max(0, hit.distance - e.radius);
    e.pos.x += tmpD.x * d; e.pos.y += tmpD.y * d; e.pos.z += tmpD.z * d;
    const n = hit.normal, vn = v.x * n.x + v.y * n.y + v.z * n.z;
    v.x = (v.x - 2 * vn * n.x) * bounciness; v.y = (v.y - 2 * vn * n.y) * bounciness; v.z = (v.z - 2 * vn * n.z) * bounciness;
    if (n.y > 0.7 && Math.hypot(v.x, v.y, v.z) < 1.5) { v.x = v.y = v.z = 0; return 'rest'; }
    return 'bounce';
  }

  /** Floor height under `p` (within `maxDrop`), or p.y if none. */
  groundY(p: V3, maxDrop = 30): number {
    tmpD.x = 0; tmpD.y = -1; tmpD.z = 0;
    const hit = this.world.raycast(p, tmpD, maxDrop, MASK.MOVE);
    return hit ? p.y - hit.distance : p.y;
  }

  /** Enemies of `c` (other squad), alive. */
  isEnemy(a: Combatant, b: Combatant): boolean { return a.squad !== b.squad; }

  /** Angle (radians) between `viewer`'s look direction and the direction to `p`. */
  angleTo(viewer: Combatant, p: V3): number {
    viewer.eye(tmpA); viewer.forward(tmpD);
    const dx = p.x - tmpA.x, dy = p.y - tmpA.y, dz = p.z - tmpA.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    return Math.acos(Math.max(-1, Math.min(1, (dx * tmpD.x + dy * tmpD.y + dz * tmpD.z) / len)));
  }

  /** Ability damage (attributed to the owner, if alive or not). */
  damage(ownerId: number, victim: Combatant, amount: number, abilityId: string): void {
    if (!victim.alive) return;
    this.shooting.applyDamage(this.byId(ownerId) ?? null, victim, amount, 'body', 1, abilityId);
  }

  /** Adds a collider owned by `e` (removed with it). Bullets hitting it damage `e` if e.hp > 0. */
  addCollider(e: AbilityEntity, min: V3, max: V3, mask: number): Box {
    const b = this.world.addBox(min, max, mask, `ability:${e.kind}`, e);
    e.colliders.push(b);
    if (mask & MASK.MOVE) this.ejectBodies(b);
    return b;
  }

  /**
   * Pushes any living body overlapping a freshly placed solid collider out
   * through the box's thinnest horizontal side, so walls never trap players.
   */
  private ejectBodies(b: Box): void {
    for (const c of this.combatants()) {
      if (!c.alive) continue;
      const body = c.mover.body, p = body.pos, r = body.radius;
      if (p.x + r <= b.minX || p.x - r >= b.maxX || p.z + r <= b.minZ || p.z - r >= b.maxZ) continue;
      if (p.y + body.height <= b.minY || p.y >= b.maxY) continue;
      const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
      if (b.maxX - b.minX <= b.maxZ - b.minZ) p.x = p.x < cx ? b.minX - r - 0.01 : b.maxX + r + 0.01;
      else p.z = p.z < cz ? b.minZ - r - 0.01 : b.maxZ + r + 0.01;
    }
  }

  /** Applies damage to a destructible entity. */
  damageEntity(e: AbilityEntity, amount: number, attackerId: number): void {
    const k = getKind(e.kind);
    if (k?.onDamage) { k.onDamage(this, e, amount, attackerId); return; }
    if (e.hp <= 0) return;
    e.hp -= amount;
    if (e.hp <= 0) { e.dead = true; this.emit(e.ownerId, e.abilityId, 'destroyed', e.pos); }
  }

  emit(id: number, abilityId: string, phase: AbilityPhase, pos?: V3): void {
    this.bus.emit('ability', { id, abilityId, phase, pos: pos ? { x: pos.x, y: pos.y, z: pos.z } : undefined });
  }

  private dropEntity(e: AbilityEntity): void {
    for (const b of e.colliders) this.world.removeBox(b);
    e.colliders.length = 0;
    e.dead = true;
  }

  // ------------------------------------------------------------ bots
  /** Lets a bot consider each of its abilities (called a few times per second). */
  botThink(bot: Combatant, s: BotSituation): void {
    const st = this.states.get(bot.id);
    if (!st || !this.enabled || !bot.alive) return;
    for (const slot of ABILITY_SLOTS) {
      if (this.check(bot, slot) !== 'ok') continue;
      const def = st.agent.abilities[SLOT_INDEX[slot]];
      if (getKind(def.kind)?.botUse?.(this, bot, def, s)) return; // one ability per think
    }
  }

  /** Turns `c` to look at `p` (bots aiming a throw). */
  lookAt(c: Combatant, p: V3): void {
    c.eye(tmpA);
    const dx = p.x - tmpA.x, dy = p.y - tmpA.y, dz = p.z - tmpA.z;
    c.yaw = Math.atan2(-dx, -dz);
    c.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  }

  dispose(): void {
    for (const u of this.unsub) u();
    for (const e of this.entities) this.dropEntity(e);
    this.entities.length = 0;
  }
}

/** Segment a→b intersects sphere (c, r)? */
export function segmentSphere(a: V3, b: V3, c: V3, r: number): boolean {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const fx = a.x - c.x, fy = a.y - c.y, fz = a.z - c.z;
  const len2 = dx * dx + dy * dy + dz * dz;
  let t = len2 > 0 ? -(fx * dx + fy * dy + fz * dz) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const px = fx + dx * t, py = fy + dy * t, pz = fz + dz * t;
  return px * px + py * py + pz * pz <= r * r;
}
