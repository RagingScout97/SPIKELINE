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
import { WEAPONS } from '../data/weapons';
import { Economy, type BuyResult } from './Economy';
import type { ShopItemId } from '../data/economy';
import { planBotBuys } from '../ai/BotBuyer';
import { AbilitySystem } from '../abilities/AbilitySystem';
import type { BotSituation } from '../abilities/types';
import { AGENTS } from '../data/agents';
import { ABILITY_TUNING } from '../data/abilities';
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
/** Bots that play the squad's sniper role (buy the Longbow when rich). */
const SNIPER_NAMES = new Set(['Ember', 'Viper']);

export interface MatchHooks {
  /** Creates a combatant (Game also builds its view). */
  createCombatant(name: string, team: TeamId, isPlayer: boolean): Combatant;
}

/**
 * Online play: who controls each combatant (in creation order). 'local' is
 * this machine's human, 'remote' another machine's human (moved by the
 * network), 'bot' the AI. Without a roster: the human + 4 bots vs 5 bots.
 */
export interface MatchSlot { name: string; side: TeamId; control: 'local' | 'remote' | 'bot'; agent: string }

export interface MatchOptions {
  roster?: readonly MatchSlot[];
  /**
   * False on an online client: the host runs the round flow, bots and spike;
   * this side only mirrors them (see net/sync.ts, SpikeNetAdapter).
   */
  simulate?: boolean;
  canSee?: (a: V3, b: V3) => boolean;
}

export class MatchController {
  readonly rounds: RoundManager;
  readonly spike: SpikeSystem;
  readonly economy = new Economy();
  readonly abilities: AbilitySystem;
  /** Per-bot countdown to its next ability decision. */
  private abilityThink = new Map<number, number>();
  private situation: BotSituation = {
    side: 'attackers', live: false, enemy: null, enemyDist: Infinity, lastEnemyPos: null, executing: false,
    sitePos: null, spikePlanted: false, spikePos: { x: 0, y: 0, z: 0 }, hp: 100, timeLeft: 0,
    enemiesAlive: 0, spikeDropped: false,
  };
  private siteCentres: Record<'A' | 'B', V3>;
  /** Spike was planted at some point this round (attackers' plant bonus). */
  private plantedThisRound = false;
  readonly players: Combatant[] = [];
  readonly human: Combatant;
  /** Combatants moved by another machine's player (online host). Never bots. */
  readonly remoteHumans = new Set<number>();
  /** False on an online client (state comes from the host). */
  readonly simulate: boolean;
  private agentOf = new Map<number, string>();
  private nav: BotNavigation;
  private directors: Record<TeamId, BotDirector>;
  private bots: BotController[] = [];
  private ctx: BotContext;
  /** Per-combatant round stats for the scoreboard. */
  readonly stats = new Map<number, { kills: number; deaths: number; assists: number; damage: number; plants: number; defuses: number }>();
  private damageThisRound = new Map<number, Set<number>>();
  private unsub: (() => void)[] = [];

  constructor(private bus: EventBus<GameEvents>, private world: CollisionWorld, private shooting: ShootingSystem,
    private map: MapDef, private rng: Rng, hooks: MatchHooks, opts: MatchOptions | ((a: V3, b: V3) => boolean) = {}) {
    if (typeof opts === 'function') opts = { canSee: opts };
    const canSee = opts.canSee;
    this.simulate = opts.simulate ?? true;
    this.rounds = new RoundManager(bus);
    this.spike = new SpikeSystem(map.sites, bus);

    // Squad 0 starts attacking (offline: the human's squad).
    const roster: readonly MatchSlot[] = opts.roster ?? [
      { name: 'You', side: 'attackers', control: 'local', agent: '' },
      ...ALLY_NAMES.map(n => ({ name: n, side: 'attackers' as TeamId, control: 'bot' as const, agent: '' })),
      ...ENEMY_NAMES.map(n => ({ name: n, side: 'defenders' as TeamId, control: 'bot' as const, agent: '' })),
    ];
    let human: Combatant | null = null;
    for (const slot of roster) {
      const c = hooks.createCombatant(slot.name, slot.side, slot.control === 'local');
      c.squad = slot.side === 'attackers' ? 0 : 1;
      if (slot.control === 'local') human = c;
      if (slot.control === 'remote') this.remoteHumans.add(c.id);
      if (slot.agent) this.agentOf.set(c.id, slot.agent);
      this.players.push(c);
    }
    this.human = human ?? this.players[0];
    for (const c of this.players) this.stats.set(c.id, { kills: 0, deaths: 0, assists: 0, damage: 0, plants: 0, defuses: 0 });

    this.abilities = new AbilitySystem(world, bus, rng, shooting, () => this.players,
      (map.ultOrbs ?? []).map(p => ({ x: p[0], y: p[1], z: p[2] })));
    const sc = (id: 'A' | 'B') => { const d = map.sites.find(x => x.id === id)!; return { x: (d.min[0] + d.max[0]) / 2, y: d.y, z: (d.min[1] + d.max[1]) / 2 }; };
    this.siteCentres = { A: sc('A'), B: sc('B') };
    // Bots see through neither walls nor smoke.
    const vision = canSee ?? ((a: V3, b: V3) => this.abilities.canSee(a, b));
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
    if (this.simulate) for (const c of this.players) if (this.isBot(c)) this.bots.push(new BotController(c, this.ctx, this.nav, this.directors[c.team]));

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
      this.economy.onKill(this.byId(e.killerId), this.byId(e.victimId));
      for (const id of this.damageThisRound.get(e.victimId) ?? []) {
        if (id !== e.killerId) { const a = this.stats.get(id); if (a) a.assists++; }
      }
    }));
    this.unsub.push(bus.on('spike', e => {
      if (e.kind === 'planted') { const s = this.stats.get(e.id); if (s) s.plants++; this.plantedThisRound = true; }
      if (e.kind === 'defused') { const s = this.stats.get(e.id); if (s) s.defuses++; }
      if (e.kind === 'detonated') this.detonate(e.pos);
    }));
    this.unsub.push(bus.on('round', e => {
      if (e.kind === 'buyStart') this.setupRound();
      else if (e.kind === 'liveStart' || e.kind === 'matchEnd') this.economy.open = false;
      else if (e.kind === 'roundEnd' && e.winner) {
        this.economy.open = false;
        this.economy.onRoundEnd(this.rounds.squadOf(e.winner), this.rounds.squadOf('attackers'), this.plantedThisRound, this.players);
      }
    }));
  }

  /**
   * Starts a fresh match (scores reset, round 1 buy phase). The human plays
   * `humanAgent`; bots get distinct agents within each squad.
   */
  start(humanAgent: string = AGENTS[0].id): void {
    this.assignAgents(humanAgent);
    for (const s of this.stats.values()) Object.assign(s, { kills: 0, deaths: 0, assists: 0, damage: 0, plants: 0, defuses: 0 });
    for (const c of this.players) { c.kills = 0; c.deaths = 0; for (const k of ['primary', 'secondary', 'melee', 'spike'] as const) c.loadout[k] = null; }
    this.rounds.startMatch(); // emits buyStart → setupRound
  }

  get phase(): RoundPhase { return this.rounds.phase; }
  /** AI-controlled (not this machine's human, not a remote human). */
  isBot(c: Combatant): boolean { return !c.isPlayer && !this.remoteHumans.has(c.id); }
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

  private assignAgents(humanAgent: string): void {
    for (const squad of [0, 1] as const) {
      const pool = AGENTS.map(a => a.id).filter(id => squad !== this.human.squad || id !== humanAgent);
      for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      let k = 0;
      for (const c of this.players) {
        if (c.squad !== squad) continue;
        const fixed = this.agentOf.get(c.id);
        this.abilities.setAgent(c, c.isPlayer ? humanAgent : fixed ?? pool[k++ % pool.length]);
      }
    }
  }

  private byId(id: number): Combatant | undefined { return this.players.find(c => c.id === id); }

  /** First round of a half: everyone starts from scratch with starting credits. */
  get pistolRound(): boolean { return this.rounds.round === 1 || this.rounds.round === RULES.halfLength + 1; }

  /** Buys a shop item for `c` (buy phase only). */
  buy(c: Combatant, id: ShopItemId): BuyResult { return this.economy.buy(c, id); }
  /** Sells back an item `c` bought this round. */
  sell(c: Combatant, id: ShopItemId): boolean { return this.economy.sell(c, id); }

  private setupRound(): void {
    this.damageThisRound.clear();
    this.plantedThisRound = false;
    const fresh = this.pistolRound;
    if (fresh) { this.economy.resetHalf(this.players.map(c => c.id)); this.abilities.resetHalf(); }
    this.economy.beginRound();
    this.abilities.beginRound();
    this.abilityThink.clear();
    const spawnIdx: Record<TeamId, number> = { attackers: 0, defenders: 0 };
    for (const c of this.players) {
      c.team = this.rounds.sideOf[c.squad];
      const spawns = this.map.spawns[c.team];
      const s = spawns[spawnIdx[c.team]++ % spawns.length];
      // Attackers spawn at −Z and face +Z (yaw π); defenders face −Z (yaw 0).
      c.placeAt(s[0], s[1], s[2], c.team === 'attackers' ? Math.PI : 0);
      // Survivors keep their guns and remaining armour; the dead (and everyone
      // at the start of a half) restart with the free pistol and knife.
      const survived = c.alive && !fresh;
      const keptArmor = survived ? c.health.armor : 0;
      if (!survived) { c.loadout.primary = null; c.loadout.secondary = null; }
      c.health.reset(keptArmor);
      c.interact = false; c.ads = false;
      c.loadout.secondary ??= new WeaponInstance(WEAPONS.pistol);
      c.loadout.melee ??= new WeaponInstance(WEAPONS.knife);
      c.loadout.spike = null;
      for (const k of ['primary', 'secondary'] as const) c.loadout[k]?.refill();
      c.activeSlot = c.loadout.primary ? 'primary' : 'secondary';
      c.weapon!.equip();
    }
    if (this.simulate) this.botsBuy();
    // Spike to a random attacker (bots and human alike). Online clients get the real carrier from the host.
    const attackers = this.players.filter(c => c.team === 'attackers');
    const carrier = attackers[Math.floor(this.rng() * attackers.length)];
    this.spike.reset(carrier);
    // Fresh directors/bots each round (sides may have swapped). Dispose the old
    // ones first so their bus listeners don't accumulate.
    this.disposeAi();
    if (!this.simulate) { this.bots = []; return; }
    this.directors.attackers = new BotDirector('attackers', this.ctx, this.nav);
    this.directors.defenders = new BotDirector('defenders', this.ctx, this.nav);
    this.bots = this.players.filter(c => this.isBot(c)).map(c => new BotController(c, this.ctx, this.nav, this.directors[c.team]));
    for (const b of this.bots) b.resetForRound();
    this.directors.attackers.onRoundStart(this.rounds.round);
    this.directors.defenders.onRoundStart(this.rounds.round);
  }

  /** Every bot spends its credits (squads decide together whether to save). */
  private botsBuy(): void {
    const avg: [number, number] = [0, 0], n: [number, number] = [0, 0];
    for (const c of this.players) { avg[c.squad] += this.economy.get(c.id); n[c.squad]++; }
    const need = RULES.roundsToWin - 1;
    for (const c of this.players) {
      if (!this.isBot(c)) continue;
      const other = c.squad === 0 ? 1 : 0;
      const items = planBotBuys({
        credits: this.economy.get(c.id),
        squadAvgCredits: avg[c.squad] / Math.max(1, n[c.squad]),
        pistolRound: this.pistolRound,
        decisive: this.rounds.score[other] >= need || this.rounds.round === RULES.halfLength,
        sniper: SNIPER_NAMES.has(c.name),
        heldPrimary: c.loadout.primary?.def.id ?? null,
        armor: c.health.armor,
      }, this.rng);
      for (const id of items) this.economy.buy(c, id);
      // Spend what's left on ability charges (cheapest first), keeping a small reserve.
      const reserve = this.pistolRound ? 0 : 200;
      for (const slot of ['ability1', 'ability2'] as const) {
        const def = this.abilities.defOf(c, slot);
        while (def && this.economy.get(c.id) - def.price >= reserve && this.abilities.buyCharge(c, slot, this.economy)) { /* buy up to max */ }
      }
    }
  }

  /** Advances the match. The human's input has already been applied by Game this frame. */
  update(dt: number): void {
    const phase = this.rounds.phase;
    if (phase === 'matchEnd') return;
    this.spike.update(dt, this.players, phase === 'live' || phase === 'planted');
    this.syncSpikeSlot();
    this.abilities.enabled = this.combatLive;
    this.directors.attackers.update(dt);
    this.directors.defenders.update(dt);
    this.abilities.preMove();
    for (const b of this.bots) b.update(dt);
    this.abilities.update(dt);
    this.botAbilities(dt);
    this.shareReveals(dt);
    for (const c of this.players) if (!c.alive) c.deadTime += dt;
    this.rounds.update(dt, this.alive('attackers'), this.alive('defenders'), this.spike);
  }

  /**
   * Online client: the host simulates; this keeps local bookkeeping going
   * (spike in slot 4, ability visuals, death timers).
   */
  clientUpdate(dt: number): void {
    this.syncSpikeSlot();
    this.abilities.enabled = this.combatLive;
    this.abilities.preMove();
    this.abilities.update(dt);
    for (const c of this.players) if (!c.alive) c.deadTime += dt;
  }

  /** Online host: a remote human left — the AI takes over their character. */
  replaceWithBot(c: Combatant): void {
    if (!this.remoteHumans.delete(c.id) || !this.simulate) return;
    c.interact = false;
    if (this.rounds.phase === 'matchEnd') return;
    const bot = new BotController(c, this.ctx, this.nav, this.directors[c.team]);
    bot.resetForRound();
    this.bots.push(bot);
  }

  /** Bots consider their abilities a few times per second. */
  private botAbilities(dt: number): void {
    if (!this.abilities.enabled) return;
    const s = this.situation;
    for (const b of this.bots) {
      const c = b.c;
      if (!c.alive) continue;
      const t = (this.abilityThink.get(c.id) ?? this.rng() * ABILITY_TUNING.botThinkInterval) - dt;
      if (t > 0) { this.abilityThink.set(c.id, t); continue; }
      this.abilityThink.set(c.id, ABILITY_TUNING.botThinkInterval);
      const dir = this.directors[c.team];
      s.side = c.team;
      s.live = this.rounds.phase === 'live' || this.rounds.phase === 'planted';
      s.enemy = b.targetInSight ? b.currentTarget : null;
      s.enemyDist = s.enemy ? Math.hypot(s.enemy.pos.x - c.pos.x, s.enemy.pos.z - c.pos.z) : Infinity;
      s.lastEnemyPos = b.lastEnemyPos ?? dir.recentSighting(8);
      s.executing = c.team === 'attackers' && dir.stage === 'execute';
      const site = c.team === 'attackers' ? dir.targetSite : this.nearestSite(c.pos);
      s.sitePos = site ? this.siteCentres[site] : null;
      s.spikePlanted = this.spike.phase === 'planted';
      s.spikePos = this.spike.pos;
      s.hp = c.health.hp;
      s.timeLeft = this.rounds.timeLeft;
      const team = dir.teamState();
      s.enemiesAlive = team.enemiesAlive;
      s.spikeDropped = team.spikeDropped;
      this.abilities.botThink(c, s);
    }
  }

  private nearestSite(p: V3): 'A' | 'B' {
    const a = this.siteCentres.A, b = this.siteCentres.B;
    return Math.hypot(p.x - a.x, p.z - a.z) <= Math.hypot(p.x - b.x, p.z - b.z) ? 'A' : 'B';
  }

  private revealTick = 0;
  /** Revealed enemies are called out to the revealing side's bots. */
  private shareReveals(dt: number): void {
    this.revealTick -= dt;
    if (this.revealTick > 0) return;
    this.revealTick = 0.25;
    for (const c of this.players) {
      if (!c.alive || c.status.reveal <= 0) continue;
      const other = c.team === 'attackers' ? 'defenders' : 'attackers';
      this.directors[other].reportEnemy(c.id, c.pos, false);
    }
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

  dispose(): void { this.disposeAi(); this.abilities.dispose(); for (const u of this.unsub) u(); }
}
