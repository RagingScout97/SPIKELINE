/**
 * Team tactics for one side. The director turns the round situation into a plan
 * (`BotPlan`) per bot; BotControllers follow the plan and handle the moment-to-moment
 * fighting themselves. Pure logic — no three.js, no DOM.
 *
 * Attackers: pick a site per round (seeded), send a main group with the spike
 * carrier down the site's main lane and 1–2 lurkers through the mid connector,
 * stage out of sight of the site, execute together (carrier slightly behind),
 * then hold post-plant spots watching the spike. A dropped spike is fetched by
 * the nearest attacker.
 *
 * Defenders: 2 hold A, 2 hold B, 1 holds mid (angles on the entrances). When
 * reports (sightings / footsteps / plant sound) heat one site up, the others
 * rotate there. After a plant everyone retakes; the nearest bot defuses.
 *
 * Game usage: one director per side, `onRoundStart(round)` after spawning and
 * resetting the spike, `update(dt)` every frame before the controllers.
 */
import type { BotContext } from './BotTypes';
import type { BotNavigation } from './BotNavigation';
import type { Combatant } from '../entities/Combatant';
import type { TeamId } from '../data/teams';
import type { MapSiteDef } from '../map/MapTypes';
import { BOT_TACTICS as T } from '../data/bots';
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
}

/** Director stage, for debugging / HUD. */
export type DirectorStage = 'idle' | 'approach' | 'execute' | 'postPlant' | 'setup' | 'rotate' | 'retake';

type Lane = 'main' | 'flank' | 'rotate';

interface LaneInfo {
  kind: Lane;
  choke: number;
  /** Node path attacker spawn → choke. */
  path: readonly number[];
}

interface HoldSpot { node: number; pos: V3; look: V3; score: number }

interface SiteInfo {
  id: 'A' | 'B';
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

export class BotDirector {
  /** Current tactical stage (debug / HUD). */
  stage: DirectorStage = 'idle';
  /** Attackers: site chosen this round. Defenders: site being rotated to (or null). */
  targetSite: 'A' | 'B' | null = null;
  private readonly sites: SiteInfo[];
  private readonly plans = new Map<number, BotPlan>();
  private readonly roles = new Map<number, { lane: Lane; slot: number; site: 'A' | 'B' | 'mid' }>();
  private readonly stagePos = new Map<number, V3>();
  private readonly spots = new Map<number, HoldSpot>();
  private readonly midSpots: HoldSpot[];
  private time = 0;
  private liveTime = 0;
  private replanLeft = 0;
  private stagedAt = -1;
  private executeAt = -1;
  private plantedHandled = false;
  private readonly heat = { A: 0, B: 0 };
  private readonly lastReport = new Map<number, number>();
  private lastSighting: { pos: V3; time: number } = { pos: { x: 0, y: 0, z: 0 }, time: -99 };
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

  /** Call when a round starts (after spawning and `spike.reset`). Picks site / roles. */
  onRoundStart(round: number): void {
    this.time = 0; this.liveTime = 0; this.replanLeft = 0;
    this.stagedAt = -1; this.executeAt = -1; this.plantedHandled = false; this.retakeStageAt = -1;
    this.heat.A = 0; this.heat.B = 0; this.lastReport.clear();
    this.lastSighting.time = -99;
    this.plans.clear(); this.roles.clear(); this.stagePos.clear(); this.spots.clear();
    const rng = this.ctx.rng;
    const bots = this.bots();
    if (this.side === 'attackers') {
      // Vary the site: random, but nudge away from the previous pick on odd rounds.
      this.targetSite = rng() < 0.5 ? 'A' : 'B';
      if (round % 3 === 2) this.targetSite = this.targetSite === 'A' ? 'B' : 'A';
      this.stage = 'approach';
      const site = this.site(this.targetSite);
      const hasFlank = site.lanes.some((l) => l.kind === 'flank');
      let flankers = 0;
      if (hasFlank && bots.length >= 3) flankers = bots.length >= 5 && rng() < T.twoLurkerChance ? 2 : 1;
      // Carrier always in the main group; lurkers are the bots farthest from the carrier slot.
      const carrierId = this.ctx.spike.carrierId;
      const ordered = [...bots].sort((a, b) => (a.id === carrierId ? -1 : b.id === carrierId ? 1 : a.id - b.id));
      let mainSlot = 0, flankSlot = 0;
      for (let i = 0; i < ordered.length; i++) {
        const c = ordered[i];
        const flank = i >= ordered.length - flankers;
        // Carrier gets the slot farthest back in the column.
        const slot = flank ? flankSlot++ : c.id === carrierId ? 99 : mainSlot++;
        this.roles.set(c.id, { lane: flank ? 'flank' : 'main', slot, site: this.targetSite });
      }
      // Compact the carrier's slot to the end of the main column.
      for (const [id, r] of this.roles) if (r.slot === 99) this.roles.set(id, { ...r, slot: mainSlot });
      for (const c of bots) this.stagePos.set(c.id, this.computeStage(c));
    } else {
      this.targetSite = null;
      this.stage = 'setup';
      const order: ('A' | 'B' | 'mid')[] = ['A', 'B', 'mid', 'A', 'B'];
      const ordered = [...bots].sort((a, b) => a.id - b.id);
      // Shuffle who goes where (seeded) so defenders do not always take the same posts.
      for (let i = ordered.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
      }
      const count = { A: 0, B: 0, mid: 0 };
      ordered.forEach((c, i) => {
        const site = order[i % order.length];
        this.roles.set(c.id, { lane: 'main', slot: count[site]++, site });
      });
      const taken = new Set<number>();
      for (const c of ordered) {
        const r = this.roles.get(c.id)!;
        const spot = r.site === 'mid' ? this.pickFrom(this.midSpots, taken) : this.pickDefendSpot(this.site(r.site), r.slot, taken);
        if (spot) { this.spots.set(c.id, spot); taken.add(spot.node); }
      }
    }
    this.replan();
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
      p = { kind: 'hold', pos: { x: c.pos.x, y: c.pos.y, z: c.pos.z }, look: null, aggressive: true, walk: false, version: 0 };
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

  private site(id: 'A' | 'B'): SiteInfo { return this.sites.find((s) => s.id === id) ?? this.sites[0]; }

  private siteNear(p: V3, r: number): SiteInfo | null {
    let best: SiteInfo | null = null, bd = r;
    for (const s of this.sites) { const d = hdist(p, s.centre); if (d < bd) { bd = d; best = s; } }
    return best;
  }

  private setPlan(c: Combatant, kind: BotPlanKind, pos: V3, look: V3 | null, aggressive: boolean, walk = false): void {
    const p = this.planFor(c);
    const moved = hdist(p.pos, pos) > 1 || Math.abs(p.pos.y - pos.y) > 1;
    if (moved || p.kind !== kind) p.version++;
    p.kind = kind; p.pos.x = pos.x; p.pos.y = pos.y; p.pos.z = pos.z;
    p.look = look; p.aggressive = aggressive; p.walk = walk;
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
      const taken = new Set<number>();
      for (const s of this.spots.values()) taken.add(s.node);
      for (const c of bots) {
        let spot = this.spots.get(c.id);
        if (!spot) {
          spot = this.pickPostPlant(c, taken) ?? undefined;
          if (spot) { this.spots.set(c.id, spot); taken.add(spot.node); }
        }
        if (spot) this.setPlan(c, 'hold', spot.pos, spot.look, false);
        else this.setPlan(c, 'hold', spike.pos, null, false);
      }
      return;
    }

    // Stage → execute decision.
    if (this.stage === 'approach') {
      const ready = bots.every((c) => {
        const sp = this.stagePos.get(c.id);
        return !sp || hdist(c.pos, sp) < T.stageReadyRadius || (spike.phase === 'dropped');
      });
      if (ready && this.stagedAt < 0) this.stagedAt = this.time;
      if (!ready) this.stagedAt = -1;
      const settle = this.stagedAt >= 0 && this.time - this.stagedAt >= T.stageSettle;
      if (settle || this.liveTime >= T.executeTimeout || this.ctx.timeLeft() <= T.executeTimeLeft) {
        this.stage = 'execute';
        this.executeAt = this.time;
        this.assignEntries(site, bots);
      }
    }

    // Dropped spike: nearest attacker bot fetches it.
    let fetcher: Combatant | null = null;
    if (spike.phase === 'dropped') {
      let bd = Infinity;
      for (const c of bots) { const d = hdist(c.pos, spike.pos); if (d < bd) { bd = d; fetcher = c; } }
    }

    for (const c of bots) {
      if (c === fetcher) { this.setPlan(c, 'move', spike.pos, null, false); continue; }
      const isCarrier = spike.phase === 'carried' && spike.carrierId === c.id;
      const role = this.roles.get(c.id);
      if (this.stage === 'approach') {
        const sp = this.stagePos.get(c.id) ?? this.computeStage(c);
        this.stagePos.set(c.id, sp);
        const walk = role?.lane === 'flank' && hdist(c.pos, sp) < T.lurkWalkRange;
        this.setPlan(c, 'hold', sp, this.entryLook(c), false, walk);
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
        if (spot) this.setPlan(c, 'hold', spot.pos, spot.look, true);
      }
    }
  }

  private planDefence(): void {
    const spike = this.ctx.spike;
    const bots = this.bots();
    if (!bots.length) return;

    if (spike.phase === 'planted') {
      this.stage = 'retake';
      const site = this.siteNear(spike.pos, 60) ?? this.sites[0];
      if (!this.plantedHandled) {
        this.plantedHandled = true; this.spots.clear(); this.stagePos.clear(); this.retakeGo = false;
        this.retakeStageAt = this.time;
        // Retake stage: on each bot's own route, retakeStageDistance short of the spike.
        const goal = this.nav.nearestNode(spike.pos);
        for (const c of bots) {
          const ids = this.nav.findNodePath(this.nav.nearestNode(c.pos), goal);
          if (ids && this.nav.nodePathLength(ids) > T.retakeStageDistance + 4) this.stagePos.set(c.id, this.nav.pointBack(ids, T.retakeStageDistance));
        }
      }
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
    const hot = this.heat.A >= T.rotateHeat || this.heat.B >= T.rotateHeat
      ? (this.heat.A >= this.heat.B ? 'A' : 'B') : null;
    if (hot && hot !== this.targetSite && (this.targetSite === null || this.heat[hot] > this.heat[this.targetSite] + T.rotateHeat)) {
      this.targetSite = hot;
      this.stage = 'rotate';
      // Rotators pick fresh spots on the hot site.
      const site = this.site(hot);
      const taken = new Set<number>();
      for (const c of bots) { const r = this.roles.get(c.id); if (r && r.site === hot) { const s = this.spots.get(c.id); if (s) taken.add(s.node); } }
      let k = 0;
      for (const c of bots) {
        const r = this.roles.get(c.id);
        if (!r || r.site === hot || r.site === 'mid') continue;
        const spot = this.pickDefendSpot(site, k++, taken) ?? this.pickArea(site, c, taken);
        if (spot) { this.spots.set(c.id, spot); taken.add(spot.node); }
      }
    }
    for (const c of bots) {
      const spot = this.spots.get(c.id);
      const r = this.roles.get(c.id);
      const rotating = this.targetSite !== null && r?.site !== this.targetSite && r?.site !== 'mid';
      if (spot) this.setPlan(c, 'hold', spot.pos, spot.look, rotating);
    }
  }

  // ------------------------------------------------------------------ attack helpers

  private laneFor(site: SiteInfo, lane: Lane): LaneInfo {
    return site.lanes.find((l) => l.kind === lane) ?? site.lanes.find((l) => l.kind === 'main') ?? site.lanes[0];
  }

  /** Stage point for a bot: on its lane, out of the site's sight, spaced by slot. */
  private computeStage(c: Combatant): V3 {
    const role = this.roles.get(c.id);
    const site = this.site(this.targetSite ?? 'A');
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
    const site = this.site(this.targetSite ?? 'A');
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
      const lane = this.laneFor(site, this.roles.get(c.id)?.lane ?? 'main');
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

  /** Mid hold spots on the defender half with the longest view down mid toward the attackers. */
  private analyseMid(): HoldSpot[] {
    const nav = this.nav;
    const atk = this.spawnNode('attackerSpawn'), def = this.spawnNode('defenderSpawn');
    const ap = nav.nodePos(atk), dp = nav.nodePos(def);
    const out: HoldSpot[] = [];
    for (const n of nav.nodesWithTag('mid')) {
      if (nav.hasTag(n, 'choke')) continue;
      const p = nav.nodePos(n);
      if (hdist(p, dp) >= hdist(p, ap)) continue;
      const path = nav.findNodePath(n, atk);
      if (!path) continue;
      let look: V3 | null = null, view = 0;
      for (const m of path) {
        const q = nav.nodePos(m);
        const d = hdist(p, q);
        if (d > T.midViewMax) break;
        if (d > view && this.ctx.canSee(eyeOf(p, tmpE1), eyeOf(q, tmpE2))) { view = d; look = eyeOf(q); }
      }
      if (!look) continue;
      out.push({ node: n, pos: p, look, score: view + (nav.hasTag(n, 'cover') ? 5 : 0) });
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
