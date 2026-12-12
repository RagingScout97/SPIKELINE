/**
 * 1v1 online duel: round flow, damage authority and remote-player sync over a
 * NetLink. Pure logic (no three.js) — Game renders, reads `phase`/`score` and
 * routes the local player's input here.
 *
 * Rounds: freeze ('pre', pick a primary with B) → 'live' (one life each) →
 * 'end' → next round, until someone has DUEL.roundsToWin. A timeout is a draw.
 * The host decides every phase change; the guest mirrors the host's messages.
 *
 * Authority (see net/protocol.ts): each client moves its own player and owns
 * its own health. Bullets are decided by the shooter (sent as 'h'); ability
 * damage by the victim's own simulation of the caster's ability.
 *
 * Usage (per frame, after the local player has moved):
 *   duel.update(dt);
 */
import { sanitizeWeaponSkins } from '../data/weaponSkins';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';
import type { Combatant } from '../entities/Combatant';
import type { ShootingSystem } from '../weapons/ShootingSystem';
import type { AbilitySystem } from '../abilities/AbilitySystem';
import { ABILITY_SLOTS, type AbilitySlot } from '../abilities/types';
import type { MapDef } from '../map/MapTypes';
import type { NetLink } from '../net/NetLink';
import { parseMsg, cleanName, PROTOCOL_VERSION, type DuelPhase, type NetMsg } from '../net/protocol';
import { WeaponInstance, type HitZone } from '../weapons/WeaponLogic';
import { WEAPONS } from '../data/weapons';
import { DUEL } from '../data/duel';
import { agentById, AGENTS } from '../data/agents';
import { MOVEMENT } from '../data/movement';
import { horizontalSpeed } from '../player/Movement';

export type DuelEvent =
  | { kind: 'connected'; name: string; agent: string }
  | { kind: 'pre'; round: number }
  | { kind: 'live'; round: number }
  | { kind: 'end'; round: number; winner: 'local' | 'remote' | 'draw' }
  | { kind: 'matchEnd'; won: boolean }
  | { kind: 'disconnected'; reason: string }
  | { kind: 'rematchRequested' };

const SLOT_INDEX: Record<AbilitySlot, number> = { ability1: 0, ability2: 1, signature: 2, ultimate: 3 };

export interface DuelDeps {
  bus: EventBus<GameEvents>;
  shooting: ShootingSystem;
  abilities: AbilitySystem;
  /** The player on this machine, and the stand-in for the other one. */
  local: Combatant;
  remote: Combatant;
  link: NetLink;
  map: MapDef;
  name: string;
  agentId: string;
  /** Local agent skin id, shown to the opponent. */
  skinId?: string;
  /** Local weapon skins (weapon id → skin id), shown to the opponent. */
  weaponSkins?: Record<string, string> | null;
}

export class DuelController {
  phase: DuelPhase = 'waiting';
  round = 0;
  /** [local, remote] round wins. */
  readonly score: [number, number] = [0, 0];
  /** Seconds left in the current phase (display; the host also uses it to advance). */
  timeLeft = 0;
  remoteName = 'Opponent';
  remoteAgent = AGENTS[0].id;
  /** Remote player's last reported health (for the HUD). */
  remoteHp = 100;
  /** Round-trip time in ms (−1 until measured). */
  rtt = -1;
  /** Index into DUEL.primaries for this player's primary weapon. */
  primaryIdx = 0;
  rematchLocal = false;
  rematchRemote = false;
  onEvent: ((e: DuelEvent) => void) | null = null;

  private inbox: unknown[] = [];
  private sendTimer = 0;
  private pingTimer = 0;
  private helloReceived = false;
  /** Seconds since the duel began / since the last message from the opponent. */
  private elapsed = 0;
  private silence = 0;
  /** Latest remote state and seconds since it arrived. */
  private target = { p: { x: 0, y: 0, z: 0 }, v: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0, crouch: 0, grounded: true, age: 0, has: false };
  private stepDist = 0;
  private unsub: (() => void)[] = [];
  /** Re-entrancy guard: true while replaying the remote player's shot locally. */
  private replaying = false;
  private readonly d: DuelDeps;

  constructor(deps: DuelDeps) {
    this.d = deps;
    const { link, bus, shooting, local, remote } = deps;
    link.onMessage = (m) => this.inbox.push(m);
    link.onClose = () => this.inbox.push({ t: 'bye' });
    shooting.gate = this.gate;
    deps.abilities.setAgent(local, deps.agentId);
    deps.abilities.setAgent(remote, this.remoteAgent);
    local.squad = 0; remote.squad = 1;

    // Our shots → the wire.
    this.unsub.push(bus.on('shot', (e) => {
      if (e.shooterId !== local.id || this.replaying) return;
      this.send({ t: 'f', w: e.weaponId, y: local.yaw, pi: local.pitch });
    }));
    // Our death → the wire (host also ends the round).
    this.unsub.push(bus.on('kill', (e) => {
      if (e.victimId !== local.id) return;
      const k = e.killerId === remote.id ? 'you' : e.killerId === local.id ? 'self' : 'world';
      this.send({ t: 'd', k, w: e.weaponId, hs: e.headshot ? 1 : 0 });
      if (this.d.link.isHost) this.onDeath(true);
    }));
    this.send({ t: 'hello', v: PROTOCOL_VERSION, name: deps.name, agent: deps.agentId, skin: deps.skinId ?? '', wskins: deps.weaponSkins ?? null });
    this.hideRemote();
  }

  get isHost(): boolean { return this.d.link.isHost; }
  /** Can the local player move / shoot / use abilities. */
  get moveLocked(): boolean { return this.phase !== 'live' && this.phase !== 'end'; }
  get combatLive(): boolean { return this.phase === 'live'; }
  /** The opponent's body is only shown while real, recent state is arriving from them. */
  get remotePresent(): boolean {
    return this.helloReceived && this.target.has && this.target.age < DUEL.staleStateTime && this.phase !== 'disconnected';
  }

  // ------------------------------------------------------------ local actions
  /** Uses an ability (local player) and tells the other side. */
  castLocal(slot: AbilitySlot): boolean {
    const { abilities, local } = this.d;
    if (abilities.activate(local, slot) !== 'ok') return false;
    this.send({ t: 'a', s: slot, p: [local.pos.x, local.pos.y, local.pos.z], y: local.yaw, pi: local.pitch });
    return true;
  }

  /** Freeze phase only: next primary weapon. Returns its id, or null when not allowed. */
  cyclePrimary(): string | null {
    if (this.phase !== 'pre' && this.phase !== 'waiting') return null;
    this.primaryIdx = (this.primaryIdx + 1) % DUEL.primaries.length;
    const c = this.d.local;
    c.loadout.primary = new WeaponInstance(WEAPONS[DUEL.primaries[this.primaryIdx]]);
    c.activeSlot = 'primary';
    c.loadout.primary.equip();
    return c.loadout.primary.def.id;
  }

  /** After the match: ask for a rematch (starts when both have asked). */
  requestRematch(): void {
    if (this.phase !== 'matchEnd' || this.rematchLocal) return;
    this.rematchLocal = true;
    this.send({ t: 'rm' });
    this.tryRematch();
  }

  /** Leaves the duel and closes the connection. */
  leave(): void {
    this.send({ t: 'bye' });
    this.d.link.close();
    this.dispose();
  }

  // ------------------------------------------------------------ frame
  update(dt: number): void {
    const msgs = this.inbox.splice(0);
    if (msgs.length) this.silence = 0;
    for (const raw of msgs) this.handle(raw);
    if (this.phase === 'disconnected') return;
    // Only a real player ever fills the other side: no answer means no duel.
    this.elapsed += dt;
    this.silence += dt;
    if (!this.helloReceived && this.elapsed > DUEL.helloTimeout) { this.disconnect('Could not reach your opponent — the connection never finished opening.'); return; }
    if (this.silence > DUEL.silenceTimeout) { this.disconnect('Lost the connection to your opponent.'); return; }
    const { abilities, local } = this.d;

    abilities.enabled = this.combatLive;
    abilities.preMove();
    abilities.update(dt);
    if (!local.alive) local.deadTime += dt;
    this.updateRemote(dt);

    // Phase timer (the host advances; the guest only counts down for display).
    if (this.phase === 'pre' || this.phase === 'live' || this.phase === 'end') {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.isHost && this.timeLeft <= 0) {
        if (this.phase === 'pre') this.hostPhase('live', DUEL.roundTime);
        else if (this.phase === 'live') this.endRound(-1);
        else if (this.phase === 'end') this.nextRoundOrFinish();
      }
    }

    this.sendTimer -= dt;
    if (this.sendTimer <= 0) { this.sendTimer = 1 / DUEL.sendRate; this.sendState(); }
    this.pingTimer -= dt;
    if (this.pingTimer <= 0) { this.pingTimer = DUEL.pingInterval; this.send({ t: 'pi', ts: performance.now() }); }
  }

  // ------------------------------------------------------------ messages
  private send(m: NetMsg): void { if (this.d.link.open) this.d.link.send(m); }

  private handle(raw: unknown): void {
    const m = parseMsg(raw);
    if (!m) return;
    const { remote, local, abilities, shooting, bus } = this.d;
    switch (m.t) {
      case 'hello': {
        if (m.v !== PROTOCOL_VERSION) { this.disconnect('Your opponent runs a different game version — refresh the page.'); return; }
        this.remoteName = cleanName(m.name) || 'Guest';
        this.remoteAgent = agentById(m.agent) ? m.agent : AGENTS[0].id;
        remote.name = this.remoteName;
        abilities.setAgent(remote, this.remoteAgent);
        remote.skinId = typeof m.skin === 'string' ? m.skin.slice(0, 40) : ''; // the view keeps it only if it fits the agent
        remote.weaponSkins = sanitizeWeaponSkins(m.wskins);
        if (!this.helloReceived) {
          this.helloReceived = true;
          // Our first hello may have gone out before the other side listened.
          this.send({ t: 'hello', v: PROTOCOL_VERSION, name: this.d.name, agent: this.d.agentId, skin: this.d.skinId ?? '', wskins: this.d.weaponSkins ?? null });
          this.onEvent?.({ kind: 'connected', name: this.remoteName, agent: this.remoteAgent });
          if (this.isHost) this.startMatch();
        }
        return;
      }
      case 's': {
        const t = this.target;
        t.p.x = m.p[0]; t.p.y = m.p[1]; t.p.z = m.p[2];
        t.v.x = m.v[0]; t.v.y = m.v[1]; t.v.z = m.v[2];
        t.yaw = m.y; t.pitch = m.pi; t.crouch = m.c; t.grounded = m.g === 1; t.age = 0;
        remote.ads = m.a === 1;
        this.remoteHp = m.hp;
        this.setRemoteWeapon(m.w);
        if (!t.has) { t.has = true; this.snapRemote(); }
        return;
      }
      case 'f': {
        if (!remote.alive || !WEAPONS[m.w]) return;
        this.setRemoteWeapon(m.w);
        remote.yaw = m.y; remote.pitch = m.pi;
        // Replay locally for tracers, sound and destructible ability walls;
        // the gate stops it from damaging anyone here.
        this.replaying = true;
        shooting.fire(remote, null);
        this.replaying = false;
        return;
      }
      case 'h': {
        if (!local.alive || !WEAPONS[m.w]) return;
        shooting.applyDamage(remote.alive ? remote : null, local, m.dmg, m.z, Math.min(1, Math.max(0, m.pen)), m.w, true);
        return;
      }
      case 'd': {
        if (!remote.alive) return;
        remote.health.hp = 0;
        remote.deadTime = 0;
        remote.deaths++;
        const killerId = m.k === 'you' ? local.id : m.k === 'self' ? remote.id : -1;
        if (killerId === local.id) local.kills++;
        bus.emit('kill', { killerId, victimId: remote.id, weaponId: m.w, headshot: m.hs === 1, wallbang: false });
        if (this.isHost) this.onDeath(false);
        return;
      }
      case 'a': {
        if (!remote.alive) return;
        remote.pos.x = m.p[0]; remote.pos.y = m.p[1]; remote.pos.z = m.p[2];
        remote.yaw = m.y; remote.pitch = m.pi;
        // Trust the caster's charges: top the slot up so the cast always replays.
        const st = abilities.stateOf(remote);
        if (st) {
          const i = SLOT_INDEX[m.s];
          if (m.s === 'ultimate') st.ult = st.agent.abilities[3].ultPoints ?? 7;
          else st.charges[i] = Math.max(1, st.charges[i]);
        }
        const was = abilities.enabled;
        abilities.enabled = true;
        abilities.activate(remote, m.s);
        abilities.enabled = was;
        return;
      }
      case 'ph': {
        if (this.isHost) return;
        // Host's score is [host, guest]; ours is [local, remote].
        this.score[0] = m.sc[1]; this.score[1] = m.sc[0];
        const win = m.win === -1 ? -1 : m.win === 1 ? 0 : 1; // flip to local POV (0 = local)
        this.enterPhase(m.ph, m.r, m.tl, win);
        return;
      }
      case 'rm': this.rematchRemote = true; this.onEvent?.({ kind: 'rematchRequested' }); this.tryRematch(); return;
      case 'pi': this.send({ t: 'po', ts: m.ts }); return;
      case 'po': this.rtt = Math.max(0, Math.round(performance.now() - m.ts)); return;
      case 'bye': this.disconnect('Your opponent left the match.'); return;
    }
  }

  /** Damage gate installed on the ShootingSystem (see protocol.ts authority rules). */
  private gate = (attacker: Combatant | null, victim: Combatant, amount: number, zone: HitZone, armorPen: number, sourceId: string): boolean => {
    const { local, remote, bus } = this.d;
    const weapon = !!WEAPONS[sourceId];
    if (victim === remote) {
      if (attacker === local && weapon && !this.replaying && this.remotePresent) {
        this.send({ t: 'h', dmg: amount, z: zone, pen: armorPen, w: sourceId });
        // Local feedback (hitmarker, blood); the kill arrives as a 'd' message.
        bus.emit('hit', { attackerId: local.id, victimId: remote.id, zone, damage: amount, point: { x: remote.pos.x, y: remote.pos.y + 1.2, z: remote.pos.z }, killed: false });
      }
      return false;
    }
    if (victim === local && attacker === remote && weapon) return false;
    return true;
  };

  // ------------------------------------------------------------ round flow (host)
  private startMatch(): void {
    this.score[0] = 0; this.score[1] = 0;
    this.round = 0;
    this.rematchLocal = false; this.rematchRemote = false;
    this.round++;
    this.hostPhase('pre', DUEL.firstPreRoundTime);
  }

  private hostPhase(ph: DuelPhase, time: number, win = -1): void {
    // Wire format: score [host, guest], winner 0 host / 1 guest / −1 draw.
    this.send({ t: 'ph', ph, r: this.round, sc: [this.score[0], this.score[1]], tl: time, win });
    this.enterPhase(ph, this.round, time, win);
  }

  /** Host: someone died during a live round. */
  private onDeath(localDied: boolean): void {
    if (this.phase !== 'live') return;
    this.endRound(localDied ? 1 : 0);
  }

  /** Host: `win` 0 = host (local) won, 1 = guest won, −1 draw. */
  private endRound(win: number): void {
    if (win === 0) this.score[0]++;
    else if (win === 1) this.score[1]++;
    this.hostPhase('end', DUEL.roundEndTime, win);
  }

  private nextRoundOrFinish(): void {
    if (this.score[0] >= DUEL.roundsToWin || this.score[1] >= DUEL.roundsToWin) { this.hostPhase('matchEnd', 0, this.score[0] > this.score[1] ? 0 : 1); return; }
    this.round++;
    this.hostPhase('pre', DUEL.preRoundTime);
  }

  private tryRematch(): void {
    if (this.isHost && this.rematchLocal && this.rematchRemote && this.phase === 'matchEnd') this.startMatch();
  }

  // ------------------------------------------------------------ phases (both sides)
  /** `win`: 0 = local won, 1 = remote won, −1 = draw (local point of view). */
  private enterPhase(ph: DuelPhase, round: number, time: number, win: number): void {
    const prev = this.phase;
    this.phase = ph;
    this.round = round;
    this.timeLeft = time;
    if (ph === 'pre') {
      if (prev === 'matchEnd' || round === 1) { this.rematchLocal = false; this.rematchRemote = false; }
      this.resetRound();
      this.onEvent?.({ kind: 'pre', round });
    } else if (ph === 'live') {
      this.onEvent?.({ kind: 'live', round });
    } else if (ph === 'end') {
      this.onEvent?.({ kind: 'end', round, winner: win === 0 ? 'local' : win === 1 ? 'remote' : 'draw' });
    } else if (ph === 'matchEnd') {
      this.onEvent?.({ kind: 'matchEnd', won: this.score[0] > this.score[1] });
    }
  }

  /** Both players back to their spawns, full health, fresh kit. */
  private resetRound(): void {
    const { local, remote, abilities, map } = this.d;
    abilities.beginRound();
    const mine = this.isHost ? map.spawns.attackers[0] : map.spawns.defenders[0];
    const theirs = this.isHost ? map.spawns.defenders[0] : map.spawns.attackers[0];
    local.placeAt(mine[0], mine[1], mine[2], this.isHost ? Math.PI : 0);
    local.health.reset(DUEL.armor);
    local.loadout.primary = new WeaponInstance(WEAPONS[DUEL.primaries[this.primaryIdx]]);
    local.loadout.secondary ??= new WeaponInstance(WEAPONS.pistol);
    local.loadout.melee ??= new WeaponInstance(WEAPONS.knife);
    local.loadout.spike = null;
    for (const k of ['primary', 'secondary', 'melee'] as const) local.loadout[k]?.refill();
    local.activeSlot = 'primary';
    local.loadout.primary.equip();
    local.interact = false; local.ads = false;
    remote.placeAt(theirs[0], theirs[1], theirs[2], this.isHost ? 0 : Math.PI);
    remote.health.reset(DUEL.armor);
    this.remoteHp = remote.health.hp;
    const t = this.target;
    t.p.x = theirs[0]; t.p.y = theirs[1]; t.p.z = theirs[2]; t.v.x = t.v.y = t.v.z = 0; t.age = 0;
    // Full ability kit every round (ultimate points carry over).
    for (const c of [local, remote]) {
      const st = abilities.stateOf(c);
      if (!st) continue;
      for (let i = 0; i < 3; i++) st.charges[i] = st.agent.abilities[i].maxCharges;
      st.recharge = 0;
    }
  }

  // ------------------------------------------------------------ remote player
  private setRemoteWeapon(id: string): void {
    const def = WEAPONS[id];
    const r = this.d.remote;
    if (!def || r.weapon?.def.id === id) return;
    r.loadout.primary = new WeaponInstance(def);
    r.activeSlot = 'primary';
  }

  private hideRemote(): void {
    // Until the first state arrives, park the stand-in at its spawn (Game keeps it hidden: see remotePresent).
    const s = this.isHost ? this.d.map.spawns.defenders[0] : this.d.map.spawns.attackers[0];
    this.d.remote.placeAt(s[0], s[1], s[2], 0);
  }

  private snapRemote(): void {
    const b = this.d.remote.mover.body, t = this.target;
    b.pos.x = t.p.x; b.pos.y = t.p.y; b.pos.z = t.p.z;
  }

  /** Smoothly follows the latest remote state (with short extrapolation). */
  private updateRemote(dt: number): void {
    const r = this.d.remote, t = this.target;
    if (!t.has) return;
    t.age += dt;
    const ex = Math.min(t.age, DUEL.maxExtrapolate);
    const tx = t.p.x + t.v.x * ex, ty = t.p.y + (t.grounded ? 0 : t.v.y * ex), tz = t.p.z + t.v.z * ex;
    const b = r.mover.body;
    const dx = tx - b.pos.x, dy = ty - b.pos.y, dz = tz - b.pos.z;
    if (dx * dx + dy * dy + dz * dz > DUEL.snapDistance * DUEL.snapDistance) { b.pos.x = tx; b.pos.y = ty; b.pos.z = tz; }
    else {
      const k = 1 - Math.exp(-DUEL.smoothing * dt);
      b.pos.x += dx * k; b.pos.y += dy * k; b.pos.z += dz * k;
    }
    b.vel.x = t.v.x; b.vel.y = t.v.y; b.vel.z = t.v.z;
    b.grounded = t.grounded;
    r.mover.crouch = t.crouch; r.mover.crouching = t.crouch > 0.5;
    b.height = MOVEMENT.standHeight + (MOVEMENT.crouchHeight - MOVEMENT.standHeight) * t.crouch;
    let dyaw = t.yaw - r.yaw;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    const ka = 1 - Math.exp(-DUEL.smoothing * 1.5 * dt);
    r.yaw += dyaw * ka;
    r.pitch += (t.pitch - r.pitch) * ka;
    // Remote footsteps (running only — walking stays silent, as for everyone).
    const hs = horizontalSpeed(r.mover);
    if (r.alive && b.grounded && hs > 0.5) {
      this.stepDist += hs * dt;
      if (this.stepDist > 2.2) {
        this.stepDist = 0;
        if (hs > MOVEMENT.walkSpeed + 0.3 && t.crouch < 0.5) this.d.bus.emit('footstep', { id: r.id, pos: r.pos, loud: true });
      }
    }
  }

  private sendState(): void {
    const c = this.d.local, b = c.mover.body;
    const r2 = (x: number) => Math.round(x * 100) / 100;
    const r3 = (x: number) => Math.round(x * 1000) / 1000;
    this.send({
      t: 's', p: [r2(b.pos.x), r2(b.pos.y), r2(b.pos.z)], v: [r2(b.vel.x), r2(b.vel.y), r2(b.vel.z)],
      y: r3(c.yaw), pi: r3(c.pitch), c: r2(c.mover.crouch), g: b.grounded ? 1 : 0, w: c.weapon?.def.id ?? 'knife', a: c.ads ? 1 : 0, hp: c.health.hp,
    });
  }

  private disconnect(reason: string): void {
    if (this.phase === 'disconnected') return;
    this.phase = 'disconnected';
    this.d.abilities.enabled = false;
    if (this.d.link.open) this.d.link.close();
    this.onEvent?.({ kind: 'disconnected', reason });
  }

  dispose(): void {
    for (const u of this.unsub) u();
    this.unsub.length = 0;
    if (this.d.shooting.gate === this.gate) this.d.shooting.gate = null;
    this.d.link.onMessage = null; this.d.link.onClose = null;
  }
}

/** Slots in key order (for UI). */
export const DUEL_SLOTS = ABILITY_SLOTS;
