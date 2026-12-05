/**
 * Stage 1 practice mode: dummies placed from the map's `dummies` list.
 * Kinds: 'static' (stands still), 'strafe' (walks side to side — moving target),
 * 'sentry' (returns fire at the player with deliberate inaccuracy, so player
 * health, damage, death and respawn are exercised before real bots exist).
 * Dead dummies respawn after a delay. Replaced by full bot AI in Stage 2.
 */
import type { Combatant } from '../entities/Combatant';
import type { CollisionWorld } from '../physics/CollisionWorld';
import { MASK } from '../physics/CollisionWorld';
import type { ShootingSystem } from '../weapons/ShootingSystem';
import { stepMover, type MoveIntent } from '../player/Movement';
import type { Rng } from '../utils/rng';
import type { V3 } from '../utils/math';

export type DummyKind = 'static' | 'strafe' | 'sentry';

export const TRAINING = {
  respawnSeconds: 3,
  strafeSpeedMult: 0.8,
  strafeSwitchSeconds: 1.6,
  sentryRange: 45,
  sentryFireInterval: 1.1,
  /** Radians of random aim error per shot. */
  sentryAimError: 0.05,
  sentryReaction: 0.6,
} as const;

interface Dummy {
  c: Combatant;
  kind: DummyKind;
  home: V3;
  homeYaw: number;
  timer: number;
  dir: number;
  seen: number;
}

const eyeA: V3 = { x: 0, y: 0, z: 0 };
const eyeB: V3 = { x: 0, y: 0, z: 0 };

export class TrainingRange {
  readonly dummies: Dummy[] = [];
  private intent: MoveIntent = { forward: 0, right: 0, jump: false, walk: false, crouch: false, yaw: 0 };

  constructor(private world: CollisionWorld, private shooting: ShootingSystem, private rng: Rng) {}

  add(c: Combatant, kind: DummyKind, home: V3, yaw: number): void {
    this.dummies.push({ c, kind, home: { ...home }, homeYaw: yaw, timer: 0, dir: 1, seen: 0 });
    c.placeAt(home.x, home.y, home.z, yaw);
  }

  update(dt: number, target: Combatant): void {
    for (const d of this.dummies) {
      const c = d.c;
      if (!c.alive) {
        c.deadTime += dt;
        if (c.deadTime >= TRAINING.respawnSeconds) {
          c.health.reset(d.kind === 'sentry' ? 0 : 25);
          c.placeAt(d.home.x, d.home.y, d.home.z, d.homeYaw);
          c.weapon?.refill();
        }
        continue;
      }
      const i = this.intent;
      i.forward = 0; i.right = 0; i.yaw = c.yaw; i.crouch = false;
      if (d.kind === 'strafe') {
        d.timer += dt;
        if (d.timer > TRAINING.strafeSwitchSeconds) { d.timer = 0; d.dir = -d.dir; }
        i.right = d.dir;
      } else if (d.kind === 'sentry') {
        this.sentry(d, dt, target);
        i.yaw = c.yaw;
      }
      stepMover(c.mover, i, this.world, dt, TRAINING.strafeSpeedMult);
      // Strafers that hit a wall turn around.
      if (d.kind === 'strafe' && Math.hypot(c.mover.body.vel.x, c.mover.body.vel.z) < 0.05 && d.timer > 0.3) { d.dir = -d.dir; d.timer = 0; }
      const w = c.weapon;
      if (w) w.update(dt, false);
    }
  }

  private sentry(d: Dummy, dt: number, target: Combatant): void {
    const c = d.c;
    if (!target.alive) { d.seen = 0; return; }
    c.eye(eyeA); target.eye(eyeB);
    eyeB.y -= 0.35; // aim at the chest
    const dx = eyeB.x - eyeA.x, dy = eyeB.y - eyeA.y, dz = eyeB.z - eyeA.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > TRAINING.sentryRange || !this.world.lineClear(eyeA, eyeB, MASK.VISION)) { d.seen = 0; return; }
    d.seen += dt;
    // Turn toward the player (telegraphed: visible turn before firing).
    c.yaw = Math.atan2(-dx, -dz);
    c.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    const w = c.weapon;
    if (!w || d.seen < TRAINING.sentryReaction) return;
    d.timer += dt;
    if (d.timer < TRAINING.sentryFireInterval) return;
    d.timer = 0;
    const yaw = c.yaw, pitch = c.pitch;
    c.yaw += (this.rng() - 0.5) * 2 * TRAINING.sentryAimError;
    c.pitch += (this.rng() - 0.5) * 2 * TRAINING.sentryAimError;
    w.update(0, false); // release trigger latch for semi-auto
    if (w.tryFire(true)) this.shooting.fire(c, null);
    c.yaw = yaw; c.pitch = pitch;
  }
}
