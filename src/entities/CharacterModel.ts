/**
 * Blocky stylised soldier built from primitives.
 *
 * Origin at the feet centre, facing -Z, ~1.8 m tall standing. The posed
 * hitboxes (HITBOXES in src/data/movement.ts, src/entities/hitboxes.ts) are
 * fitted to this mesh standing and crouched; tests/unit/entities/hitboxes.test.ts
 * ray-casts both to keep them matched. Standing layout:
 *   legs  0.00 - 0.92  (boots + shins + thighs, hip joints at 0.92)
 *   body  0.92 - 1.45  (pelvis/belt at the hips, torso 0.95 - 1.45)
 *   head  1.45 - 1.80  (neck pivot at 1.45, head + helmet up to ~1.80)
 *
 * Agent kits (src/data/characterKits.ts) add headgear, back gear and
 * shoulders on top of the shared body via setKit(); strafing turns the pelvis
 * toward the movement (CharacterAnimState.moveDir) while head and gun stay on
 * the aim.
 *
 * Hierarchy: root (owner positions/yaws it) -> body (death topple) -> hips
 * -> { legs, spine -> { neck/head, shoulders/arms, aimPivot/weapon } }.
 * Arms holding a weapon are solved with a 2-bone IK towards the weapon grip
 * and foregrip; legs always use a planar 2-bone IK towards foot targets, which
 * drives walk, crouch and airborne poses with the same code.
 *
 * Draw-call budget: every rigid part (hips, each leg/arm segment, spine, head)
 * is ONE merged mesh with per-vertex colours and a shared per-character
 * material, so a soldier costs ~14 draws instead of ~48 (×2 with shadows).
 * Glowing pieces (kit lights, visor slits, goggle lenses) share one emissive
 * kit-glow material per joint. Faces (eyes, brows, nose, mouth or a visor /
 * goggles) are built with the kit, since headgear decides what shows. Materials are per instance (for highlight / hit flash).
 */
import * as THREE from 'three';
import type { CharacterAnimState, CharacterPalette, WeaponModelKind } from './ModelTypes';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildWeaponModel } from '../weapons/WeaponModels';
import { DEFAULT_KIT, FACE_FOR_HEAD, type CharacterKit } from '../data/characterKits';

// ---------------------------------------------------------------------------
// Layout constants (metres / radians)
// ---------------------------------------------------------------------------

const HIP_Y = 0.92;
const HIP_X = 0.11;
const THIGH = 0.44;
const SHIN = 0.36; // knee -> ankle
const ANKLE_Y = 0.12; // ankle height above ground (boot height)
const UPPER_ARM = 0.32;
const FOREARM = 0.33; // elbow -> hand centre
const SHOULDER_X = 0.31;
const SHOULDER_Y = 0.45; // above hips (spine-local)
const NECK_Y = 0.53; // above hips (spine-local)
/** Damage flash length (s) and peak emissive intensity. */
const HIT_FLASH_SECONDS = 0.12;
const HIT_FLASH_INTENSITY = 0.9;

/** Crouched pose targets (tuned so total height is ~1.2 m). */
const CROUCH_HIP_Y = 0.4;
const CROUCH_HIP_Z = 0.1;
const CROUCH_LEAN = 0.3;

const STRIDE_LEN = 1.5; // metres travelled per full walk cycle
/** Gait: speeds (m/s) where the walk turns into a run, and how far the run changes the stride. */
const GAIT = {
  runFrom: 4.2, runFull: 6.2,
  /** Extra stride length, knee lift (m), forward lean (rad) and bob at a full run. */
  runStride: 0.3, runLift: 0.09, runLean: 0.1, runBob: 0.03,
  /** Side-to-side weight shift (m) and hip roll (rad) per step; the shoulders roll against it. */
  sway: 0.022, hipRoll: 0.05, shoulderRoll: 0.6,
  /** Knee dip (m) on landing, and how fast it recovers (1/s). */
  landDip: 0.09, landRecover: 9,
} as const;
const TWIST = 0.35; // upper-body yaw when holding a two-handed weapon
/** Most the pelvis turns toward a sideways move (rad); beyond it the stride crosses over. */
const MAX_LEG_YAW = 1.1;

const AIM_PIVOT_Y = 0.42;
const HOLD_OFFSET = new THREE.Vector3(0.12, -0.15, -0.2);

// Module-level scratch (update() is synchronous; no per-frame allocation).
const _down = new THREE.Vector3(0, -1, 0);
const _s = new THREE.Vector3();
const _t = new THREE.Vector3();
const _d = new THREE.Vector3();
const _p = new THREE.Vector3();
const _e = new THREE.Vector3();
const _u = new THREE.Vector3();
const _q = new THREE.Quaternion();

const geoCache = new Map<string, THREE.BufferGeometry>();

/** Third-person weapon geometry merged per material, shared by every character holding that kind. */
const mergedWeaponCache = new Map<string, { geo: THREE.BufferGeometry; mat: THREE.Material }[]>();

/**
 * Replaces the meshes of a freshly built weapon with one merged mesh per
 * material (≈2–4 draws instead of ≈8–12). Non-mesh markers (muzzle, aim) stay.
 */
function mergeWeaponMeshes(kind: string, w: THREE.Group): void {
  w.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(w.matrixWorld).invert();
  const meshes: THREE.Mesh[] = [];
  w.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  let parts = mergedWeaponCache.get(kind);
  if (!parts) {
    const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const m4 = new THREE.Matrix4();
    for (const mesh of meshes) {
      const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
      g.applyMatrix4(m4.multiplyMatrices(inv, mesh.matrixWorld));
      const mat = mesh.material as THREE.Material;
      if (!byMat.has(mat)) byMat.set(mat, []);
      byMat.get(mat)!.push(g);
    }
    parts = [];
    for (const [mat, geos] of byMat) {
      const geo = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (geo) { geo.computeBoundingSphere(); parts.push({ geo, mat }); }
    }
    mergedWeaponCache.set(kind, parts);
  }
  for (const mesh of meshes) mesh.removeFromParent();
  for (const { geo, mat } of parts) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    w.add(mesh);
  }
}

function boxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
  const key = `${w}:${h}:${d}`;
  let g = geoCache.get(key);
  if (!g) {
    g = new THREE.BoxGeometry(w, h, d);
    geoCache.set(key, g);
  }
  return g;
}

/** Chamfered ("slightly rounded") box, low-poly. */
function roundedBoxGeo(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const key = `r:${w}:${h}:${d}:${r}`;
  let g = geoCache.get(key);
  if (!g) {
    g = new THREE.BoxGeometry(w, h, d, 4, 4, 4);
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const hx = w / 2 - r, hy = h / 2 - r, hz = d / 2 - r;
    const v = new THREE.Vector3(), inner = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      inner.set(
        THREE.MathUtils.clamp(v.x, -hx, hx),
        THREE.MathUtils.clamp(v.y, -hy, hy),
        THREE.MathUtils.clamp(v.z, -hz, hz),
      );
      v.sub(inner);
      if (v.lengthSq() > 1e-10) v.setLength(r);
      v.add(inner);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    geoCache.set(key, g);
  }
  return g;
}

/** Emissive intensity of glowing kit details. */
const KIT_GLOW = 0.8;
const GEAR = '#3b3e38';
const DARK = '#232428';

type BoxFn = (parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, color: string | null, rx?: number, ry?: number, rz?: number) => void;
type RoundFn = (parent: THREE.Object3D, w: number, h: number, d: number, r: number, x: number, y: number, z: number, color: string | null) => void;

/** Darker / lighter shade of a colour as hex (k < 1 darkens). */
function shade(color: string, k: number): string {
  return `#${new THREE.Color(color).multiplyScalar(k).getHexString()}`;
}

const EYE_WHITE = '#eef1f5';
const IRIS = '#2a2320';
const BROW = '#2b211c';
const GLASS = '#14181e';

/**
 * Face on the front of the head (neck-local; head front plane z -0.155, flat
 * between ±0.105). Eye line y 0.185, brows 0.228, nose 0.145, mouth 0.085.
 * `covered` = the headgear hides nose and mouth (wrap, mask, chin guard).
 */
function buildFace(kit: CharacterKit, neck: THREE.Object3D, P: CharacterPalette, B: BoxFn, covered: boolean): void {
  const face = kit.face ?? FACE_FOR_HEAD[kit.head];
  const hair = kit.hair ?? BROW;
  const Z = -0.155;
  if (face === 'eyes') {
    const iris = kit.eyes === undefined ? IRIS : kit.eyes;
    for (const s of [-1, 1]) {
      B(neck, 0.072, 0.056, 0.012, s * 0.063, 0.185, Z - 0.004, EYE_WHITE); // eye white
      B(neck, 0.036, 0.048, 0.012, s * 0.057, 0.183, Z - 0.008, iris); // iris, looking slightly in
      if (iris !== null) B(neck, 0.012, 0.012, 0.006, s * 0.057 + 0.009, 0.196, Z - 0.0145, EYE_WHITE); // catchlight
      B(neck, 0.086, 0.02, 0.022, s * 0.064, 0.229, Z - 0.006, hair, 0, 0, s * 0.14); // brow, inner end low
    }
  } else if (face === 'visor') {
    B(neck, 0.29, 0.082, 0.03, 0, 0.187, Z - 0.006, GLASS); // dark glass band
    for (const s of [-1, 1]) {
      B(neck, 0.025, 0.07, 0.12, s * 0.153, 0.187, -0.095, GLASS); // wraps round the temples
      B(neck, 0.068, 0.02, 0.008, s * 0.063, 0.187, Z - 0.024, null, 0, 0, s * 0.12); // glowing eye slit
    }
  } else {
    B(neck, 0.322, 0.03, 0.322, 0, 0.19, 0, DARK); // strap
    for (const s of [-1, 1]) {
      B(neck, 0.1, 0.078, 0.032, s * 0.064, 0.19, Z - 0.008, GEAR); // lens frame
      B(neck, 0.074, 0.054, 0.008, s * 0.064, 0.19, Z - 0.026, null); // glowing lens
    }
    B(neck, 0.03, 0.02, 0.02, 0, 0.19, Z - 0.006, GEAR); // bridge
  }
  if (!covered) {
    B(neck, 0.046, 0.05, 0.028, 0, 0.142, Z - 0.012, shade(P.skin, 0.86)); // nose
    B(neck, 0.08, 0.016, 0.012, 0, 0.085, Z - 0.004, shade(P.skin, 0.5)); // mouth
  }
}

/**
 * Kit geometry. Head pieces are neck-local (head spans y 0.025..0.335, ±0.155),
 * back/shoulder pieces spine-local (torso back face at z 0.135). `null` colour
 * = glowing (kit glow material). Everything stays inside the shared hitboxes.
 */
function buildKit(kit: CharacterKit, neck: THREE.Object3D, spine: THREE.Object3D, P: CharacterPalette, B: BoxFn, R: RoundFn): void {
  const S = kit.gear ?? P.secondary;
  const helmet = (): void => {
    R(neck, 0.35, 0.12, 0.35, 0.04, 0, 0.305, 0.005, P.primary);
    B(neck, 0.36, 0.03, 0.36, 0, 0.26, 0.005, S); // rim
    B(neck, 0.05, 0.125, 0.36, 0, 0.305, 0.005, P.accent); // stripe
  };
  let covered = false;
  switch (kit.head) {
    case 'helmet': helmet(); break;
    case 'heavy':
      R(neck, 0.36, 0.15, 0.36, 0.04, 0, 0.295, 0.005, P.primary);
      B(neck, 0.3, 0.07, 0.05, 0, 0.085, -0.15, GEAR); // chin guard
      for (const s of [-1, 1]) B(neck, 0.025, 0.16, 0.18, s * 0.168, 0.17, 0.01, S); // ear plates
      B(neck, 0.06, 0.04, 0.03, 0, 0.335, -0.165, null); // crest light
      covered = true;
      break;
    case 'hood':
      B(neck, 0.35, 0.05, 0.35, 0, 0.32, 0.01, S); // top
      B(neck, 0.35, 0.29, 0.04, 0, 0.19, 0.16, S); // back
      for (const s of [-1, 1]) B(neck, 0.025, 0.27, 0.32, s * 0.167, 0.2, 0.0, S); // sides
      B(neck, 0.3, 0.035, 0.06, 0, 0.3, -0.155, S); // peak
      B(neck, 0.3, 0.11, 0.04, 0, 0.097, -0.155, DARK); // face wrap over nose and mouth
      B(neck, 0.05, 0.03, 0.01, 0, 0.3, -0.19, null); // forehead sigil
      covered = true;
      break;
    case 'dome':
      R(neck, 0.345, 0.13, 0.345, 0.065, 0, 0.3, 0.0, P.primary); // dome
      B(neck, 0.35, 0.02, 0.35, 0, 0.245, 0.0, null); // glowing brim ring
      B(neck, 0.08, 0.035, 0.03, 0, 0.33, -0.15, null); // crown light
      break;
    case 'comms':
      helmet();
      for (const s of [-1, 1]) B(neck, 0.035, 0.1, 0.1, s * 0.16, 0.19, 0.0, GEAR); // ear cups
      B(neck, 0.012, 0.16, 0.012, 0.165, 0.28, 0.05, DARK); // antenna
      B(neck, 0.02, 0.02, 0.02, 0.165, 0.36, 0.05, null); // antenna tip
      B(neck, 0.1, 0.015, 0.03, 0.12, 0.095, -0.158, DARK); // mic boom
      B(neck, 0.022, 0.022, 0.022, 0.07, 0.095, -0.165, null); // mic
      break;
    case 'cap':
      R(neck, 0.33, 0.09, 0.33, 0.035, 0, 0.3, 0.01, P.primary);
      B(neck, 0.26, 0.02, 0.07, 0, 0.262, -0.19, S); // brim
      B(neck, 0.335, 0.025, 0.335, 0, 0.3, 0.0, DARK); // goggle strap
      for (const s of [-1, 1]) B(neck, 0.075, 0.05, 0.03, s * 0.065, 0.305, -0.172, null); // goggles up on the cap
      break;
    case 'crest':
      helmet();
      B(neck, 0.03, 0.03, 0.28, 0, 0.36, 0.01, null); // fin
      break;
    case 'horns':
      helmet();
      for (const s of [-1, 1]) B(neck, 0.028, 0.05, 0.15, s * 0.165, 0.31, 0.06, null, 0.35, 0, 0); // swept horns
      break;
    case 'respirator':
      helmet();
      B(neck, 0.16, 0.09, 0.05, 0, 0.098, -0.16, GEAR); // mask
      for (const s of [-1, 1]) B(neck, 0.055, 0.055, 0.04, s * 0.09, 0.085, -0.155, DARK); // filters
      B(neck, 0.06, 0.012, 0.01, 0, 0.11, -0.186, null); // mask light
      covered = true;
      break;
  }
  buildFace(kit, neck, P, B, covered);

  // --- shoulders ---
  const SX = SHOULDER_X;
  for (const s of [-1, 1]) {
    if (kit.shoulders === 'pads') B(spine, 0.17, 0.09, 0.22, s * SX, 0.51, 0, P.accent);
    else if (kit.shoulders === 'heavy') {
      B(spine, 0.19, 0.11, 0.25, s * (SX + 0.005), 0.515, 0, P.primary);
      B(spine, 0.195, 0.025, 0.255, s * (SX + 0.005), 0.475, 0, P.accent);
    } else B(spine, 0.13, 0.05, 0.17, s * SX, 0.5, 0, S);
  }

  // --- signature: chest sigil + shoulder trim in the agent's colour ---
  B(spine, 0.14, 0.05, 0.012, 0.1, 0.4, -0.172, null);
  for (const s of [-1, 1]) B(spine, 0.03, 0.03, 0.2, s * (SX + 0.05), 0.49, 0, null);

  // --- back (torso back face at z 0.135) ---
  const pack = (w: number, h: number): void => {
    B(spine, w, h, 0.12, 0, 0.27, 0.195, S);
    B(spine, w - 0.06, 0.06, 0.03, 0, 0.36, 0.265, P.accent);
  };
  switch (kit.back) {
    case 'pack': pack(0.36, 0.38); break;
    case 'cape':
      B(spine, 0.42, 0.56, 0.03, 0, 0.2, 0.155, S, -0.06);
      B(spine, 0.42, 0.015, 0.032, 0, -0.07, 0.17, null, -0.06); // glowing hem
      break;
    case 'tanks':
      for (const s of [-1, 1]) {
        R(spine, 0.11, 0.38, 0.11, 0.04, s * 0.085, 0.27, 0.2, GEAR);
        B(spine, 0.115, 0.02, 0.115, s * 0.085, 0.36, 0.2, null);
      }
      break;
    case 'shield':
      B(spine, 0.44, 0.46, 0.05, 0, 0.28, 0.165, P.primary);
      B(spine, 0.46, 0.03, 0.055, 0, 0.5, 0.165, P.accent);
      B(spine, 0.12, 0.12, 0.02, 0, 0.3, 0.195, null); // emblem
      break;
    case 'coil':
      pack(0.3, 0.32);
      for (let i = 0; i < 3; i++) B(spine, 0.32, 0.025, 0.13, 0, 0.17 + i * 0.1, 0.195, null);
      break;
    case 'radio':
      pack(0.34, 0.36);
      B(spine, 0.018, 0.3, 0.018, 0.12, 0.6, 0.22, DARK); // mast
      B(spine, 0.03, 0.03, 0.03, 0.12, 0.76, 0.22, null);
      break;
    case 'spools':
      pack(0.3, 0.34);
      for (const s of [-1, 1]) B(spine, 0.06, 0.11, 0.11, s * 0.19, 0.24, 0.19, null);
      break;
    case 'orb':
      pack(0.26, 0.28);
      R(spine, 0.15, 0.15, 0.15, 0.06, 0, 0.34, 0.25, null);
      break;
  }
}

/** Angle wrapped to (−π, π]. */
function wrapAngle(a: number): number {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

interface Leg {
  hip: THREE.Group;
  knee: THREE.Group;
  ankle: THREE.Group;
}

interface Arm {
  shoulder: THREE.Group;
  elbow: THREE.Group;
  side: number; // +1 right, -1 left
}

/** Blocky soldier model with procedural animation. */
export class CharacterModel {
  /** Place/yaw this in the world. Origin at feet centre, faces -Z. */
  readonly root: THREE.Group = new THREE.Group();

  private readonly body = new THREE.Group();
  private readonly hips = new THREE.Group();
  private readonly spine = new THREE.Group();
  private readonly neck = new THREE.Group();
  private readonly aimPivot = new THREE.Group();
  private readonly holder = new THREE.Group();
  private readonly legL: Leg;
  private readonly legR: Leg;
  private readonly armL: Arm;
  private readonly armR: Arm;

  private readonly mats: THREE.MeshLambertMaterial[] = [];
  /** Merged per-part geometries owned by this instance. */
  private readonly ownGeos: THREE.BufferGeometry[] = [];
  private readonly baseEmissive: THREE.Color[] = [];
  private readonly baseEmissiveIntensity: number[] = [];
  private weaponMats: (THREE.MeshLambertMaterial | THREE.MeshPhongMaterial)[] = [];
  private weaponBaseEmissive: THREE.Color[] = [];
  private weaponBaseIntensity: number[] = [];
  private highlight: THREE.Color | null = null;
  private readonly palette: CharacterPalette;
  /** Shared vertex-coloured body material and the kit's glow material (both in `mats`). */
  private readonly bodyMat: THREE.MeshLambertMaterial;
  private readonly glowMat: THREE.MeshLambertMaterial;
  private readonly glowIndex: number;
  /** Meshes + geometries of the current kit (rebuilt by setKit). */
  private gear: THREE.Mesh[] = [];
  private kitKey = '';
  /** Seconds left on the damage flash, and its colour. */
  private hitFlash = 0;
  private readonly hitColor = new THREE.Color();

  private weapon: THREE.Group | null = null;
  private foregrip: THREE.Vector3 | null = null;

  // animation state
  private phase = 0;
  private walkW = 0;
  private air = 0;
  /** 0 = walking pace, 1 = full run (eases between). */
  private run = 0;
  /** Landing dip, 1 right after touching down, decays to 0. */
  private land = 0;
  private hold = 0;
  private kick = 0;
  private aim = 0;
  /** Pelvis yaw toward the movement direction, and +1 forward / −1 backpedal stride. */
  private legYaw = 0;
  private strideDir = 1;

  /** @param palette team/agent colours */
  constructor(palette: CharacterPalette) {
    this.palette = palette;
    // Plain colours are baked into vertex colours of one shared material; glowing
    // ones get their own material (emissive is per material, not per vertex).
    const body = new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true, flatShading: true });
    this.bodyMat = body;
    this.mats.push(body);
    this.baseEmissive.push(body.emissive.clone());
    this.baseEmissiveIntensity.push(body.emissiveIntensity);
    this.glowMat = new THREE.MeshLambertMaterial({ color: palette.accent, flatShading: true });
    this.glowMat.emissive.set(palette.accent);
    this.glowMat.emissiveIntensity = KIT_GLOW;
    this.glowIndex = this.mats.length;
    this.mats.push(this.glowMat);
    this.baseEmissive.push(this.glowMat.emissive.clone());
    this.baseEmissiveIntensity.push(KIT_GLOW);
    const tints = new Map<THREE.Material, THREE.Color>();
    const m = (color: string, glow = 0): THREE.Material => {
      if (glow <= 0) {
        const tag = new THREE.MeshBasicMaterial(); // placeholder key only, never rendered
        tints.set(tag, new THREE.Color(color));
        return tag;
      }
      const mt = new THREE.MeshLambertMaterial({ color, flatShading: true });
      mt.emissive.set(color);
      mt.emissiveIntensity = glow;
      this.mats.push(mt);
      this.baseEmissive.push(mt.emissive.clone());
      this.baseEmissiveIntensity.push(mt.emissiveIntensity);
      return mt;
    };
    const primary = m(palette.primary);
    const secondary = m(palette.secondary);
    const accent = m(palette.accent);
    const skin = m(palette.skin);
    const gear = m('#3b3e38');
    const dark = m('#232428');
    const belt = m('#4a3626');
    /** Pieces waiting to be merged, per parent joint. */
    const pending = new Map<THREE.Object3D, THREE.BufferGeometry[]>();

    const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mt: THREE.Material, x: number, y: number, z: number): void => {
      const tint = tints.get(mt);
      if (!tint) {
        const mesh = new THREE.Mesh(geo, mt);
        mesh.position.set(x, y, z);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        parent.add(mesh);
        return;
      }
      const g = (geo.index ? geo.toNonIndexed() : geo.clone());
      g.deleteAttribute('uv');
      g.translate(x, y, z);
      const n = g.getAttribute('position').count;
      const col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { col[i * 3] = tint.r; col[i * 3 + 1] = tint.g; col[i * 3 + 2] = tint.b; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      let list = pending.get(parent);
      if (!list) { list = []; pending.set(parent, list); }
      list.push(g);
    };
    const box = (parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, mt: THREE.Material): void =>
      add(parent, boxGeo(w, h, d), mt, x, y, z);

    this.root.name = 'character';
    this.root.add(this.body);
    this.body.add(this.hips);
    this.hips.position.set(0, HIP_Y, 0);

    // --- pelvis / belt (hips-local) ---
    box(this.hips, 0.38, 0.16, 0.24, 0, -0.04, 0, secondary);
    box(this.hips, 0.42, 0.07, 0.26, 0, 0.02, 0, belt);
    box(this.hips, 0.08, 0.06, 0.03, 0, 0.02, -0.135, accent); // buckle
    box(this.hips, 0.08, 0.1, 0.06, 0.2, -0.02, 0.0, gear); // holster pouch

    // --- legs ---
    const makeLeg = (side: number): Leg => {
      const hip = new THREE.Group();
      hip.position.set(side * HIP_X, 0, 0);
      this.hips.add(hip);
      box(hip, 0.17, 0.46, 0.19, 0, -0.22, 0, secondary); // thigh
      box(hip, 0.06, 0.1, 0.1, side * 0.1, -0.24, 0, gear); // thigh pocket
      const knee = new THREE.Group();
      knee.position.set(0, -THIGH, 0);
      hip.add(knee);
      box(knee, 0.15, 0.38, 0.17, 0, -0.17, 0, secondary); // shin
      box(knee, 0.13, 0.11, 0.04, 0, -0.03, -0.09, accent); // knee pad
      const ankle = new THREE.Group();
      ankle.position.set(0, -SHIN, 0);
      knee.add(ankle);
      box(ankle, 0.17, 0.13, 0.28, 0, -0.06, -0.04, dark); // boot
      box(ankle, 0.175, 0.03, 0.29, 0, -0.105, -0.04, gear); // sole
      return { hip, knee, ankle };
    };
    this.legL = makeLeg(-1);
    this.legR = makeLeg(1);

    // --- spine / torso (spine pivot at hips) ---
    this.hips.add(this.spine);
    this.spine.rotation.order = 'XYZ';
    box(this.spine, 0.48, 0.5, 0.27, 0, 0.28, 0, primary); // torso
    box(this.spine, 0.42, 0.34, 0.32, 0, 0.25, 0, gear); // vest
    box(this.spine, 0.1, 0.1, 0.04, -0.12, 0.17, -0.17, secondary); // pouches
    box(this.spine, 0.1, 0.1, 0.04, 0.0, 0.17, -0.17, secondary);
    box(this.spine, 0.1, 0.1, 0.04, 0.12, 0.17, -0.17, secondary);
    box(this.spine, 0.16, 0.04, 0.02, -0.1, 0.36, -0.165, accent); // chest patch
    box(this.spine, 0.38, 0.06, 0.3, 0, 0.53, 0, primary); // collar/top

    // --- head ---
    this.neck.position.set(0, NECK_Y, 0);
    this.neck.rotation.order = 'YXZ';
    this.spine.add(this.neck);
    box(this.neck, 0.13, 0.06, 0.13, 0, 0.02, 0, skin); // neck
    add(this.neck, roundedBoxGeo(0.31, 0.31, 0.31, 0.05), skin, 0, 0.18, 0); // head (face: buildKit)

    // --- arms ---
    const makeArm = (side: number): Arm => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * SHOULDER_X, SHOULDER_Y, 0);
      this.spine.add(shoulder);
      box(shoulder, 0.13, 0.34, 0.13, 0, -0.15, 0, primary); // upper arm
      const elbow = new THREE.Group();
      elbow.position.set(0, -UPPER_ARM, 0);
      shoulder.add(elbow);
      box(elbow, 0.12, 0.28, 0.12, 0, -0.13, 0, primary); // forearm (sleeve)
      box(elbow, 0.13, 0.06, 0.13, 0, -0.24, 0, secondary); // cuff
      box(elbow, 0.11, 0.11, 0.11, 0, -FOREARM, 0, dark); // glove
      return { shoulder, elbow, side };
    };
    this.armR = makeArm(1);
    this.armL = makeArm(-1);

    // --- weapon pivot (counter-rotates spine so the gun aims along -Z) ---
    this.aimPivot.position.set(0, AIM_PIVOT_Y, 0);
    this.aimPivot.rotation.order = 'YXZ';
    this.spine.add(this.aimPivot);
    this.holder.position.copy(HOLD_OFFSET);
    this.aimPivot.add(this.holder);

    // --- merge each joint's plain pieces into one mesh ---
    for (const [parent, geos] of pending) {
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      this.ownGeos.push(merged);
      const mesh = new THREE.Mesh(merged, body);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
    }
    for (const tag of tints.keys()) tag.dispose();

    this.setKit(DEFAULT_KIT);
    this.update(0, { speed: 0, crouch: 0, pitch: 0, grounded: true, aiming: false, dead: 0 });
  }

  /**
   * Dress the soldier in an agent kit (headgear, back gear, shoulders). Gear is
   * merged into one plain + one glowing mesh per joint, like the body.
   */
  setKit(kit: CharacterKit): void {
    const key = `${kit.head}|${kit.back}|${kit.shoulders}|${kit.glow ?? ''}|${kit.face ?? ''}|${kit.eyes === null ? 'glow' : kit.eyes ?? ''}|${kit.hair ?? ''}|${kit.gear ?? ''}`;
    if (key === this.kitKey) return;
    this.kitKey = key;
    for (const m of this.gear) { m.removeFromParent(); m.geometry.dispose(); }
    this.gear = [];
    const glow = kit.glow ?? this.palette.accent;
    this.glowMat.color.set(glow);
    this.glowMat.emissive.set(glow);
    this.baseEmissive[this.glowIndex].set(glow);
    const P = this.palette;
    const pieces = new Map<THREE.Object3D, { plain: THREE.BufferGeometry[]; glow: THREE.BufferGeometry[] }>();
    const put = (parent: THREE.Object3D, geo: THREE.BufferGeometry, color: string | null, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void => {
      const g = geo.index ? geo.toNonIndexed() : geo.clone();
      if (g.getAttribute('uv')) g.deleteAttribute('uv');
      if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
      g.translate(x, y, z);
      let e = pieces.get(parent);
      if (!e) { e = { plain: [], glow: [] }; pieces.set(parent, e); }
      if (color === null) { e.glow.push(g); return; }
      const c = new THREE.Color(color), n = g.getAttribute('position').count, col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      e.plain.push(g);
    };
    const B = (parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, color: string | null, rx = 0, ry = 0, rz = 0): void =>
      put(parent, boxGeo(w, h, d), color, x, y, z, rx, ry, rz);
    const R = (parent: THREE.Object3D, w: number, h: number, d: number, r: number, x: number, y: number, z: number, color: string | null): void =>
      put(parent, roundedBoxGeo(w, h, d, r), color, x, y, z);
    buildKit(kit, this.neck, this.spine, P, B, R);
    for (const [parent, e] of pieces) {
      for (const [list, mat] of [[e.plain, this.bodyMat], [e.glow, this.glowMat]] as const) {
        if (!list.length) continue;
        const merged = mergeGeometries(list, false);
        for (const g of list) g.dispose();
        if (!merged) continue;
        merged.computeBoundingSphere();
        const mesh = new THREE.Mesh(merged, mat);
        mesh.name = 'gear';
        // Kit add-ons sit on body parts that already cast shadows; their own shadow is not
        // visible at play distance but would cost a shadow-pass draw per piece per player.
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        parent.add(mesh);
        this.gear.push(mesh);
      }
    }
    this.applyHighlight();
  }

  /** Hold a third-person weapon in the right hand (null = empty hands), optionally painted with a weapon skin. */
  setWeapon(kind: WeaponModelKind | null, skin?: string): void {
    if (this.weapon) {
      this.holder.remove(this.weapon);
      for (const mt of this.weaponMats) mt.dispose();
      this.weaponMats = [];
      this.weaponBaseEmissive = [];
      this.weaponBaseIntensity = [];
      this.weapon = null;
      this.foregrip = null;
    }
    if (!kind) return;
    const w = buildWeaponModel(kind, { skin });
    mergeWeaponMeshes(`${kind}:${(w.userData.skin as string | undefined) ?? ''}`, w);
    // Per-instance material clones so highlight does not tint every weapon.
    const remap = new Map<THREE.Material, THREE.MeshLambertMaterial | THREE.MeshPhongMaterial>();
    w.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const src = mesh.material as THREE.MeshLambertMaterial | THREE.MeshPhongMaterial;
      let c = remap.get(src);
      if (!c) {
        c = src.clone();
        // Skin patterns live in the shader hook, which clone() does not copy.
        c.onBeforeCompile = src.onBeforeCompile;
        c.customProgramCacheKey = src.customProgramCacheKey;
        remap.set(src, c);
        this.weaponMats.push(c);
        this.weaponBaseEmissive.push(c.emissive.clone());
        this.weaponBaseIntensity.push(c.emissiveIntensity);
      }
      mesh.material = c;
    });
    this.weapon = w;
    this.foregrip = (w.userData.foregrip as THREE.Vector3 | null) ?? null;
    this.holder.add(w);
    this.applyHighlight();
  }

  /**
   * World position of the held weapon's muzzle marker (where tracers and the
   * flash start), or null when no gun is shown.
   */
  muzzleWorld(out: THREE.Vector3): THREE.Vector3 | null {
    if (!this.weapon || !this.weapon.visible || !this.root.visible) return null;
    const mz = this.weapon.getObjectByName('muzzle');
    if (!mz) return null;
    mz.updateWorldMatrix(true, false);
    return mz.getWorldPosition(out);
  }

  /** Rig joints (read-only use: tests map mesh parts to body zones). */
  get joints(): { hips: THREE.Group; spine: THREE.Group; neck: THREE.Group; holder: THREE.Group; legL: THREE.Object3D; legR: THREE.Object3D; armL: THREE.Object3D; armR: THREE.Object3D } {
    return { hips: this.hips, spine: this.spine, neck: this.neck, holder: this.holder, legL: this.legL.hip, legR: this.legR.hip, armL: this.armL.shoulder, armR: this.armR.shoulder };
  }

  /** Brief recoil kick; decays in update(). */
  playShoot(): void {
    this.kick = 1;
  }

  /** Show/hide the whole model. */
  setVisible(v: boolean): void {
    this.root.visible = v;
  }

  /** Emissive tint over every material (e.g. "revealed"); null restores. */
  setHighlight(color: string | null): void {
    if (color === null) this.highlight = null;
    else (this.highlight ??= new THREE.Color()).set(color);
    this.applyHighlight();
  }

  /** Brief emissive flash when this character takes damage (gold for a headshot). */
  flashHit(headshot = false): void {
    this.hitFlash = HIT_FLASH_SECONDS;
    this.hitColor.set(headshot ? '#ffd166' : '#ffffff');
  }

  /** Seconds left on the current damage flash (0 = none). */
  get hitFlashLeft(): number { return this.hitFlash; }

  private updateHitFlash(dt: number): void {
    if (this.hitFlash <= 0) return;
    this.hitFlash = Math.max(0, this.hitFlash - dt);
    if (this.hitFlash === 0) { this.applyHighlight(); return; }
    const k = (this.hitFlash / HIT_FLASH_SECONDS) * HIT_FLASH_INTENSITY;
    for (const list of [this.mats, this.weaponMats]) {
      for (const mt of list) { mt.emissive.copy(this.hitColor); mt.emissiveIntensity = k; }
    }
  }

  private applyHighlight(): void {
    const apply = (mats: (THREE.MeshLambertMaterial | THREE.MeshPhongMaterial)[], base: THREE.Color[], baseI: number[]): void => {
      for (let i = 0; i < mats.length; i++) {
        if (this.highlight) {
          mats[i].emissive.copy(this.highlight);
          mats[i].emissiveIntensity = 0.55;
        } else {
          mats[i].emissive.copy(base[i]);
          mats[i].emissiveIntensity = baseI[i];
        }
      }
    };
    apply(this.mats, this.baseEmissive, this.baseEmissiveIntensity);
    apply(this.weaponMats, this.weaponBaseEmissive, this.weaponBaseIntensity);
  }

  /**
   * Advance procedural animation.
   * @param dt seconds since last frame
   * @param s  animation inputs
   */
  update(dt: number, s: CharacterAnimState): void {
    const crouch = THREE.MathUtils.clamp(s.crouch, 0, 1);
    const dead = THREE.MathUtils.clamp(s.dead, 0, 1);
    const alive = 1 - dead;
    this.updateHitFlash(dt);

    // --- timers ---
    this.walkW = damp(this.walkW, s.grounded ? Math.min(1, s.speed / 4) : 0, 10, dt);
    if (s.grounded && this.air > 0.5) this.land = Math.min(1, this.air);
    this.land *= Math.exp(-GAIT.landRecover * dt);
    this.air = damp(this.air, s.grounded ? 0 : 1, 10, dt);
    this.run = damp(this.run, s.grounded ? THREE.MathUtils.clamp((s.speed - GAIT.runFrom) / (GAIT.runFull - GAIT.runFrom), 0, 1) * (1 - crouch) : 0, 6, dt);
    this.hold = damp(this.hold, this.foregrip ? 1 : 0, 12, dt);
    this.aim = damp(this.aim, s.aiming ? 1 : 0, 14, dt);
    this.kick *= Math.exp(-14 * dt);
    const stride = STRIDE_LEN * (1 - 0.35 * crouch) * (1 + GAIT.runStride * this.run);
    this.phase = (this.phase + (s.speed * dt * Math.PI * 2) / stride) % (Math.PI * 2);
    const w = this.walkW * alive;

    // --- hips & spine ---
    const bob = Math.abs(Math.cos(this.phase)) * (0.04 + GAIT.runBob * this.run) * w;
    const hipY = THREE.MathUtils.lerp(HIP_Y - 0.035 * w, CROUCH_HIP_Y, crouch) - bob * (1 - crouch * 0.5) - GAIT.landDip * this.land * alive;
    const hipZ = CROUCH_HIP_Z * crouch;
    // Weight shifts over the planted foot each step.
    const sway = Math.sin(this.phase) * GAIT.sway * w * (1 - crouch * 0.6);
    this.hips.position.set(sway, hipY, hipZ);
    // Strafe / backpedal: the pelvis turns toward the movement direction (the
    // spine counter-turns, so the chest and gun keep facing forward) and the
    // stride runs backwards when moving away from the facing.
    const md = wrapAngle(s.moveDir ?? 0);
    const back = Math.abs(md) > Math.PI / 2 + 0.15;
    const legYawTarget = THREE.MathUtils.clamp(back ? wrapAngle(md - Math.PI) : md, -MAX_LEG_YAW, MAX_LEG_YAW);
    this.legYaw = damp(this.legYaw, legYawTarget * Math.min(1, w * 2), 10, dt);
    this.strideDir = damp(this.strideDir, back ? -1 : 1, 12, dt);
    this.hips.rotation.y = this.legYaw + Math.sin(this.phase) * 0.08 * w;
    this.hips.rotation.z = -Math.sin(this.phase) * GAIT.hipRoll * w * alive;
    const lean = CROUCH_LEAN * crouch + 0.06 * w + GAIT.runLean * this.run + this.air * 0.05 + 0.06 * this.land;
    const twist = -TWIST * this.hold - this.hips.rotation.y;
    this.spine.rotation.set(-lean, twist, -this.hips.rotation.z * (1 + GAIT.shoulderRoll));

    // --- legs (planar IK in hips frame) ---
    const sinP = Math.sin(this.phase);
    const cosP = Math.cos(this.phase);
    const amp = 0.24 * (1 - 0.3 * crouch) * w * this.strideDir;
    const lift = (0.13 + GAIT.runLift * this.run) * w;
    // left
    let tz = -amp * sinP + crouch * -0.16 + this.air * -0.12 - hipZ;
    let ty = ANKLE_Y + lift * Math.max(0, cosP) + this.air * 0.3 - hipY;
    this.solveLeg(this.legL, tz, ty);
    // right (half a cycle later)
    tz = amp * sinP + crouch * 0.26 + this.air * 0.05 - hipZ;
    ty = ANKLE_Y + lift * Math.max(0, -cosP) + this.air * 0.18 - hipY + crouch * -0.02;
    this.solveLeg(this.legR, tz, ty);

    // --- head & aim ---
    const pitch = THREE.MathUtils.clamp(s.pitch, -1.3, 1.3);
    // Head and gun counter the weapon-hold twist only, so they stay on the aim
    // whatever the legs do (strafe turn, walk sway).
    const counter = -(twist + this.hips.rotation.y);
    this.neck.rotation.set(lean + THREE.MathUtils.clamp(pitch, -0.9, 0.9) * 0.7, counter * 0.85, 0);
    this.aimPivot.rotation.set(lean + pitch + this.kick * 0.14, counter, 0);
    this.holder.position.set(
      HOLD_OFFSET.x - 0.04 * this.aim,
      HOLD_OFFSET.y + 0.05 * this.aim,
      HOLD_OFFSET.z + 0.05 * this.kick,
    );

    // --- arms ---
    const swing = Math.sin(this.phase) * 0.55 * w;
    // Dying: weapon is dropped (the game spawns its own pickup), arms go limp/splay.
    const limp = dead > 0.35;
    if (this.weapon) this.weapon.visible = !limp;
    if (limp) {
      this.freeArm(this.armR, -1.2 * dead);
      this.freeArm(this.armL, -1.0 * dead);
      this.armR.shoulder.rotation.z = 0.5 * dead;
      this.armL.shoulder.rotation.z = -0.5 * dead;
    } else if (this.weapon) {
      this.aimPivot.updateMatrix();
      this.holder.updateMatrix();
      // right hand -> grip (weapon origin)
      _t.set(0, 0, 0).applyMatrix4(this.holder.matrix).applyMatrix4(this.aimPivot.matrix);
      this.solveArm(this.armR, _t);
      if (this.foregrip) {
        _t.copy(this.foregrip).applyMatrix4(this.holder.matrix).applyMatrix4(this.aimPivot.matrix);
        this.solveArm(this.armL, _t);
      } else {
        this.freeArm(this.armL, swing);
      }
    } else {
      this.freeArm(this.armR, -swing);
      this.freeArm(this.armL, swing);
    }

    // --- death topple (fall backwards about the heels) ---
    const e = dead * dead;
    this.body.rotation.x = (Math.PI / 2) * e;
    this.body.position.set(0, 0.16 * e, 0.12 * e);
  }

  private freeArm(arm: Arm, swing: number): void {
    arm.shoulder.rotation.set(swing, 0, arm.side * 0.08);
    arm.elbow.rotation.set(0.25 + Math.max(0, swing) * 0.4, 0, 0);
  }

  /** Two-bone IK: shoulder/elbow so the hand centre reaches target (spine-local). */
  private solveArm(arm: Arm, target: THREE.Vector3): void {
    _s.copy(arm.shoulder.position);
    _d.subVectors(target, _s);
    const len = _d.length();
    const L = THREE.MathUtils.clamp(len, 0.05, (UPPER_ARM + FOREARM) * 0.999);
    _d.multiplyScalar(1 / Math.max(len, 1e-6));
    // pole: elbows out, down and slightly back
    _p.set(arm.side * 0.7, -1, 0.3);
    _p.addScaledVector(_d, -_p.dot(_d)).normalize();
    const cosA = THREE.MathUtils.clamp(
      (UPPER_ARM * UPPER_ARM + L * L - FOREARM * FOREARM) / (2 * UPPER_ARM * L), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    _u.copy(_d).multiplyScalar(cosA).addScaledVector(_p, sinA); // upper arm dir
    _e.copy(_s).addScaledVector(_u, UPPER_ARM); // elbow
    _t.copy(_s).addScaledVector(_d, L); // reachable target
    arm.shoulder.quaternion.setFromUnitVectors(_down, _u);
    _t.sub(_e).normalize().applyQuaternion(_q.copy(arm.shoulder.quaternion).invert());
    arm.elbow.quaternion.setFromUnitVectors(_down, _t);
  }

  /** Planar two-bone leg IK; ankle target (z, y) in hips frame. Knee bends forward. */
  private solveLeg(leg: Leg, tz: number, ty: number): void {
    const D0 = Math.hypot(tz, ty);
    const D = THREE.MathUtils.clamp(D0, 0.1, (THIGH + SHIN) * 0.999);
    const base = Math.atan2(-tz, -ty);
    const alpha = Math.acos(THREE.MathUtils.clamp((THIGH * THIGH + D * D - SHIN * SHIN) / (2 * THIGH * D), -1, 1));
    const beta = Math.acos(THREE.MathUtils.clamp((SHIN * SHIN + D * D - THIGH * THIGH) / (2 * SHIN * D), -1, 1));
    const thigh = base + alpha;
    const shin = base - beta;
    leg.hip.rotation.set(thigh, 0, 0);
    leg.knee.rotation.set(shin - thigh, 0, 0);
    leg.ankle.rotation.set(-shin, 0, 0);
  }

  /** Release per-instance materials and detach from the scene. Shared geometry is kept. */
  dispose(): void {
    this.setWeapon(null);
    for (const mt of this.mats) mt.dispose();
    this.mats.length = 0;
    for (const g of this.ownGeos) g.dispose();
    for (const m of this.gear) m.geometry.dispose();
    this.gear = [];
    this.ownGeos.length = 0;
    this.root.removeFromParent();
  }
}
