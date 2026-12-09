/**
 * Pose-aware character hitboxes: oriented with the character's yaw and
 * blended between the standing and crouched layouts in HITBOXES
 * (src/data/movement.ts). One implementation serves bullets (ray) and
 * ability beams (world AABBs), so every damage source uses the same shapes.
 */
import { HITBOXES, MOVEMENT, type HitboxDef, type HoldKind } from '../data/movement';
import type { WeaponCategory } from '../data/weapons';
import type { HitZone } from '../weapons/WeaponLogic';
import { rayBox } from '../physics/CollisionWorld';
import type { V3 } from '../utils/math';

/** A posed hitbox in the character's local frame. */
export interface PosedBox extends HitboxDef { zone: HitZone }

/** What the hit test needs to know about a character's pose. */
export interface HitPose {
  /** Feet centre (world). */
  pos: V3;
  /** Facing (radians, same as the model's rotation.y). */
  yaw: number;
  /** 0 = standing, 1 = fully crouched. */
  crouch: number;
  hold: HoldKind;
}

/** How a weapon category is held (arms hitbox reach). */
export function holdOf(category: WeaponCategory | null | undefined): HoldKind {
  if (!category) return 'none';
  if (category === 'pistol') return 'pistol';
  if (category === 'knife' || category === 'spike') return 'oneHanded';
  return 'twoHanded';
}

/** Crouch fraction from the collision body height. */
export function crouchFromHeight(height: number): number {
  const span = MOVEMENT.standHeight - MOVEMENT.crouchHeight;
  return span > 0 ? Math.min(1, Math.max(0, (MOVEMENT.standHeight - height) / span)) : 0;
}

const ZONES = ['head', 'body', 'legs'] as const;
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;

function blend(a: HitboxDef, b: HitboxDef, k: number, zone: HitZone, out: PosedBox): PosedBox {
  out.zone = zone;
  out.minX = lerp(a.minX, b.minX, k); out.maxX = lerp(a.maxX, b.maxX, k);
  out.minY = lerp(a.minY, b.minY, k); out.maxY = lerp(a.maxY, b.maxY, k);
  out.minZ = lerp(a.minZ, b.minZ, k); out.maxZ = lerp(a.maxZ, b.maxZ, k);
  return out;
}

const scratch: PosedBox[] = Array.from({ length: 4 }, () => ({ zone: 'body', minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 }));

/**
 * The posed boxes (local frame) for a crouch amount and hold. Returns a shared
 * scratch array: copy it if you keep it past the next call.
 */
export function posedBoxes(crouch: number, hold: HoldKind): readonly PosedBox[] {
  const k = Math.min(1, Math.max(0, crouch));
  const S = HITBOXES.stand, C = HITBOXES.crouch;
  ZONES.forEach((z, i) => blend(S[z], C[z], k, z, scratch[i]));
  const reach = HITBOXES.armsReach[hold];
  if (reach <= 0) return scratch.slice(0, 3);
  const arms = blend(S.arms, C.arms, k, 'body', scratch[3]);
  arms.minZ = arms.maxZ - reach;
  return scratch;
}

/**
 * Nearest hitbox a ray hits. `d` must be normalized.
 * @returns zone + distance along the ray, or null
 */
export function rayHitboxes(pose: HitPose, o: V3, d: V3, maxDist: number): { zone: HitZone; distance: number } | null {
  // Into the local frame: translate to the feet, rotate by -yaw about Y.
  const c = Math.cos(pose.yaw), s = Math.sin(pose.yaw);
  const ox = o.x - pose.pos.x, oy = o.y - pose.pos.y, oz = o.z - pose.pos.z;
  // world = R(yaw) * local  =>  local = R(-yaw) * world  (x' = c·x − s·z, z' = s·x + c·z)
  const lo = { x: c * ox - s * oz, y: oy, z: s * ox + c * oz };
  const ld = { x: c * d.x - s * d.z, y: d.y, z: s * d.x + c * d.z };
  let best: { zone: HitZone; distance: number } | null = null;
  for (const b of posedBoxes(pose.crouch, pose.hold)) {
    const h = rayBox(lo, ld, b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ, best ? best.distance : maxDist);
    if (h && (!best || h.t < best.distance)) best = { zone: b.zone, distance: h.t };
  }
  return best;
}

/** World-space AABBs enclosing each posed box (for wide beams / area tests). */
export function worldAabbs(pose: HitPose): { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }[] {
  const c = Math.cos(pose.yaw), s = Math.sin(pose.yaw);
  return posedBoxes(pose.crouch, pose.hold).map((b) => {
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2, hx = (b.maxX - b.minX) / 2, hz = (b.maxZ - b.minZ) / 2;
    // local -> world: x = c·x + s·z, z = −s·x + c·z
    const wx = pose.pos.x + c * cx + s * cz, wz = pose.pos.z - s * cx + c * cz;
    const ex = Math.abs(c) * hx + Math.abs(s) * hz, ez = Math.abs(s) * hx + Math.abs(c) * hz;
    return { minX: wx - ex, maxX: wx + ex, minY: pose.pos.y + b.minY, maxY: pose.pos.y + b.maxY, minZ: wz - ez, maxZ: wz + ez };
  });
}
