/**
 * Team tactics for one side. The director turns the round situation into a plan
 * (`BotPlan`) per bot; BotControllers follow the plan and handle the moment-to-moment
 * fighting themselves. Pure logic — no three.js, no DOM.
 *
 * Attackers: pick a site and a round plan per round (seeded, weights in
 * BOT_TACTICS.planWeights):
 *   default — main group (with the carrier) down the site's main lane, one lurker
 *             staged on another site's lane (silent, cuts rotations, joins late),
 *             a slow execute after a random extra delay;
 *   rush    — everyone down the main lane, no staging;
 *   split   — main group + a flank group through the site's connector lane,
 *             staged out of sight, executing together.
 * After the execute the carrier plants (slightly behind the entry), then everyone
 * holds post-plant spots watching the spike. A dropped spike is fetched by the
 * nearest attacker (sticky until picked up). A man advantage executes at once.
 *
 * Defenders: one anchor per site (on its main entrance), a mid / rotator, then
 * supports on each site's connector. Holds come with a few nearby alternative
 * points (`BotPlan.alts`) the controller shifts between. When reports (sightings /
 * footsteps / reveals / plant sound) heat one site up, the rotator and the cold
 * site's support rotate there (the anchor only on strong evidence). After a plant:
 * retake (group up, nearest bot defuses), or save when outnumbered / out of time.
 *
 * Everything is derived from MapDef sites + nav tags (choke, mid, cover,
 * platform, site<ID>, attackerSpawn, defenderSpawn), so it works on any map.
 *
 * Game usage: one director per side, `onRoundStart(round)` after spawning and
 * resetting the spike, `update(dt)` every frame before the controllers.
 */
import type { BotContext } from './BotTypes';
import type { BotNavigation } from './BotNavigation';
import type { Combatant } from '../entities/Combatant';
import type { TeamId } from '../data/teams';
import type { MapSiteDef } from '../map/MapTypes';
import { BOTS, BOT_TACTICS as T } from '../data/bots';
import { RULES } from '../data/rules';
import { MOVEMENT } from '../data/movement';
import type { V3 } from '../utils/math';

export type BotPlanKind = 'hold' | 'move' | 'plant' | 'defuse';

/** What the team wants one bot to do right now. */
export interface BotPlan {
  /** hold = go to `pos` and watch `look`; move = go to `pos`; plant/defuse = go there and interact. */
  kind: BotPlanKind;
  /** Destination (feet position). */
  pos: V3;
  /** Point (eye height) to watch while holding / arriving, or null for "path direction". */
  look: V3 | null;
  /** Chase enemies that break line of sight and investigate nearby noises. */
  aggressive: boolean;
  /** Move silently (walk). */
  walk: boolean;
  /** Bumped whenever kind or position changes noticeably (controllers re-path). */
  version: number;
  /** Nearby alternative hold points (walkable, same view) to shift between while holding. */
  alts: readonly V3[];
}

/**
 * What a BotController needs from whoever plans for it: the spike-mode BotDirector,
 * or the deathmatch hunter (DeathmatchDirector).
 */
export interface BotPlanner {
  planFor(c: Combatant): BotPlan;
  reportEnemy(enemyId: number, pos: V3, seen: boolean): void;
  siteAt(p: V3): MapSiteDef | null;
  recentIntel(maxAge: number): V3 | null;
}

/** Director stage, for debugging / HUD. */
export type DirectorStage = 'idle' | 'approach' | 'execute' | 'postPlant' | 'setup' | 'rotate' | 'retake' | 'save';

/** Attackers' round plan. */
export type AttackStrategy = 'default' | 'rush' | 'split';

/** Per-side knowledge shared with ability AI (BotSituation) and used for team decisions. */
export interface TeamState {
  alliesAlive: number;
  /** Enemies known to be alive (the scoreboard shows who is dead). */
  enemiesAlive: number;
  spikeDropped: boolean;
}

type Lane = 'main' | 'flank' | 'rotate';
type SiteId = 'A' | 'B';
/** entry/flank/lurk = attackers; anchor/support/rotator = defenders. */
export type RoleKind = 'entry' | 'flank' | 'lurk' | 'anchor' | 'support' | 'rotator';
interface Role { lane: Lane; slot: number; site: SiteId | 'mid'; kind: RoleKind }

interface LaneInfo {
  kind: Lane;
  choke: number;
  /** Node path attacker spawn → choke. */
  path: readonly number[];
}

interface HoldSpot { node: number; pos: V3; look: V3; score: number; alts?: V3[] }

interface SiteInfo {
  id: SiteId;
  def: MapSiteDef;
  centre: V3;
  lanes: LaneInfo[];
  /** Nodes inside the plant footprint (cover first). */
  plantNodes: number[];
  /** Nodes in / around the site for entries and retakes. */
  area: number[];
  /** Defensive hold candidates per lane (attacker entrances only), best first. */
  holds: Map<Lane, HoldSpot[]>;
}

const eyeOf = (p: V3, out: V3 = { x: 0, y: 0, z: 0 }): V3 => { out.x = p.x; out.y = p.y + MOVEMENT.standEye; out.z = p.z; return out; };
const hdist = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.z - b.z);
const tmpE1: V3 = { x: 0, y: 0, z: 0 };
const tmpE2: V3 = { x: 0, y: 0, z: 0 };
const tmpE3: V3 = { x: 0, y: 0, z: 0 };
const NO_ALTS: readonly V3[] = [];

export class BotDirector implements BotPlanner {
  /** Current tactical stage (debug / HUD). */
  stage: DirectorStage = 'idle';
  /** Attackers: site chosen this round. Defenders: site being rotated to (or null). */
  targetSite: SiteId | null = null;
  /** Attackers: this round's plan. */
  strategy: AttackStrategy = 'default';
  private readonly sites: SiteInfo[];
  private readonly plans = new Map<number, BotPlan>();
  private readonly roles = new Map<number, Role>();
  private readonly stagePos = new Map<number, V3>();
  private readonly spots = new Map<number, HoldSpot>();
  /** Defenders' setup spots (rotations return here). */
  private readonly homeSpots = new Map<number, HoldSpot>();
  /** Bot fetching a dropped spike (sticky so it does not flip-flop). */
  private fetcherId = -1;
  /** Default plan: extra seconds to wait once staged. */
  private extraDelay = 0;
  private saving = false;
  /** Cold-site anchors already sent to the hot site. */
  private anchorsRotated = false;
  private readonly midSpots: HoldSpot[];
  private time = 0;
  private liveTime = 0;
  private replanLeft = 0;
  private stagedAt = -1;
  private executeAt = -1;
  private plantedHandled = false;
  /** Rolled once per plant: outnumbered defenders retake anyway. */
  private braveRetake = false;
  /** Post-plant attackers who already ran from the blast. */
  private fled = false;
  private readonly heat: Record<SiteId, number> = { A: 0, B: 0 };
  private readonly lastReport = new Map<number, number>();
  private lastSighting: { pos: V3; time: number } = { pos: { x: 0, y: 0, z: 0 }, time: -99 };
  /** Latest enemy intel of any kind (seen, heard, revealed). */
  private lastIntel: { pos: V3; time: number } = { pos: { x: 0, y: 0, z: 0 }, time: -99 };
  private retakeStageAt = -1;
  private retakeGo = false;
  private readonly unsub: (() => void)[] = [];

  constructor(readonly side: TeamId, private readonly ctx: BotContext, private readonly nav: BotNavigation) {
    this.sites = ctx.map.sites.map((s) => this.analyseSite(s));
    this.midSpots = this.analyseMid();
    this.unsub.push(ctx.bus.on('spike', (e) => {
      this.replanLeft = 0;
      if (this.side === 'defenders' && (e.kind === 'plantStart' || e.kind === 'planted')) {
        const s = this.siteNear(e.pos, T.heatRadius);
        if (s) this.heat[s.id] += T.rotateHeat * 2;
      }
    }));
  }

  /** Unsubscribes from the event bus (match teardown). */
  dispose(): void { for (const u of this.unsub) u(); this.unsub.length = 0; }

  // ------------------------------------------------------------------ round flow

  /** Call when a round starts (after spawning and `spike.reset`). Picks site / plan / roles. */
  onRoundStart(round: number): void {
    this.time = 0; this.liveTime = 0; this.replanLeft = 0;
    this.stagedAt = -1; this.executeAt = -1; this.plantedHandled = false; this.retakeStageAt = -1; this.fled = false;
    this.heat.A = 0; this.heat.B = 0; this.lastReport.clear();
    this.lastSighting.time = -99; this.lastIntel.time = -99;
    this.plans.clear(); this.roles.clear(); this.stagePos.clear(); this.spots.clear(); this.homeSpots.clear();
    this.fetcherId = -1; this.saving = false; this.extraDelay = 0; this.anchorsRotated = false;
    const rng = this.ctx.rng;
    const bots = this.bots();
    if (this.side === 'attackers') {
      // Vary the site: random, but flip every third round so both sites see play.
      const ids = this.sites.map((s) => s.id);
      this.targetSite = ids[Math.floor(rng() * ids.length) % ids.length] ?? 'A';
      if (round % 3 === 2 && ids.length > 1) this.targetSite = ids[(ids.indexOf(this.targetSite) + 1) % ids.length];
      this.strategy = this.rollStrategy();
      this.stage = 'approach';
      this.assignAttackRoles(bots);
      for (const c of bots) this.stagePos.set(c.id, this.computeStage(c));
      if (this.strategy === 'default') this.extraDelay = T.defaultDelayMin + rng() * (T.defaultDelayMax - T.defaultDelayMin);
    } else {
      this.targetSite = null;
      this.stage = 'setup';
      this.assignDefenceRoles(bots);
    }
    this.replan();
  }

  private rollStrategy(): AttackStrategy {
    const w = T.planWeights;
    const total = w.default + w.rush + w.split;
    let r = this.ctx.rng() * total;
    if ((r -= w.rush) < 0) return 'rush';
    if ((r -= w.split) < 0) return 'split';
    return 'default';
  }

  /**
   * Roles per plan. The carrier is always an entry (back of the main column);
   * flankers take the target site's connector lane; the default lurker takes the
   * main lane of another site. Missing lanes fall back to the main lane.
   */
  private assignAttackRoles(bots: Combatant[]): void {
    const site = this.site(this.targetSite ?? 'A');
    const hasFlank = site.lanes.some((l) => l.kind === 'flank');
    const others = this.sites.filter((s) => s.id !== site.id && s.lanes.some((l) => l.kind === 'main'));
    const lurkSite = others.length ? others[Math.floor(this.ctx.rng() * others.length) % others.length] : undefined;
    let flankers = 0, lurkers = 0;
    if (this.strategy === 'split' && hasFlank) flankers = Math.max(0, Math.min(T.splitFlankers, bots.length - 2));
    if (this.strategy === 'default' && lurkSite && bots.length >= 3) lurkers = 1;
    if (this.strategy === 'split' && flankers > 1) flankers = 1 + Math.floor(this.ctx.rng() * flankers);
    if (this.strategy === 'default' && hasFlank && bots.length >= 4 && this.ctx.rng() < T.defaultFlankChance) flankers = 1;
    const carrierId = this.ctx.spike.carrierId;
    // Carrier first; the rest shuffled (seeded) so the same bot does not take the same route every round.
    const ordered = [...bots].sort((a, b) => (a.id === carrierId ? -1 : b.id === carrierId ? 1 : a.id - b.id));
    const lo = ordered[0]?.id === carrierId ? 1 : 0;
    for (let i = ordered.length - 1; i > lo; i--) {
      const j = lo + Math.floor(this.ctx.rng() * (i - lo + 1));
      [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
    }
    let mainSlot = 0, flankSlot = 0;
    for (let i = 0; i < ordered.length; i++) {
      const c = ordered[i];
      if (c.id === carrierId) continue;
      const fromEnd = ordered.length - i;
      if (fromEnd <= lurkers) this.roles.set(c.id, { lane: 'main', slot: 0, site: lurkSite!.id, kind: 'lurk' });
      else if (fromEnd <= lurkers + flankers) this.roles.set(c.id, { lane: 'flank', slot: flankSlot++, site: site.id, kind: 'flank' });
      else this.roles.set(c.id, { lane: 'main', slot: mainSlot++, site: site.id, kind: 'entry' });
    }
    // Carrier gets the slot farthest back in the main column.
    const carrier = ordered.find((c) => c.id === carrierId);
    if (carrier) this.roles.set(carrier.id, { lane: 'main', slot: mainSlot, site: site.id, kind: 'entry' });
  }

  /** Anchors (one per site) first, then the mid rotator, then supports per site. */
  private assignDefenceRoles(bots: Combatant[]): void {
    const rng = this.ctx.rng;
    const order: { site: SiteId | 'mid'; kind: RoleKind }[] = this.sites.map((s) => ({ site: s.id, kind: 'anchor' as RoleKind }));
    if (this.midSpots.length) order.push({ site: 'mid', kind: 'rotator' });
    while (order.length < bots.length) for (const s of this.sites) order.push({ site: s.id, kind: 'support' });
    const ordered = [...bots].sort((a, b) => a.id - b.id);
    // Shuffle who goes where (seeded) so defenders do not always take the same posts.
    for (let i = ordered.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
    }
    const count: Record<string, number> = {};
    ordered.forEach((c, i) => {
      const o = order[i];
      const slot = count[o.site] ?? 0;
      count[o.site] = slot + 1;
      this.roles.set(c.id, { lane: 'main', slot, site: o.site, kind: o.kind });
    });
    const taken = new Set<number>();
    for (const c of ordered) {
      const r = this.roles.get(c.id)!;
      const spot = r.site === 'mid' ? this.pickFrom(this.midSpots, taken) : this.pickDefendSpot(this.site(r.site), r.slot, taken);
      if (spot) { this.spots.set(c.id, spot); this.homeSpots.set(c.id, spot); taken.add(spot.node); }
    }
  }

  /** Advances team tactics; call once per frame before the bots' controllers. */
  update(dt: number): void {
    this.time += dt;
    const phase = this.ctx.phase();
    if (phase === 'live') this.liveTime += dt;
    this.heat.A = Math.max(0, this.heat.A - T.heatDecay * dt);
    this.heat.B = Math.max(0, this.heat.B - T.heatDecay * dt);
    this.replanLeft -= dt;
    if (this.replanLeft <= 0) { this.replanLeft = T.replanInterval; this.replan(); }
  }

  /**
   * The current plan for a bot of this side. Always returns a plan object (a
   * "hold where you are" default for unknown combatants). The object is reused —
   * compare `version` to detect changes.
   */
  planFor(c: Combatant): BotPlan {
    let p = this.plans.get(c.id);
    if (!p) {
      p = { kind: 'hold', pos: { x: c.pos.x, y: c.pos.y, z: c.pos.z }, look: null, aggressive: true, walk: false, version: 0, alts: NO_ALTS };
      this.plans.set(c.id, p);
    }
    return p;
  }

  /**
   * Bots report enemies they see (`seen`) or hear. Feeds defender rotations and
   * team call-outs (`recentSighting`).
   */
  reportEnemy(enemyId: number, pos: V3, seen: boolean): void {
    const last = this.lastReport.get(enemyId) ?? -99;
    if (seen) { this.lastSighting.pos.x = pos.x; this.lastSighting.pos.y = pos.y; this.lastSighting.pos.z = pos.z; this.lastSighting.time = this.time; }
    this.lastIntel.pos.x = pos.x; this.lastIntel.pos.y = pos.y; this.lastIntel.pos.z = pos.z; this.lastIntel.time = this.time;
    if (this.time - last < 1) return; // one report per enemy per second
    this.lastReport.set(enemyId, this.time);
    if (this.side !== 'defenders') return;
    const s = this.siteNear(pos, T.heatRadius);
    if (!s) return;
    const isCarrier = enemyId === this.ctx.spike.carrierId && this.ctx.spike.phase === 'carried';
    this.heat[s.id] += seen ? (isCarrier ? T.heatCarrier : T.heatSighting) : T.heatSound;
  }

  /** Most recent enemy sighting by any teammate, if within `maxAge` seconds. */
  recentSighting(maxAge: number): V3 | null {
    return this.time - this.lastSighting.time <= maxAge ? this.lastSighting.pos : null;
  }

  /** Most recent enemy intel of any kind (seen / heard / revealed), feet position, if within `maxAge` s. */
  recentIntel(maxAge: number): V3 | null {
    return this.time - this.lastIntel.time <= maxAge ? this.lastIntel.pos : null;
  }

  /** Alive counts and the spike-dropped flag for this side (feeds BotSituation). */
  teamState(): TeamState {
    let allies = 0, enemies = 0;
    for (const c of this.ctx.combatants()) {
      if (!c.alive) continue;
      if (c.team === this.side) allies++; else enemies++;
    }
    return { alliesAlive: allies, enemiesAlive: enemies, spikeDropped: this.ctx.spike.phase === 'dropped' };
  }

  /** Role of a bot this round (debug / tests). */
  roleOf(id: number): { kind: RoleKind; site: SiteId | 'mid' } | null {
    const r = this.roles.get(id);
    return r ? { kind: r.kind, site: r.site } : null;
  }

  /** The site whose footprint contains `p` (feet), or null. */
  siteAt(p: V3): MapSiteDef | null {
    for (const s of this.sites) {
      const d = s.def;
      if (p.x >= d.min[0] && p.x <= d.max[0] && p.z >= d.min[1] && p.z <= d.max[1] && Math.abs(p.y - d.y) < 1.5) return d;
    }
    return null;
  }

  // ------------------------------------------------------------------ planning

  private bots(): Combatant[] {
    return this.ctx.combatants().filter((c) => c.team === this.side && !c.isPlayer && c.alive);
  }

  private site(id: SiteId): SiteInfo { return this.sites.find((s) => s.id === id) ?? this.sites[0]; }

  private siteNear(p: V3, r: number): SiteInfo | null {
    let best: SiteInfo | null = null, bd = r;
    for (const s of this.sites) { const d = hdist(p, s.centre); if (d < bd) { bd = d; best = s; } }
    return best;
  }

  private setPlan(c: Combatant, kind: BotPlanKind, pos: V3, look: V3 | null, aggressive: boolean, walk = false, alts: readonly V3[] = NO_ALTS): void {
    const p = this.planFor(c);
    const moved = hdist(p.pos, pos) > 1 || Math.abs(p.pos.y - pos.y) > 1;
    if (moved || p.kind !== kind) p.version++;
    p.kind = kind; p.pos.x = pos.x; p.pos.y = pos.y; p.pos.z = pos.z;
    p.look = look; p.aggressive = aggressive; p.walk = walk; p.alts = alts;
  }

  /** Hold plan on a spot, with its alternative points. */
  private holdAt(c: Combatant, spot: HoldSpot, aggressive: boolean): void {
    this.setPlan(c, 'hold', spot.pos, spot.look, aggressive, false, this.altsOf(spot));
  }

  /**
   * Up to three alternative hold points beside / behind a spot (perpendicular to
   * the watched direction): walkable in a straight line, on ground, and still in
   * view of the look point. Computed once per spot.
   */
  private altsOf(spot: HoldSpot): readonly V3[] {
    if (spot.alts) return spot.alts;
    const out: V3[] = [];
    const p = spot.pos;
    let dx = spot.look.x - p.x, dz = spot.look.z - p.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-3) { dx = 0; dz = -1; } else { dx /= len; dz /= len; }
    const o = BOTS.holdAltOffset;
    const cands: [number, number][] = [[-dz * o, dx * o], [dz * o, -dx * o], [-dx * o * 0.8, -dz * o * 0.8]];
    for (const [ox, oz] of cands) {
      const a = { x: p.x + ox, y: p.y, z: p.z + oz };
      const g = this.ctx.world.groundBelow(a, 0.15, 0.4, 0.4);
      if (g === null) continue;
      a.y = g;
      if (!this.nav.canWalkStraight(p, a)) continue;
      if (!this.ctx.canSee(eyeOf(a, tmpE3), spot.look)) continue;
      out.push(a);
    }
    spot.alts = out;
    return out;
  }

  private replan(): void {
    const phase = this.ctx.phase();
    if (phase !== 'live' && phase !== 'planted') return;
    if (this.side === 'attackers') this.planAttack();
    else this.planDefence();
  }

  private planAttack(): void {
    const spike = this.ctx.spike;
    const bots = this.bots();
    if (!bots.length || !this.targetSite) return;
    const site = this.site(this.targetSite);

    if (spike.phase === 'planted' || spike.phase === 'detonated' || spike.phase === 'defused') {
      this.stage = 'postPlant';
      if (!this.plantedHandled) { this.plantedHandled = true; this.spots.clear(); }
      if (spike.phase === 'planted' && !this.fled && this.mustFlee(bots)) { this.fled = true; this.spots.clear(); }
      const taken = new Set<number>();
      for (const s of this.spots.values()) taken.add(s.node);
      for (const c of bots) {
        let spot = this.spots.get(c.id);
        if (!spot) {
          spot = (this.fled ? this.pickSaveSpot(c, taken) : this.pickPostPlant(c, taken)) ?? undefined;
          if (spot) { this.spots.set(c.id, spot); taken.add(spot.node); }
        }
        if (spot) this.holdAt(c, spot, false);
        else this.setPlan(c, 'hold', spike.pos, null, false);
      }
      return;
    }

    // Dropped spike: the nearest attacker bot fetches it (sticky while it lives).
    let fetcher: Combatant | null = null;
    if (spike.phase === 'dropped') {
      fetcher = bots.find((c) => c.id === this.fetcherId) ?? null;
      if (!fetcher) {
        let bd = Infinity;
        for (const c of bots) { const d = hdist(c.pos, spike.pos); if (d < bd) { bd = d; fetcher = c; } }
        this.fetcherId = fetcher?.id ?? -1;
      }
    } else this.fetcherId = -1;

    // Stage → execute decision (lurkers and the fetcher do not hold the group up).
    if (this.stage === 'approach') {
      const team = this.teamState();
      const atStage = (c: Combatant) => { const sp = this.stagePos.get(c.id); return !sp || hdist(c.pos, sp) < T.stageReadyRadius; };
      // Rush: no settling, go as soon as the first of the column reaches its spot.
      const ready = this.strategy === 'rush'
        ? bots.some((c) => c !== fetcher && atStage(c))
        : bots.every((c) => c === fetcher || this.roles.get(c.id)?.kind === 'lurk' || atStage(c));
      if (ready && this.stagedAt < 0) this.stagedAt = this.time;
      if (!ready) this.stagedAt = -1;
      const settle = this.stagedAt >= 0 && this.time - this.stagedAt >= (this.strategy === 'rush' ? 0 : T.stageSettle + this.extraDelay);
      if (settle || this.liveTime >= T.executeTimeout || this.ctx.timeLeft() <= T.executeTimeLeft ||
        team.alliesAlive - team.enemiesAlive >= T.advantageExecute) {
        this.startExecute(site, bots);
      }
    }

    for (const c of bots) {
      if (c === fetcher) { this.setPlan(c, 'move', spike.pos, null, false); continue; }
      const isCarrier = spike.phase === 'carried' && spike.carrierId === c.id;
      const role = this.roles.get(c.id);
      const lurking = role?.kind === 'lurk' && !isCarrier && (this.stage === 'approach' || this.time - this.executeAt < T.lurkJoinDelay);
      if (this.stage === 'approach' || lurking) {
        const sp = this.stagePos.get(c.id) ?? this.computeStage(c);
        this.stagePos.set(c.id, sp);
        const quiet = role?.kind === 'lurk' || role?.kind === 'flank' || this.strategy === 'default';
        const walk = quiet && hdist(c.pos, sp) < T.lurkWalkRange;
        // A lurker hunts rotators once the execute is on.
        this.setPlan(c, 'hold', sp, this.entryLook(c), lurking && this.stage === 'execute', walk);
      } else if (isCarrier) {
        if (this.time - this.executeAt < T.carrierDelay) {
          const sp = this.stagePos.get(c.id) ?? c.pos;
          this.setPlan(c, 'hold', sp, this.entryLook(c), false);
        } else {
          let spot = this.spots.get(c.id);
          if (!spot || !this.siteAt(spot.pos)) {
            spot = this.pickPlantSpot(site);
            this.spots.set(c.id, spot);
          }
          this.setPlan(c, 'plant', spot.pos, null, false);
        }
      } else {
        let spot = this.spots.get(c.id);
        if (!spot) { this.assignEntries(site, [c]); spot = this.spots.get(c.id); }
        if (spot) this.holdAt(c, spot, true);
      }
    }
  }

  private startExecute(site: SiteInfo, bots: Combatant[]): void {
    this.stage = 'execute';
    this.executeAt = this.time;
    this.assignEntries(site, bots.filter((c) => this.roles.get(c.id)?.kind !== 'lurk'));
  }

  private planDefence(): void {
    const spike = this.ctx.spike;
    const bots = this.bots();
    if (!bots.length) return;
    const team = this.teamState();

    if (spike.phase === 'planted') {
      const site = this.siteNear(spike.pos, 60) ?? this.sites[0];
      if (!this.plantedHandled) {
        this.plantedHandled = true; this.spots.clear(); this.stagePos.clear(); this.retakeGo = false;
        this.braveRetake = this.ctx.rng() < T.outnumberedRetakeChance;
        this.retakeStageAt = this.time;
        // Retake stage: on each bot's own route, retakeStageDistance short of the spike.
        const goal = this.nav.nearestNode(spike.pos);
        for (const c of bots) {
          const ids = this.nav.findNodePath(this.nav.nearestNode(c.pos), goal);
          if (ids && this.nav.nodePathLength(ids) > T.retakeStageDistance + 4) this.stagePos.set(c.id, this.nav.pointBack(ids, T.retakeStageDistance));
        }
      }
      // Retake or save?
      if (this.shouldSave(bots, team)) {
        if (!this.saving) { this.saving = true; this.spots.clear(); }
        this.stage = 'save';
        const taken = new Set<number>();
        for (const s of this.spots.values()) taken.add(s.node);
        for (const c of bots) {
          let spot = this.spots.get(c.id);
          if (!spot) {
            spot = this.pickSaveSpot(c, taken) ?? undefined;
            if (spot) { this.spots.set(c.id, spot); taken.add(spot.node); }
          }
          if (spot) this.holdAt(c, spot, false);
        }
        return;
      }
      if (this.saving) { this.saving = false; this.spots.clear(); this.retakeGo = true; }
      this.stage = 'retake';
      // Group up before going in, unless time is short (or nobody needs to wait).
      if (!this.retakeGo) {
        const ready = bots.every((c) => { const sp = this.stagePos.get(c.id); return !sp || hdist(c.pos, sp) < T.stageReadyRadius; });
        if (ready || spike.timer <= T.retakeRushTimer || this.time - this.retakeStageAt > T.retakeStageWait + 20) this.retakeGo = true;
        else {
          for (const c of bots) {
            const sp = this.stagePos.get(c.id);
            if (sp) this.setPlan(c, 'hold', sp, eyeOf(spike.pos), false);
            else this.setPlan(c, 'hold', c.pos, eyeOf(spike.pos), false);
          }
          return;
        }
      }
      // Nearest bot defuses; the rest cover it from spots around the spike.
      let defuser: Combatant | null = null, bd = Infinity;
      for (const c of bots) { const d = hdist(c.pos, spike.pos); if (d < bd) { bd = d; defuser = c; } }
      const taken = new Set<number>();
      for (const s of this.spots.values()) taken.add(s.node);
      for (const c of bots) {
        if (c === defuser) { this.setPlan(c, 'defuse', spike.pos, null, true); continue; }
        let spot = this.spots.get(c.id);
        if (!spot) {
          spot = this.pickRetakeSpot(site, c, taken) ?? undefined;
          if (spot) { this.spots.set(c.id, spot); taken.add(spot.node); }
        }
        if (spot) this.setPlan(c, 'hold', spot.pos, spot.look, true);
        else this.setPlan(c, 'move', spike.pos, null, true);
      }
      return;
    }

    // Rotation decision from heat.
    let hot: SiteId | null = null;
    for (const s of this.sites) if (this.heat[s.id] >= T.rotateHeat && (!hot || this.heat[s.id] > this.heat[hot])) hot = s.id;
    if (hot && hot !== this.targetSite && (this.targetSite === null || this.heat[hot] > this.heat[this.targetSite] + T.rotateHeat)) {
      this.targetSite = hot;
      this.stage = 'rotate';
      this.rotateTo(hot, bots, this.heat[hot] >= T.anchorRotateHeat);
    } else if (hot && hot === this.targetSite && this.heat[hot] >= T.anchorRotateHeat && !this.anchorsRotated) {
      // Strong evidence (carrier seen, plant sound): the cold anchors come too.
      this.rotateTo(hot, bots, true);
    }
    const aggressiveAll = team.alliesAlive - team.enemiesAlive >= T.advantageAggressive;
    for (const c of bots) {
      const spot = this.spots.get(c.id);
      const rotating = !!spot && spot !== this.homeSpots.get(c.id);
      if (spot) this.holdAt(c, spot, rotating || aggressiveAll);
    }
  }

  /**
   * Sends the rotator and the other sites' supports (and anchors when
   * `anchors`) to `hot`; bots whose home is `hot` go back to their home spots.
   */
  private rotateTo(hot: SiteId, bots: Combatant[], anchors: boolean): void {
    this.anchorsRotated = anchors;
    const site = this.site(hot);
    const taken = new Set<number>();
    const moving: Combatant[] = [];
    for (const c of bots) {
      const r = this.roles.get(c.id);
      const home = this.homeSpots.get(c.id);
      if (r?.site === hot) {
        if (home) { this.spots.set(c.id, home); taken.add(home.node); }
      } else if (r && (r.kind !== 'anchor' || anchors)) {
        const cur = this.spots.get(c.id);
        // Already rotated onto this site: keep the spot.
        if (cur && cur !== home && site.area.includes(cur.node) && !taken.has(cur.node)) taken.add(cur.node);
        else moving.push(c);
      } else if (home) {
        this.spots.set(c.id, home);
      }
    }
    let k = 0;
    for (const c of moving) {
      const spot = this.pickDefendSpot(site, k++, taken) ?? this.pickArea(site, c, taken);
      if (spot) { this.spots.set(c.id, spot); taken.add(spot.node); }
    }
  }

  /** Save when badly outnumbered, or when nobody can reach the spike and defuse in time. */
  private shouldSave(bots: Combatant[], team: TeamState): boolean {
    const spike = this.ctx.spike;
    if (!this.braveRetake && team.alliesAlive <= T.saveMaxAllies && team.enemiesAlive - team.alliesAlive >= T.saveOutnumberedBy) return true;
    let bd = Infinity;
    for (const c of bots) bd = Math.min(bd, hdist(c.pos, spike.pos));
    const need = (bd / MOVEMENT.runSpeed) * T.saveTravelFactor + defuseTimeLeft(spike.defuseProgress);
    return need > spike.timer;
  }

  /** Post-plant: true once the spike is close enough to blowing that someone must start running out of the blast. */
  private mustFlee(bots: Combatant[]): boolean {
    const spike = this.ctx.spike;
    const safe = RULES.spikeBlastRadius + T.saveMargin;
    let need = 0;
    for (const c of bots) need = Math.max(need, Math.max(0, safe - hdist(c.pos, spike.pos)) / MOVEMENT.runSpeed * T.saveTravelFactor);
    return spike.timer <= need + T.fleeBlastLead;
  }

  /** Nearest node safely outside the blast radius (cover preferred), watching back toward the spike. */
  private pickSaveSpot(c: Combatant, taken: Set<number>): HoldSpot | null {
    const spike = this.ctx.spike;
    const safe = RULES.spikeBlastRadius + T.saveMargin;
    let best: HoldSpot | null = null;
    for (let n = 0; n < this.nav.size; n++) {
      if (taken.has(n) || this.nav.hasTag(n, 'choke')) continue;
      const p = this.nav.nodePos(n);
      if (Math.hypot(p.x - spike.pos.x, p.y - spike.pos.y, p.z - spike.pos.z) < safe) continue;
      const score = -hdist(p, c.pos) + (this.nav.hasTag(n, 'cover') ? 4 : 0);
      if (!best || score > best.score) best = { node: n, pos: p, look: eyeOf(spike.pos), score };
    }
    return best;
  }

  // ------------------------------------------------------------------ attack helpers

  private laneFor(site: SiteInfo, lane: Lane): LaneInfo {
    return site.lanes.find((l) => l.kind === lane) ?? site.lanes.find((l) => l.kind === 'main') ?? site.lanes[0];
  }

  /** Stage point for a bot: on its lane, out of the site's sight, spaced by slot. */
  private computeStage(c: Combatant): V3 {
    const role = this.roles.get(c.id);
    const site = this.site(role && role.site !== 'mid' ? role.site : this.targetSite ?? 'A');
    const lane = this.laneFor(site, role?.lane ?? 'main');
    if (!lane) return { x: c.pos.x, y: c.pos.y, z: c.pos.z };
    // First distance (from stageDistance up) with no sight of the site area.
    let base = T.stageDistance;
    for (let d = T.stageDistance; d <= T.stageMaxDistance; d += 1) {
      const p = this.nav.pointBack(lane.path, d);
      if (!this.seesSite(p, site)) { base = d; break; }
    }
    return this.nav.pointBack(lane.path, base + (role?.slot ?? 0) * T.stageSpacing);
  }

  private seesSite(p: V3, site: SiteInfo): boolean {
    eyeOf(p, tmpE1);
    for (const n of site.area) {
      if (!this.nav.hasTag(n, `site${site.id}`)) continue;
      if (this.ctx.canSee(tmpE1, eyeOf(this.nav.nodePos(n), tmpE2))) return true;
    }
    return false;
  }

  private entryLook(c: Combatant): V3 | null {
    const role = this.roles.get(c.id);
    const site = this.site(role && role.site !== 'mid' ? role.site : this.targetSite ?? 'A');
    const lane = this.laneFor(site, role?.lane ?? 'main');
    return lane ? eyeOf(this.nav.nodePos(lane.choke)) : null;
  }

  /** Entry spots inside the site, nearest to each bot's own entrance first. */
  private assignEntries(site: SiteInfo, bots: Combatant[]): void {
    const taken = new Set<number>();
    for (const s of this.spots.values()) taken.add(s.node);
    const rotate = site.lanes.find((l) => l.kind === 'rotate');
    const rng = this.ctx.rng;
    for (const c of bots) {
      if (this.spots.has(c.id)) continue;
      const role = this.roles.get(c.id);
      const lane = this.laneFor(site, role?.kind === 'lurk' ? 'main' : role?.lane ?? 'main');
      const from = this.nav.nodePos(lane.choke);
      let best = -1, bs = Infinity;
      for (const n of site.area) {
        if (taken.has(n)) continue;
        const s = hdist(this.nav.nodePos(n), from) + rng() * 4;
        if (s < bs) { bs = s; best = n; }
      }
      if (best < 0) continue;
      taken.add(best);
      const look = rotate ? eyeOf(this.nav.nodePos(rotate.choke)) : eyeOf(site.centre);
      this.spots.set(c.id, { node: best, pos: this.nav.nodePos(best), look, score: 0 });
    }
  }

  private pickPlantSpot(site: SiteInfo): HoldSpot {
    const rng = this.ctx.rng;
    const nodes = site.plantNodes;
    const node = nodes.length ? nodes[Math.min(nodes.length - 1, Math.floor(rng() * Math.min(2, nodes.length)))] : -1;
    const pos = node >= 0 ? this.nav.nodePos(node) : { x: site.centre.x, y: site.def.y, z: site.centre.z };
    return { node, pos, look: eyeOf(site.centre), score: 0 };
  }

  private pickPostPlant(c: Combatant, taken: Set<number>): HoldSpot | null {
    const spike = this.ctx.spike;
    const target = { x: spike.pos.x, y: spike.pos.y + 0.4, z: spike.pos.z };
    const rng = this.ctx.rng;
    let best: HoldSpot | null = null;
    for (let n = 0; n < this.nav.size; n++) {
      if (taken.has(n) || this.nav.hasTag(n, 'choke')) continue;
      const p = this.nav.nodePos(n);
      const d = hdist(p, spike.pos);
      if (d < T.postPlantMin || d > T.postPlantMax) continue;
      if (!this.ctx.canSee(eyeOf(p, tmpE1), target)) continue;
      const bonus = (this.nav.hasTag(n, 'cover') ? 3 : 0) + (this.nav.hasTag(n, 'platform') ? 2 : 0);
      const score = -Math.abs(d - 9) * 0.5 + bonus + rng() * 2 - hdist(p, c.pos) * 0.05;
      if (!best || score > best.score) best = { node: n, pos: p, look: target, score };
    }
    return best;
  }

  // ------------------------------------------------------------------ defence helpers

  private pickDefendSpot(site: SiteInfo, slot: number, taken: Set<number>): HoldSpot | null {
    const lanes: Lane[] = ['main', 'flank'];
    for (let k = 0; k < lanes.length; k++) {
      const list = site.holds.get(lanes[(slot + k) % lanes.length]);
      if (!list) continue;
      const s = this.pickFrom(list, taken);
      if (s) return s;
    }
    return null;
  }

  /** Random pick among the best three untaken spots. */
  private pickFrom(list: HoldSpot[], taken: Set<number>): HoldSpot | null {
    const free = list.filter((s) => !taken.has(s.node)).slice(0, 3);
    if (!free.length) return null;
    return free[Math.floor(this.ctx.rng() * free.length) % free.length];
  }

  private pickArea(site: SiteInfo, c: Combatant, taken: Set<number>): HoldSpot | null {
    let best = -1, bd = Infinity;
    for (const n of site.area) {
      if (taken.has(n)) continue;
      const d = hdist(this.nav.nodePos(n), c.pos);
      if (d < bd) { bd = d; best = n; }
    }
    return best < 0 ? null : { node: best, pos: this.nav.nodePos(best), look: eyeOf(site.centre), score: 0 };
  }

  /** Retake spot: a site node near the spike with sight of it, on the retaker's side. */
  private pickRetakeSpot(site: SiteInfo, c: Combatant, taken: Set<number>): HoldSpot | null {
    const spike = this.ctx.spike;
    const target = { x: spike.pos.x, y: spike.pos.y + 0.4, z: spike.pos.z };
    let best: HoldSpot | null = null;
    for (const n of site.area) {
      if (taken.has(n)) continue;
      const p = this.nav.nodePos(n);
      const d = hdist(p, spike.pos);
      if (d < 3 || d > T.siteAreaRadius) continue;
      const sees = this.ctx.canSee(eyeOf(p, tmpE1), target);
      const score = (sees ? 5 : 0) - hdist(p, c.pos) * 0.15 + this.ctx.rng() * 2;
      if (!best || score > best.score) best = { node: n, pos: p, look: target, score };
    }
    return best;
  }

  // ------------------------------------------------------------------ static map analysis

  private analyseSite(def: MapSiteDef): SiteInfo {
    const nav = this.nav;
    const centre = { x: (def.min[0] + def.max[0]) / 2, y: def.y, z: (def.min[1] + def.max[1]) / 2 };
    const tag = `site${def.id}`;
    const inside = (p: V3) => p.x >= def.min[0] && p.x <= def.max[0] && p.z >= def.min[1] && p.z <= def.max[1] && Math.abs(p.y - def.y) < 1;
    const plantNodes = nav.nodesWithTag(tag).filter((n) => inside(nav.nodePos(n)))
      .sort((a, b) => Number(nav.hasTag(b, 'cover')) - Number(nav.hasTag(a, 'cover')));
    const area: number[] = [];
    for (let n = 0; n < nav.size; n++) {
      if (nav.hasTag(n, 'choke')) continue;
      if (nav.hasTag(n, tag) || hdist(nav.nodePos(n), centre) <= T.siteAreaRadius) area.push(n);
    }
    // Entrances: choke nodes near the site, classified by the route from attacker spawn.
    const atkSpawn = this.spawnNode('attackerSpawn');
    const chokes = nav.nodesWithTag('choke').filter((n) => hdist(nav.nodePos(n), centre) < 20);
    const routes = chokes.map((ch) => {
      const path = nav.findNodePath(atkSpawn, ch) ?? [ch];
      const viaDef = path.some((n) => nav.hasTag(n, 'defenderSpawn'));
      const mids = path.filter((n) => nav.hasTag(n, 'mid')).length;
      return { choke: ch, path, viaDef, mids };
    });
    const lanes: LaneInfo[] = [];
    const attackSide = routes.filter((r) => !r.viaDef).sort((a, b) => a.mids - b.mids);
    if (attackSide[0]) lanes.push({ kind: 'main', choke: attackSide[0].choke, path: attackSide[0].path });
    if (attackSide[1]) lanes.push({ kind: 'flank', choke: attackSide[1].choke, path: attackSide[1].path });
    for (const r of routes.filter((x) => x.viaDef)) lanes.push({ kind: 'rotate', choke: r.choke, path: r.path });
    if (!lanes.length) {
      const any = nav.nearestNode(centre, false);
      lanes.push({ kind: 'main', choke: any, path: nav.findNodePath(atkSpawn, any) ?? [any] });
    }
    // Defensive holds per attacker entrance.
    const holds = new Map<Lane, HoldSpot[]>();
    for (const lane of lanes) {
      if (lane.kind === 'rotate') continue;
      const cp = nav.nodePos(lane.choke);
      const look = eyeOf(cp);
      const chokeToCentre = hdist(cp, centre);
      const list: HoldSpot[] = [];
      for (let n = 0; n < nav.size; n++) {
        if (nav.hasTag(n, 'choke')) continue;
        const p = nav.nodePos(n);
        const d = hdist(p, cp);
        if (d < T.holdMin || d > T.holdMax) continue;
        if (hdist(p, centre) > chokeToCentre + 3) continue; // site side of the entrance
        if (!this.ctx.canSee(eyeOf(p, tmpE1), look)) continue;
        const score = (nav.hasTag(n, 'cover') ? T.holdCoverBonus : 0) + (nav.hasTag(n, 'platform') ? T.holdPlatformBonus : 0)
          + (nav.hasTag(n, tag) ? 1 : 0) + Math.min(d, 14) * 0.1;
        list.push({ node: n, pos: p, look, score });
      }
      list.sort((a, b) => b.score - a.score);
      holds.set(lane.kind, list);
    }
    return { id: def.id, def, centre, lanes, plantNodes, area, holds };
  }

  /**
   * Mid / rotator hold spots on the defender half. A good spot watches a lot of mid
   * at medium range (`midViewPrefer`) without being exposed down a long lane
   * (sight lines past `midViewMax` are penalised: they mean 60 m coin-flip duels).
   * Watches the visible mid point nearest the attacker spawn.
   */
  private analyseMid(): HoldSpot[] {
    const nav = this.nav;
    const atk = this.spawnNode('attackerSpawn'), def = this.spawnNode('defenderSpawn');
    const ap = nav.nodePos(atk), dp = nav.nodePos(def);
    const mids = nav.nodesWithTag('mid');
    const out: HoldSpot[] = [];
    for (const n of mids) {
      if (nav.hasTag(n, 'choke')) continue;
      const p = nav.nodePos(n);
      if (hdist(p, dp) >= hdist(p, ap)) continue;
      eyeOf(p, tmpE1);
      let near = 0, far = 0, look: V3 | null = null, lookD = Infinity;
      for (const m of mids) {
        if (m === n) continue;
        const q = nav.nodePos(m);
        const d = hdist(p, q);
        if (d < 4 || !this.ctx.canSee(tmpE1, eyeOf(q, tmpE2))) continue;
        if (d <= T.midViewPrefer) near++;
        if (d > T.midViewMax) far++;
        const toAtk = hdist(q, ap);
        if (d <= T.midViewMax && toAtk < lookD && toAtk < hdist(p, ap)) { lookD = toAtk; look = eyeOf(q); }
      }
      if (!look) continue;
      const score = near * 1.5 - far * T.midLongViewPenalty * 2.5 + (nav.hasTag(n, 'cover') ? 3 : 0);
      out.push({ node: n, pos: p, look, score });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  private spawnNode(tag: string): number {
    const list = this.nav.nodesWithTag(tag);
    if (!list.length) return 0;
    // The tagged node closest to the tagged nodes' centroid.
    let cx = 0, cz = 0;
    for (const n of list) { cx += this.nav.nodePos(n).x; cz += this.nav.nodePos(n).z; }
    cx /= list.length; cz /= list.length;
    let best = list[0], bd = Infinity;
    for (const n of list) { const p = this.nav.nodePos(n); const d = Math.hypot(p.x - cx, p.z - cz); if (d < bd) { bd = d; best = n; } }
    return best;
  }
}

/** Seconds the defuser needs to finish (for time-pressure decisions). */
export function defuseTimeLeft(progress: number): number { return (1 - progress) * RULES.defuseTime; }
