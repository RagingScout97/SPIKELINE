/**
 * In-game sync for online rooms, host-authoritative and mode-agnostic.
 *
 * The host runs the whole simulation (bots, rounds, objective, scores, damage).
 * Clients move their own player locally (prediction) and stream its pose; they
 * fire locally (tracers, sound, local hit test) and send the shot with the hits
 * they saw; the host validates the hits (hitcheck.ts) and applies the damage.
 *
 * Host → clients
 *   s  {n,tm,c,g}        snapshot of every character (snapshot.ts) + mode state, ~20 Hz
 *   ev {g,l:[[name,payload]…]} game-bus events (kill, hit, round, spike, tracer, …)
 *                        re-emitted on the client's bus, so HUD/audio/effects work unchanged
 *   a  {id,s,p,y,pi}     ability cast by any character (replayed for visuals)
 *   left {id,name}       a player left; a bot took over
 * Client → host
 *   p  {s,p,v,y,pi,c,f,w} own pose (s = teleport counter seen), ~30 Hz
 *   f  {w,o,h:[[victim,zone,dist,dmg,x,y,z]…]} shot + claimed hits
 *   a  {s,p,y,pi}        own ability cast
 *   act {a,v}            mode action (spike: buy/sell items and ability charges)
 *
 * A mode plugs in through ModeAdapter: which extra bus events to forward, a
 * compact state for snapshots, and client actions. Spike: SpikeNetAdapter.
 */
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';
import { isHostile, type Combatant } from '../entities/Combatant';
import type { DamageGate, ShootingSystem } from '../weapons/ShootingSystem';
import type { AbilitySystem } from '../abilities/AbilitySystem';
import { ABILITY_SLOTS, type AbilitySlot } from '../abilities/types';
import { MASK, type CollisionWorld } from '../physics/CollisionWorld';
import { WEAPONS, type WeaponSlot } from '../data/weapons';
import { MOVEMENT } from '../data/movement';
import { WeaponInstance, type HitZone } from '../weapons/WeaponLogic';
import { horizontalSpeed } from '../player/Movement';
import type { GameLink } from './NetSession';
import { blankChar, decodeSnapshot, encodeSnapshot, type CharState } from './snapshot';
import { ClockSync, Interpolator } from './interp';
import { PoseHistory, validateShot, type ShotClaim } from './hitcheck';
import { MoveBudget } from './movecheck';
import { crouchFromHeight, holdOf } from '../entities/hitboxes';
import type { V3 } from '../utils/math';

export const SNAPSHOT_RATE = 20;
export const POSE_RATE = 30;
/** Seconds without any message from the host before a client gives up. */
export const HOST_SILENCE_TIMEOUT = 10;

export interface ModeAdapter {
  /** Mode-specific bus events the host forwards (re-emitted on clients). */
  readonly events: readonly (keyof GameEvents)[];
  /** Host: compact mode state; `full` adds rarely-changing parts (history). */
  writeState(full: boolean): unknown;
  /** Client: applies the host's mode state. */
  readState(state: unknown): void;
  /** Host: a client asked for a mode action. */
  onAction(c: Combatant, action: string, value: unknown): void;
  /** Host: a remote human left; the mode hands the character to a bot. */
  replaceWithBot(c: Combatant): void;
  /** Drops bus listeners the adapter added. */
  dispose?(): void;
}

/** Events every mode forwards (visuals, audio, damage feedback). */
export const COMMON_EVENTS: readonly (keyof GameEvents)[] = ['shot', 'tracer', 'impact', 'hit', 'kill', 'spawn', 'footstep', 'jump', 'land', 'reloadStart'];
/** Events a client already produced itself for its own character: not sent back to it. */
const ACTOR_FIELD: Partial<Record<keyof GameEvents, string>> = {
  shot: 'shooterId', tracer: 'shooterId', impact: 'shooterId', footstep: 'id', jump: 'id', land: 'id', reloadStart: 'id',
};
const ZONES: HitZone[] = ['head', 'body', 'legs'];

/** JSON-safe copy of an event payload: primitives and {x,y,z} vectors only (drops object refs). */
export function sanitize(payload: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
    if (v === null || ['number', 'string', 'boolean'].includes(typeof v)) out[k] = typeof v === 'number' ? Math.round(v * 1000) / 1000 : v;
    else if (v && typeof v === 'object' && typeof (v as V3).x === 'number' && typeof (v as V3).y === 'number' && typeof (v as V3).z === 'number') {
      const p = v as V3;
      out[k] = { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100, z: Math.round(p.z * 100) / 100 };
    }
  }
  return out;
}

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const vec = (x: unknown): x is [number, number, number] => Array.isArray(x) && x.length === 3 && x.every(num);

export interface SyncDeps {
  link: GameLink;
  bus: EventBus<GameEvents>;
  world: CollisionWorld;
  shooting: ShootingSystem;
  abilities: AbilitySystem | null;
  combatants: () => readonly Combatant[];
  /** This machine's player. */
  local: Combatant;
  mode: ModeAdapter;
  friendlyFire?: boolean;
}

/** Fills a CharState from a combatant. */
export function charStateOf(c: Combatant, tp: number, out: CharState = blankChar()): CharState {
  const b = c.mover.body;
  out.id = c.id; out.x = b.pos.x; out.y = b.pos.y; out.z = b.pos.z; out.vx = b.vel.x; out.vy = b.vel.y; out.vz = b.vel.z;
  out.yaw = c.yaw; out.pitch = c.pitch; out.crouch = c.mover.crouch;
  out.grounded = b.grounded; out.ads = c.ads; out.interact = c.interact;
  out.hp = c.health.hp; out.armor = c.health.armor; out.weapon = c.weapon?.def.id ?? null; out.tp = tp; out.team = c.team;
  out.agent = c.agentId;
  return out;
}

/** Shows `weaponId` in a remote character's hands (gives it the gun if needed). */
function holdWeapon(c: Combatant, weaponId: string | null): void {
  if (!weaponId || !WEAPONS[weaponId]) return;
  if (c.weapon?.def.id === weaponId) return;
  const def = WEAPONS[weaponId];
  const slot = def.slot as WeaponSlot;
  if (c.loadout[slot]?.def.id !== weaponId) c.loadout[slot] = new WeaponInstance(def);
  c.activeSlot = slot;
}

// ===================================================================== host

interface RemoteHuman { pid: number; c: Combatant; lastShot: number; lastPose: number; stepDist: number; seen: boolean; budget: MoveBudget }

export class NetHost {
  time = 0;
  /** Teleport counters per combatant id. */
  readonly tp = new Map<number, number>();
  readonly remotes = new Map<number, RemoteHuman>();
  private byPid = new Map<number, RemoteHuman>();
  private history = new Map<number, PoseHistory>();
  private inbox: { from: number; msg: unknown }[] = [];
  private events: [string, Record<string, unknown>][] = [];
  private sendTimer = 0;
  private seq = 0;
  private unsub: (() => void)[] = [];
  private states: CharState[] = [];
  private origActivate: AbilitySystem['activate'] | null = null;
  /** A remote player left (name before the bot took over). */
  onLeft: ((c: Combatant, name: string) => void) | null = null;
  /** Pose reports rejected by movement validation, and the last reason (debug / tests). */
  moveRejects = 0;
  lastMoveReject = '';
  /** Shots rejected by validation (debug / tests). */
  rejected = 0;
  lastReject = '';

  constructor(private d: SyncDeps, pidToId: Map<number, number>) {
    for (const c of d.combatants()) { this.tp.set(c.id, 0); this.history.set(c.id, new PoseHistory()); }
    for (const [pid, id] of pidToId) {
      const c = d.combatants().find(x => x.id === id);
      if (!c || pid === d.link.localPid) continue;
      const r: RemoteHuman = { pid, c, lastShot: -99, lastPose: 0, stepDist: 0, seen: false, budget: new MoveBudget() };
      this.remotes.set(c.id, r); this.byPid.set(pid, r);
    }
    d.link.onMessage = (from, msg) => this.inbox.push({ from, msg });
    d.link.onLeave = (pid) => this.playerLeft(pid);
    const names = new Set<keyof GameEvents>([...COMMON_EVENTS, ...d.mode.events]);
    for (const name of names) this.unsub.push(d.bus.on(name, (p) => this.events.push([name, sanitize(p)])));
    // Everyone is placed at round start / respawn: clients snap instead of blending.
    this.unsub.push(d.bus.on('round', (e) => { if (e.kind === 'buyStart') for (const c of d.combatants()) this.teleported(c.id); }));
    this.unsub.push(d.bus.on('spawn', (e) => this.teleported(e.id)));
    // Every successful ability cast (host player, bots, remote humans) is replayed on clients.
    const ab = d.abilities;
    if (ab) {
      const orig = ab.activate.bind(ab);
      this.origActivate = ab.activate;
      ab.activate = (c: Combatant, slot: AbilitySlot) => {
        const r = orig(c, slot);
        if (r === 'ok') {
          const from = this.remotes.get(c.id)?.pid;
          d.link.broadcast({ t: 'a', id: c.id, s: slot, p: [c.pos.x, c.pos.y, c.pos.z], y: c.yaw, pi: c.pitch }, from);
        }
        return r;
      };
    }
  }

  teleported(id: number): void {
    this.tp.set(id, (this.tp.get(id) ?? 0) + 1);
    this.remotes.get(id)?.budget.reset();
  }

  /** Applies client input (poses, shots, casts, actions). Call before the simulation step. */
  beforeSim(dt: number): void {
    this.time += dt;
    for (const { from, msg } of this.inbox.splice(0)) this.handle(from, msg);
    for (const r of this.remotes.values()) this.remoteFootsteps(r, dt);
  }

  /** Records history and sends snapshots / events. Call after the simulation step. */
  afterSim(dt: number): void {
    for (const c of this.d.combatants()) if (c.alive) this.history.get(c.id)?.record(this.time, c.pos, c.yaw, crouchFromHeight(c.mover.body.height), holdOf(c.weapon?.def.category));
    if (this.events.length) {
      const g = this.d.mode.writeState(this.events.some(e => e[0] === 'round'));
      const all = this.events.splice(0);
      for (const pid of this.d.link.peers()) {
        const own = this.byPid.get(pid)?.c.id;
        const l = all.filter(([name, p]) => { const f = ACTOR_FIELD[name as keyof GameEvents]; return !f || p[f] !== own; });
        if (l.length) this.d.link.send({ t: 'ev', g, l }, pid);
      }
    }
    this.sendTimer -= dt;
    if (this.sendTimer <= 0) {
      this.sendTimer = Math.max(0, this.sendTimer + 1 / SNAPSHOT_RATE);
      const cs = this.d.combatants();
      while (this.states.length < cs.length) this.states.push(blankChar());
      const chars = cs.map((c, i) => charStateOf(c, this.tp.get(c.id) ?? 0, this.states[i]));
      this.seq++;
      this.d.link.broadcast(encodeSnapshot({ seq: this.seq, time: this.time, chars, mode: this.d.mode.writeState(this.seq % 40 === 1) }));
    }
  }

  private handle(from: number, raw: unknown): void {
    const r = this.byPid.get(from);
    const m = raw as Record<string, unknown>;
    if (!r || !m || typeof m !== 'object') return;
    const c = r.c;
    switch (m.t) {
      case 'p': {
        if (!vec(m.p) || !vec(m.v) || !num(m.y) || !num(m.pi) || !num(m.c) || !num(m.f) || !num(m.s)) return;
        if (!c.alive || m.s < (this.tp.get(c.id) ?? 0)) return; // stale: sent before a teleport
        const b = c.mover.body;
        const elapsed = Math.max(0, this.time - r.lastPose); // real gap: bunched packets get ~0
        r.lastPose = this.time;
        // Movement validation (speed budget, walls, rise): implausible → put them back.
        if (r.seen) {
          const next = { x: m.p[0], y: m.p[1], z: m.p[2] };
          const verdict = r.budget.check(b.pos, next, elapsed, c.status.speedMult(),
            (a, q) => this.d.world.lineClear(a, q, MASK.MOVE));
          if (verdict !== 'ok') { this.moveRejects++; this.lastMoveReject = verdict; this.teleported(c.id); return; }
        }
        r.seen = true;
        b.pos.x = m.p[0]; b.pos.y = m.p[1]; b.pos.z = m.p[2];
        b.vel.x = m.v[0]; b.vel.y = m.v[1]; b.vel.z = m.v[2];
        c.yaw = m.y; c.pitch = Math.max(-1.55, Math.min(1.55, m.pi));
        c.mover.crouch = Math.max(0, Math.min(1, m.c));
        b.height = MOVEMENT.standHeight + (MOVEMENT.crouchHeight - MOVEMENT.standHeight) * c.mover.crouch;
        b.grounded = (m.f & 1) !== 0; c.ads = (m.f & 2) !== 0; c.interact = (m.f & 4) !== 0;
        if (typeof m.w === 'string') {
          const slot = (['primary', 'secondary', 'melee', 'spike'] as const).find(s => c.loadout[s]?.def.id === m.w);
          if (slot) c.activeSlot = slot;
        }
        return;
      }
      case 'f': {
        if (typeof m.w !== 'string' || !vec(m.o) || !Array.isArray(m.h)) return;
        const claim: ShotClaim = { weapon: m.w, origin: { x: m.o[0], y: m.o[1], z: m.o[2] }, hits: [] };
        for (const h of m.h.slice(0, 10)) {
          if (!Array.isArray(h) || h.length !== 7 || !h.every(num)) continue;
          claim.hits.push({ victimId: h[0], zone: ZONES[h[1]] ?? 'body', dist: h[2], damage: h[3], point: { x: h[4], y: h[5], z: h[6] } });
        }
        this.onShot(r, claim, vec(m.d) ? { x: m.d[0], y: m.d[1], z: m.d[2] } : null);
        return;
      }
      case 'a': {
        const ab = this.d.abilities;
        if (!ab || !c.alive || !ABILITY_SLOTS.includes(m.s as AbilitySlot) || !vec(m.p) || !num(m.y) || !num(m.pi)) return;
        c.yaw = m.y; c.pitch = m.pi;
        ab.activate(c, m.s as AbilitySlot);
        return;
      }
      case 'act':
        if (typeof m.a === 'string') this.d.mode.onAction(c, m.a, m.v);
        return;
      case 'bye':
        this.playerLeft(from);
        return;
    }
  }

  /** Validates a client's shot; applies accepted hits and replays the shot's visuals for everyone else. */
  onShot(r: RemoteHuman, claim: ShotClaim, dir: V3 | null): void {
    const { shooting, world, combatants } = this.d;
    const c = r.c;
    const eye = c.eye({ x: 0, y: 0, z: 0 });
    const verdict = validateShot(claim, {
      now: this.time,
      friendlyFire: !!this.d.friendlyFire,
      shooter: { id: c.id, alive: c.alive, eye, lastShot: r.lastShot, owns: (w) => (['primary', 'secondary', 'melee'] as const).some(s => c.loadout[s]?.def.id === w) },
      victim: (id) => {
        const v = combatants().find(x => x.id === id);
        const h = this.history.get(id);
        return v && h ? { alive: v.alive, hostile: isHostile(v, c), history: h } : null;
      },
      clear: (a, b) => world.lineClear(a, b, MASK.BULLET),
      weapon: (id) => WEAPONS[id],
    });
    if (!verdict.ok) { this.rejected++; this.lastReject = verdict.why; return; }
    r.lastShot = this.time;
    const def = WEAPONS[claim.weapon];
    // Sound + tracer for the other players.
    const d = dir ?? c.forward({ x: 0, y: 0, z: 0 });
    this.d.bus.emit('shot', { shooterId: c.id, weaponId: def.id, origin: claim.origin, dir: d });
    if (def.category !== 'knife') {
      const end = verdict.hits[0]?.point ?? (() => {
        const hit = world.raycast(claim.origin, d, def.range, MASK.BULLET);
        const L = hit ? hit.distance : def.range;
        return { x: claim.origin.x + d.x * L, y: claim.origin.y + d.y * L, z: claim.origin.z + d.z * L };
      })();
      this.d.bus.emit('tracer', { shooterId: c.id, from: claim.origin, to: end });
    }
    for (const h of verdict.hits) {
      const v = combatants().find(x => x.id === h.victimId);
      if (!v) continue;
      shooting.lastHitPoint = h.point;
      // Not forced: the mode's damage gate (e.g. deathmatch spawn protection) still applies.
      shooting.applyDamage(c, v, h.damage, h.zone, def.armorPen, def.id);
    }
  }

  private remoteFootsteps(r: RemoteHuman, dt: number): void {
    const c = r.c;
    const hs = horizontalSpeed(c.mover);
    if (!c.alive || !c.mover.body.grounded || hs < 0.5) return;
    r.stepDist += hs * dt;
    if (r.stepDist > 2.2) {
      r.stepDist = 0;
      if (hs > MOVEMENT.walkSpeed + 0.3 && c.mover.crouch < 0.5) this.d.bus.emit('footstep', { id: c.id, pos: c.pos, loud: true });
    }
  }

  private playerLeft(pid: number): void {
    const r = this.byPid.get(pid);
    if (!r) return;
    this.byPid.delete(pid); this.remotes.delete(r.c.id);
    const name = r.c.name;
    r.c.name = `${name} (bot)`;
    this.d.mode.replaceWithBot(r.c);
    this.d.link.broadcast({ t: 'left', id: r.c.id, name: r.c.name });
    this.onLeft?.(r.c, name);
  }

  dispose(): void {
    for (const u of this.unsub) u();
    this.unsub.length = 0;
    if (this.d.abilities && this.origActivate) delete (this.d.abilities as unknown as Record<string, unknown>).activate;
    this.d.mode.dispose?.();
    this.d.link.onMessage = null; this.d.link.onLeave = null;
  }
}

// ===================================================================== client

export type ClientEvent = { kind: 'hostLeft'; reason: string } | { kind: 'left'; id: number; name: string };

export class NetClient {
  time = 0;
  readonly interp = new Map<number, Interpolator>();
  readonly clock = new ClockSync();
  /** Last snapshot received (debug / tests). */
  lastSeq = 0;
  private inbox: unknown[] = [];
  private tpSeen = new Map<number, number>();
  private poseTimer = 0;
  private silence = 0;
  private pending: { w: string; o: V3; d: V3; hits: number[][] }[] = [];
  private sample = blankChar();
  private unsub: (() => void)[] = [];
  private replaying = false;
  private gone = false;
  private gotSnapshot = false;
  private gate: DamageGate | null = null;
  onEvent: ((e: ClientEvent) => void) | null = null;

  constructor(private d: SyncDeps) {
    d.link.onMessage = (_from, msg) => this.inbox.push(msg);
    d.link.onLeave = () => this.hostLeft('The host left — the match is over.');
    // Damage is the host's call: nothing is applied here. Our own bullet hits become claims.
    d.shooting.gate = this.gate = (attacker, victim, amount, zone, _pen, sourceId) => {
      if (attacker === d.local && WEAPONS[sourceId] && !this.replaying && this.pending.length) {
        const p = d.shooting.lastHitPoint, shot = this.pending[this.pending.length - 1];
        const dist = Math.hypot(p.x - shot.o.x, p.y - shot.o.y, p.z - shot.o.z);
        shot.hits.push([victim.id, ZONES.indexOf(zone), Math.round(dist * 100) / 100, Math.round(amount), Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100, Math.round(p.z * 100) / 100]);
      }
      return false;
    };
    this.unsub.push(d.bus.on('shot', (e) => {
      if (e.shooterId !== d.local.id || this.replaying) return;
      this.pending.push({ w: e.weaponId, o: { ...e.origin }, d: { ...e.dir }, hits: [] });
    }));
  }

  get connected(): boolean { return !this.gone; }
  get synced(): boolean { return this.gotSnapshot; }

  /** Uses an ability locally (visuals now) and asks the host to cast it for real. */
  castLocal(slot: AbilitySlot): boolean {
    const { abilities, local } = this.d;
    if (!abilities || abilities.activate(local, slot) !== 'ok') return false;
    this.d.link.send({ t: 'a', s: slot, p: [local.pos.x, local.pos.y, local.pos.z], y: local.yaw, pi: local.pitch });
    return true;
  }

  /** Mode action for the host (e.g. spike: buy). */
  action(a: string, v: unknown): void { this.d.link.send({ t: 'act', a, v }); }

  /** Per frame, after the local player moved. */
  update(dt: number): void {
    this.time += dt;
    this.flushShots();
    const msgs = this.inbox.splice(0);
    if (msgs.length) this.silence = 0; else this.silence += dt;
    for (const m of msgs) this.handle(m);
    if (this.gone) return;
    if (this.silence > HOST_SILENCE_TIMEOUT) { this.hostLeft('Lost the connection to the host.'); return; }
    this.applyRemotes(dt);
    this.poseTimer -= dt;
    if (this.poseTimer <= 0 && this.gotSnapshot) {
      this.poseTimer = 1 / POSE_RATE;
      this.sendPose();
    }
  }

  private flushShots(): void {
    for (const s of this.pending.splice(0)) {
      const r2 = (x: number) => Math.round(x * 100) / 100, r3 = (x: number) => Math.round(x * 1000) / 1000;
      this.d.link.send({ t: 'f', w: s.w, o: [r2(s.o.x), r2(s.o.y), r2(s.o.z)], d: [r3(s.d.x), r3(s.d.y), r3(s.d.z)], h: s.hits });
    }
  }

  private sendPose(): void {
    const c = this.d.local, b = c.mover.body;
    if (!c.alive) return;
    const r2 = (x: number) => Math.round(x * 100) / 100, r3 = (x: number) => Math.round(x * 1000) / 1000;
    this.d.link.send({
      t: 'p', s: this.tpSeen.get(c.id) ?? 0, p: [r2(b.pos.x), r2(b.pos.y), r2(b.pos.z)], v: [r2(b.vel.x), r2(b.vel.y), r2(b.vel.z)],
      y: r3(c.yaw), pi: r3(c.pitch), c: r2(c.mover.crouch), f: (b.grounded ? 1 : 0) | (c.ads ? 2 : 0) | (c.interact ? 4 : 0), w: c.weapon?.def.id ?? '',
    });
  }

  private handle(raw: unknown): void {
    const m = raw as Record<string, unknown>;
    if (!m || typeof m !== 'object') return;
    if (m.t === 's') {
      const s = decodeSnapshot(m);
      if (!s || s.seq <= this.lastSeq) return;
      this.lastSeq = s.seq;
      this.gotSnapshot = true;
      this.clock.observe(s.time, this.time);
      if (s.mode !== undefined) this.d.mode.readState(s.mode);
      for (const cs of s.chars) this.applyChar(cs, s.time);
    } else if (m.t === 'ev' && Array.isArray(m.l)) {
      if (m.g !== undefined) this.d.mode.readState(m.g);
      for (const e of m.l) {
        if (!Array.isArray(e) || typeof e[0] !== 'string' || !e[1] || typeof e[1] !== 'object') continue;
        (this.d.bus.emit as (n: string, p: unknown) => void)(e[0], e[1]);
      }
    } else if (m.t === 'a') {
      this.replayCast(m);
    } else if (m.t === 'left' && num(m.id) && typeof m.name === 'string') {
      const c = this.d.combatants().find(x => x.id === m.id);
      if (c) c.name = m.name.slice(0, 24);
      this.onEvent?.({ kind: 'left', id: m.id, name: m.name });
    }
  }

  private applyChar(s: CharState, time: number): void {
    const c = this.d.combatants().find(x => x.id === s.id);
    if (!c) return;
    const tpChanged = (this.tpSeen.get(c.id) ?? -1) !== s.tp;
    this.tpSeen.set(c.id, s.tp);
    c.team = s.team;
    if (s.agent && c !== this.d.local) c.agentId = s.agent;
    if (c === this.d.local) {
      // Own player: predicted locally; the host only decides health and placement.
      const wasAlive = c.alive;
      c.health.hp = s.hp; c.health.armor = s.armor;
      if (wasAlive && !c.alive) c.deadTime = 0;
      if (tpChanged) {
        c.placeAt(s.x, s.y, s.z, s.yaw);
        c.pitch = s.pitch;
        c.mover.body.grounded = s.grounded;
      }
      return;
    }
    let ip = this.interp.get(c.id);
    if (!ip) { ip = new Interpolator(); this.interp.set(c.id, ip); }
    if (tpChanged) ip.clear();
    ip.push(time, s);
  }

  /** Remote characters: the interpolated host state, slightly in the past. */
  private applyRemotes(dt: number): void {
    const t = this.clock.renderTime(this.time);
    for (const c of this.d.combatants()) {
      if (c === this.d.local) continue;
      const ip = this.interp.get(c.id);
      if (!ip || !ip.sample(t, this.sample)) continue;
      const s = this.sample, b = c.mover.body;
      b.pos.x = s.x; b.pos.y = s.y; b.pos.z = s.z;
      b.vel.x = s.vx; b.vel.y = s.vy; b.vel.z = s.vz;
      c.yaw = s.yaw; c.pitch = s.pitch;
      c.mover.crouch = s.crouch;
      b.height = MOVEMENT.standHeight + (MOVEMENT.crouchHeight - MOVEMENT.standHeight) * s.crouch;
      b.grounded = s.grounded; c.ads = s.ads; c.interact = s.interact;
      const wasAlive = c.alive;
      c.health.hp = s.hp; c.health.armor = s.armor;
      if (wasAlive && !c.alive) c.deadTime = 0;
      void dt;
      holdWeapon(c, s.weapon);
    }
  }

  private replayCast(m: Record<string, unknown>): void {
    const ab = this.d.abilities;
    if (!ab || !num(m.id) || !ABILITY_SLOTS.includes(m.s as AbilitySlot) || !vec(m.p) || !num(m.y) || !num(m.pi)) return;
    const c = this.d.combatants().find(x => x.id === m.id);
    if (!c || c === this.d.local || !c.alive) return;
    c.pos.x = m.p[0]; c.pos.y = m.p[1]; c.pos.z = m.p[2];
    c.yaw = m.y; c.pitch = m.pi;
    const st = ab.stateOf(c);
    const slot = m.s as AbilitySlot;
    if (st) {
      const i = ABILITY_SLOTS.indexOf(slot);
      if (slot === 'ultimate') st.ult = st.agent.abilities[3].ultPoints ?? 7;
      else st.charges[i] = Math.max(1, st.charges[i]);
    }
    const was = ab.enabled;
    ab.enabled = true;
    this.replaying = true;
    ab.activate(c, slot);
    this.replaying = false;
    ab.enabled = was;
  }

  private hostLeft(reason: string): void {
    if (this.gone) return;
    this.gone = true;
    this.onEvent?.({ kind: 'hostLeft', reason });
  }

  /** Leaves the match (tells the host). */
  leave(): void {
    if (!this.gone) this.d.link.close();
    this.gone = true;
  }

  dispose(): void {
    for (const u of this.unsub) u();
    this.unsub.length = 0;
    if (this.d.shooting.gate === this.gate) this.d.shooting.gate = null;
    this.d.mode.dispose?.();
    this.d.link.onMessage = null; this.d.link.onLeave = null;
  }
}
