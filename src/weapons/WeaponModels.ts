/**
 * Primitive-geometry weapon models (low-poly, flat shaded).
 *
 * Conventions:
 * - Origin = the grip hand (centre of the pistol grip / handle).
 * - Barrel points along -Z, +Y is up. Units are metres.
 * - Every model has a child Object3D named 'muzzle' at the barrel tip
 *   (blade tip for the knife, top of the device for the spike).
 * - `group.userData.foregrip` is a THREE.Vector3 (model-local) where a
 *   support hand should go, or null for one-handed weapons.
 *
 * Geometries and materials are cached at module level and shared by every
 * model built, so spawning many weapons costs no extra GPU buffers.
 * Call disposeWeaponModelCache() on teardown.
 */
import * as THREE from 'three';
import type { WeaponModelKind } from '../entities/ModelTypes';

/** Options for buildWeaponModel. */
export interface WeaponModelOptions {
  /** First-person viewmodel: disables cast/receive shadows. */
  viewmodel?: boolean;
}

// ---------------------------------------------------------------------------
// Shared caches
// ---------------------------------------------------------------------------

const geoCache = new Map<string, THREE.BufferGeometry>();
const matCache = new Map<string, THREE.MeshLambertMaterial>();

const GUNMETAL = '#3a3f47';
const DARK = '#24272c';
const MID = '#59606a';
const WOOD = '#6b4a2f';
const STEEL = '#c9cfd6';

function boxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
  const key = `b:${w}:${h}:${d}`;
  let g = geoCache.get(key);
  if (!g) {
    g = new THREE.BoxGeometry(w, h, d);
    geoCache.set(key, g);
  }
  return g;
}

/** Cylinder; axis 'z' bakes a rotation so the length runs along Z. */
function cylGeo(rTop: number, rBot: number, len: number, seg: number, axis: 'y' | 'z'): THREE.BufferGeometry {
  const key = `c:${rTop}:${rBot}:${len}:${seg}:${axis}`;
  let g = geoCache.get(key);
  if (!g) {
    g = new THREE.CylinderGeometry(rTop, rBot, len, seg);
    if (axis === 'z') g.rotateX(Math.PI / 2);
    geoCache.set(key, g);
  }
  return g;
}

/** Flat knife blade: profile in the YZ plane, pointing -Z, thin in X. */
function bladeGeo(): THREE.BufferGeometry {
  const key = 'knife-blade';
  let g = geoCache.get(key);
  if (!g) {
    const s = new THREE.Shape();
    // u = distance forward (along -Z), v = height
    s.moveTo(0, -0.018);
    s.lineTo(0.16, -0.018);
    s.lineTo(0.215, 0.006);
    s.lineTo(0.17, 0.02);
    s.lineTo(0, 0.02);
    s.closePath();
    const depth = 0.008;
    const eg = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
    eg.rotateY(Math.PI / 2); // shape x -> -z, extrusion z -> +x
    eg.translate(-depth / 2, 0, 0);
    g = eg;
    geoCache.set(key, g);
  }
  return g;
}

function mat(color: string, glow = 0): THREE.MeshLambertMaterial {
  const key = `${color}:${glow}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshLambertMaterial({ color, flatShading: true });
    if (glow > 0) {
      m.emissive.set(color);
      m.emissiveIntensity = glow;
    }
    matCache.set(key, m);
  }
  return m;
}

// ---------------------------------------------------------------------------
// Builder helper
// ---------------------------------------------------------------------------

class Builder {
  readonly group = new THREE.Group();
  constructor(private readonly viewmodel: boolean) {}

  private add(geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx: number, ry: number): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    if (rx !== 0 || ry !== 0) mesh.rotation.set(rx, ry, 0);
    mesh.castShadow = !this.viewmodel;
    mesh.receiveShadow = !this.viewmodel;
    this.group.add(mesh);
    return mesh;
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, rx = 0, ry = 0): THREE.Mesh {
    return this.add(boxGeo(w, h, d), m, x, y, z, rx, ry);
  }

  /** Cylinder along Z (barrels, scopes). */
  cylZ(r: number, len: number, x: number, y: number, z: number, m: THREE.Material, seg = 8, rBack = r): THREE.Mesh {
    return this.add(cylGeo(r, rBack, len, seg, 'z'), m, x, y, z, 0, 0);
  }

  /** Cylinder along Y (devices). */
  cylY(r: number, len: number, x: number, y: number, z: number, m: THREE.Material, seg = 8, rBot = r): THREE.Mesh {
    return this.add(cylGeo(r, rBot, len, seg, 'y'), m, x, y, z, 0, 0);
  }

  mesh(geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
    return this.add(geo, m, x, y, z, 0, 0);
  }

  /**
   * @param aim  sight line point: the viewmodel puts this exactly on the
   *             crosshair when aiming down sights (null = no sights)
   */
  finish(kind: WeaponModelKind, muzzle: [number, number, number], foregrip: [number, number, number] | null,
    aim: [number, number, number] | null = null): THREE.Group {
    const mz = new THREE.Object3D();
    mz.name = 'muzzle';
    mz.position.set(muzzle[0], muzzle[1], muzzle[2]);
    this.group.add(mz);
    if (aim) {
      const am = new THREE.Object3D();
      am.name = 'aim';
      am.position.set(aim[0], aim[1], aim[2]);
      this.group.add(am);
    }
    this.group.name = `weapon:${kind}`;
    this.group.userData.kind = kind;
    this.group.userData.foregrip = foregrip ? new THREE.Vector3(foregrip[0], foregrip[1], foregrip[2]) : null;
    return this.group;
  }
}

/**
 * Open "holo" sight: a hollow rectangular frame on a base with a glowing dot in
 * the middle. Aiming looks straight through the frame, so the dot sits on the
 * crosshair and the world stays visible. Returns the frame centre (aim point).
 */
function holoSight(b: Builder, baseY: number, z: number, w: number, h: number, frame: THREE.Material,
  dotColor: string): [number, number, number] {
  const t = 0.005, d = 0.014, baseH = 0.014;
  b.box(w * 0.45, baseH, 0.05, 0, baseY + baseH / 2, z, frame); // mount
  const y0 = baseY + baseH; // bottom of frame
  const cy = y0 + h / 2;
  b.box(w, t, d, 0, y0 + t / 2, z, frame); // bottom bar
  b.box(w, t, d, 0, y0 + h - t / 2, z, frame); // top bar
  b.box(t, h, d, -w / 2 + t / 2, cy, z, frame); // left
  b.box(t, h, d, w / 2 - t / 2, cy, z, frame); // right
  // Reticle dot disabled for now: it drifted off the aim point (crouch / recoil). The HUD crosshair stays on while aiming.
  void dotColor;
  return [0, cy, z];
}

/** Angled pistol grip at the origin (bottom swept back). */
function grip(b: Builder, m: THREE.Material, w = 0.045, h = 0.11, d = 0.058, tilt = -0.3): void {
  b.box(w, h, d, 0, -0.012, 0.008, m, tilt);
}

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

function rifle(b: Builder): THREE.Group {
  const gm = mat(GUNMETAL), dk = mat(DARK), md = mat(MID), ac = mat('#f08a24');
  b.box(0.07, 0.1, 0.4, 0, 0.06, -0.09, gm); // receiver (+0.11 .. -0.29)
  b.box(0.05, 0.025, 0.3, 0, 0.122, -0.1, dk); // top rail
  b.box(0.066, 0.078, 0.2, 0, 0.052, -0.39, md); // handguard
  b.box(0.072, 0.022, 0.16, 0, 0.06, -0.39, ac); // accent stripe
  b.cylZ(0.013, 0.08, 0, 0.06, -0.53, dk, 6); // barrel
  b.cylZ(0.021, 0.05, 0, 0.06, -0.585, dk, 6); // muzzle brake
  b.box(0.05, 0.16, 0.075, 0, -0.045, -0.165, dk, 0.22); // curved mag
  b.box(0.052, 0.03, 0.078, 0, -0.12, -0.185, ac, 0.22); // mag base plate
  grip(b, dk);
  b.box(0.012, 0.03, 0.035, 0, 0.015, -0.055, dk); // trigger guard
  b.box(0.05, 0.085, 0.16, 0, 0.045, 0.18, gm); // stock
  b.box(0.056, 0.11, 0.03, 0, 0.035, 0.27, dk); // butt pad
  b.box(0.016, 0.05, 0.016, 0, 0.115, -0.47, dk); // front post
  const aim = holoSight(b, 0.1345, 0.0, 0.075, 0.065, dk, '#ff3040');
  return b.finish('rifle', [0, 0.06, -0.61], [0, -0.03, -0.33], aim);
}

function smg(b: Builder): THREE.Group {
  const gm = mat(GUNMETAL), dk = mat(DARK), ac = mat('#7ed957');
  b.box(0.066, 0.11, 0.32, 0, 0.06, -0.08, gm); // receiver
  b.box(0.072, 0.024, 0.2, 0, 0.085, -0.08, ac); // accent stripe
  b.cylZ(0.026, 0.1, 0, 0.065, -0.29, dk, 8); // shroud
  b.cylZ(0.012, 0.07, 0, 0.065, -0.375, dk, 6); // barrel
  b.box(0.044, 0.27, 0.058, 0, -0.105, -0.13, dk, 0.08); // long mag
  b.box(0.048, 0.025, 0.062, 0, -0.235, -0.14, ac, 0.08); // mag base
  grip(b, dk, 0.045, 0.11, 0.055, -0.25);
  b.box(0.036, 0.09, 0.042, 0, -0.03, -0.235, dk, -0.1); // vertical foregrip
  b.box(0.02, 0.02, 0.17, 0, 0.09, 0.17, dk); // stock bars
  b.box(0.02, 0.02, 0.17, 0, 0.03, 0.17, dk);
  b.box(0.045, 0.095, 0.022, 0, 0.06, 0.26, gm); // butt plate
  const aim = holoSight(b, 0.115, -0.05, 0.066, 0.056, dk, '#7ed957');
  return b.finish('smg', [0, 0.065, -0.41], [0, -0.05, -0.235], aim);
}

function sniper(b: Builder): THREE.Group {
  const gm = mat(GUNMETAL), dk = mat(DARK), md = mat(MID), ac = mat('#2ec4b6');
  const lens = mat('#7ff6ff', 0.9);
  b.box(0.07, 0.1, 0.4, 0, 0.06, -0.1, gm); // receiver
  b.cylZ(0.016, 0.45, 0, 0.065, -0.525, dk, 6); // long barrel
  b.box(0.046, 0.046, 0.07, 0, 0.065, -0.78, dk); // muzzle brake
  b.box(0.072, 0.07, 0.3, 0, 0.03, -0.42, md); // forestock
  b.box(0.076, 0.016, 0.24, 0, 0.04, -0.42, ac); // accent stripe
  // scope
  b.cylZ(0.03, 0.3, 0, 0.17, -0.1, dk, 8);
  b.cylZ(0.044, 0.07, 0, 0.17, -0.28, dk, 8, 0.03); // objective bell
  b.cylZ(0.037, 0.05, 0, 0.17, 0.07, dk, 8); // eyepiece
  b.cylZ(0.036, 0.006, 0, 0.17, -0.318, lens, 8); // lens
  b.cylY(0.012, 0.03, 0, 0.21, -0.1, ac, 6); // turret
  b.box(0.028, 0.05, 0.03, 0, 0.128, -0.02, gm); // mounts
  b.box(0.028, 0.05, 0.03, 0, 0.128, -0.18, gm);
  b.box(0.05, 0.08, 0.08, 0, -0.01, -0.13, dk); // mag
  grip(b, dk);
  b.box(0.06, 0.11, 0.22, 0, 0.03, 0.21, gm); // stock
  b.box(0.05, 0.04, 0.16, 0, 0.1, 0.22, ac); // cheek rest
  b.box(0.066, 0.14, 0.03, 0, 0.02, 0.335, dk); // butt
  return b.finish('sniper', [0, 0.065, -0.815], [0, -0.03, -0.4]);
}

function shotgun(b: Builder): THREE.Group {
  const gm = mat(GUNMETAL), dk = mat(DARK), wd = mat(WOOD), ac = mat('#e0483a');
  b.box(0.08, 0.12, 0.3, 0, 0.065, -0.07, gm); // receiver
  b.cylZ(0.025, 0.5, 0, 0.1, -0.47, dk, 8); // barrel
  b.cylZ(0.021, 0.42, 0, 0.042, -0.43, gm, 8); // tube mag
  b.box(0.09, 0.075, 0.17, 0, 0.04, -0.42, ac); // pump
  b.box(0.094, 0.012, 0.15, 0, 0.04, -0.42, dk); // pump grooves
  b.box(0.016, 0.016, 0.016, 0, 0.13, -0.7, ac); // bead sight
  grip(b, wd, 0.05, 0.11, 0.062, -0.35);
  b.box(0.066, 0.1, 0.26, 0, 0.035, 0.2, wd); // stock
  b.box(0.07, 0.12, 0.03, 0, 0.03, 0.345, dk); // butt pad
  for (let i = 0; i < 3; i++) b.box(0.012, 0.032, 0.014, 0.045, 0.06, -0.02 - i * 0.03, ac); // side shells
  return b.finish('shotgun', [0, 0.1, -0.72], [0, -0.01, -0.42], [0, 0.138, -0.7]);
}

function pistol(b: Builder): THREE.Group {
  const gm = mat(GUNMETAL), dk = mat(DARK), ac = mat('#f2c230');
  b.box(0.04, 0.046, 0.2, 0, 0.058, -0.07, gm); // slide
  b.box(0.042, 0.012, 0.12, 0, 0.07, -0.06, ac); // slide stripe
  b.box(0.036, 0.034, 0.16, 0, 0.022, -0.065, dk); // frame
  b.cylZ(0.01, 0.02, 0, 0.058, -0.18, dk, 6); // barrel tip
  grip(b, dk, 0.036, 0.11, 0.05, -0.2);
  b.box(0.01, 0.025, 0.05, 0, -0.005, -0.045, dk); // trigger guard
  b.box(0.012, 0.014, 0.012, 0, 0.088, -0.16, dk); // front sight
  // Rear notch: two posts with a gap the front sight shows through.
  b.box(0.011, 0.014, 0.012, -0.0095, 0.088, 0.02, dk);
  b.box(0.011, 0.014, 0.012, 0.0095, 0.088, 0.02, dk);
  return b.finish('pistol', [0, 0.058, -0.19], [-0.035, -0.045, 0.01], [0, 0.095, -0.16]);
}

function knife(b: Builder): THREE.Group {
  const dk = mat(DARK), ac = mat('#a66bff'), st = mat(STEEL);
  b.box(0.03, 0.036, 0.11, 0, 0, 0, dk); // handle
  b.box(0.034, 0.008, 0.09, 0, 0.0, 0.0, ac); // grip wrap
  b.box(0.07, 0.022, 0.02, 0, 0.002, -0.065, ac); // guard
  b.box(0.036, 0.04, 0.02, 0, 0, 0.065, ac); // pommel
  b.mesh(bladeGeo(), st, 0, 0, -0.075); // blade
  return b.finish('knife', [0, 0.006, -0.29], null);
}

function spike(b: Builder): THREE.Group {
  const gm = mat(GUNMETAL), dk = mat(DARK), glow = mat('#ff2e63', 1.4);
  const cx = 0, cz = -0.13;
  b.box(0.035, 0.1, 0.045, 0, 0, 0, dk); // handle
  b.box(0.035, 0.03, 0.06, 0, 0.035, -0.04, dk); // handle bridge
  b.box(0.17, 0.045, 0.17, cx, -0.05, cz, dk); // base plate
  b.cylY(0.078, 0.2, cx, 0.07, cz, gm, 8); // body
  b.cylY(0.084, 0.028, cx, 0.07, cz, dk, 8); // middle band
  b.cylY(0.05, 0.045, cx, 0.19, cz, dk, 8, 0.07); // top cap
  b.cylY(0.03, 0.03, cx, 0.225, cz, glow, 6); // top light
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    b.box(0.022, 0.16, 0.022, cx + Math.cos(a) * 0.075, 0.07, cz + Math.sin(a) * 0.075, glow, 0, -a);
  }
  return b.finish('spike', [cx, 0.245, cz], [0, 0.0, -0.24]);
}

const BUILDERS: Record<WeaponModelKind, (b: Builder) => THREE.Group> = {
  rifle, smg, sniper, shotgun, pistol, knife, spike,
};

/**
 * Build a weapon model from cached primitives.
 * @param kind  weapon category
 * @param opts  `viewmodel: true` turns off shadows for first-person use
 * @returns a new Group (meshes share cached geometry/materials; do not dispose them per model)
 */
export function buildWeaponModel(kind: WeaponModelKind, opts?: WeaponModelOptions): THREE.Group {
  return BUILDERS[kind](new Builder(opts?.viewmodel === true));
}

/** Dispose every cached weapon geometry and material (call on full teardown). */
export function disposeWeaponModelCache(): void {
  for (const g of geoCache.values()) g.dispose();
  for (const m of matCache.values()) m.dispose();
  geoCache.clear();
  matCache.clear();
}
