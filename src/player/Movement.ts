/**
 * Pure first-person movement logic shared by the human player and bots:
 * acceleration/deceleration, run/walk/crouch speeds, jump, gravity and
 * collision through CollisionWorld. No three.js — unit-tested in Node.
 */
import { CollisionWorld, type Body } from '../physics/CollisionWorld';
import { MOVEMENT, type MovementConfig } from '../data/movement';
import { approach, clamp } from '../utils/math';

/** Desired movement for one tick. */
export interface MoveIntent {
  /** -1..1 forward/back. */
  forward: number;
  /** -1..1 strafe right/left. */
  right: number;
  jump: boolean;
  walk: boolean;
  crouch: boolean;
  /** Facing yaw (radians); 0 looks toward -Z. */
  yaw: number;
}

export interface MoverState {
  body: Body;
  /** 0 standing … 1 crouched (smoothed). */
  crouch: number;
  /** Whether the mover currently wants/holds a crouch (after headroom checks). */
  crouching: boolean;
  jumpCooldown: number;
  /** True for the tick the body left the ground by jumping (for sounds/anim). */
  justJumped: boolean;
  /** True for the tick the body landed. */
  justLanded: boolean;
  /** Seconds left in which a jump still works after leaving the ground without jumping. */
  coyote: number;
  /** Seconds left of a buffered jump press (pressed in the air, fires on landing). */
  jumpBuffer: number;
  /** Jump was held last tick (press detection for the buffer). */
  jumpHeld: boolean;
  /**
   * Extra ledge reach (m) while airborne, holding jump and moving forward
   * (mantling). 0 on tactical maps; parkour maps turn it on (MapDef.mantle).
   */
  mantle: number;
}

export function createMover(x: number, y: number, z: number, cfg: MovementConfig = MOVEMENT): MoverState {
  return {
    body: { pos: { x, y, z }, vel: { x: 0, y: 0, z: 0 }, radius: cfg.radius, height: cfg.standHeight, grounded: false },
    crouch: 0, crouching: false, jumpCooldown: 0, justJumped: false, justLanded: false,
    coyote: 0, jumpBuffer: 0, jumpHeld: false, mantle: 0,
  };
}

/** Horizontal speed in m/s. */
export const horizontalSpeed = (m: MoverState): number => Math.hypot(m.body.vel.x, m.body.vel.z);

/** Current eye height above the feet. */
export function eyeHeight(m: MoverState, cfg: MovementConfig = MOVEMENT): number {
  return cfg.standEye + (cfg.crouchEye - cfg.standEye) * m.crouch;
}

/** Max speed for the current stance (before weapon / status multipliers). */
export function stanceSpeed(m: MoverState, intent: MoveIntent, cfg: MovementConfig = MOVEMENT): number {
  if (m.crouching) return cfg.crouchSpeed;
  if (intent.walk) return cfg.walkSpeed;
  return cfg.runSpeed;
}

/**
 * Advances a mover by dt. `speedMult` folds in weapon weight, ADS and status
 * effects (slows/hastes). Mutates `m`.
 */
export function stepMover(m: MoverState, intent: MoveIntent, world: CollisionWorld, dt: number,
  speedMult = 1, cfg: MovementConfig = MOVEMENT): void {
  const b = m.body;
  m.justJumped = false; m.justLanded = false;
  m.jumpCooldown = Math.max(0, m.jumpCooldown - dt);

  // Crouch: only stand up when there is headroom.
  if (intent.crouch) m.crouching = true;
  else if (m.crouching) {
    if (!world.overlapsAt({ x: b.pos.x, y: b.pos.y + 0.01, z: b.pos.z }, b.radius, cfg.standHeight)) m.crouching = false;
  }
  m.crouch = approach(m.crouch, m.crouching ? 1 : 0, cfg.crouchRate * dt);
  b.height = cfg.standHeight + (cfg.crouchHeight - cfg.standHeight) * m.crouch;

  // Wish direction from intent + yaw.
  let f = clamp(intent.forward, -1, 1), r = clamp(intent.right, -1, 1);
  const len = Math.hypot(f, r);
  if (len > 1) { f /= len; r /= len; }
  const sin = Math.sin(intent.yaw), cos = Math.cos(intent.yaw);
  // forward = (-sin, -cos), right = (cos, -sin)
  const wx = -sin * f + cos * r;
  const wz = -cos * f - sin * r;
  const maxSpeed = stanceSpeed(m, intent, cfg) * speedMult;
  const targetX = wx * maxSpeed, targetZ = wz * maxSpeed;

  const hasInput = len > 0.01;
  const accel = b.grounded ? (hasInput ? cfg.groundAccel : cfg.groundDecel) : cfg.airAccel;
  // Accelerate the velocity vector toward the target (keeps diagonal speed sane).
  const dvx = targetX - b.vel.x, dvz = targetZ - b.vel.z;
  const dlen = Math.hypot(dvx, dvz);
  if (dlen > 0) {
    // In the air with no input, keep momentum.
    if (b.grounded || hasInput) {
      const stepLen = Math.min(dlen, accel * dt);
      b.vel.x += (dvx / dlen) * stepLen;
      b.vel.z += (dvz / dlen) * stepLen;
    }
  }

  // Jump: held jump, or a press buffered from just before landing; allowed on the
  // ground or within the coyote window after walking off an edge.
  if (b.grounded) m.coyote = cfg.coyoteTime;
  else m.coyote = Math.max(0, m.coyote - dt);
  if (intent.jump && !m.jumpHeld) m.jumpBuffer = cfg.jumpBuffer;
  else m.jumpBuffer = Math.max(0, m.jumpBuffer - dt);
  m.jumpHeld = intent.jump;
  if ((intent.jump || m.jumpBuffer > 0) && (b.grounded || m.coyote > 0) && m.jumpCooldown <= 0 && !m.crouching) {
    b.vel.y = cfg.jumpVelocity;
    b.grounded = false;
    m.jumpCooldown = cfg.jumpCooldown;
    m.justJumped = true;
    m.coyote = 0; m.jumpBuffer = 0;
  }

  // Gravity.
  if (!b.grounded || b.vel.y > 0) b.vel.y = Math.max(b.vel.y - cfg.gravity * dt, -cfg.maxFallSpeed);

  const wasGrounded = b.grounded;
  // Sub-steps: a long frame must not carry the body through a thin wall.
  const n = Math.max(1, Math.ceil(dt / cfg.maxSubStep - 1e-6));
  // Mantling: airborne, holding jump and pushing forward reaches higher ledges.
  const mantling = m.mantle > 0 && intent.jump && intent.forward > 0.1;
  const ledge = cfg.ledgeClimb + (mantling ? m.mantle : 0);
  for (let i = 0; i < n; i++) world.moveBody(b, dt / n, cfg.stepHeight, ledge);
  if (!wasGrounded && b.grounded) m.justLanded = true;
  if (b.grounded && b.vel.y < 0) b.vel.y = 0;
}
