/**
 * Deathmatch behaviour branch for bots (tdm / ffa): no spike, no sites, no
 * roles — every bot hunts. Implements BotPlanner so the regular BotController
 * does the moment-to-moment fighting, moving and stuck handling.
 *
 * Per bot, every few seconds (DEATHMATCH.botRetarget) the goal is re-picked:
 *   1. the freshest sighting / sound reported by this director's bots, if recent;
 *   2. otherwise (botRoamChance) a random nav node — roaming keeps the map alive;
 *   3. otherwise the nearest living enemy's position (a deathmatch bot always
 *      roughly knows where the fight is — the small maps make this fair enough).
 * A goal that would not move the bot (already there) becomes a roam instead.
 * Plans are aggressive, so bots chase enemies that break line of sight.
 *
 * TDM: one director per team (intel shared). FFA: one director per bot.
 * Pure logic — no three.js, no DOM. Cheap: O(bots × combatants) every retarget.
 */
import type { BotContext } from './BotTypes';
import type { BotNavigation } from './BotNavigation';
import type { BotPlan, BotPlanner } from './BotDirector';
import { isHostile, type Combatant } from '../entities/Combatant';
import type { MapSiteDef } from '../map/MapTypes';
import { DEATHMATCH } from '../data/deathmatch';
import type { V3 } from '../utils/math';

const NO_ALTS: readonly V3[] = [];

interface Hunter { plan: BotPlan; next: number }

export class DeathmatchDirector implements BotPlanner {
  private time = 0;
  private readonly hunters = new Map<number, Hunter>();
  private intel: { id: number; pos: V3; time: number } | null = null;

  constructor(private readonly ctx: BotContext, private readonly nav: BotNavigation) {}

  /** Advances the clock; call once per frame before the controllers. */
  update(dt: number): void { this.time += dt; }

  planFor(c: Combatant): BotPlan {
    let h = this.hunters.get(c.id);
    if (!h) {
      h = { plan: { kind: 'move', pos: { x: c.pos.x, y: c.pos.y, z: c.pos.z }, look: null, aggressive: true, walk: false, version: 0, alts: NO_ALTS }, next: 0 };
      this.hunters.set(c.id, h);
    }
    if (this.time >= h.next) this.retarget(c, h);
    return h.plan;
  }

  /** Forget a bot's goal (after it respawns somewhere else). */
  reset(c: Combatant): void {
    const h = this.hunters.get(c.id);
    if (h) h.next = 0;
  }

  reportEnemy(enemyId: number, pos: V3, _seen: boolean): void {
    if (!this.intel) this.intel = { id: enemyId, pos: { x: pos.x, y: pos.y, z: pos.z }, time: this.time };
    else { this.intel.id = enemyId; this.intel.pos.x = pos.x; this.intel.pos.y = pos.y; this.intel.pos.z = pos.z; this.intel.time = this.time; }
  }

  siteAt(_p: V3): MapSiteDef | null { return null; }

  recentIntel(maxAge: number): V3 | null {
    return this.intel && this.time - this.intel.time <= maxAge ? this.intel.pos : null;
  }

  private retarget(c: Combatant, h: Hunter): void {
    const rng = this.ctx.rng, [lo, hi] = DEATHMATCH.botRetarget;
    h.next = this.time + lo + rng() * (hi - lo);
    let goal: V3 | null = null;
    const intel = this.intel;
    if (intel && this.time - intel.time <= DEATHMATCH.botIntelAge && intel.id !== c.id) goal = intel.pos;
    else if (rng() >= DEATHMATCH.botRoamChance) goal = this.nearestEnemy(c)?.pos ?? null;
    if (goal && Math.hypot(goal.x - c.pos.x, goal.z - c.pos.z) < 3) goal = null;
    if (!goal) goal = this.nav.size ? this.nav.nodePos(Math.floor(rng() * this.nav.size) % this.nav.size) : c.pos;
    const p = h.plan.pos;
    if (Math.hypot(goal.x - p.x, goal.z - p.z) > 2 || Math.abs(goal.y - p.y) > 1) {
      p.x = goal.x; p.y = goal.y; p.z = goal.z;
      h.plan.version++;
    }
  }

  private nearestEnemy(c: Combatant): Combatant | null {
    let best: Combatant | null = null, bestD = Infinity;
    for (const e of this.ctx.combatants()) {
      if (!e.alive || !isHostile(e, c)) continue;
      const d = Math.hypot(e.pos.x - c.pos.x, e.pos.y - c.pos.y, e.pos.z - c.pos.z);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }

  dispose(): void { this.hunters.clear(); }
}
