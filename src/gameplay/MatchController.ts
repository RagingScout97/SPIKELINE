/**
 * 5v5 match orchestration (TeamManager role): builds both squads, runs the
 * RoundManager + SpikeSystem, drives the bot AI and resets everyone between
 * rounds. Pure logic — rendering and the human's input live in Game.
 */
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';
import { Combatant } from '../entities/Combatant';
import type { CollisionWorld } from '../physics/CollisionWorld';
import type { ShootingSystem } from '../weapons/ShootingSystem';
import type { MapDef } from '../map/MapTypes';
import { RoundManager, type Squad } from './RoundManager';
import { SpikeSystem } from './SpikeSystem';
import { WeaponInstance } from '../weapons/WeaponLogic';
import { WEAPONS, ARMOR } from '../data/weapons';
import { RULES } from '../data/rules';
import { GAME } from '../data/game';
import type { TeamId } from '../data/teams';
import type { Rng } from '../utils/rng';
import type { BotContext, RoundPhase } from '../ai/BotTypes';
import { BotNavigation } from '../ai/BotNavigation';
import { BotDirector } from '../ai/BotDirector';
import { BotController } from '../ai/BotController';
import { MASK } from '../physics/CollisionWorld';
import type { V3 } from '../utils/math';

/** Original callsigns for bots. */
const ALLY_NAMES = ['Kestrel', 'Bastion', 'Moss', 'Ember'];
const ENEMY_NAMES = ['Viper', 'Granite', 'Halcyon', 'Rook', 'Quill'];
/** Stage 2 stand-in for the economy: primaries handed out per round until the buy menu exists. */
const STAGE2_PRIMARIES = ['rifle', 'rifle', 'smg', 'shotgun', 'sniper'] as const;

export interface MatchHooks {
  /** Creates a combatant (Game also builds its view). */
  createCombatant(name: string, team: TeamId, isPlayer: boolean): Combatant;
}

export class MatchController {
  readonly rounds: RoundManager;
  readonly spike: SpikeSystem;
  readonly players: Combatant[] = [];
  readonly human: Combatant;
  private nav: BotNavigation;
  private directors: Record<TeamId, BotDirector>;
  private bots: BotController[] = [];
  private ctx: BotContext;
  /** Per-combatant round stats for the scoreboard. */
  readonly stats = new Map<number, { kills: number; deaths: number; assists: number; damage: number; plants: number; defuses: number }>();
  private damageThisRound = new Map<number, Set<number>>();
  private unsub: (() => void)[] = [];

  constructor(private bus: EventBus<GameEvents>, private world: CollisionWorld, private shooting: ShootingSystem,
    private map: MapDef, private rng: Rng, hooks: MatchHooks, canSee?: (a: V3, b: V3) => boolean) {
    this.rounds = new RoundManager(bus);
    this.spike = new SpikeSystem(map.sites, bus);

    // Squad 0 = the human's squad (starts attacking).
    this.human = hooks.createCombatant('You', 'attackers', true);
    this.human.squad = 0;
    this.players.push(this.human);
    for (const n of ALLY_NAMES) { const c = hooks.createCombatant(n, 'attackers', false); c.squad = 0; this.players.push(c); }
    for (const n of ENEMY_NAMES) { const c = hooks.createCombatant(n, 'defenders', false); c.squad = 1; this.players.push(c); }
    for (const c of this.players) this.stats.set(c.id, { kills: 0, deaths: 0, assists: 0, damage: 0, plants: 0, defuses: 0 });

    const vision = canSee ?? ((a: V3, b: V3) => this.world.lineClear(a, b, MASK.VISION));
    this.ctx = {
      world, map, shooting, bus, rng,
      combatants: () => this.players,
      spike: this.spike,
      phase: (): RoundPhase => this.rounds.phase,
      timeLeft: () => this.rounds.timeLeft,
      canSee: vision,
    };
    this.nav = new BotNavigation(map, world);
    this.directors = {
      attackers: new BotDirector('attackers', this.ctx, this.nav),
      defenders: new BotDirector('defenders', this.ctx, this.nav),
    };
    for (const c of this.players) if (!c.isPlayer) this.bots.push(new BotController(c, this.ctx, this.nav, this.directors[c.team]));

    // Stats.
    this.unsub.push(bus.on('hit', e => {
      const s = this.stats.get(e.attackerId);
      if (s && e.attackerId !== e.victimId) s.damage += e.damage;
      if (e.attackerId >= 0) {
        let set = this.damageThisRound.get(e.victimId);
        if (!set) { set = new Set(); this.damageThisRound.set(e.victimId, set); }
        set.add(e.attackerId);
      }
    }));
    this.unsub.push(bus.on('kill', e => {
      const k = this.stats.get(e.killerId), v = this.stats.get(e.victimId);
      if (k && e.killerId !== e.victimId) k.kills++;
      if (v) v.deaths++;
      for (const id of this.damageThisRound.get(e.victimId) ?? []) {
        if (id !== e.killerId) { const a = this.stats.get(id); if (a) a.assists++; }
      }
    }));
    this.unsub.push(bus.on('spike', e => {
      if (e.kind === 'planted') { const s = this.stats.get(e.id); if (s) s.plants++; }
      if (e.kind === 'defused') { const s = this.stats.get(e.id); if (s) s.defuses++; }
      if (e.kind === 'detonated') this.detonate(e.pos);
    }));
    this.unsub.push(bus.on('round', e => { if (e.kind === 'buyStart') this.setupRound(); }));
  }

  /** Starts a fresh match (scores reset, round 1 buy phase). */
  start(): void {
    for (const s of this.stats.values()) Object.assign(s, { kills: 0, deaths: 0, assists: 0, damage: 0, plants: 0, defuses: 0 });
    for (const c of this.players) { c.kills = 0; c.deaths = 0; for (const k of ['primary', 'secondary', 'melee', 'spike'] as const) c.loadout[k] = null; }
    this.rounds.startMatch(); // emits buyStart → setupRound
  }

  get phase(): RoundPhase { return this.rounds.phase; }
  /** Movement is frozen during the buy phase (spawn barrier stand-in). */
  get movementLocked(): boolean { return this.rounds.phase === 'buy' || this.rounds.phase === 'matchEnd'; }
  /** Weapons are only live while the round is running (and during round-end exit frags). */
  get combatLive(): boolean { return this.rounds.phase === 'live' || this.rounds.phase === 'planted' || this.rounds.phase === 'roundEnd'; }

  sideOfSquad(s: Squad): TeamId { return this.rounds.sideOf[s]; }

  alive(side: TeamId): number {
    let n = 0;
    for (const c of this.players) if (c.alive && c.team === side) n++;
    return n;
  }

  private setupRound(): void {
    this.damageThisRound.clear();
    const spawnIdx: Record<TeamId, number> = { attackers: 0, defenders: 0 };
    for (const c of this.players) {
      c.team = this.rounds.sideOf[c.squad];
      const spawns = this.map.spawns[c.team];
      const s = spawns[spawnIdx[c.team]++ % spawns.length];
      // Attackers spawn at −Z and face +Z (yaw π); defenders face −Z (yaw 0).
      c.placeAt(s[0], s[1], s[2], c.team === 'attackers' ? Math.PI : 0);
      const survived = c.alive && this.rounds.round > 1 && this.rounds.round !== RULES.halfLength + 1;
      c.health.reset(survived ? Math.max(c.health.armor, 0) : 0);
      c.health.armor = Math.max(c.health.armor, ARMOR.light.value);
      c.interact = false; c.ads = false;
      // Stage 2 loadout (Stage 3 economy replaces this): keep a surviving primary, else hand one out.
      if (!survived || !c.loadout.primary) {
        const id = c.isPlayer ? 'rifle' : STAGE2_PRIMARIES[Math.floor(this.rng() * STAGE2_PRIMARIES.length)];
        c.loadout.primary = new WeaponInstance(WEAPONS[id]);
      }
      c.loadout.secondary ??= new WeaponInstance(WEAPONS.pistol);
      c.loadout.melee ??= new WeaponInstance(WEAPONS.knife);
      c.loadout.spike = null;
      for (const k of ['primary', 'secondary'] as const) c.loadout[k]?.refill();
      c.activeSlot = 'primary';
      c.loadout.primary.equip();
    }
    // Spike to a random attacker (bots and human alike).
    const attackers = this.players.filter(c => c.team === 'attackers');
    const carrier = attackers[Math.floor(this.rng() * attackers.length)];
    this.spike.reset(carrier);
    // Fresh directors/bots each round (sides may have swapped). Dispose the old
    // ones first so their bus listeners don't accumulate.
    this.disposeAi();
    this.directors.attackers = new BotDirector('attackers', this.ctx, this.nav);
    this.directors.defenders = new BotDirector('defenders', this.ctx, this.nav);
    this.bots = this.players.filter(c => !c.isPlayer).map(c => new BotController(c, this.ctx, this.nav, this.directors[c.team]));
    for (const b of this.bots) b.resetForRound();
    this.directors.attackers.onRoundStart(this.rounds.round);
    this.directors.defenders.onRoundStart(this.rounds.round);
  }

  /** Advances the match. The human's input has already been applied by Game this frame. */
  update(dt: number): void {
    const phase = this.rounds.phase;
    if (phase === 'matchEnd') return;
    this.spike.update(dt, this.players, phase === 'live' || phase === 'planted');
    this.syncSpikeSlot();
    this.directors.attackers.update(dt);
    this.directors.defenders.update(dt);
    for (const b of this.bots) b.update(dt);
    for (const c of this.players) if (!c.alive) c.deadTime += dt;
    this.rounds.update(dt, this.alive('attackers'), this.alive('defenders'), this.spike);
  }

  /** The spike appears in slot 4 of whoever carries it. */
  private syncSpikeSlot(): void {
    for (const c of this.players) {
      const carrying = this.spike.phase === 'carried' && this.spike.carrierId === c.id;
      if (carrying && !c.loadout.spike) c.loadout.spike = new WeaponInstance(WEAPONS.spike);
      if (!carrying && c.loadout.spike) {
        c.loadout.spike = null;
        if (c.activeSlot === 'spike') { c.activeSlot = c.loadout.primary ? 'primary' : 'secondary'; c.weapon?.equip(); }
      }
    }
  }

  /** Spike explosion kills everyone in the blast radius. */
  private detonate(pos: V3): void {
    for (const c of this.players) {
      if (!c.alive) continue;
      if (Math.hypot(c.pos.x - pos.x, c.pos.y - pos.y, c.pos.z - pos.z) <= RULES.spikeBlastRadius) {
        this.shooting.applyDamage(null, c, GAME.maxHealth * 10, 'body', 1, 'spike');
      }
    }
  }

  private disposeAi(): void {
    for (const b of this.bots) b.dispose();
    this.directors.attackers.dispose();
    this.directors.defenders.dispose();
  }

  dispose(): void { this.disposeAi(); for (const u of this.unsub) u(); }
}
