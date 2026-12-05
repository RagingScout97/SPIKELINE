/**
 * The "brain" of one bot Combatant: perceives, decides with an explicit state
 * machine, and acts through the same Movement / WeaponInstance / ShootingSystem
 * code the human player uses. Pure logic — no three.js, no DOM.
 *
 * States
 *   IDLE        — dead, buy phase or round over: no movement, no shooting.
 *   MOVE        — follow the nav path to the director's plan position.            (moving)
 *   HOLD        — at the plan position (or in cover): stand and watch an angle.
 *   INVESTIGATE — walk to a heard / last-seen enemy position.                     (moving)
 *   ENGAGE      — fight a visible (or just-lost) enemy: aim, burst, strafe.
 *   SEEK_COVER  — low HP while fighting: run to a node out of the enemy's sight. (moving)
 *   PLANT       — spike carrier inside the site: stand still holding interact.
 *   DEFUSE      — defender at the planted spike: stand still holding interact.
 *
 * Transitions (checked top to bottom each tick)
 *   any        → IDLE         phase is buy / roundEnd / matchEnd
 *   IDLE       → MOVE         phase becomes live / planted
 *   PLANT      → MOVE         no longer carrying, or left the site footprint
 *   PLANT      → ENGAGE       enemy visible and plant progress < plantCommit
 *   DEFUSE     → MOVE         spike no longer planted, or too far from it
 *   DEFUSE     → ENGAGE       enemy visible and the defuse is not time-critical
 *   MOVE/HOLD/INVESTIGATE → ENGAGE   enemy visible
 *   ENGAGE     → SEEK_COVER   HP < coverHp and a covered node is found (cooldown)
 *   ENGAGE     → INVESTIGATE  target lost > chaseDelay and the plan is aggressive
 *   ENGAGE     → MOVE         target lost > targetMemory (or dead)
 *   SEEK_COVER → HOLD         arrived (stays coverHoldTime, reloads)
 *   SEEK_COVER → MOVE         timeout
 *   INVESTIGATE→ MOVE         arrived or timeout
 *   MOVE       → HOLD / PLANT / DEFUSE   arrived, by plan kind
 *   MOVE/HOLD  → INVESTIGATE  heard an enemy within investigateRange and the plan is aggressive
 *   HOLD       → MOVE         plan changed / pushed off the spot / plan is plant/defuse
 *
 * Set `BOTS.debug` (or `controller.debug`) to log transitions.
 */
import type { BotContext } from './BotTypes';
import type { BotNavigation } from './BotNavigation';
import type { BotDirector, BotPlan } from './BotDirector';
import { defuseTimeLeft } from './BotDirector';
import type { Combatant } from '../entities/Combatant';
import { stepMover, horizontalSpeed, type MoveIntent } from '../player/Movement';
import { BOTS, type BurstDef } from '../data/bots';
import { MOVEMENT } from '../data/movement';
import type { WeaponSlot } from '../data/weapons';
import { clamp, damp, wrapAngle, type V3 } from '../utils/math';

export type BotState = 'IDLE' | 'MOVE' | 'HOLD' | 'INVESTIGATE' | 'ENGAGE' | 'SEEK_COVER' | 'PLANT' | 'DEFUSE';

/** States in which the bot is expected to be travelling (used by stuck checks/tests). */
export const MOVING_STATES: ReadonlySet<BotState> = new Set<BotState>(['MOVE', 'INVESTIGATE', 'SEEK_COVER']);

const v = (): V3 => ({ x: 0, y: 0, z: 0 });
const tmpEye = v();
const tmpPt = v();
const tmpPt2 = v();

export class BotController {
  /** Log state transitions (in addition to the global BOTS.debug). */
  debug = false;
  /** Optional muzzle point for tracers (Game sets this; null = eye). */
  muzzle: ((c: Combatant) => V3) | null = null;
  /** True on the tick a shot was fired (for the view / animation). */
  firedThisFrame = false;

  private _state: BotState = 'IDLE';
  private stateTime = 0;
  private time = 0;
  private readonly intent: MoveIntent = { forward: 0, right: 0, jump: false, walk: false, crouch: false, yaw: 0 };
  // Desired world-space move direction this tick (unit or zero).
  private mx = 0;
  private mz = 0;

  // ---- perception
  private perceiveLeft: number;
  private target: Combatant | null = null;
  private targetVisible = false;
  private targetHeadOnly = false;
  private readonly lastSeenPos = v();
  private lastSeenTime = -99;
  private readonly alertPos = v();
  private alertTime = -99;
  private alertEnemy = false;

  // ---- aim
  private reactionLeft = 0;
  private settleLeft = 0;
  private aimHead = false;
  private errX = 0;
  private errY = 0;
  private errMult = 1;
  private errFloor: number = BOTS.aimErrorMinFrac;
  private jitX = 0;
  private jitY = 0;
  private jitterLeft = 0;
  private adsHeld = 0;

  // ---- fire discipline
  private burstLeft = 0;
  private burstPause = 0;
  private firedLastTick = false;
  private strafeDir = 1;
  private strafeLeft = 0;

  // ---- navigation
  private path: V3[] = [];
  private pathIdx = 0;
  private readonly pathGoal = v();
  private hasPath = false;
  private repathLeft = 0;
  private forceRepath = false;
  private lookAheadLeft = 0;
  private readonly stuckAnchor = v();
  private stuckLeft = 0;
  private stuckLevel = 0;
  private unstickLeft = 0;
  private unstickX = 0;
  private unstickZ = 0;
  private readonly goal = v();

  // ---- misc
  private planVersion = -1;
  private readonly investigatePos = v();
  private coverUntil = -99;
  private lastCoverSearch = -99;
  private readonly coverThreat = v();
  private stepDist = 0;
  private readonly unsub: (() => void)[] = [];

  constructor(readonly c: Combatant, private readonly ctx: BotContext, private readonly nav: BotNavigation,
    private readonly director: BotDirector) {
    // Stagger perception across bots so raycasts spread over frames.
    this.perceiveLeft = (c.id % 7) / 7 * BOTS.perceptionInterval;
    this.unsub.push(ctx.bus.on('footstep', (e) => {
      if (!e.loud || e.id === c.id) return;
      const src = this.byId(e.id);
      if (src && src.team !== c.team) this.hear(e.pos, MOVEMENT.standEye, BOTS.hearingFootstep, e.id);
    }));
    this.unsub.push(ctx.bus.on('shot', (e) => {
      if (e.shooterId === c.id) return;
      const src = this.byId(e.shooterId);
      if (src && src.team !== c.team) this.hear(e.origin, 0, BOTS.hearingShot, e.shooterId);
    }));
    this.unsub.push(ctx.bus.on('hit', (e) => {
      if (e.victimId !== c.id || e.attackerId < 0) return;
      const src = this.byId(e.attackerId);
      if (src && src.alive) { src.eye(tmpPt); this.setAlert(tmpPt, true); }
    }));
  }

  /** Current state (debug overlays, tests). */
  get state(): BotState { return this._state; }
  /** Current target (debug overlays). */
  get currentTarget(): Combatant | null { return this.target; }
  /** True while the current target is in sight (ability AI reads this). */
  get targetInSight(): boolean { return this.targetVisible && !!this.target?.alive; }
  /** Last position an enemy was seen at, or null if none this round. */
  get lastEnemyPos(): V3 | null { return this.target ? this.lastSeenPos : null; }
  /** Remaining path points (debug overlays; do not mutate). */
  get debugPath(): readonly V3[] { return this.path.slice(this.pathIdx); }

  /** Unsubscribes from the event bus (match teardown). */
  dispose(): void { for (const u of this.unsub) u(); this.unsub.length = 0; }

  /** Clears per-round memory. Call after the combatant is placed at its spawn. */
  resetForRound(): void {
    this.setState('IDLE');
    this.target = null; this.targetVisible = false; this.lastSeenTime = -99; this.alertTime = -99;
    this.hasPath = false; this.path = []; this.pathIdx = 0; this.planVersion = -1;
    this.stuckLevel = 0; this.unstickLeft = 0; this.coverUntil = -99; this.lastCoverSearch = -99;
    this.burstLeft = 0; this.burstPause = 0; this.adsHeld = 0;
    this.c.interact = false; this.c.ads = false;
    this.selectBestWeapon(true);
  }

  /** Advances the bot by dt: perceive → decide → act → move. */
  update(dt: number): void {
    const c = this.c;
    this.firedThisFrame = false;
    this.time += dt;
    this.stateTime += dt;
    if (!c.alive) {
      c.interact = false; c.ads = false;
      if (this._state !== 'IDLE') this.setState('IDLE');
      return;
    }
    const phase = this.ctx.phase();
    this.mx = 0; this.mz = 0;
    this.intent.jump = false; this.intent.walk = false; this.intent.crouch = false;
    if (phase !== 'live' && phase !== 'planted') {
      if (this._state !== 'IDLE') this.setState('IDLE');
      c.interact = false; c.ads = false;
      this.c.weapon?.update(dt, false);
      this.applyMove(dt);
      return;
    }
    if (this._state === 'IDLE') this.setState('MOVE');

    this.perceive(dt);
    this.selectBestWeapon(false);
    this.decide();
    const trigger = this.act(dt);
    this.fire(dt, trigger);
    this.applyMove(dt);
    if (this._state !== 'PLANT' && this._state !== 'DEFUSE') c.interact = false;
  }

  // ================================================================== perception

  private byId(id: number): Combatant | null {
    for (const o of this.ctx.combatants()) if (o.id === id) return o;
    return null;
  }

  /** A sound at `pos` (`eyeOffset` lifts feet positions to eye height). */
  private hear(pos: V3, eyeOffset: number, range: number, enemyId: number): void {
    const d = Math.hypot(pos.x - this.c.pos.x, pos.z - this.c.pos.z);
    if (d > range || !this.c.alive) return;
    this.setAlert(pos, true);
    this.alertPos.y = pos.y + eyeOffset;
    this.director.reportEnemy(enemyId, pos, false);
  }

  private setAlert(p: V3, enemy: boolean): void {
    this.alertPos.x = p.x; this.alertPos.y = p.y; this.alertPos.z = p.z;
    this.alertTime = this.time; this.alertEnemy = enemy;
  }

  /** Vision: cone + range + ctx.canSee, every perceptionInterval (staggered). */
  private perceive(dt: number): void {
    this.perceiveLeft -= dt;
    if (this.perceiveLeft > 0) return;
    this.perceiveLeft += BOTS.perceptionInterval;
    if (this.perceiveLeft < 0) this.perceiveLeft = BOTS.perceptionInterval;
    const c = this.c;
    c.eye(tmpEye);
    // Blind bots see nothing; nearsighted bots only see close range.
    const visionRange = c.status.visionRange(BOTS.visionRange, BOTS.nearsightRange);
    let best: Combatant | null = null, bestScore = Infinity, bestHeadOnly = false;
    for (const e of this.ctx.combatants()) {
      if (!e.alive || e.team === c.team) continue;
      const dx = e.pos.x - c.pos.x, dz = e.pos.z - c.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > visionRange) continue;
      const ang = Math.abs(wrapAngle(Math.atan2(-dx, -dz) - c.yaw));
      if (ang > BOTS.visionHalfFov && dist > BOTS.peripheralRange) continue;
      const k = e.mover.body.height / MOVEMENT.standHeight;
      tmpPt.x = e.pos.x; tmpPt.z = e.pos.z;
      tmpPt.y = e.pos.y + BOTS.chestHeight * k;
      let visible = this.ctx.canSee(tmpEye, tmpPt), headOnly = false;
      if (!visible) {
        tmpPt.y = e.pos.y + BOTS.headHeight * k;
        visible = this.ctx.canSee(tmpEye, tmpPt);
        headOnly = visible;
      }
      if (!visible) continue;
      const score = dist - (e === this.target ? 6 : 0);
      if (score < bestScore) { bestScore = score; best = e; bestHeadOnly = headOnly; }
    }
    if (best) {
      const newAcq = best !== this.target || this.time - this.lastSeenTime > BOTS.reacquireWindow;
      if (newAcq) this.acquire(best, best !== this.target || this.time - this.lastSeenTime > BOTS.targetMemory);
      this.target = best;
      this.targetVisible = true;
      this.targetHeadOnly = bestHeadOnly;
      this.lastSeenPos.x = best.pos.x; this.lastSeenPos.y = best.pos.y; this.lastSeenPos.z = best.pos.z;
      this.lastSeenTime = this.time;
      this.director.reportEnemy(best.id, best.pos, true);
    } else {
      this.targetVisible = false;
      if (this.target && !this.target.alive) this.target = null;
    }
  }

  /** New target (or re-acquired after losing it): roll reaction time and initial aim error. */
  private acquire(e: Combatant, fresh: boolean): void {
    const rng = this.ctx.rng;
    const dist = Math.hypot(e.pos.x - this.c.pos.x, e.pos.z - this.c.pos.z);
    if (fresh) {
      // Holding an angle where the enemy appears = faster, tighter first reaction.
      const ang = Math.abs(wrapAngle(Math.atan2(-(e.pos.x - this.c.pos.x), -(e.pos.z - this.c.pos.z)) - this.c.yaw));
      const preAimed = ang < BOTS.preAimAngle && this._state === 'HOLD';
      this.reactionLeft = (BOTS.reactionMin + rng() * (BOTS.reactionMax - BOTS.reactionMin)) * (preAimed ? BOTS.preAimReactionMult : 1);
      const mag = (BOTS.aimErrorBase + BOTS.aimErrorPerMetre * dist) * (preAimed ? BOTS.preAimErrorMult : 1);
      const a = rng() * Math.PI * 2, r = mag * (BOTS.aimErrorMinRoll + rng() * (1 - BOTS.aimErrorMinRoll));
      this.errX = Math.cos(a) * r;
      this.errY = Math.sin(a) * r * 0.7;
      this.errFloor = Math.min(1, Math.max(BOTS.aimErrorMinFrac, (BOTS.aimErrorFloorPerMetre * dist) / Math.max(1e-3, r)));
      this.errMult = 1;
      this.aimHead = rng() < BOTS.headAimChance;
      this.settleLeft = this.burstDef().settleTime;
    } else {
      this.reactionLeft = Math.max(this.reactionLeft, BOTS.reacquireReaction);
      this.errMult = Math.min(1, this.errMult + 0.3);
    }
    this.burstLeft = 0;
  }

  // ================================================================== decide

  private setState(s: BotState): void {
    if (s === this._state) return;
    if (this.debug || BOTS.debug) console.debug(`[bot ${this.c.id} ${this.c.name}] ${this._state} -> ${s} (t=${this.time.toFixed(2)})`);
    this._state = s;
    this.stateTime = 0;
    this.stuckLeft = BOTS.stuckWindow; this.stuckLevel = 0;
    this.stuckAnchor.x = this.c.pos.x; this.stuckAnchor.y = this.c.pos.y; this.stuckAnchor.z = this.c.pos.z;
    if (s !== 'ENGAGE' && s !== 'SEEK_COVER') this.c.ads = false;
  }

  private plan(): BotPlan { return this.director.planFor(this.c); }

  private decide(): void {
    const c = this.c, spike = this.ctx.spike, plan = this.plan();
    const sinceSeen = this.time - this.lastSeenTime;
    const visible = this.targetVisible && !!this.target && this.target.alive;

    switch (this._state) {
      case 'PLANT':
        if (spike.phase !== 'carried' || spike.carrierId !== c.id || !this.director.siteAt(c.pos)) this.setState('MOVE');
        else if (visible && spike.plantProgress < BOTS.plantCommit) this.setState('ENGAGE');
        return;
      case 'DEFUSE':
        if (spike.phase !== 'planted' || Math.hypot(c.pos.x - spike.pos.x, c.pos.z - spike.pos.z) > BOTS.spikeApproachRadius + 0.6) this.setState('MOVE');
        else if (visible && !this.defuseCritical()) this.setState('ENGAGE');
        return;
      case 'ENGAGE': {
        if (c.health.hp < BOTS.coverHp && this.time - this.lastCoverSearch > BOTS.coverCooldown) {
          this.lastCoverSearch = this.time;
          if (this.findCover()) { this.setState('SEEK_COVER'); return; }
        }
        // Planting / defusing bots go back to the objective as soon as the threat is gone.
        if (!visible) {
          const objective = (plan.kind === 'plant' && spike.carrierId === c.id) || plan.kind === 'defuse';
          if (!this.target || !this.target.alive || sinceSeen > BOTS.targetMemory || (objective && sinceSeen > BOTS.chaseDelay)) {
            this.target = null; this.setState('MOVE');
          } else if (sinceSeen > BOTS.chaseDelay && plan.aggressive && !objective) {
            this.investigatePos.x = this.lastSeenPos.x; this.investigatePos.y = this.lastSeenPos.y; this.investigatePos.z = this.lastSeenPos.z;
            this.setState('INVESTIGATE');
          }
        }
        return;
      }
      case 'SEEK_COVER':
        if (this.arrived(this.goal, BOTS.arriveRadius)) { this.coverUntil = this.time + BOTS.coverHoldTime; this.setState('HOLD'); }
        else if (this.stateTime > BOTS.coverTimeout) this.setState('MOVE');
        return;
      default:
        break;
    }
    if (visible) { this.setState('ENGAGE'); return; }

    const heard = this.alertEnemy && this.time - this.alertTime < 0.5 &&
      Math.hypot(this.alertPos.x - c.pos.x, this.alertPos.z - c.pos.z) < BOTS.investigateRange;
    switch (this._state) {
      case 'INVESTIGATE':
        if (this.arrived(this.investigatePos, BOTS.arriveRadius * 1.5) || this.stateTime > BOTS.investigateTimeout) {
          this.alertTime = -99; this.setState('MOVE');
        }
        break;
      case 'MOVE':
        if (plan.aggressive && heard && plan.kind !== 'defuse') { this.startInvestigate(); break; }
        if (this.arrived(plan.pos, plan.kind === 'defuse' ? BOTS.spikeApproachRadius : BOTS.arriveRadius)) {
          if (plan.kind === 'plant' && spike.carrierId === c.id && this.director.siteAt(c.pos)) this.setState('PLANT');
          else if (plan.kind === 'defuse' && spike.phase === 'planted') this.setState('DEFUSE');
          else if (plan.kind === 'hold' || plan.kind === 'move') { this.planVersion = plan.version; this.setState('HOLD'); }
        }
        break;
      case 'HOLD':
        if (this.time < this.coverUntil) break;
        if (plan.aggressive && heard) { this.startInvestigate(); break; }
        if (plan.version !== this.planVersion || plan.kind === 'plant' || plan.kind === 'defuse' ||
          Math.hypot(plan.pos.x - c.pos.x, plan.pos.z - c.pos.z) > BOTS.holdLeash) this.setState('MOVE');
        break;
      default:
        break;
    }
  }

  private startInvestigate(): void {
    this.investigatePos.x = this.alertPos.x; this.investigatePos.z = this.alertPos.z;
    this.investigatePos.y = this.alertPos.y - MOVEMENT.standEye;
    this.setState('INVESTIGATE');
  }

  private arrived(p: V3, r: number): boolean {
    return Math.hypot(p.x - this.c.pos.x, p.z - this.c.pos.z) <= r && Math.abs(p.y - this.c.pos.y) < 1.4;
  }

  private defuseCritical(): boolean {
    const s = this.ctx.spike;
    return s.timer - defuseTimeLeft(s.defuseProgress) < BOTS.defuseCriticalSlack;
  }

  // ================================================================== act

  /** Runs the current state's behaviour. Returns whether the bot wants the trigger held. */
  private act(dt: number): boolean {
    const c = this.c, plan = this.plan();
    switch (this._state) {
      case 'MOVE': {
        const goal = plan.kind === 'defuse' ? this.ctx.spike.pos : plan.pos;
        this.followTo(goal, dt);
        this.intent.walk = plan.walk;
        this.lookWhileMoving(dt, plan.look && this.distTo(plan.pos) < 8 ? plan.look : null);
        this.maybeReload();
        return false;
      }
      case 'INVESTIGATE':
        this.followTo(this.investigatePos, dt);
        this.intent.walk = this.distTo(this.investigatePos) < 10;
        this.lookWhileMoving(dt, this.alertFresh() ? this.alertPos : null);
        this.maybeReload();
        return false;
      case 'SEEK_COVER': {
        this.followTo(this.goal, dt);
        // Shoot back while retreating if the enemy is still in sight.
        if (this.targetVisible && this.target?.alive) return this.combat(dt, false);
        this.lookAt(this.coverThreat, dt, BOTS.lookSmoothing, BOTS.lookTurnSpeed);
        return false;
      }
      case 'HOLD': {
        const look = this.alertFresh() ? this.alertPos
          : this.time - this.lastSeenTime < BOTS.targetMemory * 2 ? this.eyeAt(this.lastSeenPos, tmpPt2)
            : this.director.recentSighting(1.5) && this.distTo(this.director.recentSighting(1.5)!) < 30 ? this.eyeAt(this.director.recentSighting(1.5)!, tmpPt2)
              : plan.look;
        if (look) this.lookAt(look, dt, BOTS.lookSmoothing, BOTS.lookTurnSpeed);
        this.maybeReload();
        this.separate();
        return false;
      }
      case 'ENGAGE':
        return this.combat(dt, true);
      case 'PLANT':
      case 'DEFUSE': {
        c.interact = true;
        // Watch the most likely threat while interacting.
        const look = this.alertFresh() ? this.alertPos : plan.look;
        if (look) this.lookAt(look, dt, BOTS.lookSmoothing, BOTS.lookTurnSpeed);
        return false;
      }
      default:
        return false;
    }
  }

  private alertFresh(): boolean { return this.time - this.alertTime < BOTS.alertMemory; }
  private distTo(p: V3): number { return Math.hypot(p.x - this.c.pos.x, p.z - this.c.pos.z); }
  private eyeAt(p: V3, out: V3): V3 { out.x = p.x; out.y = p.y + MOVEMENT.standEye; out.z = p.z; return out; }

  /** Fighting: aim with reaction + error, move per weapon style. Returns trigger. */
  private combat(dt: number, allowMove: boolean): boolean {
    const c = this.c, e = this.target;
    const w = c.weapon;
    const bd = this.burstDef();
    const visible = this.targetVisible && !!e && e.alive;
    if (!e) return false;
    // Aim point: the live target while visible, else the last seen position.
    const dist = Math.max(0.5, Math.hypot(e.pos.x - c.pos.x, e.pos.z - c.pos.z));
    const k = e.mover.body.height / MOVEMENT.standHeight;
    const src = visible ? e.pos : this.lastSeenPos;
    const partH = (this.aimHead || this.targetHeadOnly ? BOTS.headHeight : BOTS.chestHeight) * k;
    if (visible) {
      this.reactionLeft -= dt;
      if (this.reactionLeft <= 0) this.settleLeft -= dt;
      this.errMult = Math.max(this.errFloor, this.errMult * Math.exp(-BOTS.aimErrorShrink * dt));
      // Concussed: aim stops tightening (keeps the full initial error).
      if (c.status.concuss > 0) this.errMult = Math.max(this.errMult, BOTS.concussErrorFloor);
      this.jitterLeft -= dt;
      if (this.jitterLeft <= 0) {
        this.jitterLeft = BOTS.aimJitterPeriod;
        const j = BOTS.aimJitterPerMetre * dist;
        this.jitX = (this.ctx.rng() * 2 - 1) * j; this.jitY = (this.ctx.rng() * 2 - 1) * j;
      }
    }
    // Offset perpendicular to the line of sight (lateral) and vertical.
    const dx = src.x - c.pos.x, dz = src.z - c.pos.z;
    const ex = this.errX * this.errMult + this.jitX, ey = this.errY * this.errMult + this.jitY;
    tmpPt.x = src.x + (dz / dist) * ex;
    tmpPt.z = src.z - (dx / dist) * ex;
    tmpPt.y = src.y + partH + ey;
    this.lookAt(tmpPt, dt, BOTS.aimSmoothing, BOTS.aimTurnSpeed);

    // ADS: snipers always when fighting, rifles at range when standing.
    const cat = w?.def.category;
    const speed = horizontalSpeed(c.mover);
    c.ads = !!w && !w.reloading && (cat === 'sniper' || (cat === 'rifle' && dist > BOTS.rifleAdsRange));
    this.adsHeld = c.ads ? this.adsHeld + dt : 0;

    // Movement.
    const reloading = !!w && w.reloading;
    if (allowMove) {
      const tx = dx / dist, tz = dz / dist; // toward target
      this.strafeLeft -= dt;
      if (this.strafeLeft <= 0 || (speed < 0.3 && this.stateTime > 0.3 && this.strafeLeft < BOTS.strafeMin * 0.5)) {
        this.strafeLeft = BOTS.strafeMin + this.ctx.rng() * (BOTS.strafeMax - BOTS.strafeMin);
        this.strafeDir = -this.strafeDir;
      }
      const sx = -tz * this.strafeDir, sz = tx * this.strafeDir;
      if (reloading) {
        // Back off while reloading.
        this.mx = sx * 0.6 - tx * 0.8; this.mz = sz * 0.6 - tz * 0.8;
      } else if (!visible) {
        // Lost sight: hold the angle (stop) — the state machine decides whether to chase.
      } else if (bd.pushRange > 0 && dist > bd.pushRange) {
        this.mx = tx + sx * 0.4; this.mz = tz + sz * 0.4;
      } else if (bd.stopToShoot && dist > BOTS.rifleRunGunRange) {
        // Peek-strafe between bursts, stop to shoot.
        if (this.burstPause > 0.08 || this.reactionLeft > 0.12) { this.mx = sx; this.mz = sz; }
      } else {
        this.mx = sx; this.mz = sz;
      }
      const len = Math.hypot(this.mx, this.mz);
      if (len > 1) { this.mx /= len; this.mz /= len; }
      if (c.ads && w) this.intent.walk = false;
    }

    // Trigger decision.
    if (!visible || !w || reloading || w.equipLeft > 0 || this.reactionLeft > 0 || this.settleLeft > 0) return false;
    if (this.burstPause > 0) return false;
    if (bd.stopToShoot && dist > BOTS.rifleRunGunRange && speed > BOTS.counterStrafeSpeed) return false;
    if (cat === 'sniper' && this.adsHeld < (w.def.ads.time ?? 0)) return false;
    if (w.isMelee && dist > w.def.range) return false;
    // Crosshair close enough to the intended point?
    const fx = -Math.sin(c.yaw) * Math.cos(c.pitch), fy = Math.sin(c.pitch), fz = -Math.cos(c.yaw) * Math.cos(c.pitch);
    c.eye(tmpEye);
    const ax = tmpPt.x - tmpEye.x, ay = tmpPt.y - tmpEye.y, az = tmpPt.z - tmpEye.z;
    const al = Math.hypot(ax, ay, az);
    const cos = (fx * ax + fy * ay + fz * az) / al;
    const tol = Math.min(BOTS.fireToleranceMaxAngle, Math.atan(BOTS.fireTolerance / al));
    return Math.acos(clamp(cos, -1, 1)) <= tol;
  }

  private burstDef(): BurstDef {
    const cat = this.c.weapon?.def.category ?? 'pistol';
    return BOTS.burst[cat];
  }

  /** Smoothly turns the view toward a world point. */
  private lookAt(p: V3, dt: number, rate: number, maxSpeed: number): void {
    const c = this.c;
    c.eye(tmpEye);
    const dx = p.x - tmpEye.x, dy = p.y - tmpEye.y, dz = p.z - tmpEye.z;
    const h = Math.hypot(dx, dz);
    if (h < 0.05) return;
    const yaw = Math.atan2(-dx, -dz), pitch = Math.atan2(dy, h);
    const f = damp(rate, dt), lim = maxSpeed * dt;
    c.yaw = wrapAngle(c.yaw + clamp(wrapAngle(yaw - c.yaw) * f, -lim, lim));
    c.pitch = clamp(c.pitch + clamp((pitch - c.pitch) * f, -lim, lim), -1.5, 1.5);
  }

  /** While travelling: look along the path (or at a given point). */
  private lookWhileMoving(dt: number, override: V3 | null): void {
    if (override) { this.lookAt(override, dt, BOTS.lookSmoothing, BOTS.lookTurnSpeed); return; }
    const p = this.lookAheadPoint(tmpPt2);
    if (p) this.lookAt(p, dt, BOTS.lookSmoothing, BOTS.lookTurnSpeed);
  }

  private lookAheadPoint(out: V3): V3 | null {
    if (!this.hasPath || this.pathIdx >= this.path.length) {
      if (Math.hypot(this.mx, this.mz) < 0.1) return null;
      out.x = this.c.pos.x + this.mx * 5; out.z = this.c.pos.z + this.mz * 5; out.y = this.c.pos.y + MOVEMENT.standEye;
      return out;
    }
    // Walk along the path up to lookAheadDistance.
    let left: number = BOTS.lookAheadDistance, px = this.c.pos.x, pz = this.c.pos.z, py = this.c.pos.y;
    for (let i = this.pathIdx; i < this.path.length; i++) {
      const q = this.path[i];
      const seg = Math.hypot(q.x - px, q.z - pz);
      if (seg >= left) { const t = left / seg; px += (q.x - px) * t; pz += (q.z - pz) * t; py += (q.y - py) * t; left = 0; break; }
      left -= seg; px = q.x; pz = q.z; py = q.y;
    }
    out.x = px; out.z = pz; out.y = py + MOVEMENT.standEye;
    return out;
  }

  // ================================================================== navigation

  /** Sets the move direction toward `goal` along a nav path, with look-ahead and stuck handling. */
  private followTo(goal: V3, dt: number): void {
    const c = this.c, p = c.pos;
    this.repathLeft -= dt;
    const goalMoved = Math.hypot(goal.x - this.pathGoal.x, goal.z - this.pathGoal.z) > BOTS.repathGoalMove || Math.abs(goal.y - this.pathGoal.y) > 1;
    if (!this.hasPath || this.forceRepath || (goalMoved && this.repathLeft <= 0)) {
      this.path = this.nav.findPath(p, goal);
      this.pathIdx = 0; this.hasPath = true; this.forceRepath = false;
      this.pathGoal.x = goal.x; this.pathGoal.y = goal.y; this.pathGoal.z = goal.z;
      this.repathLeft = BOTS.repathMinInterval;
      if (!this.path.length) this.path = [{ x: goal.x, y: goal.y, z: goal.z }];
    }
    const path = this.path;
    // Advance reached waypoints.
    while (this.pathIdx < path.length - 1) {
      const q = path[this.pathIdx];
      if (Math.hypot(q.x - p.x, q.z - p.z) < BOTS.waypointReach && Math.abs(q.y - p.y) < 1.6) this.pathIdx++;
      else break;
    }
    // Skip waypoints we can walk to directly (smooths corners).
    this.lookAheadLeft -= dt;
    if (this.lookAheadLeft <= 0) {
      this.lookAheadLeft = BOTS.lookAheadInterval;
      for (let n = 0; n < 2 && this.pathIdx < path.length - 1; n++) {
        if (this.nav.canWalkStraight(p, path[this.pathIdx + 1])) this.pathIdx++;
        else break;
      }
    }
    const q = path[Math.min(this.pathIdx, path.length - 1)];
    let dx = q.x - p.x, dz = q.z - p.z;
    const d = Math.hypot(dx, dz);
    const final = this.pathIdx >= path.length - 1;
    if (final && d < 0.15) { this.mx = 0; this.mz = 0; return; }
    dx /= d; dz /= d;
    // Slow down for the final approach so we stop on the spot (plant/defuse need ≤ 0.6 m/s).
    const sp = final ? clamp(d / 1.2, 0.25, 1) : 1;
    this.mx = dx * sp; this.mz = dz * sp;
    this.separate();
    this.handleStuck(dt);
  }

  /** Push away from teammates standing on top of us (bots have no body collision). */
  private separate(): void {
    const c = this.c;
    let sx = 0, sz = 0;
    for (const o of this.ctx.combatants()) {
      if (o === c || !o.alive || o.team !== c.team) continue;
      const dx = c.pos.x - o.pos.x, dz = c.pos.z - o.pos.z;
      const d = Math.hypot(dx, dz);
      if (d >= BOTS.separationRadius || Math.abs(c.pos.y - o.pos.y) > 1.5) continue;
      const w = (BOTS.separationRadius - d) / BOTS.separationRadius;
      if (d < 1e-3) { sx += (c.id % 2 ? 1 : -1) * w; continue; }
      sx += (dx / d) * w; sz += (dz / d) * w;
    }
    if (sx === 0 && sz === 0) return;
    // Lower id wins the spot when holding (prevents two bots shoving forever).
    const holding = this._state === 'HOLD';
    const k = holding ? BOTS.separationWeight * 0.5 : BOTS.separationWeight;
    this.mx += sx * k; this.mz += sz * k;
    const len = Math.hypot(this.mx, this.mz);
    if (len > 1) { this.mx /= len; this.mz /= len; }
  }

  /** Detects lack of progress while trying to move: jump/sidestep, then repath, then detour. */
  private handleStuck(dt: number): void {
    const p = this.c.pos;
    if (this.unstickLeft > 0) {
      this.unstickLeft -= dt;
      this.mx = this.unstickX; this.mz = this.unstickZ;
      return;
    }
    this.stuckLeft -= dt;
    if (this.stuckLeft > 0) return;
    this.stuckLeft = BOTS.stuckWindow;
    const moved = Math.hypot(p.x - this.stuckAnchor.x, p.z - this.stuckAnchor.z);
    this.stuckAnchor.x = p.x; this.stuckAnchor.y = p.y; this.stuckAnchor.z = p.z;
    if (moved >= BOTS.stuckMinMove || Math.hypot(this.mx, this.mz) < 0.3) { this.stuckLevel = 0; return; }
    this.stuckLevel++;
    const rng = this.ctx.rng;
    if (this.stuckLevel % 3 === 1) {
      // Jump + sidestep.
      const side = rng() < 0.5 ? 1 : -1;
      this.unstickX = -this.mz * side * 0.8 + this.mx * 0.3;
      this.unstickZ = this.mx * side * 0.8 + this.mz * 0.3;
      this.unstickLeft = BOTS.unstickTime;
      this.intent.jump = true;
    } else if (this.stuckLevel % 3 === 2) {
      this.forceRepath = true;
    } else {
      // Detour: walk to a random neighbour of the nearest node, then repath.
      const n = this.nav.nearestNode(p, false);
      const links = this.nav.nodes[n].links;
      const t = links.length ? links[Math.floor(rng() * links.length) % links.length] : n;
      const a = this.nav.nodePos(n), b = this.nav.nodePos(t);
      this.path = [{ x: a.x, y: a.y, z: a.z }, { x: b.x, y: b.y, z: b.z }, ...this.nav.findPath(b, this.pathGoal)];
      this.pathIdx = 0;
    }
  }

  /** Finds a nearby nav node out of the threat's sight. Sets `goal` on success. */
  private findCover(): boolean {
    const c = this.c;
    const threat = this.target && this.target.alive ? this.target.pos : this.lastSeenPos;
    this.eyeAt(threat, this.coverThreat);
    const myD = Math.hypot(threat.x - c.pos.x, threat.z - c.pos.z);
    const cands: { n: number; s: number }[] = [];
    for (let n = 0; n < this.nav.size; n++) {
      const q = this.nav.nodePos(n);
      const d = Math.hypot(q.x - c.pos.x, q.z - c.pos.z);
      if (d > BOTS.coverSearchRadius || Math.abs(q.y - c.pos.y) > 3) continue;
      if (Math.hypot(q.x - threat.x, q.z - threat.z) < myD * 0.8) continue; // not toward the enemy
      cands.push({ n, s: d + (this.nav.hasTag(n, 'cover') ? 0 : BOTS.coverTagBonus) });
    }
    cands.sort((a, b) => a.s - b.s);
    for (let i = 0; i < cands.length && i < BOTS.coverMaxChecks; i++) {
      const q = this.nav.nodePos(cands[i].n);
      if (!this.ctx.canSee(this.coverThreat, this.eyeAt(q, tmpPt2))) {
        this.goal.x = q.x; this.goal.y = q.y; this.goal.z = q.z;
        return true;
      }
    }
    return false;
  }

  // ================================================================== weapons

  /** Primary normally; pistol when the primary is dry; knife only as a last resort. */
  private selectBestWeapon(force: boolean): void {
    const c = this.c;
    const usable = (s: WeaponSlot) => { const w = c.loadout[s]; return !!w && (w.ammo > 0 || w.reserve > 0); };
    const want: WeaponSlot = usable('primary') ? 'primary' : usable('secondary') ? 'secondary' : c.loadout.melee ? 'melee' : c.activeSlot;
    if (want === c.activeSlot && !force) return;
    if (want !== c.activeSlot) {
      c.activeSlot = want;
      c.loadout[want]?.equip();
      const w = c.loadout[want];
      if (w && !force) this.ctx.bus.emit('weaponSwitch', { id: c.id, weaponId: w.def.id });
    }
  }

  /** Reload when nothing is visible and the mag is low. */
  private maybeReload(): void {
    const w = this.c.weapon;
    if (!w || w.reloading || w.isMelee || w.reserve <= 0) return;
    if (this.time - this.lastSeenTime < BOTS.reloadSafeTime) return;
    if (w.ammo < w.def.magSize * BOTS.reloadFraction && w.startReload()) {
      this.ctx.bus.emit('reloadStart', { id: this.c.id, weaponId: w.def.id, time: w.def.reloadTime });
    }
  }

  /** Weapon timers + firing with burst / tap discipline and recoil. */
  private fire(dt: number, want: boolean): void {
    const c = this.c, w = c.weapon;
    if (!w) return;
    this.burstPause = Math.max(0, this.burstPause - dt);
    // Semi-autos need the trigger released between shots.
    const trigger = want && !(this.firedLastTick && !w.def.automatic);
    w.update(dt, trigger);
    const wasReloading = w.reloading;
    if (trigger && this.burstLeft <= 0) {
      const bd = this.burstDef();
      const dist = this.target ? Math.hypot(this.target.pos.x - c.pos.x, this.target.pos.z - c.pos.z) : 99;
      const mult = dist < bd.closeRange ? bd.closeSprayMult : 1;
      this.burstLeft = Math.max(1, Math.round((bd.min + this.ctx.rng() * (bd.max - bd.min)) * mult));
    }
    // Never shoot without line of sight (checked only when a shot would actually go off).
    let fired = false;
    if (trigger && w.cooldown <= 0 && w.equipLeft <= 0 && !w.reloading && w.ammo > 0 && this.target) {
      c.eye(tmpEye);
      const k = this.target.mover.body.height / MOVEMENT.standHeight;
      tmpPt2.x = this.target.pos.x; tmpPt2.z = this.target.pos.z;
      tmpPt2.y = this.target.pos.y + (this.targetHeadOnly ? BOTS.headHeight : BOTS.chestHeight) * k;
      if (this.ctx.canSee(tmpEye, tmpPt2) && w.tryFire(true)) {
        fired = true;
        const res = this.ctx.shooting.fire(c, this.muzzle ? this.muzzle(c) : null);
        const kk = c.ads ? 0.8 : 1;
        c.pitch = clamp(c.pitch + res.recoil.pitch * kk, -1.5, 1.5);
        c.yaw += res.recoil.yaw * kk;
        this.firedThisFrame = true;
        this.burstLeft--;
        if (this.burstLeft <= 0) {
          const bd = this.burstDef();
          this.burstPause = bd.pauseMin + this.ctx.rng() * (bd.pauseMax - bd.pauseMin);
        }
      } else if (!this.ctx.canSee(tmpEye, tmpPt2)) {
        this.targetVisible = false;
      }
    } else if (trigger && w.ammo <= 0) {
      w.tryFire(true); // triggers the auto-reload
    }
    this.firedLastTick = fired;
    if (w.reloading && !wasReloading) this.ctx.bus.emit('reloadStart', { id: c.id, weaponId: w.def.id, time: w.def.reloadTime });
  }

  // ================================================================== movement

  /** Converts the world move direction into a MoveIntent relative to the view and steps the mover. */
  private applyMove(dt: number): void {
    const c = this.c, i = this.intent;
    const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw);
    const rx = Math.cos(c.yaw), rz = -Math.sin(c.yaw);
    i.yaw = c.yaw;
    i.forward = this.mx * fx + this.mz * fz;
    i.right = this.mx * rx + this.mz * rz;
    const w = c.weapon;
    let mult = w?.def.moveSpeedMult ?? 1;
    if (c.ads && w) mult *= w.def.ads.moveSpeedMult;
    mult *= c.status.speedMult();
    const m = c.mover;
    stepMover(m, i, this.ctx.world, dt, mult);
    if (m.justJumped) this.ctx.bus.emit('jump', { id: c.id });
    if (m.justLanded) this.ctx.bus.emit('land', { id: c.id, speed: 0 });
    const hs = horizontalSpeed(m);
    if (m.body.grounded && hs > 0.5) {
      this.stepDist += hs * dt;
      if (this.stepDist > 2.2) {
        this.stepDist = 0;
        this.ctx.bus.emit('footstep', { id: c.id, pos: c.pos, loud: !i.walk && !m.crouching && hs > MOVEMENT.walkSpeed + 0.3 });
      }
    }
  }
}
