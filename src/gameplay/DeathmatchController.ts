/**
 * Instant-respawn modes vs bots: Team Deathmatch ('tdm', 5v5, team kill limit)
 * and Free for All ('ffa', 8 players, everyone hostile, personal kill limit).
 * Pure logic — rendering and the human's input live in Game.
 *
 * Flow: countdown (frozen at spawn) → live → matchEnd (kill limit or time limit).
 * Death → respawn after DEATHMATCH.respawnDelay at the safest spawn (farthest from
 * living enemies, not in their sight), with brief spawn protection that ends early
 * when the player fires. No economy: everyone spawns with a primary, the sidearm,
 * the knife and light armor; ability charges recharge over time.
 *
 * FFA hostility: every combatant gets its own squad (isHostile = other team or
 * other squad), so shooting, abilities, bot targeting and the minimap all treat
 * everyone as an enemy without special cases.
 *
 * Online sync: all match state is plain data in `state` (see DmState), and every
 * change is announced on the bus (dmStart / dmKill / dmRespawn / dmScore / dmMatchEnd).
 */
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';
import { isHostile, type Combatant } from '../entities/Combatant';
import type { CollisionWorld } from '../physics/CollisionWorld';
import type { DamageGate, ShootingSystem } from '../weapons/ShootingSystem';
import type { MapDef, Vec3T } from '../map/MapTypes';
import { WeaponInstance } from '../weapons/WeaponLogic';
import { WEAPONS } from '../data/weapons';
import { AbilitySystem } from '../abilities/AbilitySystem';
import type { BotSituation } from '../abilities/types';
import { AGENTS } from '../data/agents';
import { ABILITY_TUNING } from '../data/abilities';
import { DEATHMATCH, type DeathmatchRules } from '../data/deathmatch';
import type { TeamId } from '../data/teams';
import type { Rng } from '../utils/rng';
import type { BotContext, RoundPhase } from '../ai/BotTypes';
import type { SpikeInfo } from '../gameplay/SpikeSystem';
import { BotNavigation } from '../ai/BotNavigation';
import { BotController } from '../ai/BotController';
import { DeathmatchDirector } from '../ai/DeathmatchDirector';
import { MOVEMENT } from '../data/movement';
import type { V3 } from '../utils/math';
import type { MatchSlot } from './MatchController';

export type DmMode = 'tdm' | 'ffa';
export type DmPhase = 'countdown' | 'live' | 'matchEnd';

/** Per-player scoreboard + respawn state (plain data). */
export interface DmPlayerState {
  id: number;
  name: string;
  squad: number;
  team: TeamId;
  isPlayer: boolean;
  kills: number;
  deaths: number;
  assists: number;
  /** Kills since the last death. */
  streak: number;
  /** Seconds until respawn (0 while alive). */
  respawnIn: number;
  /** Seconds of spawn protection left. */
  protectedFor: number;
  /** Primary weapon id used at the next spawn. */
  primary: string;
}

export interface DmResult {
  reason: 'killLimit' | 'time';
  /** Winning squad (TDM: 0 / 1; FFA: the winner's own squad), null on a draw. */
  winnerSquad: number | null;
  /** FFA winner's id (TDM: null), null on a draw. */
  winnerId: number | null;
}

/** Everything a client needs to show (or a host needs to sync) the match. */
export interface DmState {
  mode: DmMode;
  map: string;
  phase: DmPhase;
  /** Countdown (phase 'countdown') or match time left (s). */
  timeLeft: number;
  countdown: number;
  killLimit: number;
  /** Team kills [squad 0, squad 1] (TDM; FFA keeps it at [0, 0]). */
  teamScore: [number, number];
  players: DmPlayerState[];
  result: DmResult | null;
}

export interface DeathmatchHooks {
  /** Creates a combatant (Game also builds its view). */
  createCombatant(name: string, team: TeamId, isPlayer: boolean): Combatant;
}

export interface DeathmatchOptions {
  /** Vision test for bots (default: abilities-aware line of sight). */
  canSee?: (a: V3, b: V3) => boolean;
  /** Override the rules (tests: short limits). */
  rules?: Partial<DeathmatchRules>;
  /** Override the countdown (tests: 0). */
  countdown?: number;
  /** Include a human player (default true). Headless sims use bots only. */
  human?: boolean;
  /**
   * Online: who controls each combatant, in creation order (TDM: side per slot;
   * FFA: everyone on their own squad). Replaces the default roster.
   */
  roster?: readonly MatchSlot[];
  /** False on an online client: the host runs scoring, respawns and bots (see DmNetAdapter). */
  simulate?: boolean;
}

const ALLY_NAMES = ['Kestrel', 'Bastion', 'Moss', 'Ember', 'Sable', 'Juniper', 'Pike'];
const ENEMY_NAMES = ['Viper', 'Granite', 'Halcyon', 'Rook', 'Quill', 'Tarn', 'Wren', 'Cinder'];

const NO_SPIKE: SpikeInfo = {
  phase: 'none', carrierId: -1, pos: { x: 0, y: -100, z: 0 }, site: null,
  plantProgress: 0, plantingId: -1, defuseProgress: 0, defusingId: -1, timer: 0,
};

const tmpEye: V3 = { x: 0, y: 0, z: 0 };
const tmpPt: V3 = { x: 0, y: 0, z: 0 };

/**
 * Safest spawn for `self`: maximises the distance to the nearest living enemy
 * (capped, so far-away spawns tie and a little jitter spreads them), skipping
 * occupied spots and penalising spots an enemy can see. Pure — unit-tested.
 */
export function pickSpawn(spawns: readonly Vec3T[], self: Combatant, all: readonly Combatant[], rng: Rng,
  canSee?: (a: V3, b: V3) => boolean): Vec3T {
  let best: Vec3T | null = null, bestScore = -Infinity;
  for (const p of spawns) {
    let occupied = false, minD = Infinity;
    for (const o of all) {
      if (o === self || !o.alive) continue;
      const d = Math.hypot(o.pos.x - p[0], o.pos.y - p[1], o.pos.z - p[2]);
      if (d < 1.2) occupied = true;
      if (isHostile(o, self) && d < minD) minD = d;
    }
    if (occupied) continue;
    let score = Math.min(minD, 30) + rng() * 2;
    if (minD < DEATHMATCH.spawnMinEnemyDist) score -= 100;
    if (canSee && minD < DEATHMATCH.spawnSightRange) {
      tmpPt.x = p[0]; tmpPt.y = p[1] + MOVEMENT.standEye; tmpPt.z = p[2];
      for (const o of all) {
        if (!o.alive || o === self || !isHostile(o, self)) continue;
        if (Math.hypot(o.pos.x - p[0], o.pos.z - p[2]) > DEATHMATCH.spawnSightRange) continue;
        if (canSee(o.eye(tmpEye), tmpPt)) { score -= DEATHMATCH.spawnSeenPenalty; break; }
      }
    }
    if (score > bestScore) { bestScore = score; best = p; }
  }
  return best ?? spawns[Math.floor(rng() * spawns.length) % spawns.length];
}

/** Facing from a point toward the map centre. */
const yawToCentre = (p: Vec3T) => Math.atan2(p[0], p[2]);

export class DeathmatchController {
  readonly mode: DmMode;
  readonly rules: DeathmatchRules;
  readonly abilities: AbilitySystem;
  readonly players: Combatant[] = [];
  readonly human: Combatant | null;
  readonly state: DmState;
  /** Online host: combatants moved by another machine's player (never bots). */
  readonly remoteHumans = new Set<number>();
  /** False on an online client (state comes from the host). */
  readonly simulate: boolean;
  private agentOf = new Map<number, string>();
  private readonly spawns: readonly Vec3T[];
  private readonly nav: BotNavigation;
  private readonly ctx: BotContext;
  private bots: BotController[] = [];
  private directors: DeathmatchDirector[] = [];
  private directorOf = new Map<number, DeathmatchDirector>();
  private byIdMap = new Map<number, Combatant>();
  private stat = new Map<number, DmPlayerState>();
  private recharge = new Map<number, [number, number, number]>();
  private damagedBy = new Map<number, Set<number>>();
  private abilityThink = new Map<number, number>();
  private readonly countdownTime: number;
  private prevGate: DamageGate | null;
  private unsub: (() => void)[] = [];
  private situation: BotSituation = {
    side: 'attackers', live: true, enemy: null, enemyDist: Infinity, lastEnemyPos: null, executing: false,
    sitePos: null, spikePlanted: false, spikePos: NO_SPIKE.pos, hp: 100, timeLeft: 0, enemiesAlive: 0, spikeDropped: false,
  };

  constructor(private bus: EventBus<GameEvents>, world: CollisionWorld, private shooting: ShootingSystem,
    private map: MapDef, private rng: Rng, hooks: DeathmatchHooks, mode: DmMode, opts: DeathmatchOptions = {}) {
    this.mode = mode;
    this.rules = { ...DEATHMATCH[mode] };
    for (const [k, v] of Object.entries(opts.rules ?? {})) if (v !== undefined) (this.rules as unknown as Record<string, number>)[k] = v as number;
    this.countdownTime = opts.countdown ?? DEATHMATCH.countdown;
    this.spawns = map.dmSpawns?.length ? map.dmSpawns : [...map.spawns.attackers, ...map.spawns.defenders];
    const withHuman = opts.human ?? true;
    this.simulate = opts.simulate ?? true;

    // ---- roster
    const n = this.rules.players;
    let human: Combatant | null = null;
    if (opts.roster) {
      opts.roster.forEach((slot, i) => {
        const team: TeamId = mode === 'tdm' ? slot.side : 'defenders';
        const c = hooks.createCombatant(slot.name, team, slot.control === 'local');
        c.squad = mode === 'tdm' ? (team === 'attackers' ? 0 : 1) : i;
        if (slot.control === 'local') human = c;
        if (slot.control === 'remote') this.remoteHumans.add(c.id);
        if (slot.agent) this.agentOf.set(c.id, slot.agent);
        this.players.push(c);
      });
    } else if (mode === 'tdm') {
      if (withHuman) { human = hooks.createCombatant('You', 'attackers', true); this.players.push(human); }
      for (let i = withHuman ? 1 : 0; i < n; i++) this.players.push(hooks.createCombatant(ALLY_NAMES[(withHuman ? i - 1 : i) % ALLY_NAMES.length], 'attackers', false));
      for (let i = 0; i < n; i++) this.players.push(hooks.createCombatant(ENEMY_NAMES[i % ENEMY_NAMES.length], 'defenders', false));
      for (const c of this.players) c.squad = c.team === 'attackers' ? 0 : 1;
    } else {
      if (withHuman) { human = hooks.createCombatant('You', 'attackers', true); this.players.push(human); }
      for (let i = withHuman ? 1 : 0; i < n; i++) this.players.push(hooks.createCombatant(ENEMY_NAMES[i % ENEMY_NAMES.length], 'defenders', false));
      this.players.forEach((c, i) => { c.squad = i; });
    }
    this.human = human;
    let botIdx = 0;
    for (const c of this.players) {
      this.byIdMap.set(c.id, c);
      const primary = !this.isBot(c) ? DEATHMATCH.primaries[0] : DEATHMATCH.botPrimaries[botIdx++ % DEATHMATCH.botPrimaries.length];
      this.stat.set(c.id, { id: c.id, name: c.name, squad: c.squad, team: c.team, isPlayer: c.isPlayer, kills: 0, deaths: 0, assists: 0, streak: 0, respawnIn: 0, protectedFor: 0, primary });
    }
    this.state = {
      mode, map: map.name, phase: 'countdown', timeLeft: this.rules.timeLimit, countdown: this.countdownTime,
      killLimit: this.rules.killLimit, teamScore: [0, 0], players: [...this.stat.values()], result: null,
    };

    this.abilities = new AbilitySystem(world, bus, rng, shooting, () => this.players, (map.ultOrbs ?? []).map(p => ({ x: p[0], y: p[1], z: p[2] })));
    const vision = opts.canSee ?? ((a: V3, b: V3) => this.abilities.canSee(a, b));
    this.ctx = {
      world, map, shooting, bus, rng,
      combatants: () => this.players,
      spike: NO_SPIKE,
      phase: (): RoundPhase => (this.state.phase === 'live' ? 'live' : this.state.phase === 'countdown' ? 'buy' : 'matchEnd'),
      timeLeft: () => this.state.timeLeft,
      canSee: vision,
      // Spawn-protected players are invisible to bots until they fire or protection runs out.
      ignore: (e: Combatant) => (this.stat.get(e.id)?.protectedFor ?? 0) > 0,
    };
    this.nav = new BotNavigation(map, world);
    this.buildAi();

    // ---- spawn protection: a damage gate in front of whatever gate is installed (online play).
    this.prevGate = shooting.gate;
    shooting.gate = (attacker, victim, amount, zone, pen, src) => {
      if ((this.stat.get(victim.id)?.protectedFor ?? 0) > 0) return false;
      if (attacker && attacker !== victim && (this.stat.get(attacker.id)?.protectedFor ?? 0) > 0) return false;
      return this.prevGate ? this.prevGate(attacker, victim, amount, zone, pen, src) : true;
    };

    this.unsub.push(bus.on('shot', e => { const s = this.stat.get(e.shooterId); if (s) s.protectedFor = 0; }));
    this.unsub.push(bus.on('hit', e => {
      if (e.attackerId < 0 || e.attackerId === e.victimId) return;
      let set = this.damagedBy.get(e.victimId);
      if (!set) { set = new Set(); this.damagedBy.set(e.victimId, set); }
      set.add(e.attackerId);
    }));
    this.unsub.push(bus.on('kill', e => this.onKill(e)));
  }

  private buildAi(): void {
    for (const b of this.bots) b.dispose();
    for (const d of this.directors) d.dispose();
    this.bots = []; this.directors = []; this.directorOf.clear();
    if (!this.simulate) return;
    this.teamDirs.clear();
    for (const c of this.players) if (this.isBot(c)) this.addBot(c);
  }

  private teamDirs = new Map<number, DeathmatchDirector>();
  private addBot(c: Combatant): BotController {
    let d = this.mode === 'tdm' ? this.teamDirs.get(c.squad) : undefined;
    if (!d) { d = new DeathmatchDirector(this.ctx, this.nav); this.directors.push(d); if (this.mode === 'tdm') this.teamDirs.set(c.squad, d); }
    this.directorOf.set(c.id, d);
    const b = new BotController(c, this.ctx, this.nav, d);
    this.bots.push(b);
    return b;
  }

  /** AI-controlled (not this machine's human, not a remote human). */
  isBot(c: Combatant): boolean { return !c.isPlayer && !this.remoteHumans.has(c.id); }

  /** Online host: a remote human left — the AI takes over their character. */
  replaceWithBot(c: Combatant): void {
    if (!this.remoteHumans.delete(c.id) || !this.simulate) return;
    c.interact = false;
    if (this.state.phase !== 'matchEnd') this.addBot(c).resetForRound();
  }

  /**
   * Online client: the host runs the match; this keeps local bookkeeping going
   * (ability visuals, death timers).
   */
  clientUpdate(dt: number): void {
    this.abilities.enabled = this.state.phase === 'live';
    this.abilities.preMove();
    this.abilities.update(dt);
    for (const c of this.players) if (!c.alive) c.deadTime += dt;
  }

  /** Online client: the host respawned our player — fresh deathmatch loadout here too. */
  equipSpawnLoadout(c: Combatant): void { this.equip(c); }

  // ------------------------------------------------------------------ flow
  /** Starts (or restarts) the match: scores reset, everyone at a spawn, countdown. */
  start(humanAgent: string = AGENTS[0].id): void {
    this.assignAgents(humanAgent);
    const s = this.state;
    s.phase = this.countdownTime > 0 ? 'countdown' : 'live';
    s.countdown = this.countdownTime;
    s.timeLeft = this.rules.timeLimit;
    s.teamScore[0] = 0; s.teamScore[1] = 0;
    s.result = null;
    this.damagedBy.clear();
    this.abilities.beginRound();
    for (const st of this.stat.values()) Object.assign(st, { kills: 0, deaths: 0, assists: 0, streak: 0, respawnIn: 0, protectedFor: 0 });
    for (const c of this.players) { c.kills = 0; c.deaths = 0; c.loadout.spike = null; }
    this.buildAi();
    // Opening spawns: TDM by side; FFA spread out greedily (max-min distance).
    const placed: Vec3T[] = [];
    const side: Record<TeamId, number> = { attackers: 0, defenders: 0 };
    const order = [...this.spawns];
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    for (const c of this.players) {
      let p: Vec3T;
      if (this.mode === 'tdm') {
        const list = this.map.spawns[c.team];
        p = list[side[c.team]++ % list.length];
      } else {
        p = order[0];
        let bestD = -1;
        for (const q of order) {
          if (placed.includes(q)) continue;
          const d = placed.length ? Math.min(...placed.map(o => Math.hypot(o[0] - q[0], o[2] - q[2]))) : Infinity;
          if (d > bestD) { bestD = d; p = q; }
          if (!placed.length) break;
        }
      }
      placed.push(p);
      this.place(c, p, false);
    }
    for (const b of this.bots) b.resetForRound();
    if (s.phase === 'live') this.protectAll();
    this.bus.emit('dmStart', { mode: this.mode, killLimit: this.rules.killLimit, timeLimit: this.rules.timeLimit });
    this.emitScore(-1);
  }

  /** Opening spawns get the same protection as respawns once the fight starts. */
  private protectAll(): void {
    for (const st of this.stat.values()) st.protectedFor = DEATHMATCH.spawnProtection;
  }

  get phase(): DmPhase { return this.state.phase; }
  /** Frozen at spawn during the countdown and after the match. */
  get movementLocked(): boolean { return this.state.phase !== 'live'; }
  get combatLive(): boolean { return this.state.phase === 'live'; }

  /** Scoreboard / respawn state of one combatant. */
  statOf(id: number): DmPlayerState | undefined { return this.stat.get(id); }

  /** Plain JSON copy of the match state (online sync, debug). */
  snapshot(): DmState { return JSON.parse(JSON.stringify(this.state)) as DmState; }

  /**
   * Human weapon choice (B cycles): applied at once while spawn-protected / in the
   * countdown, else at the next respawn. Returns the chosen weapon id.
   */
  cyclePrimary(c: Combatant): string {
    const st = this.stat.get(c.id)!;
    const list = DEATHMATCH.primaries as readonly string[];
    st.primary = list[(list.indexOf(st.primary) + 1) % list.length];
    if (c.alive && (st.protectedFor > 0 || this.state.phase === 'countdown')) {
      c.loadout.primary = new WeaponInstance(WEAPONS[st.primary]);
      c.activeSlot = 'primary';
      c.loadout.primary.equip();
    }
    return st.primary;
  }

  /** Advances the match. The human's input has already been applied by Game this frame. */
  update(dt: number): void {
    const s = this.state;
    if (s.phase === 'matchEnd') return;
    if (s.phase === 'countdown') {
      s.countdown -= dt;
      this.abilities.enabled = false;
      for (const b of this.bots) b.update(dt); // idle: keeps weapons ticking
      if (s.countdown <= 0) { s.countdown = 0; s.phase = 'live'; this.protectAll(); }
      return;
    }
    s.timeLeft = Math.max(0, s.timeLeft - dt);
    this.abilities.enabled = true;
    for (const d of this.directors) d.update(dt);
    this.abilities.preMove();
    for (const b of this.bots) b.update(dt);
    this.abilities.update(dt);
    this.botAbilities(dt);
    this.rechargeAbilities(dt);
    for (const c of this.players) {
      const st = this.stat.get(c.id)!;
      if (st.protectedFor > 0) st.protectedFor = Math.max(0, st.protectedFor - dt);
      if (c.alive) { st.respawnIn = 0; continue; }
      c.deadTime += dt;
      st.respawnIn = Math.max(0, DEATHMATCH.respawnDelay - c.deadTime);
      if (st.respawnIn <= 0) this.respawn(c);
    }
    if (s.timeLeft <= 0) this.end('time');
  }

  // ------------------------------------------------------------------ spawning
  private respawn(c: Combatant): void {
    const p = pickSpawn(this.spawns, c, this.players, this.rng, this.ctx.canSee);
    this.place(c, p, true);
    const st = this.stat.get(c.id)!;
    st.protectedFor = DEATHMATCH.spawnProtection;
    this.damagedBy.delete(c.id);
    const bot = this.bots.find(b => b.c === c);
    if (bot) { bot.resetForRound(); this.directorOf.get(c.id)?.reset(c); }
    this.bus.emit('dmRespawn', { id: c.id, pos: { x: p[0], y: p[1], z: p[2] }, yaw: c.yaw, protectFor: st.protectedFor });
  }

  /** Puts `c` at `p` with full health, light armor and the deathmatch loadout. */
  private place(c: Combatant, p: Vec3T, emit: boolean): void {
    c.placeAt(p[0], p[1], p[2], yawToCentre(p));
    this.equip(c);
    if (emit) this.bus.emit('spawn', { id: c.id });
  }

  private equip(c: Combatant): void {
    c.health.reset(DEATHMATCH.armor);
    c.status.clear();
    c.interact = false; c.ads = false;
    const st = this.stat.get(c.id)!;
    st.respawnIn = 0;
    c.loadout.primary = new WeaponInstance(WEAPONS[st.primary]);
    c.loadout.secondary = new WeaponInstance(WEAPONS.pistol);
    c.loadout.melee = new WeaponInstance(WEAPONS.knife);
    c.loadout.spike = null;
    c.activeSlot = 'primary';
    c.loadout.primary.equip();
  }

  // ------------------------------------------------------------------ scoring
  private onKill(e: GameEvents['kill']): void {
    if (this.state.phase !== 'live' || !this.simulate) return;
    const v = this.byIdMap.get(e.victimId);
    const vs = this.stat.get(e.victimId);
    if (!v || !vs) return;
    vs.deaths++; vs.streak = 0; vs.respawnIn = DEATHMATCH.respawnDelay;
    const k = this.byIdMap.get(e.killerId);
    for (const id of this.damagedBy.get(v.id) ?? []) {
      if (id !== e.killerId) { const a = this.stat.get(id); if (a) a.assists++; }
    }
    this.damagedBy.delete(v.id);
    if (!k || k === v || !isHostile(k, v)) { this.emitScore(-1); return; }
    const ks = this.stat.get(k.id)!;
    ks.kills++; ks.streak++;
    if (this.mode === 'tdm') this.state.teamScore[k.squad as 0 | 1]++;
    this.bus.emit('dmKill', { mode: this.mode, killerId: k.id, victimId: v.id, weaponId: e.weaponId, headshot: e.headshot, killerKills: ks.kills });
    this.emitScore(k.id);
    const reached = this.mode === 'tdm' ? this.state.teamScore[k.squad as 0 | 1] >= this.rules.killLimit : ks.kills >= this.rules.killLimit;
    if (reached) this.end('killLimit');
  }

  /** FFA leader (most kills, fewest deaths), or null with nobody on the board. */
  leader(): DmPlayerState | null {
    let best: DmPlayerState | null = null;
    for (const st of this.stat.values()) if (!best || st.kills > best.kills || (st.kills === best.kills && st.deaths < best.deaths)) best = st;
    return best;
  }

  /** 1-based FFA placement of a player (ties share a place). */
  placeOf(id: number): number {
    const me = this.stat.get(id);
    if (!me) return 0;
    let n = 1;
    for (const st of this.stat.values()) if (st.kills > me.kills) n++;
    return n;
  }

  private emitScore(changedId: number): void {
    const lead = this.leader();
    this.bus.emit('dmScore', { mode: this.mode, teamScore: [this.state.teamScore[0], this.state.teamScore[1]],
      leaderId: changedId >= 0 && lead ? lead.id : lead?.id ?? -1, leaderKills: lead?.kills ?? 0 });
  }

  private end(reason: DmResult['reason']): void {
    const s = this.state;
    if (s.phase === 'matchEnd') return;
    let winnerSquad: number | null = null, winnerId: number | null = null;
    if (this.mode === 'tdm') {
      winnerSquad = s.teamScore[0] > s.teamScore[1] ? 0 : s.teamScore[1] > s.teamScore[0] ? 1 : null;
    } else {
      const lead = this.leader();
      const tied = lead && [...this.stat.values()].some(st => st !== lead && st.kills === lead.kills);
      if (lead && !tied) { winnerId = lead.id; winnerSquad = lead.squad; }
    }
    s.phase = 'matchEnd';
    s.result = { reason, winnerSquad, winnerId };
    this.abilities.enabled = false;
    for (const c of this.players) { c.interact = false; c.ads = false; }
    this.bus.emit('dmMatchEnd', { mode: this.mode, reason, winnerSquad, winnerId, teamScore: [s.teamScore[0], s.teamScore[1]] });
  }

  /** Did the human win (TDM: their team; FFA: first place)? */
  humanWon(): boolean {
    const r = this.state.result, h = this.human;
    if (!r || !h) return false;
    return this.mode === 'tdm' ? r.winnerSquad === h.squad : r.winnerId === h.id;
  }

  // ------------------------------------------------------------------ abilities
  private assignAgents(humanAgent: string): void {
    const pool = AGENTS.map(a => a.id);
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    let k = 0;
    for (const c of this.players) {
      this.abilities.setAgent(c, c.isPlayer ? humanAgent : this.agentOf.get(c.id) ?? pool[k++ % pool.length]);

      const st = this.abilities.stateOf(c)!;
      // No buying: one charge of each basic ability to start, the rest recharges.
      for (let i = 0; i < 2; i++) st.charges[i] = Math.max(st.charges[i], Math.min(1, st.agent.abilities[i].maxCharges));
      this.recharge.set(c.id, [0, 0, 0]);
    }
  }

  /** Basic abilities (and signatures without their own recharge) regain charges over time. */
  private rechargeAbilities(dt: number): void {
    for (const c of this.players) {
      const st = this.abilities.stateOf(c), t = this.recharge.get(c.id);
      if (!st || !t) continue;
      for (let i = 0; i < 3; i++) {
        const def = st.agent.abilities[i];
        if (st.charges[i] >= def.maxCharges || (i === 2 && def.recharge > 0)) { t[i] = 0; continue; }
        t[i] += dt;
        if (t[i] >= DEATHMATCH.abilityRecharge[i]) { t[i] = 0; st.charges[i]++; }
      }
    }
  }

  /** Seconds until slot `i` (0..2) regains a charge, or 0 when full / not recharging. */
  rechargeLeft(c: Combatant, i: number): number {
    const t = this.recharge.get(c.id);
    const st = this.abilities.stateOf(c);
    if (!t || !st || st.charges[i] >= st.agent.abilities[i].maxCharges) return 0;
    return Math.max(0, DEATHMATCH.abilityRecharge[i] - t[i]);
  }

  /** Bots consider their abilities a few times per second. */
  private botAbilities(dt: number): void {
    const s = this.situation;
    for (const b of this.bots) {
      const c = b.c;
      if (!c.alive) continue;
      const t = (this.abilityThink.get(c.id) ?? this.rng() * ABILITY_TUNING.botThinkInterval) - dt;
      if (t > 0) { this.abilityThink.set(c.id, t); continue; }
      this.abilityThink.set(c.id, ABILITY_TUNING.botThinkInterval);
      s.side = c.team;
      s.live = true;
      s.enemy = b.targetInSight ? b.currentTarget : null;
      s.enemyDist = s.enemy ? Math.hypot(s.enemy.pos.x - c.pos.x, s.enemy.pos.z - c.pos.z) : Infinity;
      s.lastEnemyPos = b.lastEnemyPos ?? this.directorOf.get(c.id)?.recentIntel(8) ?? null;
      s.hp = c.health.hp;
      s.timeLeft = this.state.timeLeft;
      let enemies = 0;
      for (const o of this.players) if (o.alive && isHostile(o, c)) enemies++;
      s.enemiesAlive = enemies;
      this.abilities.botThink(c, s);
    }
  }

  /** Bot brains (tests, debug). */
  get botControllers(): readonly BotController[] { return this.bots; }

  dispose(): void {
    for (const b of this.bots) b.dispose();
    for (const d of this.directors) d.dispose();
    this.abilities.dispose();
    for (const u of this.unsub) u();
    this.shooting.gate = this.prevGate;
  }
}
