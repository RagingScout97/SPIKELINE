/**
 * Procedural weapon models (chamfered low-poly parts, Phong-shaded metal and
 * polymer, small emissive accents), paintable with weapon skins.
 *
 * Conventions:
 * - Origin = the grip hand (centre of the pistol grip / handle).
 * - Barrel points along -Z, +Y is up. Units are metres.
 * - Every model has a child Object3D named 'muzzle' at the barrel tip
 *   (blade tip for the knife, top of the device for the spike).
 * - `group.userData.foregrip` is a THREE.Vector3 (model-local) where a
 *   support hand should go, or null for one-handed weapons.
 * - Moving parts are child Groups the first-person view animates:
 *   'mag' (magazine / revolver speed loader), 'bolt' (bolt / charging handle),
 *   'slide' (pistol), 'pump' (shotgun fore-end), 'shell' (shotgun shell),
 *   'cyl' (revolver cylinder on its crane). Each part's rest position is its
 *   `position` at build time (also kept in `userData.rest`). Parts flagged
 *   `userData.reloadOnly` (shell, speed loader) are hidden at rest in first
 *   person and removed in third person. The third-person model merges
 *   everything away (CharacterModel).
 * - Viewmodels merge their static meshes (and each part's meshes) into one
 *   mesh per material, so a gun costs ≈7 + parts draw calls.
 *
 * Materials have roles (body, mid, frame, steel, accent, glow, rubber, wood,
 * brass, lens); a weapon skin (src/data/weaponSkins.ts) repaints body / mid /
 * frame / accent / glow and draws its pattern on body and mid in the shader
 * (model-space triplanar, no UVs needed).
 *
 * Geometries and materials are cached at module level and shared by every
 * model built, so spawning many weapons costs no extra GPU buffers.
 * Call disposeWeaponModelCache() on teardown.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { WeaponModelKind } from '../entities/ModelTypes';
import { skinById, WEAPON_SKINS, type WeaponSkinDef } from '../data/weaponSkins';

/** Options for buildWeaponModel. */
export interface WeaponModelOptions {
  /** First-person viewmodel: disables cast/receive shadows and merges meshes per material. */
  viewmodel?: boolean;
  /** Weapon skin id (src/data/weaponSkins.ts); unknown / absent = factory finish. */
  skin?: string;
}

/** Names of the animated parts a model may carry. */
export type WeaponPartName = 'mag' | 'bolt' | 'slide' | 'pump' | 'shell' | 'cyl';

/** Revolver cylinder geometry the viewmodel needs (model space). */
export interface RevolverCylinderInfo {
  /** Cylinder axis centre (unswung). */
  centre: THREE.Vector3;
  /** Rear face z. */
  rearZ: number;
}

// ---------------------------------------------------------------------------
// Shared caches
// ---------------------------------------------------------------------------

const geoCache = new Map<string, THREE.BufferGeometry>();
const matCache = new Map<string, THREE.MeshPhongMaterial>();

function cachedGeo(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geoCache.get(key);
  if (!g) { g = make(); geoCache.set(key, g); }
  return g;
}

function boxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
  return cachedGeo(`b:${w}:${h}:${d}`, () => new THREE.BoxGeometry(w, h, d));
}

/**
 * Box with every edge chamfered by `c` (an extruded, bevelled rectangle):
 * catches highlights along its edges so parts read as machined, not as cubes.
 */
function chamferGeo(w: number, h: number, d: number, c: number): THREE.BufferGeometry {
  return cachedGeo(`ch:${w}:${h}:${d}:${c}`, () => {
    const iw = Math.max(1e-4, w / 2 - c), ih = Math.max(1e-4, h / 2 - c);
    const s = new THREE.Shape();
    s.moveTo(-iw, -ih); s.lineTo(iw, -ih); s.lineTo(iw, ih); s.lineTo(-iw, ih); s.closePath();
    const depth = Math.max(1e-4, d - 2 * c);
    const eg = new THREE.ExtrudeGeometry(s, {
      depth, bevelEnabled: true, bevelThickness: c, bevelSize: c, bevelOffset: 0, bevelSegments: 1, curveSegments: 1,
    });
    eg.translate(0, 0, -depth / 2);
    eg.deleteAttribute('uv');
    return eg;
  });
}

/**
 * Wedge: a box whose top face is sloped (front lower than back by `drop`),
 * chamfer-free. Used for angled receiver noses and stock heels.
 */
function wedgeGeo(w: number, h: number, d: number, drop: number): THREE.BufferGeometry {
  return cachedGeo(`w:${w}:${h}:${d}:${drop}`, () => {
    const g = new THREE.BoxGeometry(w, h, d);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0 && p.getZ(i) < 0) p.setY(i, p.getY(i) - drop);
    g.computeVertexNormals();
    return g;
  });
}

/** Cylinder; axis 'z' bakes a rotation so the length runs along Z. */
function cylGeo(rTop: number, rBot: number, len: number, seg: number, axis: 'y' | 'z'): THREE.BufferGeometry {
  return cachedGeo(`c:${rTop}:${rBot}:${len}:${seg}:${axis}`, () => {
    const g = new THREE.CylinderGeometry(rTop, rBot, len, seg);
    if (axis === 'z') g.rotateX(Math.PI / 2);
    return g;
  });
}

/** Open tube along Z with wall thickness (optic bodies you can look through). */
function tubeGeo(rOut: number, rIn: number, len: number, seg: number): THREE.BufferGeometry {
  return cachedGeo(`t:${rOut}:${rIn}:${len}:${seg}`, () => {
    const s = new THREE.Shape();
    s.absarc(0, 0, rOut, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, rIn, 0, Math.PI * 2, true);
    s.holes.push(hole);
    const eg = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false, curveSegments: Math.max(3, Math.round(seg / 2)) });
    eg.translate(0, 0, -len / 2);
    eg.deleteAttribute('uv');
    return eg;
  });
}

/** Flat knife blade: tanto-style profile in the YZ plane, pointing -Z, thin in X, bevelled edge. */
function bladeGeo(): THREE.BufferGeometry {
  return cachedGeo('knife-blade2', () => {
    const s = new THREE.Shape();
    // u = distance forward (along -Z), v = height
    s.moveTo(0, -0.019);
    s.lineTo(0.16, -0.019);
    s.quadraticCurveTo(0.205, -0.014, 0.226, 0.004);
    s.lineTo(0.19, 0.017);
    s.lineTo(0.1, 0.021);
    s.lineTo(0.075, 0.016);
    s.lineTo(0.04, 0.021);
    s.lineTo(0, 0.021);
    s.closePath();
    const depth = 0.004;
    const eg = new THREE.ExtrudeGeometry(s, {
      depth, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.003, bevelSegments: 1, curveSegments: 4,
    });
    eg.rotateY(Math.PI / 2); // shape x -> -z, extrusion z -> +x
    eg.translate(-depth / 2, 0, 0);
    eg.deleteAttribute('uv');
    return eg;
  });
}

/** Ground cutting edge: thin bright strip along the blade's lower edge. */
function edgeGeo(): THREE.BufferGeometry {
  return cachedGeo('knife-edge2', () => {
    const s = new THREE.Shape();
    s.moveTo(0.012, -0.0205);
    s.lineTo(0.16, -0.0205);
    s.quadraticCurveTo(0.206, -0.0155, 0.228, 0.003);
    s.lineTo(0.214, 0.004);
    s.quadraticCurveTo(0.196, -0.008, 0.16, -0.012);
    s.lineTo(0.012, -0.012);
    s.closePath();
    const eg = new THREE.ExtrudeGeometry(s, { depth: 0.0092, bevelEnabled: false, curveSegments: 4 });
    eg.rotateY(Math.PI / 2);
    eg.translate(-0.0046, 0, 0);
    eg.deleteAttribute('uv');
    return eg;
  });
}

// ---------------------------------------------------------------------------
// Materials: roles, skins and the pattern shader
// ---------------------------------------------------------------------------

type Role = 'body' | 'mid' | 'frame' | 'steel' | 'accent' | 'glow' | 'rubber' | 'wood' | 'brass' | 'lens';

/** Draw order for flush faces: higher wins (body panels lowest, trim and glow on top). */
const ROLE_DEPTH_BIAS: Record<Role, number> = { body: 0, wood: 0, mid: 1, frame: 2, steel: 2, rubber: 2, brass: 2, accent: 3, glow: 4, lens: 4 };

const FACTORY = WEAPON_SKINS[0];

/** Base colour, specular, shininess per role for the factory finish. */
const FINISH: Record<Role, readonly [string, string, number]> = {
  body: ['#3c424b', '#9aa6b4', 50],
  mid: ['#5a626d', '#6c7580', 30],
  frame: ['#23262c', '#3c424a', 16],
  steel: ['#c4cbd3', '#ffffff', 90],
  accent: ['#f08a24', '#555555', 30],
  glow: ['#f08a24', '#333333', 10],
  rubber: ['#16171a', '#111111', 4],
  wood: ['#6b4a2f', '#2a1c10', 12],
  brass: ['#c79a3c', '#fff0b0', 70],
  lens: ['#7ff6ff', '#ffffff', 90],
};

const PATTERN_IDS: Record<WeaponSkinDef['pattern'], number> = { solid: 0, carbon: 1, camo: 2, stripes: 3, grid: 4, fade: 5 };

/** GLSL for the skin patterns; `skinPattern` returns (mix amount, glow amount). */
const PATTERN_GLSL = /* glsl */ `
varying vec3 vSkinP;
uniform vec3 uSkinB;
uniform float uSkinScale;
float skinHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec2 skinPattern() {
  vec3 an = abs(normalize(cross(dFdx(vSkinP), dFdy(vSkinP))));
  vec2 uv = an.x > an.y && an.x > an.z ? vSkinP.zy : (an.y > an.z ? vSkinP.zx : vSkinP.xy);
  uv *= uSkinScale;
#if SKIN_PATTERN == 1
  vec2 c = floor(uv), f = fract(uv);
  float t = mod(c.x + c.y, 2.0) > 0.5 ? f.x : f.y;
  return vec2(0.15 + 0.6 * sin(t * 3.14159), 0.0);
#elif SKIN_PATTERN == 2
  float n = skinHash(floor(uv));
  float n2 = skinHash(floor(uv * 0.35) + 7.0);
  return vec2(step(0.52, 0.65 * n2 + 0.35 * n), 0.0);
#elif SKIN_PATTERN == 3
  float w = uv.x + 0.55 * sin(uv.y * 1.7) + 0.3 * sin(uv.x * 0.5 + uv.y * 2.9);
  float s = abs(fract(w * 0.32) - 0.5) * 2.0;
  float broken = step(-0.35, sin(uv.y * 0.8 + uv.x * 0.21));
  return vec2(smoothstep(0.6, 0.68, s) * broken, 0.0);
#elif SKIN_PATTERN == 4
  vec2 g = abs(fract(uv) - 0.5);
  float h = skinHash(floor(uv));
  float line = max(step(0.455, g.x) * step(0.5, h), step(0.455, g.y) * step(h, 0.5));
  float node = step(g.x, 0.09) * step(g.y, 0.09) * step(0.86, h);
  float m = max(line, node);
  return vec2(m, m);
#elif SKIN_PATTERN == 5
  return vec2(smoothstep(0.0, 1.0, -vSkinP.z * uSkinScale), 0.0);
#else
  return vec2(0.0);
#endif
}
`;

/** Lightens (k > 1) or darkens (k < 1) a hex colour. */
function shade(hex: string, k: number): string {
  const c = new THREE.Color(hex);
  c.r = Math.min(1, c.r * k); c.g = Math.min(1, c.g * k); c.b = Math.min(1, c.b * k);
  return `#${c.getHexString()}`;
}

/** Adds the skin pattern to a Phong material (body / mid roles). */
function addPattern(m: THREE.MeshPhongMaterial, skin: WeaponSkinDef, darken: number): void {
  const id = PATTERN_IDS[skin.pattern];
  const uniforms = {
    uSkinB: { value: new THREE.Color(skin.pattern === 'grid' ? skin.patternColor : shade(skin.patternColor, darken)) },
    uSkinScale: { value: skin.patternScale },
  };
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uSkinB = uniforms.uSkinB;
    shader.uniforms.uSkinScale = uniforms.uSkinScale;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSkinP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkinP = transformed;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n#define SKIN_PATTERN ${id}\n${PATTERN_GLSL}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\nvec2 skinP = skinPattern();\ndiffuseColor.rgb = mix(diffuseColor.rgb, uSkinB, skinP.x);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uSkinB * skinP.y * 0.6;');
  };
  m.customProgramCacheKey = () => `weapon-skin-${id}`;
}

/** A role's material for a skin and the weapon's own accent colour. */
function roleMat(role: Role, skin: WeaponSkinDef, accent: string): THREE.MeshPhongMaterial {
  const usesAccent = role === 'accent' || role === 'glow';
  const key = `${role}:${skin.id}${usesAccent ? `:${accent}` : ''}`;
  let m = matCache.get(key);
  if (m) return m;
  const f = FINISH[role];
  let color: string = f[0], spec: string = f[1], shine: number = f[2], glow = 0;
  const custom = skin.id !== FACTORY.id;
  switch (role) {
    case 'body': if (skin.body) color = skin.body; shine = skin.shine; break;
    case 'mid': if (skin.body) color = shade(skin.body, 0.78); shine = Math.max(20, skin.shine * 0.6); break;
    case 'frame': if (skin.frame) color = skin.frame; break;
    case 'accent': color = skin.accent ?? accent; break;
    case 'glow': color = skin.glow ?? accent; glow = 1.3; break;
    case 'wood': if (custom && skin.frame) color = skin.frame; break;
    case 'lens': glow = 0.9; break;
    default: break;
  }
  if (role === 'body' && skin.id === 'gold') spec = '#fff1c0';
  m = new THREE.MeshPhongMaterial({ color, specular: spec, shininess: shine, flatShading: true });
  // Detail parts lie flush on the body: a depth bias per role makes trim win over
  // the panel under it instead of flickering (z-fighting).
  const bias = ROLE_DEPTH_BIAS[role];
  if (bias) { m.polygonOffset = true; m.polygonOffsetFactor = -bias; m.polygonOffsetUnits = -bias * 2; }
  if (glow > 0) { m.emissive.set(color); m.emissiveIntensity = glow; }
  if ((role === 'body' || role === 'mid') && skin.pattern !== 'solid') addPattern(m, skin, role === 'mid' ? 0.85 : 1);
  m.name = `weapon:${key}`;
  m.userData.role = role;
  matCache.set(key, m);
  return m;
}

/** The materials one model uses (created lazily, shared through the cache). */
class Mats {
  constructor(private readonly skin: WeaponSkinDef, private readonly accentColor: string) {}
  private get(r: Role): THREE.MeshPhongMaterial { return roleMat(r, this.skin, this.accentColor); }
  get body(): THREE.MeshPhongMaterial { return this.get('body'); }
  get mid(): THREE.MeshPhongMaterial { return this.get('mid'); }
  get frame(): THREE.MeshPhongMaterial { return this.get('frame'); }
  get steel(): THREE.MeshPhongMaterial { return this.get('steel'); }
  get accent(): THREE.MeshPhongMaterial { return this.get('accent'); }
  get glow(): THREE.MeshPhongMaterial { return this.get('glow'); }
  get rubber(): THREE.MeshPhongMaterial { return this.get('rubber'); }
  get wood(): THREE.MeshPhongMaterial { return this.get('wood'); }
  get brass(): THREE.MeshPhongMaterial { return this.get('brass'); }
  get lens(): THREE.MeshPhongMaterial { return this.get('lens'); }
}

// ---------------------------------------------------------------------------
// Builder helper
// ---------------------------------------------------------------------------

class Builder {
  readonly group = new THREE.Group();
  /** Current parent for new meshes (the group, or an open moving part). */
  private target: THREE.Object3D = this.group;
  private pivot = new THREE.Vector3();
  constructor(private readonly viewmodel: boolean, readonly skin: WeaponSkinDef) {}

  /** Material set for this model with its own accent colour. */
  mats(accent: string): Mats { return new Mats(this.skin, accent); }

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
  part(name: WeaponPartName, x: number, y: number, z: number, reloadOnly = false): void {
    const p = new THREE.Group();
    p.name = name;
    p.position.set(x, y, z);
    p.userData.rest = p.position.clone();
    if (reloadOnly) p.userData.reloadOnly = true;
    this.group.add(p);
    this.target = p;
    this.pivot.set(x, y, z);
  }

  /** Close the open moving part. */
  end(): void {
    this.target = this.group;
    this.pivot.set(0, 0, 0);
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, rx = 0, ry = 0, rz = 0): THREE.Mesh {
    return this.add(boxGeo(w, h, d), m, x, y, z, rx, ry, rz);
  }

  /** Chamfered box (edge size defaults to 18% of the smallest side, max 6 mm). */
  ch(w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, rx = 0, ry = 0, c = -1): THREE.Mesh {
    const e = c >= 0 ? c : Math.min(0.006, Math.min(w, h, d) * 0.18);
    return this.add(chamferGeo(w, h, d, e), m, x, y, z, rx, ry);
  }

  /** Box with a sloped top (front lower by `drop`). */
  wedge(w: number, h: number, d: number, drop: number, x: number, y: number, z: number, m: THREE.Material, rx = 0): THREE.Mesh {
    return this.add(wedgeGeo(w, h, d, drop), m, x, y, z, rx, 0);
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

  /** Open tube along Z (optics). */
  tube(rOut: number, rIn: number, len: number, x: number, y: number, z: number, m: THREE.Material, seg = 12): THREE.Mesh {
    return this.add(tubeGeo(rOut, rIn, len, seg), m, x, y, z, 0, 0);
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
    this.group.userData.skin = this.skin.id;
    this.group.userData.foregrip = foregrip ? new THREE.Vector3(foregrip[0], foregrip[1], foregrip[2]) : null;
    return this.group;
  }
}

// ---------------------------------------------------------------------------
// Shared details
// ---------------------------------------------------------------------------

/**
 * Open "holo" sight: a hollow rectangular frame on a base. Aiming looks
 * straight through the frame, so the world stays visible. Returns the frame
 * centre (aim point).
 */
function holoSight(b: Builder, baseY: number, z: number, w: number, h: number, frame: THREE.Material,
  glow: THREE.Material, body: THREE.Material): [number, number, number] {
  const t = 0.005, d = 0.016, baseH = 0.014;
  b.ch(w * 0.56, baseH, 0.056, 0, baseY + baseH / 2, z + 0.004, body); // mount
  b.box(w * 0.66, 0.006, 0.012, 0, baseY + 0.004, z + 0.016, frame); // clamp bar
  b.cylX(0.004, w * 0.7, 0, baseY + 0.005, z + 0.026, frame, 6); // clamp knob axis
  const y0 = baseY + baseH; // bottom of frame
  const cy = y0 + h / 2;
  b.box(w, t, d, 0, y0 + t / 2, z, frame); // bottom bar
  b.box(w, t, d, 0, y0 + h - t / 2, z, frame); // top bar
  b.box(t, h, d, -w / 2 + t / 2, cy, z, frame); // left
  b.box(t, h, d, w / 2 - t / 2, cy, z, frame); // right
  b.ch(w * 0.76, 0.01, 0.024, 0, y0 + h + 0.004, z + 0.002, body); // hood
  for (const s of [-1, 1]) b.box(0.006, h * 0.6, 0.02, s * (w / 2 + 0.002), cy - h * 0.15, z + 0.004, body); // side wings
  b.box(0.012, 0.012, 0.016, w / 2 + 0.006, cy - 0.012, z + 0.008, glow); // brightness knob
  b.box(0.016, 0.004, 0.006, 0, y0 + 0.004, z + 0.01, glow); // emitter (below the sight line)
  return [0, cy, z];
}

/**
 * Tube optic (reflex / low-power scope) you look straight through: an open
 * tube with an eyepiece ring and an objective bell. Returns the aim point on
 * the tube axis at the eyepiece.
 */
function tubeOptic(b: Builder, axisY: number, zFront: number, zRear: number, r: number, body: THREE.Material,
  frame: THREE.Material, glow: THREE.Material, turrets: boolean): [number, number, number] {
  const len = zRear - zFront, cz = (zRear + zFront) / 2;
  b.tube(r, r - 0.004, len, 0, axisY, cz, body, 12);
  b.tube(r + 0.005, r - 0.003, 0.024, 0, axisY, zFront + 0.012, body, 12); // objective bell
  b.tube(r + 0.003, r - 0.002, 0.02, 0, axisY, zRear - 0.01, frame, 12); // eyepiece ring
  b.tube(r + 0.0035, r + 0.0005, 0.004, 0, axisY, zFront + 0.026, glow, 12); // glow ring
  if (turrets) {
    b.cylY(0.009, 0.016, 0, axisY + r + 0.006, cz, frame, 8); // elevation
    b.cylX(0.009, 0.016, r + 0.006, axisY, cz, frame, 8); // windage
  }
  return [0, axisY, zRear];
}

/** Angled pistol grip at the origin (bottom swept back) with finger grooves and a backstrap. */
function grip(b: Builder, m: THREE.Material, w = 0.045, h = 0.11, d = 0.058, tilt = -0.3, strap: THREE.Material | null = null): void {
  b.ch(w, h, d, 0, -0.012, 0.008, m, tilt);
  for (let i = 0; i < 3; i++) b.box(w + 0.003, 0.006, 0.01, 0, -0.04 + i * 0.025, -0.017 + (0.012 - i * 0.008), m, tilt);
  // Stippled side panels: slightly proud plates.
  b.box(w + 0.004, h * 0.5, d * 0.5, 0, -0.018, 0.012, m, tilt);
  if (strap) b.box(w * 0.7, h * 0.75, 0.006, 0, -0.012, 0.008 + d / 2, strap, tilt);
}

/** Trigger guard loop + trigger under the receiver. */
function trigger(b: Builder, m: THREE.Material, z = -0.055, y = 0.005, blade: THREE.Material = m): void {
  b.box(0.01, 0.008, 0.075, 0, y - 0.03, z, m); // guard bottom
  b.box(0.01, 0.03, 0.008, 0, y - 0.016, z - 0.036, m); // guard front
  b.box(0.006, 0.026, 0.008, 0, y - 0.01, z + 0.006, blade, 0.25); // trigger blade
}

/** Picatinny-style rail teeth along Z from z0 down to z1 at height y. */
function railTeeth(b: Builder, y: number, z0: number, z1: number, w: number, m: THREE.Material): void {
  for (let z = z0; z >= z1; z -= 0.022) b.box(w, 0.006, 0.01, 0, y + 0.003, z, m);
}

/** Slotted side panels (M-LOK style): dark boxes slightly wider than the handguard. */
function slots(b: Builder, w: number, y: number, z0: number, n: number, step: number, m: THREE.Material, len = 0.03, h = 0.012): void {
  for (let i = 0; i < n; i++) b.box(w, h, len, 0, y, z0 - i * step, m);
}

/** Muzzle brake: chamfered block with side ports, ending at zTip. */
function brake(b: Builder, y: number, zTip: number, s: number, len: number, body: THREE.Material, dark: THREE.Material): void {
  b.ch(s, s, len, 0, y, zTip + len / 2, body);
  for (let i = 0; i < 3; i++) b.box(s + 0.002, s * 0.28, len * 0.13, 0, y, zTip + len * (0.25 + i * 0.22), dark);
}

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

function rifle(b: Builder): THREE.Group {
  const M = b.mats('#f08a24');
  const { body, mid, frame, steel, accent, glow, rubber } = M;
  // Lower receiver, flared magwell and a panel seam.
  b.ch(0.062, 0.056, 0.26, 0, 0.032, -0.1, body);
  b.ch(0.06, 0.036, 0.098, 0, -0.002, -0.152, body);
  b.box(0.064, 0.012, 0.016, 0, 0.008, -0.198, body); // magwell lip
  b.box(0.064, 0.003, 0.24, 0, 0.06, -0.1, frame); // upper/lower seam
  // Upper receiver + top rail.
  b.ch(0.066, 0.05, 0.36, 0, 0.087, -0.1, body);
  b.box(0.05, 0.025, 0.3, 0, 0.122, -0.1, frame);
  railTeeth(b, 0.1345, -0.05, -0.24, 0.054, frame);
  b.box(0.004, 0.024, 0.07, 0.034, 0.088, -0.075, frame); // ejection port
  b.box(0.004, 0.006, 0.07, 0.035, 0.101, -0.075, steel); // port cover hinge
  b.cylX(0.008, 0.014, 0.036, 0.078, -0.012, steel, 8); // forward assist
  b.box(0.01, 0.012, 0.016, -0.036, 0.062, -0.02, steel); // bolt catch
  b.cylX(0.009, 0.006, -0.034, 0.045, 0.0, accent, 8); // fire selector
  // Bolt carrier in the ejection port + charging handle.
  b.part('bolt', 0, 0.09, -0.075);
  b.box(0.006, 0.016, 0.055, 0.035, 0.088, -0.075, steel);
  b.ch(0.046, 0.012, 0.024, 0, 0.115, 0.09, frame);
  b.box(0.012, 0.01, 0.014, -0.026, 0.115, 0.098, accent); // latch
  b.end();
  // Free-float handguard: M-LOK slots, top rail, end cap, glow strip.
  b.ch(0.074, 0.08, 0.26, 0, 0.066, -0.42, body);
  b.wedge(0.072, 0.07, 0.05, 0.028, 0, 0.062, -0.575, body); // sloped nose
  b.ch(0.078, 0.046, 0.2, 0, 0.07, -0.41, accent, 0, 0, 0.004); // side armour plates (two-tone)
  b.box(0.08, 0.006, 0.2, 0, 0.094, -0.41, frame); // plate edge
  slots(b, 0.08, 0.066, -0.34, 3, 0.06, frame);
  b.box(0.046, 0.012, 0.24, 0, 0.108, -0.42, frame);
  railTeeth(b, 0.114, -0.31, -0.53, 0.05, frame);
  b.box(0.0715, 0.004, 0.2, 0, 0.044, -0.42, glow);
  b.box(0.03, 0.01, 0.2, 0, 0.03, -0.43, frame); // bottom rail
  // Gas block, folded front sight, barrel, brake.
  b.box(0.024, 0.026, 0.026, 0, 0.074, -0.575, body);
  b.box(0.02, 0.012, 0.03, 0, 0.122, -0.52, body);
  b.cylZ(0.011, 0.1, 0, 0.066, -0.62, frame, 8);
  brake(b, 0.066, -0.7, 0.032, 0.06, body, rubber);
  // Angled foregrip.
  b.ch(0.03, 0.062, 0.038, 0, 0.0, -0.37, frame, 0.18);
  b.box(0.032, 0.008, 0.04, 0, -0.03, -0.364, accent, 0.18);
  // Curved magazine.
  b.part('mag', 0, -0.015, -0.155);
  b.ch(0.046, 0.09, 0.072, 0, -0.05, -0.158, body, 0.12);
  b.ch(0.046, 0.08, 0.072, 0, -0.125, -0.178, body, 0.3);
  b.ch(0.052, 0.016, 0.08, 0, -0.168, -0.194, accent, 0.3); // base plate
  for (let i = 0; i < 3; i++) b.box(0.048, 0.004, 0.058, 0, -0.04 - i * 0.03, -0.158 - i * 0.006, frame, 0.15); // ribs
  b.box(0.047, 0.026, 0.006, 0, -0.06, -0.12, glow, 0.12); // round-count window
  b.end();
  grip(b, frame, 0.045, 0.11, 0.058, -0.3, body);
  trigger(b, body, -0.055, 0.005, steel);
  // Buffer tube + adjustable stock.
  b.cylZ(0.017, 0.12, 0, 0.08, 0.09, frame, 8);
  b.ch(0.056, 0.09, 0.17, 0, 0.06, 0.205, body);
  b.wedge(0.056, 0.05, 0.05, 0.03, 0, 0.098, 0.135, body); // swept top edge
  b.box(0.054, 0.008, 0.12, 0, 0.05, 0.2, accent);
  b.ch(0.04, 0.028, 0.11, 0, 0.114, 0.2, accent); // cheek riser (two-tone)
  b.wedge(0.05, 0.04, 0.06, 0.02, 0, 0.012, 0.25, mid); // heel
  b.ch(0.058, 0.12, 0.026, 0, 0.048, 0.292, rubber); // butt pad
  b.box(0.008, 0.024, 0.008, 0.029, 0.1, 0.25, steel); // QD sling loop
  const aim = holoSight(b, 0.1345, 0.0, 0.075, 0.065, frame, glow, body);
  return b.finish('rifle', [0, 0.066, -0.7], [0, -0.025, -0.37], aim);
}

/** Bullpup burst rifle: magazine behind the grip, long shroud, short tube reflex sight. */
function burst(b: Builder): THREE.Group {
  const M = b.mats('#3db8ff');
  const { body, mid, frame, steel, accent, glow, rubber } = M;
  // Main shell from the butt to the trigger group, sloped nose.
  b.ch(0.07, 0.1, 0.42, 0, 0.055, 0.05, body);
  b.wedge(0.068, 0.07, 0.1, 0.03, 0, 0.07, -0.21, body);
  b.box(0.072, 0.004, 0.38, 0, 0.03, 0.06, frame); // shell seam
  b.box(0.072, 0.012, 0.16, 0, 0.075, 0.12, mid); // side panel
  b.box(0.0725, 0.004, 0.14, 0, 0.09, 0.12, glow); // glow line
  b.box(0.074, 0.03, 0.05, 0, 0.06, 0.04, frame); // ejection port housing
  b.ch(0.06, 0.13, 0.03, 0, 0.04, 0.275, rubber); // butt pad
  b.ch(0.05, 0.03, 0.18, 0, 0.12, 0.12, frame); // cheek rest
  // Top rail along the shell.
  b.box(0.04, 0.014, 0.3, 0, 0.112, -0.04, frame);
  railTeeth(b, 0.119, 0.08, -0.16, 0.044, frame);
  // Forward handguard + barrel shroud.
  b.ch(0.064, 0.064, 0.2, 0, 0.06, -0.34, mid);
  slots(b, 0.066, 0.06, -0.27, 3, 0.05, frame, 0.032, 0.014);
  b.ch(0.066, 0.008, 0.18, 0, 0.022, -0.34, accent);
  b.cylZ(0.012, 0.09, 0, 0.068, -0.48, frame, 8);
  b.cylZ(0.018, 0.05, 0, 0.068, -0.535, body, 8); // flash hider
  for (const s of [-1, 1]) b.box(0.004, 0.026, 0.03, s * 0.018, 0.068, -0.54, rubber);
  // Forward charging handle (top-left) on the bolt part.
  b.part('bolt', -0.034, 0.1, -0.2);
  b.box(0.006, 0.01, 0.11, -0.036, 0.1, -0.16, frame); // slot
  b.ch(0.018, 0.012, 0.018, -0.044, 0.1, -0.2, accent);
  b.end();
  // Pistol grip forward, trigger guard full length, magazine behind the grip.
  grip(b, frame, 0.044, 0.105, 0.055, -0.28, body);
  b.ch(0.012, 0.012, 0.11, 0, -0.028, -0.04, body); // long guard
  b.box(0.012, 0.03, 0.01, 0, -0.012, -0.095, body);
  b.box(0.006, 0.024, 0.008, 0, -0.006, -0.048, steel, 0.25); // trigger
  b.ch(0.056, 0.026, 0.09, 0, 0.004, 0.11, body); // mag well
  b.part('mag', 0, -0.01, 0.11);
  b.ch(0.046, 0.1, 0.07, 0, -0.055, 0.112, frame, 0.18);
  b.ch(0.046, 0.06, 0.07, 0, -0.125, 0.128, frame, 0.32);
  b.ch(0.05, 0.014, 0.078, 0, -0.158, 0.142, accent, 0.32);
  for (let i = 0; i < 3; i++) b.box(0.048, 0.004, 0.056, 0, -0.035 - i * 0.03, 0.112 + i * 0.006, body, 0.18);
  b.end();
  // Vertical grip stub under the handguard.
  b.ch(0.03, 0.05, 0.036, 0, 0.004, -0.33, frame, 0.1);
  const aim = tubeOptic(b, 0.152, -0.09, -0.02, 0.021, body, frame, glow, false);
  b.ch(0.03, 0.02, 0.05, 0, 0.128, -0.055, body); // optic mount
  return b.finish('burst', [0, 0.068, -0.56], [0, -0.02, -0.33], aim);
}

/** Marksman rifle: long free-float handguard, fluted barrel, low-power tube scope. */
function marksman(b: Builder): THREE.Group {
  const M = b.mats('#ffd23f');
  const { body, mid, frame, steel, accent, glow, rubber } = M;
  b.ch(0.064, 0.058, 0.27, 0, 0.032, -0.1, body); // lower
  b.ch(0.06, 0.034, 0.08, 0, -0.002, -0.15, body); // magwell
  b.ch(0.068, 0.054, 0.38, 0, 0.088, -0.1, body); // monolithic upper
  b.box(0.066, 0.003, 0.26, 0, 0.061, -0.1, frame);
  b.box(0.05, 0.02, 0.62, 0, 0.124, -0.26, frame); // full-length rail
  railTeeth(b, 0.134, 0.0, -0.54, 0.054, frame);
  b.box(0.004, 0.022, 0.07, 0.035, 0.09, -0.075, frame); // port
  b.cylX(0.008, 0.014, 0.037, 0.078, -0.015, steel, 8);
  b.part('bolt', 0, 0.09, -0.075);
  b.box(0.006, 0.016, 0.055, 0.036, 0.089, -0.075, steel);
  b.ch(0.05, 0.012, 0.024, 0, 0.112, 0.09, frame);
  b.end();
  // Long octagonal handguard.
  b.ch(0.072, 0.074, 0.36, 0, 0.068, -0.47, mid);
  slots(b, 0.074, 0.07, -0.33, 6, 0.05, frame, 0.026);
  b.box(0.0735, 0.004, 0.3, 0, 0.044, -0.47, glow);
  b.ch(0.076, 0.078, 0.014, 0, 0.068, -0.655, accent);
  // Fluted heavy barrel + suppressor-style comp.
  b.cylZ(0.013, 0.15, 0, 0.068, -0.72, frame, 8);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    b.box(0.004, 0.004, 0.13, Math.cos(a) * 0.013, 0.068 + Math.sin(a) * 0.013, -0.72, body);
  }
  b.cylZ(0.02, 0.09, 0, 0.068, -0.835, body, 10);
  for (let i = 0; i < 3; i++) b.cylZ(0.0205, 0.006, 0, 0.068, -0.81 - i * 0.022, rubber, 10);
  // Folded bipod.
  b.box(0.05, 0.014, 0.024, 0, 0.026, -0.62, body);
  for (const s of [-1, 1]) b.box(0.008, 0.008, 0.2, s * 0.016, 0.02, -0.51, steel);
  // Straight 10-round magazine.
  b.part('mag', 0, -0.015, -0.15);
  b.ch(0.048, 0.1, 0.07, 0, -0.06, -0.152, frame, 0.08);
  b.ch(0.052, 0.014, 0.076, 0, -0.112, -0.156, accent, 0.08);
  b.box(0.05, 0.004, 0.05, 0, -0.04, -0.152, body, 0.08);
  b.end();
  grip(b, frame, 0.045, 0.11, 0.058, -0.32, body);
  trigger(b, body, -0.055, 0.005, steel);
  // Precision stock: adjustable cheek riser, butt hook.
  b.cylZ(0.017, 0.1, 0, 0.08, 0.08, frame, 8);
  b.ch(0.054, 0.09, 0.2, 0, 0.06, 0.22, mid);
  b.ch(0.044, 0.03, 0.15, 0, 0.122, 0.22, frame);
  for (const s of [-1, 1]) b.cylY(0.004, 0.02, s * 0.014, 0.1, 0.2, steel, 6);
  b.box(0.056, 0.008, 0.16, 0, 0.044, 0.22, accent);
  b.ch(0.06, 0.14, 0.026, 0, 0.04, 0.33, rubber);
  b.wedge(0.04, 0.05, 0.06, 0.02, 0, -0.02, 0.29, mid);
  // Low-power scope on a cantilever mount.
  // Short, wide tube so the aimed view is a big window, not a tunnel.
  for (const z of [-0.01, -0.12]) {
    b.ch(0.026, 0.026, 0.022, 0, 0.146, z, body);
    b.tube(0.036, 0.0315, 0.012, 0, 0.18, z, body, 14); // hollow ring: the eye looks through it
  }
  const aim = tubeOptic(b, 0.18, -0.16, 0.02, 0.032, body, frame, glow, true);
  return b.finish('marksman', [0, 0.068, -0.88], [0, -0.02, -0.43], aim);
}

function smg(b: Builder): THREE.Group {
  const M = b.mats('#7ed957');
  const { body, mid, frame, steel, accent, glow, rubber } = M;
  // Two-piece receiver: upper with a sloped nose, lower housing.
  b.ch(0.064, 0.052, 0.3, 0, 0.089, -0.07, body);
  b.wedge(0.062, 0.05, 0.06, 0.022, 0, 0.088, -0.245, body);
  b.ch(0.06, 0.062, 0.25, 0, 0.034, -0.06, mid);
  b.box(0.066, 0.003, 0.26, 0, 0.062, -0.07, frame); // seam
  b.box(0.0655, 0.004, 0.16, 0, 0.074, -0.08, glow); // glow line
  b.box(0.064, 0.02, 0.06, 0, 0.034, -0.15, accent); // accent panel
  b.box(0.03, 0.006, 0.22, 0, 0.118, -0.09, frame); // top flat
  railTeeth(b, 0.118, -0.0, -0.2, 0.034, frame);
  b.box(0.004, 0.02, 0.05, 0.033, 0.09, -0.03, frame); // ejection port
  // Side charging handle (slides back on each shot).
  b.part('bolt', -0.04, 0.09, -0.14);
  b.box(0.006, 0.012, 0.08, -0.033, 0.09, -0.14, frame); // slot
  b.cylX(0.008, 0.02, -0.045, 0.09, -0.175, steel);
  b.end();
  // Vented shroud + barrel + compensator.
  b.ch(0.05, 0.05, 0.12, 0, 0.07, -0.3, mid);
  for (let i = 0; i < 3; i++) b.box(0.052, 0.01, 0.014, 0, 0.074, -0.265 - i * 0.032, rubber);
  b.cylZ(0.011, 0.06, 0, 0.068, -0.385, frame, 8);
  b.ch(0.026, 0.026, 0.035, 0, 0.068, -0.4225, body);
  b.box(0.028, 0.006, 0.006, 0, 0.074, -0.415, rubber);
  // Long magazine.
  b.ch(0.052, 0.035, 0.068, 0, -0.01, -0.13, body); // well
  b.part('mag', 0, -0.03, -0.13);
  b.ch(0.044, 0.23, 0.058, 0, -0.125, -0.13, frame, 0.08);
  b.ch(0.05, 0.022, 0.064, 0, -0.245, -0.14, accent, 0.08); // base
  b.box(0.046, 0.004, 0.04, 0, -0.08, -0.126, body, 0.08); // witness rib
  b.box(0.046, 0.004, 0.04, 0, -0.16, -0.132, body, 0.08);
  b.end();
  grip(b, frame, 0.045, 0.11, 0.055, -0.25, body);
  trigger(b, body, -0.05, 0.005, steel);
  b.ch(0.034, 0.088, 0.04, 0, -0.03, -0.235, frame, -0.1); // vertical foregrip
  b.ch(0.038, 0.012, 0.044, 0, -0.076, -0.23, accent, -0.1);
  // Folding stock: twin bars + plate.
  b.cylZ(0.008, 0.17, 0, 0.09, 0.17, body, 6);
  b.cylZ(0.008, 0.17, 0, 0.03, 0.17, body, 6);
  b.ch(0.046, 0.1, 0.022, 0, 0.06, 0.26, rubber);
  b.ch(0.05, 0.03, 0.02, 0, 0.06, 0.084, body); // hinge
  b.cylY(0.006, 0.034, 0, 0.06, 0.084, steel, 6);
  const aim = holoSight(b, 0.121, -0.05, 0.066, 0.056, frame, glow, body);
  return b.finish('smg', [0, 0.068, -0.44], [0, -0.05, -0.235], aim);
}

function sniper(b: Builder): THREE.Group {
  const M = b.mats('#2ec4b6');
  const { body, mid, frame, steel, accent, lens, rubber } = M;
  // Action: a steel receiver sat in a full painted stock (magnum bolt-action look).
  b.cylZ(0.026, 0.26, 0, 0.085, -0.06, steel, 12); // round receiver
  b.box(0.05, 0.014, 0.3, 0, 0.116, -0.07, frame); // scope rail
  railTeeth(b, 0.123, 0.06, -0.2, 0.05, frame);
  b.box(0.004, 0.022, 0.07, 0.027, 0.09, -0.02, frame); // ejection port
  // Stock body: deep forend + action bed, painted (skins cover most of the gun).
  b.ch(0.076, 0.07, 0.34, 0, 0.045, -0.1, body); // action bed
  b.ch(0.07, 0.07, 0.3, 0, 0.04, -0.42, body); // forend
  b.wedge(0.068, 0.06, 0.05, 0.026, 0, 0.036, -0.595, body); // tapered tip
  b.ch(0.078, 0.04, 0.24, 0, 0.045, -0.4, accent, 0, 0, 0.004); // two-tone side panels
  b.box(0.08, 0.005, 0.24, 0, 0.066, -0.4, frame); // panel edge
  slots(b, 0.08, 0.04, -0.31, 3, 0.07, frame, 0.035, 0.012);
  // Heavy fluted barrel and a big two-chamber muzzle brake.
  b.cylZ(0.019, 0.5, 0, 0.082, -0.53, steel, 10);
  for (let i = 0; i < 6; i++) {
    const ang = (i * Math.PI) / 3;
    b.box(0.004, 0.004, 0.36, Math.cos(ang) * 0.019, 0.082 + Math.sin(ang) * 0.019, -0.56, frame);
  }
  b.ch(0.056, 0.05, 0.1, 0, 0.082, -0.83, body);
  for (let i = 0; i < 2; i++) b.box(0.06, 0.034, 0.016, 0, 0.082, -0.805 - i * 0.04, rubber); // ports
  b.box(0.058, 0.008, 0.1, 0, 0.11, -0.83, accent);
  // Folded bipod under the forend.
  b.ch(0.05, 0.02, 0.03, 0, 0.0, -0.55, frame);
  for (const sx of [-1, 1]) {
    b.cylZ(0.006, 0.22, sx * 0.02, -0.008, -0.43, steel, 6);
    b.box(0.014, 0.014, 0.02, sx * 0.02, -0.008, -0.32, rubber); // feet
  }
  // Scope: long tube, flared objective + sunshade, chunky turrets (kept slim at the eye end).
  b.cylZ(0.027, 0.32, 0, 0.17, -0.09, frame, 14);
  b.cylZ(0.043, 0.07, 0, 0.17, -0.28, body, 14, 0.027); // objective bell
  b.cylZ(0.043, 0.06, 0, 0.17, -0.345, frame, 14); // sunshade
  b.cylZ(0.04, 0.006, 0, 0.17, -0.377, lens, 14); // lens
  b.cylZ(0.033, 0.045, 0, 0.17, 0.065, body, 14); // eyepiece
  b.cylZ(0.035, 0.012, 0, 0.17, 0.04, accent, 14); // magnification ring
  b.cylY(0.014, 0.032, 0, 0.21, -0.09, accent, 10); // elevation turret
  b.cylY(0.015, 0.007, 0, 0.228, -0.09, frame, 10);
  b.cylX(0.013, 0.026, 0.04, 0.17, -0.09, accent, 10); // windage turret
  b.cylX(0.011, 0.02, -0.037, 0.17, -0.09, body, 10); // parallax
  for (const z of [-0.01, -0.17]) {
    b.cylZ(0.031, 0.018, 0, 0.17, z, body, 14); // rings
    b.ch(0.028, 0.045, 0.024, 0, 0.14, z, body);
  }
  // Bolt: body along the bore + long handle with a tactical knob; lifts then pulls back.
  b.part('bolt', 0, 0.085, 0.03);
  b.cylZ(0.013, 0.1, 0.0, 0.09, 0.03, steel, 8);
  b.box(0.055, 0.008, 0.012, 0.045, 0.085, 0.05, steel);
  b.cylX(0.016, 0.024, 0.078, 0.085, 0.05, rubber, 10); // knob
  b.end();
  // Detachable box magazine.
  b.ch(0.06, 0.02, 0.094, 0, 0.0, -0.13, frame);
  b.part('mag', 0, -0.02, -0.13);
  b.ch(0.05, 0.08, 0.08, 0, -0.04, -0.13, body);
  b.box(0.052, 0.012, 0.084, 0, -0.082, -0.13, accent);
  b.box(0.051, 0.004, 0.06, 0, -0.03, -0.13, frame);
  b.end();
  trigger(b, frame, -0.055, 0.005, steel);
  // Thumbhole stock: grip upright, top comb, lower bar and a tall butt.
  b.ch(0.05, 0.13, 0.05, 0, -0.025, 0.06, body, -0.25); // grip (front of the thumbhole)
  b.ch(0.058, 0.05, 0.28, 0, 0.085, 0.2, body); // comb
  b.ch(0.06, 0.03, 0.18, 0, 0.122, 0.22, accent); // adjustable cheek piece
  for (const sx of [-1, 1]) b.cylY(0.005, 0.03, sx * 0.018, 0.1, 0.17, steel, 6);
  b.ch(0.05, 0.035, 0.22, 0, -0.07, 0.22, body, 0.08); // lower bar
  b.ch(0.062, 0.2, 0.05, 0, 0.015, 0.33, body); // butt
  b.ch(0.066, 0.2, 0.024, 0, 0.015, 0.365, rubber); // recoil pad
  b.box(0.064, 0.008, 0.16, 0, 0.06, 0.24, frame); // stock line
  b.box(0.022, 0.05, 0.03, 0, -0.1, 0.31, mid); // monopod
  return b.finish('sniper', [0, 0.082, -0.885], [0, -0.03, -0.4]);
}

function shotgun(b: Builder): THREE.Group {
  const M = b.mats('#e0483a');
  const { body, frame, wood, brass, accent, glow, rubber } = M;
  b.ch(0.08, 0.12, 0.3, 0, 0.065, -0.07, body); // receiver
  b.box(0.082, 0.004, 0.26, 0, 0.04, -0.07, frame); // seam
  b.box(0.0825, 0.004, 0.18, 0, 0.1, -0.08, glow); // glow line
  b.box(0.004, 0.03, 0.08, 0.041, 0.085, -0.06, frame); // ejection port
  b.box(0.04, 0.004, 0.08, 0, 0.0055, -0.1, frame); // loading port
  b.cylZ(0.025, 0.5, 0, 0.1, -0.47, frame, 10); // barrel
  // Ventilated rib on top of the barrel.
  b.box(0.034, 0.008, 0.3, 0, 0.13, -0.42, body);
  for (let i = 0; i < 5; i++) b.box(0.036, 0.009, 0.02, 0, 0.13, -0.3 - i * 0.055, frame);
  b.cylZ(0.021, 0.42, 0, 0.042, -0.43, body, 8); // tube mag
  b.cylZ(0.024, 0.03, 0, 0.042, -0.65, frame, 8); // mag cap
  b.box(0.03, 0.05, 0.02, 0, 0.07, -0.64, body); // barrel clamp
  b.cylZ(0.028, 0.02, 0, 0.1, -0.71, body, 10); // choke
  b.box(0.016, 0.016, 0.016, 0, 0.142, -0.7, glow); // bead sight
  // Pump fore-end (racks back after each shot).
  b.part('pump', 0, 0.04, -0.42);
  b.ch(0.09, 0.075, 0.17, 0, 0.04, -0.42, accent);
  for (let i = 0; i < 5; i++) b.box(0.094, 0.006, 0.012, 0, 0.04 - 0.03 + i * 0.015, -0.42, frame);
  b.end();
  // A shell in the loading hand (shown during reload only).
  b.part('shell', 0, -0.01, -0.1, true);
  b.cylZ(0.011, 0.05, 0, -0.01, -0.1, accent, 8);
  b.cylZ(0.0115, 0.014, 0, -0.01, -0.068, brass, 8);
  b.end();
  grip(b, wood, 0.05, 0.11, 0.062, -0.35);
  trigger(b, body, -0.045);
  b.ch(0.066, 0.1, 0.26, 0, 0.035, 0.2, wood); // stock
  b.box(0.068, 0.01, 0.2, 0, 0.06, 0.2, frame); // stock inlay
  b.ch(0.07, 0.12, 0.03, 0, 0.03, 0.345, rubber); // butt pad
  for (let i = 0; i < 4; i++) {
    b.box(0.006, 0.05, 0.022, 0.044, 0.065, -0.005 - i * 0.026, frame); // side saddle
    b.cylY(0.0105, 0.036, 0.05, 0.065, -0.005 - i * 0.026, accent, 6);
    b.cylY(0.011, 0.01, 0.05, 0.044, -0.005 - i * 0.026, brass, 6);
  }
  return b.finish('shotgun', [0, 0.1, -0.72], [0, -0.01, -0.42], [0, 0.15, -0.7]);
}

function pistol(b: Builder): THREE.Group {
  const M = b.mats('#f2c230');
  const { body, frame, steel, accent, glow } = M;
  // Slide (blows back on each shot) with serrations, optic cut and sights.
  b.part('slide', 0, 0.058, -0.07);
  b.ch(0.04, 0.046, 0.2, 0, 0.058, -0.07, body);
  b.box(0.042, 0.01, 0.12, 0, 0.068, -0.06, accent); // slide stripe
  for (let i = 0; i < 5; i++) b.box(0.042, 0.03, 0.004, 0, 0.056, 0.015 - i * 0.008, frame); // rear serrations
  for (let i = 0; i < 3; i++) b.box(0.042, 0.026, 0.004, 0, 0.056, -0.135 - i * 0.008, frame); // front serrations
  b.box(0.004, 0.016, 0.045, 0.02, 0.064, -0.05, frame); // ejection port
  b.box(0.026, 0.004, 0.04, 0, 0.0815, -0.04, frame); // optic cut cover
  b.box(0.012, 0.014, 0.012, 0, 0.088, -0.16, frame); // front sight
  b.box(0.004, 0.004, 0.004, 0, 0.096, -0.155, glow); // tritium dot
  // Rear notch: two posts with a gap the front sight shows through.
  b.box(0.011, 0.014, 0.012, -0.0095, 0.088, 0.02, frame);
  b.box(0.011, 0.014, 0.012, 0.0095, 0.088, 0.02, frame);
  b.end();
  b.ch(0.036, 0.034, 0.16, 0, 0.022, -0.065, frame); // frame
  b.box(0.03, 0.008, 0.04, 0, 0.003, -0.12, frame); // accessory rail
  b.box(0.0365, 0.004, 0.1, 0, 0.035, -0.07, glow); // frame glow line
  b.cylZ(0.01, 0.02, 0, 0.058, -0.18, steel, 8); // barrel tip
  grip(b, frame, 0.036, 0.11, 0.05, -0.2, body);
  b.box(0.008, 0.012, 0.012, -0.02, 0.03, -0.01, steel); // slide release
  trigger(b, frame, -0.045, 0.012, steel);
  // Magazine inside the grip; only the base plate shows until it drops.
  b.part('mag', 0, -0.03, 0.012);
  b.ch(0.028, 0.1, 0.04, 0, -0.03, 0.012, body, -0.2);
  b.ch(0.04, 0.014, 0.056, 0, -0.077, 0.022, accent, -0.2); // base plate
  b.end();
  return b.finish('pistol', [0, 0.058, -0.19], [-0.035, -0.045, 0.01], [0, 0.095, -0.16]);
}

/** Cylinder of the revolver: axis centre, length, crane pivot. */
const REV = { cy: 0.05, cz: -0.025, len: 0.06, r: 0.027, pivot: [-0.008, 0.022] as const };

function revolver(b: Builder): THREE.Group {
  const M = b.mats('#ff7b39');
  const { body, frame, steel, accent, glow, brass, wood } = M;
  const bore = REV.cy + 0.018;
  // Frame: top strap, recoil shield, under-frame.
  b.ch(0.034, 0.016, 0.1, 0, bore + 0.02, -0.03, body); // top strap
  b.ch(0.036, 0.07, 0.022, 0, 0.05, 0.016, body); // recoil shield
  b.ch(0.034, 0.024, 0.11, 0, 0.012, -0.035, body); // lower frame
  b.ch(0.034, 0.05, 0.02, 0, 0.05, -0.068, body); // front of the window
  b.box(0.0345, 0.004, 0.08, 0, 0.032, -0.03, glow); // glow line
  // Barrel with a full underlug and vent rib.
  b.ch(0.03, 0.05, 0.15, 0, bore - 0.012, -0.15, body);
  b.cylZ(0.0105, 0.02, 0, bore, -0.226, steel, 8); // crown
  b.box(0.012, 0.008, 0.15, 0, bore + 0.017, -0.15, frame); // vent rib
  for (let i = 0; i < 4; i++) b.box(0.0125, 0.004, 0.012, 0, bore + 0.021, -0.1 - i * 0.032, body);
  b.box(0.031, 0.008, 0.12, 0, bore - 0.03, -0.15, accent); // underlug stripe
  b.box(0.006, 0.016, 0.014, 0, bore + 0.026, -0.215, accent); // front blade
  b.box(0.008, 0.008, 0.012, -0.009, bore + 0.03, 0.006, frame); // rear notch
  b.box(0.008, 0.008, 0.012, 0.009, bore + 0.03, 0.006, frame);
  // Hammer + ejector rod.
  b.box(0.01, 0.03, 0.016, 0, bore + 0.01, 0.034, steel, -0.5);
  b.cylZ(0.004, 0.05, 0, REV.cy - 0.026, -0.085, steel, 6);
  // Cylinder on its crane: swings out to the left for the reload.
  b.part('cyl', REV.pivot[0], REV.pivot[1], REV.cz);
  b.cylZ(REV.r, REV.len, 0, REV.cy, REV.cz, body, 12);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + Math.PI / 6;
    b.box(0.006, 0.006, REV.len * 0.6, Math.cos(a) * REV.r, REV.cy + Math.sin(a) * REV.r, REV.cz - 0.004, frame, 0, 0, a);
    const ca = (i * Math.PI) / 3 + Math.PI / 2;
    b.cylZ(0.0055, 0.004, Math.cos(ca) * 0.017, REV.cy + Math.sin(ca) * 0.017, REV.cz + REV.len / 2 + 0.001, brass, 6);
  }
  b.box(0.008, 0.024, 0.008, -0.004, REV.cy - 0.016, REV.cz - REV.len / 2 - 0.006, body); // crane arm
  b.end();
  // Speed loader (reload only): six rounds around a knob.
  b.part('mag', 0, REV.cy, REV.cz + REV.len / 2 + 0.03, true);
  for (let i = 0; i < 6; i++) {
    const ca = (i * Math.PI) / 3 + Math.PI / 2;
    b.cylZ(0.005, 0.03, Math.cos(ca) * 0.017, REV.cy + Math.sin(ca) * 0.017, REV.cz + REV.len / 2 + 0.018, brass, 6);
  }
  b.cylZ(0.024, 0.01, 0, REV.cy, REV.cz + REV.len / 2 + 0.036, frame, 10);
  b.cylZ(0.009, 0.02, 0, REV.cy, REV.cz + REV.len / 2 + 0.05, accent, 8);
  b.end();
  // Rounded grip, trigger guard.
  b.ch(0.038, 0.11, 0.05, 0, -0.04, 0.03, wood, -0.35);
  b.box(0.04, 0.05, 0.028, 0, -0.04, 0.03, frame, -0.35); // grip panel
  b.box(0.026, 0.006, 0.01, 0, -0.092, 0.05, steel, -0.35); // butt cap
  trigger(b, body, -0.02, 0.012, steel);
  return b.finish('revolver', [0, bore, -0.236], [-0.032, -0.05, 0.03], [0, bore + 0.034, -0.215]);
}

function knife(b: Builder): THREE.Group {
  const M = b.mats('#a66bff');
  const { body, frame, steel, accent, glow } = M;
  b.ch(0.03, 0.036, 0.11, 0, 0, 0, frame); // handle
  for (let i = 0; i < 4; i++) b.box(0.033, 0.039, 0.008, 0, 0, 0.035 - i * 0.022, accent); // grip rings
  b.box(0.0315, 0.008, 0.08, 0, 0.0, 0.0, glow); // glow inlay
  b.ch(0.07, 0.022, 0.02, 0, 0.002, -0.065, body); // guard
  b.box(0.074, 0.008, 0.012, 0, 0.002, -0.065, accent); // guard trim
  b.ch(0.036, 0.04, 0.02, 0, 0, 0.065, body); // pommel
  b.cylX(0.006, 0.04, 0, 0, 0.075, steel, 6); // lanyard pin
  b.mesh(bladeGeo(), body, 0, 0, -0.075); // blade body
  b.mesh(edgeGeo(), steel, 0, 0, -0.075); // ground edge
  b.box(0.0085, 0.005, 0.1, 0, 0.008, -0.13, frame); // fuller
  return b.finish('knife', [0, 0.006, -0.3], null);
}

function spike(b: Builder): THREE.Group {
  const M = b.mats('#ff2e63');
  const { body, frame, glow } = M;
  const cx = 0, cz = -0.13;
  b.ch(0.035, 0.1, 0.045, 0, 0, 0, frame); // handle
  b.box(0.035, 0.03, 0.06, 0, 0.035, -0.04, frame); // handle bridge
  b.ch(0.17, 0.045, 0.17, cx, -0.05, cz, frame); // base plate
  b.cylY(0.078, 0.2, cx, 0.07, cz, body, 8); // body
  b.cylY(0.084, 0.028, cx, 0.07, cz, frame, 8); // middle band
  b.cylY(0.05, 0.045, cx, 0.19, cz, frame, 8, 0.07); // top cap
  b.cylY(0.03, 0.03, cx, 0.225, cz, glow, 6); // top light
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    b.box(0.022, 0.16, 0.022, cx + Math.cos(a) * 0.075, 0.07, cz + Math.sin(a) * 0.075, glow, 0, -a);
  }
  return b.finish('spike', [cx, 0.245, cz], [0, 0.0, -0.24]);
}

/** Atlas LMG: long heavy receiver, box drum, feed cover, carry handle, bipod. */
function lmg(b: Builder): THREE.Group {
  const M = b.mats('#ff9f1c');
  const { body, mid, frame, steel, accent, glow, rubber } = M;
  b.ch(0.078, 0.07, 0.38, 0, 0.08, -0.06, body); // receiver
  b.ch(0.074, 0.03, 0.3, 0, 0.13, -0.04, mid); // feed cover
  b.box(0.08, 0.004, 0.34, 0, 0.055, -0.06, frame); // seam
  b.box(0.0805, 0.004, 0.2, 0, 0.1, -0.08, glow); // glow line
  for (let i = 0; i < 4; i++) b.box(0.076, 0.006, 0.012, 0, 0.147, 0.06 - i * 0.05, frame); // cover ribs
  railTeeth(b, 0.147, -0.12, -0.19, 0.03, frame);
  // Carry handle on the left of the shroud (clear of the sight line).
  b.box(0.03, 0.012, 0.012, -0.045, 0.1, -0.26, frame);
  b.box(0.03, 0.012, 0.012, -0.045, 0.1, -0.38, frame);
  b.ch(0.016, 0.022, 0.15, -0.062, 0.1, -0.32, rubber);
  // Perforated heavy shroud, barrel and flash hider.
  b.ch(0.07, 0.07, 0.34, 0, 0.08, -0.42, mid);
  slots(b, 0.072, 0.09, -0.29, 6, 0.045, frame, 0.025, 0.014);
  b.cylZ(0.016, 0.16, 0, 0.08, -0.66, steel, 10);
  brake(b, 0.08, -0.77, 0.026, 0.06, body, frame);
  // Bolt handle on the right.
  b.part('bolt', 0.05, 0.085, -0.02);
  b.cylX(0.009, 0.03, 0.055, 0.085, -0.02, steel);
  b.end();
  // Box drum magazine hanging left-under.
  b.ch(0.05, 0.03, 0.08, 0, 0.03, -0.08, frame); // well
  b.part('mag', -0.01, -0.06, -0.08);
  b.ch(0.11, 0.13, 0.12, -0.01, -0.06, -0.08, body);
  b.box(0.112, 0.02, 0.122, -0.01, -0.02, -0.08, accent);
  b.box(0.112, 0.006, 0.08, -0.01, -0.1, -0.08, frame);
  b.cylX(0.012, 0.114, -0.01, -0.06, -0.05, glow, 8); // ammo window
  b.end();
  grip(b, frame, 0.048, 0.12, 0.06, -0.3, rubber);
  trigger(b, body, -0.04, 0.005, steel);
  // Folded bipod under the shroud + angled foregrip.
  b.cylZ(0.006, 0.2, -0.02, 0.035, -0.5, steel, 6);
  b.cylZ(0.006, 0.2, 0.02, 0.035, -0.5, steel, 6);
  b.ch(0.04, 0.02, 0.03, 0, 0.04, -0.4, frame);
  b.ch(0.036, 0.08, 0.05, 0, 0.0, -0.33, rubber, -0.25);
  // Skeleton stock with cheek riser.
  b.ch(0.06, 0.04, 0.24, 0, 0.09, 0.24, body);
  b.ch(0.05, 0.03, 0.2, 0, 0.02, 0.25, frame, 0.15);
  b.ch(0.064, 0.13, 0.03, 0, 0.055, 0.37, rubber);
  b.box(0.062, 0.012, 0.12, 0, 0.116, 0.22, accent);
  const aim = holoSight(b, 0.15, -0.02, 0.07, 0.058, frame, glow, body);
  return b.finish('lmg', [0, 0.08, -0.8], [0, -0.01, -0.33], aim);
}

/** Thresher auto-shotgun: boxy receiver, straight box magazine, top rail, heat-shield barrel. */
function autoshotgun(b: Builder): THREE.Group {
  const M = b.mats('#9b5de5');
  const { body, mid, frame, steel, accent, glow, rubber } = M;
  b.ch(0.08, 0.1, 0.32, 0, 0.07, -0.06, body);
  b.box(0.082, 0.004, 0.28, 0, 0.04, -0.06, frame);
  b.box(0.0825, 0.004, 0.16, 0, 0.1, -0.07, glow);
  b.box(0.04, 0.008, 0.28, 0, 0.124, -0.06, frame);
  railTeeth(b, 0.124, 0.06, -0.18, 0.04, frame);
  b.box(0.004, 0.03, 0.08, 0.041, 0.08, -0.04, frame); // ejection port
  // Barrel with ventilated heat shield and wide muzzle.
  b.cylZ(0.022, 0.36, 0, 0.09, -0.4, steel, 10);
  b.ch(0.056, 0.05, 0.26, 0, 0.1, -0.36, mid);
  for (let i = 0; i < 5; i++) b.box(0.058, 0.012, 0.02, 0, 0.11, -0.26 - i * 0.045, rubber);
  b.ch(0.05, 0.05, 0.05, 0, 0.09, -0.6, body);
  b.box(0.052, 0.008, 0.03, 0, 0.115, -0.6, accent);
  b.part('bolt', 0.045, 0.09, -0.1);
  b.box(0.012, 0.014, 0.03, 0.048, 0.09, -0.1, steel);
  b.end();
  // Straight box magazine.
  b.ch(0.06, 0.03, 0.09, 0, 0.005, -0.12, frame);
  b.part('mag', 0, -0.06, -0.12);
  b.ch(0.056, 0.16, 0.085, 0, -0.07, -0.12, body, 0.05);
  b.ch(0.06, 0.02, 0.09, 0, -0.155, -0.125, accent, 0.05);
  b.box(0.058, 0.004, 0.05, 0, -0.04, -0.12, frame, 0.05);
  b.end();
  grip(b, frame, 0.048, 0.11, 0.06, -0.3, rubber);
  trigger(b, body, -0.03, 0.01, steel);
  b.ch(0.04, 0.075, 0.05, 0, 0.02, -0.33, rubber, -0.15); // foregrip
  // Solid stock.
  b.ch(0.066, 0.09, 0.26, 0, 0.05, 0.22, body);
  b.box(0.068, 0.012, 0.18, 0, 0.08, 0.2, accent);
  b.ch(0.07, 0.11, 0.03, 0, 0.045, 0.36, rubber);
  b.box(0.014, 0.014, 0.014, 0, 0.14, -0.58, glow); // bead
  return b.finish('autoshotgun', [0, 0.09, -0.63], [0, -0.01, -0.33], [0, 0.14, -0.58]);
}

/** Wasp machine pistol: compact automatic with extended mag, stub foregrip and brace. */
function machinepistol(b: Builder): THREE.Group {
  const M = b.mats('#00bbf9');
  const { body, frame, steel, accent, glow, rubber } = M;
  b.part('slide', 0, 0.06, -0.07);
  b.ch(0.044, 0.05, 0.22, 0, 0.06, -0.07, body);
  b.box(0.046, 0.01, 0.14, 0, 0.072, -0.06, accent);
  for (let i = 0; i < 5; i++) b.box(0.046, 0.03, 0.004, 0, 0.058, 0.02 - i * 0.008, frame);
  b.box(0.004, 0.016, 0.05, 0.022, 0.066, -0.05, frame);
  b.box(0.012, 0.014, 0.012, 0, 0.092, -0.17, frame);
  b.box(0.004, 0.004, 0.004, 0, 0.1, -0.165, glow);
  b.box(0.011, 0.014, 0.012, -0.0095, 0.092, 0.025, frame);
  b.box(0.011, 0.014, 0.012, 0.0095, 0.092, 0.025, frame);
  b.end();
  b.ch(0.04, 0.036, 0.19, 0, 0.022, -0.075, frame);
  b.box(0.0405, 0.004, 0.12, 0, 0.036, -0.08, glow);
  // Compensator out front.
  b.ch(0.04, 0.04, 0.05, 0, 0.06, -0.205, frame);
  slots(b, 0.042, 0.075, -0.19, 2, 0.02, steel, 0.008, 0.01);
  b.ch(0.03, 0.05, 0.03, 0, -0.01, -0.14, rubber, -0.1); // stub foregrip
  grip(b, frame, 0.038, 0.11, 0.05, -0.2, body);
  trigger(b, frame, -0.045, 0.012, steel);
  b.part('mag', 0, -0.06, 0.012);
  b.ch(0.03, 0.17, 0.042, 0, -0.07, 0.014, body, -0.2);
  b.ch(0.04, 0.016, 0.054, 0, -0.16, 0.034, accent, -0.2);
  b.end();
  b.cylZ(0.006, 0.1, 0, 0.04, 0.07, steel, 6); // folding brace
  b.ch(0.036, 0.05, 0.014, 0, 0.03, 0.125, rubber);
  return b.finish('machinepistol', [0, 0.06, -0.23], [0, -0.01, -0.14], [0, 0.099, -0.165]);
}

const BUILDERS: Record<WeaponModelKind, (b: Builder) => THREE.Group> = {
  rifle, smg, sniper, shotgun, pistol, knife, spike, burst, marksman, revolver, lmg, autoshotgun, machinepistol,
};

/** Every model kind (for tests and previews). */
export const WEAPON_MODEL_KINDS = Object.keys(BUILDERS) as WeaponModelKind[];

/** Revolver cylinder layout (model space) for the reload animation. */
export function revolverCylinder(): RevolverCylinderInfo {
  return { centre: new THREE.Vector3(0, REV.cy, REV.cz), rearZ: REV.cz + REV.len / 2 };
}

/**
 * Merges the direct mesh children of `container` into one mesh per material
 * (geometry in the container's space). Cached per model kind + container.
 */
function mergeChildren(kind: WeaponModelKind, container: THREE.Object3D, tag: string): void {
  const meshes = container.children.filter((o): o is THREE.Mesh => (o as THREE.Mesh).isMesh);
  if (meshes.length < 2) return;
  const byMat = new Map<THREE.Material, THREE.Mesh[]>();
  for (const m of meshes) {
    const mat = m.material as THREE.Material;
    if (!byMat.has(mat)) byMat.set(mat, []);
    byMat.get(mat)!.push(m);
  }
  for (const [mat, list] of byMat) {
    const role = (mat.userData.role as string | undefined) ?? mat.uuid;
    const geo = cachedGeo(`merged:${kind}:${tag}:${role}`, () => {
      const geos = list.map((m) => {
        m.updateMatrix();
        const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
        for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
        g.applyMatrix4(m.matrix);
        return g;
      });
      const merged = mergeGeometries(geos, false) ?? new THREE.BufferGeometry();
      for (const g of geos) g.dispose();
      merged.computeBoundingSphere();
      return merged;
    });
    for (const m of list) m.removeFromParent();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    container.add(mesh);
  }
}

/**
 * Build a weapon model from cached primitives.
 * @param kind  weapon model kind (category, or a weapon's own model)
 * @param opts  `viewmodel: true` for first-person use; `skin` paints it
 * @returns a new Group (meshes share cached geometry/materials; do not dispose them per model)
 */
export function buildWeaponModel(kind: WeaponModelKind, opts?: WeaponModelOptions): THREE.Group {
  const vm = opts?.viewmodel === true;
  const skin = (opts?.skin ? skinById(opts.skin) : undefined) ?? FACTORY;
  const g = BUILDERS[kind](new Builder(vm, skin));
  // Reload-only parts (shotgun shell, speed loader) are hidden at rest in first person, absent in third person.
  for (const p of [...g.children]) {
    if (!p.userData.reloadOnly) continue;
    if (vm) p.visible = false;
    else p.removeFromParent();
  }
  if (vm) {
    mergeChildren(kind, g, 'root');
    for (const p of g.children) if (p.type === 'Group') mergeChildren(kind, p, p.name);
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
