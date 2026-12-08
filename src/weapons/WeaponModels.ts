/**
 * Procedural weapon models (chamfered low-poly parts, Phong-shaded metal).
 *
 * Conventions:
 * - Origin = the grip hand (centre of the pistol grip / handle).
 * - Barrel points along -Z, +Y is up. Units are metres.
 * - Every model has a child Object3D named 'muzzle' at the barrel tip
 *   (blade tip for the knife, top of the device for the spike).
 * - `group.userData.foregrip` is a THREE.Vector3 (model-local) where a
 *   support hand should go, or null for one-handed weapons.
 * - Moving parts are child Groups the first-person view animates:
 *   'mag' (magazine), 'bolt' (bolt / charging handle), 'slide' (pistol),
 *   'pump' (shotgun fore-end), 'shell' (shotgun shell, hidden at rest).
 *   Each part's rest position is its `position` at build time
 *   (also kept in `userData.rest`). The third-person model merges them away.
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

/** Names of the animated parts a model may carry. */
export type WeaponPartName = 'mag' | 'bolt' | 'slide' | 'pump' | 'shell';

// ---------------------------------------------------------------------------
// Shared caches
// ---------------------------------------------------------------------------

const geoCache = new Map<string, THREE.BufferGeometry>();
const matCache = new Map<string, THREE.MeshPhongMaterial>();

/** Surface finishes: base colour, specular colour, shininess. */
const FINISH = {
  gunmetal: ['#4a515b', '#7a8590', 40],
  polymer: ['#30343b', '#3c424a', 14],
  mid: ['#6a727d', '#5a626c', 24],
  steel: ['#c9cfd6', '#ffffff', 80],
  brass: ['#c79a3c', '#fff0b0', 70],
  wood: ['#6b4a2f', '#2a1c10', 12],
  rubber: ['#17181b', '#111111', 4],
} as const satisfies Record<string, readonly [string, string, number]>;
type Finish = keyof typeof FINISH;

function boxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
  const key = `b:${w}:${h}:${d}`;
  let g = geoCache.get(key);
  if (!g) {
    g = new THREE.BoxGeometry(w, h, d);
    geoCache.set(key, g);
  }
  return g;
}

/**
 * Box with every edge chamfered by `c` (an extruded, bevelled rectangle):
 * catches highlights along its edges so parts read as machined, not as cubes.
 */
function chamferGeo(w: number, h: number, d: number, c: number): THREE.BufferGeometry {
  const key = `ch:${w}:${h}:${d}:${c}`;
  let g = geoCache.get(key);
  if (!g) {
    const iw = Math.max(1e-4, w / 2 - c), ih = Math.max(1e-4, h / 2 - c);
    const s = new THREE.Shape();
    s.moveTo(-iw, -ih); s.lineTo(iw, -ih); s.lineTo(iw, ih); s.lineTo(-iw, ih); s.closePath();
    const depth = Math.max(1e-4, d - 2 * c);
    const eg = new THREE.ExtrudeGeometry(s, {
      depth, bevelEnabled: true, bevelThickness: c, bevelSize: c, bevelOffset: 0, bevelSegments: 1, curveSegments: 1,
    });
    eg.translate(0, 0, -depth / 2);
    eg.deleteAttribute('uv');
    g = eg;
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

/** Flat knife blade: profile in the YZ plane, pointing -Z, thin in X, bevelled edge. */
function bladeGeo(): THREE.BufferGeometry {
  const key = 'knife-blade';
  let g = geoCache.get(key);
  if (!g) {
    const s = new THREE.Shape();
    // u = distance forward (along -Z), v = height
    s.moveTo(0, -0.018);
    s.lineTo(0.15, -0.018);
    s.quadraticCurveTo(0.2, -0.012, 0.218, 0.006);
    s.lineTo(0.175, 0.016);
    s.lineTo(0.12, 0.02);
    s.lineTo(0, 0.02);
    s.closePath();
    const depth = 0.004;
    const eg = new THREE.ExtrudeGeometry(s, {
      depth, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.003, bevelSegments: 1, curveSegments: 4,
    });
    eg.rotateY(Math.PI / 2); // shape x -> -z, extrusion z -> +x
    eg.translate(-depth / 2, 0, 0);
    eg.deleteAttribute('uv');
    g = eg;
    geoCache.set(key, g);
  }
  return g;
}

/** A finish (or a painted accent colour) as a shared Phong material. */
function mat(finish: Finish | string, glow = 0): THREE.MeshPhongMaterial {
  const key = `${finish}:${glow}`;
  let m = matCache.get(key);
  if (!m) {
    const f = (FINISH as Record<string, readonly [string, string, number]>)[finish] ?? [finish, '#3a3a3a', 18];
    m = new THREE.MeshPhongMaterial({ color: f[0], specular: f[1], shininess: f[2], flatShading: true });
    if (glow > 0) {
      m.emissive.set(f[0]);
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
  /** Current parent for new meshes (the group, or an open moving part). */
  private target: THREE.Object3D = this.group;
  private pivot = new THREE.Vector3();
  constructor(private readonly viewmodel: boolean) {}

  private add(geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx: number, ry: number, rz = 0): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x - this.pivot.x, y - this.pivot.y, z - this.pivot.z);
    if (rx !== 0 || ry !== 0 || rz !== 0) mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = !this.viewmodel;
    mesh.receiveShadow = !this.viewmodel;
    this.target.add(mesh);
    return mesh;
  }

  /** Start a named moving part pivoting at (x, y, z); coordinates stay model-space. */
  part(name: WeaponPartName, x: number, y: number, z: number): void {
    const p = new THREE.Group();
    p.name = name;
    p.position.set(x, y, z);
    p.userData.rest = p.position.clone();
    this.group.add(p);
    this.target = p;
    this.pivot.set(x, y, z);
  }

  /** Close the open moving part. */
  end(): void {
    this.target = this.group;
    this.pivot.set(0, 0, 0);
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, rx = 0, ry = 0): THREE.Mesh {
    return this.add(boxGeo(w, h, d), m, x, y, z, rx, ry);
  }

  /** Chamfered box (edge size defaults to 18% of the smallest side, max 6 mm). */
  ch(w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, rx = 0, ry = 0, c = -1): THREE.Mesh {
    const e = c >= 0 ? c : Math.min(0.006, Math.min(w, h, d) * 0.18);
    return this.add(chamferGeo(w, h, d, e), m, x, y, z, rx, ry);
  }

  /** Cylinder along Z (barrels, scopes). */
  cylZ(r: number, len: number, x: number, y: number, z: number, m: THREE.Material, seg = 8, rBack = r): THREE.Mesh {
    return this.add(cylGeo(r, rBack, len, seg, 'z'), m, x, y, z, 0, 0);
  }

  /** Cylinder along Y (devices). */
  cylY(r: number, len: number, x: number, y: number, z: number, m: THREE.Material, seg = 8, rBot = r): THREE.Mesh {
    return this.add(cylGeo(r, rBot, len, seg, 'y'), m, x, y, z, 0, 0);
  }

  /** Cylinder along X (bolt knobs, pins). */
  cylX(r: number, len: number, x: number, y: number, z: number, m: THREE.Material, seg = 6): THREE.Mesh {
    return this.add(cylGeo(r, r, len, seg, 'y'), m, x, y, z, 0, 0, Math.PI / 2);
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
    this.end();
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
 * Open "holo" sight: a hollow rectangular frame on a base. Aiming looks
 * straight through the frame, so the world stays visible. Returns the frame
 * centre (aim point).
 */
function holoSight(b: Builder, baseY: number, z: number, w: number, h: number, frame: THREE.Material,
  glass: THREE.Material): [number, number, number] {
  const t = 0.005, d = 0.014, baseH = 0.014;
  b.ch(w * 0.5, baseH, 0.05, 0, baseY + baseH / 2, z, frame); // mount
  b.box(w * 0.62, 0.006, 0.012, 0, baseY + 0.004, z + 0.012, frame); // clamp lever
  const y0 = baseY + baseH; // bottom of frame
  const cy = y0 + h / 2;
  b.box(w, t, d, 0, y0 + t / 2, z, frame); // bottom bar
  b.box(w, t, d, 0, y0 + h - t / 2, z, frame); // top bar
  b.box(t, h, d, -w / 2 + t / 2, cy, z, frame); // left
  b.box(t, h, d, w / 2 - t / 2, cy, z, frame); // right
  b.box(w * 0.7, 0.012, 0.02, 0, y0 + h + 0.004, z + 0.004, frame); // hood
  b.box(0.012, 0.014, 0.018, w / 2 + 0.004, cy - 0.01, z + 0.008, glass); // brightness knob
  // Reticle dot disabled: it drifted off the aim point (crouch / recoil). The HUD crosshair stays on while aiming.
  return [0, cy, z];
}

/** Angled pistol grip at the origin (bottom swept back) with finger grooves. */
function grip(b: Builder, m: THREE.Material, w = 0.045, h = 0.11, d = 0.058, tilt = -0.3): void {
  b.ch(w, h, d, 0, -0.012, 0.008, m, tilt);
  for (let i = 0; i < 3; i++) b.box(w + 0.003, 0.006, 0.01, 0, -0.04 + i * 0.025, -0.017 + (0.012 - i * 0.008), m, tilt);
}

/** Trigger guard loop + trigger under the receiver. */
function trigger(b: Builder, m: THREE.Material, z = -0.055, y = 0.005): void {
  b.box(0.01, 0.008, 0.075, 0, y - 0.03, z, m); // guard bottom
  b.box(0.01, 0.03, 0.008, 0, y - 0.016, z - 0.036, m); // guard front
  b.box(0.006, 0.026, 0.008, 0, y - 0.01, z + 0.006, m, 0.25); // trigger blade
}

/** Picatinny-style rail teeth along Z from z0 to z1 at height y. */
function railTeeth(b: Builder, y: number, z0: number, z1: number, w: number, m: THREE.Material): void {
  for (let z = z0; z >= z1; z -= 0.022) b.box(w, 0.006, 0.01, 0, y + 0.003, z, m);
}

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

function rifle(b: Builder): THREE.Group {
  const gm = mat('gunmetal'), pl = mat('polymer'), md = mat('mid'), st = mat('steel'), ac = mat('#f08a24');
  b.ch(0.064, 0.06, 0.27, 0, 0.032, -0.1, gm); // lower receiver
  b.ch(0.068, 0.05, 0.38, 0, 0.087, -0.1, gm); // upper receiver
  b.box(0.05, 0.025, 0.3, 0, 0.122, -0.1, pl); // top rail (top at 0.1345)
  railTeeth(b, 0.1345, -0.05, -0.24, 0.054, pl);
  b.box(0.004, 0.024, 0.07, 0.035, 0.088, -0.075, pl); // ejection port surround
  b.box(0.01, 0.012, 0.016, 0.036, 0.062, -0.02, st); // forward assist / bolt catch
  b.box(0.016, 0.01, 0.02, -0.036, 0.06, -0.005, ac); // fire selector
  // Bolt carrier showing through the ejection port + charging handle.
  b.part('bolt', 0, 0.09, -0.075);
  b.box(0.006, 0.016, 0.055, 0.035, 0.088, -0.075, st);
  b.box(0.04, 0.012, 0.022, 0, 0.115, 0.09, pl); // charging handle latch
  b.end();
  // Handguard with vent slots + accent.
  b.ch(0.07, 0.074, 0.24, 0, 0.066, -0.41, md);
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) b.box(0.004, 0.012, 0.03, s * 0.035, 0.078, -0.33 - i * 0.05, pl);
  b.box(0.074, 0.014, 0.2, 0, 0.04, -0.41, ac); // accent stripe
  b.box(0.022, 0.05, 0.022, 0, 0.11, -0.54, gm); // gas block + front post
  b.box(0.016, 0.03, 0.006, 0, 0.145, -0.54, gm);
  b.cylZ(0.012, 0.1, 0, 0.066, -0.58, pl, 8); // barrel
  b.cylZ(0.019, 0.07, 0, 0.066, -0.66, pl, 8); // muzzle brake
  for (const s of [-1, 1]) b.box(0.004, 0.01, 0.04, s * 0.019, 0.07, -0.66, gm); // brake ports
  // Vertical foregrip.
  b.ch(0.03, 0.06, 0.034, 0, 0.002, -0.37, pl, 0.08);
  // Magazine well + curved magazine.
  b.ch(0.056, 0.03, 0.09, 0, -0.002, -0.15, gm);
  b.part('mag', 0, -0.015, -0.155);
  b.ch(0.046, 0.09, 0.074, 0, -0.05, -0.158, pl, 0.12);
  b.ch(0.046, 0.08, 0.074, 0, -0.125, -0.178, pl, 0.3);
  b.box(0.05, 0.016, 0.08, 0, -0.168, -0.194, ac, 0.3); // base plate
  for (let i = 0; i < 3; i++) b.box(0.048, 0.004, 0.06, 0, -0.04 - i * 0.03, -0.158 - i * 0.006, gm, 0.15); // ribs
  b.end();
  grip(b, pl);
  trigger(b, gm);
  // Buffer tube + adjustable stock.
  b.cylZ(0.017, 0.12, 0, 0.08, 0.09, pl, 8);
  b.ch(0.05, 0.08, 0.15, 0, 0.065, 0.2, gm);
  b.ch(0.04, 0.03, 0.11, 0, 0.115, 0.2, md); // cheek riser
  b.ch(0.056, 0.115, 0.026, 0, 0.045, 0.285, mat('rubber')); // butt pad
  b.box(0.008, 0.024, 0.008, 0.028, 0.1, 0.25, st); // sling loop
  const aim = holoSight(b, 0.1345, 0.0, 0.075, 0.065, pl, ac);
  return b.finish('rifle', [0, 0.066, -0.7], [0, -0.025, -0.37], aim);
}

function smg(b: Builder): THREE.Group {
  const gm = mat('gunmetal'), pl = mat('polymer'), st = mat('steel'), ac = mat('#7ed957');
  b.ch(0.066, 0.11, 0.32, 0, 0.06, -0.08, gm); // receiver (top at 0.115)
  b.box(0.07, 0.024, 0.2, 0, 0.085, -0.08, ac); // accent stripe
  b.box(0.03, 0.004, 0.24, 0, 0.117, -0.1, pl); // top flat
  b.box(0.004, 0.02, 0.05, 0.034, 0.05, -0.03, pl); // ejection port
  // Side charging handle (slides back on each shot).
  b.part('bolt', -0.04, 0.075, -0.14);
  b.box(0.006, 0.012, 0.08, -0.034, 0.075, -0.14, pl); // slot
  b.cylX(0.008, 0.02, -0.045, 0.075, -0.175, st);
  b.end();
  // Vented shroud + barrel.
  b.cylZ(0.026, 0.1, 0, 0.065, -0.29, pl, 10);
  for (let i = 0; i < 3; i++) b.box(0.054, 0.008, 0.012, 0, 0.065, -0.255 - i * 0.03, gm);
  b.cylZ(0.012, 0.07, 0, 0.065, -0.375, pl, 8);
  b.cylZ(0.015, 0.025, 0, 0.065, -0.405, gm, 8); // thread protector
  // Long magazine.
  b.ch(0.05, 0.035, 0.066, 0, -0.01, -0.13, gm); // well
  b.part('mag', 0, -0.03, -0.13);
  b.ch(0.044, 0.23, 0.058, 0, -0.125, -0.13, pl, 0.08);
  b.box(0.048, 0.022, 0.062, 0, -0.245, -0.14, ac, 0.08); // base
  b.box(0.046, 0.004, 0.04, 0, -0.08, -0.126, gm, 0.08); // witness rib
  b.end();
  grip(b, pl, 0.045, 0.11, 0.055, -0.25);
  trigger(b, gm, -0.05);
  b.ch(0.036, 0.09, 0.042, 0, -0.03, -0.235, pl, -0.1); // vertical foregrip
  // Folding stock bars + plate.
  b.cylZ(0.008, 0.17, 0, 0.09, 0.17, gm, 6);
  b.cylZ(0.008, 0.17, 0, 0.03, 0.17, gm, 6);
  b.ch(0.045, 0.1, 0.022, 0, 0.06, 0.26, mat('rubber'));
  b.box(0.05, 0.03, 0.02, 0, 0.06, 0.08, gm); // hinge
  const aim = holoSight(b, 0.115, -0.05, 0.066, 0.056, pl, ac);
  return b.finish('smg', [0, 0.065, -0.42], [0, -0.05, -0.235], aim);
}

function sniper(b: Builder): THREE.Group {
  const gm = mat('gunmetal'), pl = mat('polymer'), md = mat('mid'), st = mat('steel'), ac = mat('#2ec4b6');
  const lens = mat('#7ff6ff', 0.9);
  b.ch(0.07, 0.1, 0.4, 0, 0.06, -0.1, gm); // receiver / chassis
  b.box(0.072, 0.006, 0.3, 0, 0.11, -0.12, pl); // top seam
  // Fluted barrel + brake.
  b.cylZ(0.016, 0.45, 0, 0.065, -0.525, pl, 8);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    b.box(0.004, 0.004, 0.36, Math.cos(a) * 0.016, 0.065 + Math.sin(a) * 0.016, -0.53, gm);
  }
  b.ch(0.046, 0.046, 0.07, 0, 0.065, -0.78, pl);
  for (const s of [-1, 1]) b.box(0.004, 0.026, 0.012, s * 0.023, 0.065, -0.775, gm); // ports
  // Forestock + folded bipod.
  b.ch(0.072, 0.07, 0.3, 0, 0.03, -0.42, md);
  b.box(0.076, 0.016, 0.24, 0, 0.04, -0.42, ac);
  for (const s of [-1, 1]) b.box(0.008, 0.008, 0.2, s * 0.018, -0.012, -0.47, gm);
  b.box(0.05, 0.018, 0.02, 0, -0.008, -0.57, gm);
  // Scope + rings + turrets.
  b.cylZ(0.03, 0.3, 0, 0.17, -0.1, pl, 10);
  b.cylZ(0.044, 0.07, 0, 0.17, -0.28, pl, 10, 0.03); // objective bell
  b.cylZ(0.037, 0.05, 0, 0.17, 0.07, pl, 10); // eyepiece
  b.cylZ(0.036, 0.006, 0, 0.17, -0.318, lens, 10); // lens
  b.cylY(0.012, 0.03, 0, 0.21, -0.1, ac, 8); // elevation turret
  b.cylX(0.011, 0.026, 0.04, 0.17, -0.1, ac, 8); // windage turret
  b.ch(0.028, 0.05, 0.03, 0, 0.128, -0.02, gm); // mounts
  b.ch(0.028, 0.05, 0.03, 0, 0.128, -0.18, gm);
  b.cylZ(0.033, 0.012, 0, 0.17, -0.02, gm, 10); // rings
  b.cylZ(0.033, 0.012, 0, 0.17, -0.18, gm, 10);
  // Bolt: body along the bore + handle on the right; lifts (rotates about Z) then pulls back.
  b.part('bolt', 0, 0.085, 0.03);
  b.cylZ(0.012, 0.09, 0.018, 0.09, 0.02, st, 8);
  b.box(0.05, 0.008, 0.01, 0.045, 0.085, 0.045, st);
  b.cylX(0.011, 0.016, 0.072, 0.085, 0.045, pl, 8); // knob
  b.end();
  // Detachable box magazine.
  b.ch(0.056, 0.02, 0.09, 0, 0.0, -0.13, gm);
  b.part('mag', 0, -0.02, -0.13);
  b.ch(0.05, 0.08, 0.08, 0, -0.04, -0.13, pl);
  b.box(0.052, 0.012, 0.084, 0, -0.082, -0.13, ac);
  b.end();
  grip(b, pl);
  trigger(b, gm);
  // Adjustable stock.
  b.ch(0.06, 0.11, 0.22, 0, 0.03, 0.21, gm);
  b.ch(0.05, 0.04, 0.16, 0, 0.1, 0.22, ac); // cheek rest
  for (const s of [-1, 1]) b.cylZ(0.005, 0.05, s * 0.018, 0.075, 0.18, st, 6); // cheek posts
  b.ch(0.066, 0.14, 0.03, 0, 0.02, 0.335, mat('rubber')); // butt
  b.box(0.02, 0.05, 0.03, 0, -0.06, 0.3, gm); // monopod stub
  return b.finish('sniper', [0, 0.065, -0.815], [0, -0.03, -0.4]);
}

function shotgun(b: Builder): THREE.Group {
  const gm = mat('gunmetal'), pl = mat('polymer'), wd = mat('wood'), br = mat('brass'), ac = mat('#e0483a');
  b.ch(0.08, 0.12, 0.3, 0, 0.065, -0.07, gm); // receiver
  b.box(0.004, 0.03, 0.08, 0.041, 0.085, -0.06, pl); // ejection port
  b.box(0.04, 0.004, 0.08, 0, 0.0055, -0.1, pl); // loading port
  b.cylZ(0.025, 0.5, 0, 0.1, -0.47, pl, 10); // barrel
  // Ventilated heat shield on top of the barrel.
  b.box(0.034, 0.008, 0.3, 0, 0.13, -0.42, gm);
  for (let i = 0; i < 5; i++) b.box(0.036, 0.009, 0.02, 0, 0.13, -0.3 - i * 0.055, pl);
  b.cylZ(0.021, 0.42, 0, 0.042, -0.43, gm, 8); // tube mag
  b.cylZ(0.024, 0.03, 0, 0.042, -0.65, pl, 8); // mag cap
  b.box(0.016, 0.016, 0.016, 0, 0.142, -0.7, ac); // bead sight
  // Pump fore-end (racks back after each shot).
  b.part('pump', 0, 0.04, -0.42);
  b.ch(0.09, 0.075, 0.17, 0, 0.04, -0.42, ac);
  for (let i = 0; i < 5; i++) b.box(0.094, 0.006, 0.012, 0, 0.04 - 0.03 + i * 0.015, -0.42, pl);
  b.end();
  // A shell in the loading hand (shown during reload only).
  b.part('shell', 0, -0.01, -0.1);
  b.cylZ(0.011, 0.05, 0, -0.01, -0.1, ac, 8);
  b.cylZ(0.0115, 0.014, 0, -0.01, -0.068, br, 8);
  b.end();
  grip(b, wd, 0.05, 0.11, 0.062, -0.35);
  trigger(b, gm, -0.045);
  b.ch(0.066, 0.1, 0.26, 0, 0.035, 0.2, wd); // stock
  b.ch(0.07, 0.12, 0.03, 0, 0.03, 0.345, mat('rubber')); // butt pad
  for (let i = 0; i < 4; i++) {
    b.box(0.006, 0.05, 0.022, 0.044, 0.065, -0.005 - i * 0.026, pl); // side saddle
    b.cylY(0.0105, 0.036, 0.05, 0.065, -0.005 - i * 0.026, ac, 6);
    b.cylY(0.011, 0.01, 0.05, 0.044, -0.005 - i * 0.026, br, 6);
  }
  return b.finish('shotgun', [0, 0.1, -0.72], [0, -0.01, -0.42], [0, 0.15, -0.7]);
}

function pistol(b: Builder): THREE.Group {
  const gm = mat('gunmetal'), pl = mat('polymer'), st = mat('steel'), ac = mat('#f2c230');
  // Slide (blows back on each shot) with serrations and sights.
  b.part('slide', 0, 0.058, -0.07);
  b.ch(0.04, 0.046, 0.2, 0, 0.058, -0.07, gm);
  b.box(0.042, 0.012, 0.12, 0, 0.07, -0.06, ac); // slide stripe
  for (let i = 0; i < 5; i++) b.box(0.042, 0.03, 0.004, 0, 0.056, 0.015 - i * 0.008, pl); // rear serrations
  b.box(0.004, 0.016, 0.045, 0.02, 0.064, -0.05, pl); // ejection port
  b.box(0.012, 0.014, 0.012, 0, 0.088, -0.16, pl); // front sight
  // Rear notch: two posts with a gap the front sight shows through.
  b.box(0.011, 0.014, 0.012, -0.0095, 0.088, 0.02, pl);
  b.box(0.011, 0.014, 0.012, 0.0095, 0.088, 0.02, pl);
  b.end();
  b.ch(0.036, 0.034, 0.16, 0, 0.022, -0.065, pl); // frame
  b.box(0.03, 0.008, 0.04, 0, 0.003, -0.12, pl); // accessory rail
  b.cylZ(0.01, 0.02, 0, 0.058, -0.18, st, 8); // barrel tip
  grip(b, pl, 0.036, 0.11, 0.05, -0.2);
  b.box(0.008, 0.012, 0.012, -0.02, 0.03, -0.01, st); // slide release
  trigger(b, pl, -0.045, 0.012);
  // Magazine inside the grip; only the base plate shows until it drops.
  b.part('mag', 0, -0.03, 0.012);
  b.ch(0.028, 0.1, 0.04, 0, -0.03, 0.012, gm, -0.2);
  b.ch(0.04, 0.014, 0.056, 0, -0.077, 0.022, ac, -0.2); // base plate
  b.end();
  return b.finish('pistol', [0, 0.058, -0.19], [-0.035, -0.045, 0.01], [0, 0.095, -0.16]);
}

function knife(b: Builder): THREE.Group {
  const pl = mat('polymer'), ac = mat('#a66bff'), st = mat('steel');
  b.ch(0.03, 0.036, 0.11, 0, 0, 0, pl); // handle
  for (let i = 0; i < 4; i++) b.box(0.033, 0.039, 0.008, 0, 0, 0.035 - i * 0.022, ac); // grip rings
  b.ch(0.07, 0.022, 0.02, 0, 0.002, -0.065, ac); // guard
  b.ch(0.036, 0.04, 0.02, 0, 0, 0.065, ac); // pommel
  b.mesh(bladeGeo(), st, 0, 0, -0.075); // blade
  b.box(0.006, 0.006, 0.11, 0, 0.006, -0.135, pl); // fuller
  return b.finish('knife', [0, 0.006, -0.29], null);
}

function spike(b: Builder): THREE.Group {
  const gm = mat('gunmetal'), dk = mat('polymer'), glow = mat('#ff2e63', 1.4);
  const cx = 0, cz = -0.13;
  b.ch(0.035, 0.1, 0.045, 0, 0, 0, dk); // handle
  b.box(0.035, 0.03, 0.06, 0, 0.035, -0.04, dk); // handle bridge
  b.ch(0.17, 0.045, 0.17, cx, -0.05, cz, dk); // base plate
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
  const g = BUILDERS[kind](new Builder(opts?.viewmodel === true));
  // The loading shell only exists for the first-person reload; hidden at rest, absent in third person.
  const shell = g.getObjectByName('shell');
  if (shell) {
    if (opts?.viewmodel === true) shell.visible = false;
    else shell.removeFromParent();
  }
  return g;
}

/** Dispose every cached weapon geometry and material (call on full teardown). */
export function disposeWeaponModelCache(): void {
  for (const g of geoCache.values()) g.dispose();
  for (const m of matCache.values()) m.dispose();
  geoCache.clear();
  matCache.clear();
}
