/**
 * Surface materials for map geometry (Stage 6 CP6). Each material is a small
 * procedurally drawn, seamlessly tiling greyscale texture (no image files),
 * sampled in world space (so scaled instanced boxes never stretch it), tinted
 * by the block colour, with bump relief from its brightness, a large-scale
 * variation that hides repetition, and a little fake ambient occlusion at the
 * foot of walls.
 *
 * Textures are built once per page and shared by every map.
 *
 * Usage: `const m = surfaceMaterial('brick'); mesh.material = m;` (instance colours tint it).
 */
import * as THREE from 'three';
import { PHOTO_SURFACES, SURFACE_MACRO, SURFACES, isPhotoMat, type PhotoMat, type ProcMat, type SurfaceMat, type SurfaceSpec } from '../data/surfaces';

type TexMat = ProcMat;

// ---------------------------------------------------------------- texture drawing (pure maths)

/** Deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Periodic value noise on an integer lattice of `period` cells (tiles seamlessly). */
function lattice(period: number, seed: number): (x: number, y: number) => number {
  const r = rng(seed), g = new Float32Array(period * period);
  for (let i = 0; i < g.length; i++) g[i] = r();
  const at = (i: number, j: number) => g[(((j % period) + period) % period) * period + (((i % period) + period) % period)];
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

/** Fractal noise in 0..1 over a texture of size n, starting at `cells` lattice cells across. */
function fbm(n: number, cells: number, octaves: number, seed: number): (x: number, y: number) => number {
  const layers = Array.from({ length: octaves }, (_, o) => ({ f: lattice(cells << o, seed + o * 101), s: (cells << o) / n, w: 1 / (1 << o) }));
  const total = layers.reduce((t, l) => t + l.w, 0);
  return (x, y) => { let v = 0; for (const l of layers) v += l.f(x * l.s, y * l.s) * l.w; return v / total; };
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Brightness (0..1) of each pixel of a material's tile, n×n, row-major.
 * Exported for tests (tiling and contrast checks).
 */
export function surfacePixels(mat: TexMat, n: number): Float32Array {
  const out = new Float32Array(n * n);
  const r = rng(mat.length * 7919 + mat.charCodeAt(0));
  const fine = fbm(n, 16, 4, 11), mid = fbm(n, 4, 3, 23), streak = lattice(n / 4, 37);
  const put = (fn: (x: number, y: number) => number) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) out[y * n + x] = clamp01(fn(x, y)); };
  switch (mat) {
    case 'concrete': {
      // Mottled slab: broad cloudy variation plus fine grit.
      const grit = fbm(n, 64, 2, 13);
      put((x, y) => 0.6 + 0.24 * mid(x, y) + 0.1 * fine(x, y) + 0.06 * grit(x, y));
      break;
    }
    case 'painted': {
      // Roller-painted render: soft cloudy variation, vertical roller streaks, faint panel joints.
      const roll = fbm(n, 2, 3, 51);
      put((x, y) => {
        const joint = (x % (n / 2)) < 2 ? -0.1 : 0;
        return 0.74 + 0.12 * mid(x, y) + 0.08 * roll(x, y) + 0.06 * streak(x / 32, y / 2) + 0.05 * fine(x, y) + joint;
      });
      break;
    }
    case 'metal': {
      const panel = n / 2;
      put((x, y) => {
        const px = x % panel, py = y % panel;
        let v = 0.7 + 0.12 * streak(x / 2, y / 32) + 0.08 * fine(x, y);
        if (px < 2 || py < 2) v = 0.32; // seams
        else if (px < 4 || py < 4) v -= 0.08;
        const rx = Math.min(px, panel - px), ry = Math.min(py, panel - py);
        if (Math.hypot(rx - 9, ry - 9) < 3) v = 0.95; // rivets
        return v;
      });
      break;
    }
    case 'wood': {
      const planks = 4, w = n / planks, tones = Array.from({ length: planks * 2 }, () => r() * 0.14 - 0.07);
      const ends = Array.from({ length: planks }, () => Math.floor(r() * n));
      const grain = fbm(n, 8, 3, 71);
      put((x, y) => {
        const k = Math.floor(x / w), px = x - k * w;
        const half = ((y - ends[k] + n) % n) < n / 2 ? 0 : 1;
        if (px < 2 || ((y - ends[k] + n) % n) < 2) return 0.3; // gaps between planks / one butt joint per plank
        const g = Math.sin((px + grain(x, y) * 28) * 0.55 + k * 3.1) * 0.5 + 0.5;
        return 0.7 + tones[k * 2 + half] + 0.12 * g + 0.06 * fine(x, y);
      });
      break;
    }
    case 'tiles': {
      const t = n / 4, tones = Array.from({ length: 16 }, () => r() * 0.1 - 0.05);
      put((x, y) => {
        const px = x % t, py = y % t;
        if (px < 3 || py < 3) return 0.42 + 0.05 * fine(x, y); // grout
        const edge = Math.min(px - 3, py - 3, t - px, t - py) < 3 ? -0.04 : 0;
        return 0.82 + tones[Math.floor(y / t) * 4 + Math.floor(x / t)] + 0.05 * fine(x, y) + edge;
      });
      break;
    }
    case 'sand': {
      const ripple = fbm(n, 4, 2, 91);
      put((x, y) => 0.76 + 0.06 * Math.sin((y + ripple(x, y) * 40) * (2 * Math.PI / (n / 8))) + 0.14 * fine(x, y) + 0.06 * mid(x, y));
      break;
    }
    case 'brick': {
      const rows = 8, h = n / rows, bw = n / 4, tones = Array.from({ length: rows * 4 }, () => r() * 0.16 - 0.08);
      put((x, y) => {
        const row = Math.floor(y / h), off = row % 2 ? bw / 2 : 0;
        const xx = (x + off) % n, col = Math.floor(xx / bw);
        const px = xx % bw, py = y % h;
        if (px < 3 || py < 3) return 0.4 + 0.06 * fine(x, y); // mortar
        return 0.72 + tones[row * 4 + col] + 0.1 * fine(x, y) + 0.05 * mid(x, y);
      });
      break;
    }
  }
  return out;
}

// ---------------------------------------------------------------- textures + materials

const cache = new Map<TexMat, { tex: THREE.CanvasTexture; mean: number }>();
let anisotropy = 4;

/** Max anisotropic filtering for new textures (call once with the renderer's capability). */
export function setSurfaceAnisotropy(a: number): void { anisotropy = Math.max(1, a); }

function texture(mat: TexMat, spec: SurfaceSpec): { tex: THREE.CanvasTexture; mean: number } {
  const hit = cache.get(mat);
  if (hit) return hit;
  const n = spec.size, px = surfacePixels(mat, n);
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const img = g.createImageData(n, n);
  let sum = 0;
  for (let i = 0; i < px.length; i++) {
    const v = Math.round(px[i] * 255);
    sum += px[i];
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.NoColorSpace; // brightness data, not a colour
  const out = { tex, mean: sum / px.length };
  cache.set(mat, out);
  return out;
}

// ---------------------------------------------------------------- photo textures

/** Texture files, resolved by Vite (hashed in the folder build, inlined in the single file). */
const PHOTO_URLS: Record<PhotoMat, { color: string; normal: string }> = {
  asphalt: { color: new URL('../../assets/textures/asphalt_color.jpg', import.meta.url).href, normal: new URL('../../assets/textures/asphalt_normal.jpg', import.meta.url).href },
  slab: { color: new URL('../../assets/textures/slab_color.jpg', import.meta.url).href, normal: new URL('../../assets/textures/slab_normal.jpg', import.meta.url).href },
  cement: { color: new URL('../../assets/textures/cement_color.jpg', import.meta.url).href, normal: new URL('../../assets/textures/cement_normal.jpg', import.meta.url).href },
  brickwork: { color: new URL('../../assets/textures/brickwork_color.jpg', import.meta.url).href, normal: new URL('../../assets/textures/brickwork_normal.jpg', import.meta.url).href },
  plaster: { color: new URL('../../assets/textures/plaster_color.jpg', import.meta.url).href, normal: new URL('../../assets/textures/plaster_normal.jpg', import.meta.url).href },
  sheet: { color: new URL('../../assets/textures/sheet_color.jpg', import.meta.url).href, normal: new URL('../../assets/textures/sheet_normal.jpg', import.meta.url).href },
  tread: { color: new URL('../../assets/textures/tread_color.jpg', import.meta.url).href, normal: new URL('../../assets/textures/tread_normal.jpg', import.meta.url).href },
  planks: { color: new URL('../../assets/textures/planks_color.jpg', import.meta.url).href, normal: new URL('../../assets/textures/planks_normal.jpg', import.meta.url).href },
  paving: { color: new URL('../../assets/textures/paving_color.jpg', import.meta.url).href, normal: new URL('../../assets/textures/paving_normal.jpg', import.meta.url).href },
  beach: { color: new URL('../../assets/textures/beach_color.jpg', import.meta.url).href, normal: new URL('../../assets/textures/beach_normal.jpg', import.meta.url).href },
};

interface PhotoTex { color: THREE.Texture; normal: THREE.Texture; ready: { value: number } }
const photoCache = new Map<PhotoMat, PhotoTex>();
const loader = typeof document !== 'undefined' ? new THREE.TextureLoader() : null;

/** Colour + normal textures for a photo material (loaded once; `ready` turns 1 when both are in). */
function photoTexture(mat: PhotoMat): PhotoTex {
  const hit = photoCache.get(mat);
  if (hit) return hit;
  const ready = { value: 0 };
  let pending = 2;
  const done = () => { if (--pending === 0) ready.value = 1; };
  const load = (url: string, srgb: boolean) => {
    const t = loader!.load(url, done, undefined, done);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = anisotropy;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return t;
  };
  const out = { color: load(PHOTO_URLS[mat].color, true), normal: load(PHOTO_URLS[mat].normal, false), ready };
  photoCache.set(mat, out);
  return out;
}

/** Shared world-space projection: picks the face's plane and an upright tangent frame. */
const PROJECT_GLSL = `
  vec3 surfN = normalize(vWNormal), an = abs(surfN);
  vec3 axN = an.y > 0.5 ? vec3(0.0, sign(surfN.y), 0.0) : (an.x > an.z ? vec3(sign(surfN.x), 0.0, 0.0) : vec3(0.0, 0.0, sign(surfN.z)));
  // Bitangent: up the wall on vertical faces, toward -Z on floors; tangent completes a right-handed frame.
  vec3 axB = an.y > 0.5 ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 1.0, 0.0);
  vec3 axT = cross(axB, axN);
  vec2 suv = vec2(dot(vWPos, axT), dot(vWPos, axB));`;

function photoMaterial(mat: PhotoMat, opacity: number, color: THREE.ColorRepresentation): THREE.MeshLambertMaterial {
  const spec = PHOTO_SURFACES[mat], tex = photoTexture(mat);
  const m = new THREE.MeshLambertMaterial({ color, transparent: opacity < 1, opacity });
  m.defines = { SURF_TEX: '', SURF_PHOTO: '' };
  m.customProgramCacheKey = () => 'surface-photo';
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uColorTex = { value: tex.color };
    shader.uniforms.uNormalTex = { value: tex.normal };
    shader.uniforms.uReady = tex.ready;
    shader.uniforms.uScale = { value: spec.scale };
    shader.uniforms.uTint = { value: spec.tint };
    shader.uniforms.uNormalStr = { value: spec.normal };
    shader.uniforms.uGain = { value: spec.gain };
    shader.uniforms.uMacro = { value: new THREE.Vector2(1 / SURFACE_MACRO.period, SURFACE_MACRO.strength) };
    shader.vertexShader = worldVaryings(shader.vertexShader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNormal;
        uniform sampler2D uColorTex, uNormalTex;
        uniform float uReady, uScale, uTint, uNormalStr, uGain;
        uniform vec2 uMacro;
        ${NOISE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        ${PROJECT_GLSL}
        vec2 tuv = suv / uScale;
        vec3 photo = mix(vec3(0.6), texture2D(uColorTex, tuv).rgb * uGain, uReady);
        diffuseColor.rgb = mix(vec3(1.0), diffuseColor.rgb, uTint) * photo;
        float mac = surfNoise(suv * uMacro.x) * 0.65 + surfNoise(suv * uMacro.x * 2.7 + 13.1) * 0.35;
        diffuseColor.rgb *= 1.0 + (mac - 0.5) * 2.0 * uMacro.y;
        if (an.y < 0.5) diffuseColor.rgb *= mix(0.72, 1.0, clamp(vWPos.y / 2.0, 0.0, 1.0));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec3 nt = texture2D(uNormalTex, tuv).xyz * 2.0 - 1.0;
        nt.xy *= uNormalStr * uReady;
        vec3 nw = normalize(axT * nt.x + axB * nt.y + surfN * max(nt.z, 0.05));
        normal = normalize((viewMatrix * vec4(nw, 0.0)).xyz);`);
  };
  return m;
}

const NOISE_GLSL = `float surfHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float surfNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
          return mix(mix(surfHash(i), surfHash(i + vec2(1.0, 0.0)), u.x), mix(surfHash(i + vec2(0.0, 1.0)), surfHash(i + vec2(1.0, 1.0)), u.x), u.y);
        }`;

/** Adds world position / normal varyings (instance rotation included) to a vertex shader. */
function worldVaryings(vs: string): string {
  return vs
    .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNormal;')
    .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
      vec4 wp4 = vec4(transformed, 1.0);
      vec3 wn3 = objectNormal;
      #ifdef USE_INSTANCING
        wp4 = instanceMatrix * wp4;
        wn3 = mat3(instanceMatrix) * wn3;
      #endif
      wp4 = modelMatrix * wp4;
      vWPos = wp4.xyz;
      vWNormal = normalize(mat3(modelMatrix) * wn3);`);
}

/**
 * A Lambert material for map surfaces. Colour comes from `color` or instance
 * colours; the texture only modulates brightness (keeps each map's palette).
 * The returned material is new (dispose it); its texture is shared (do not).
 */
export function surfaceMaterial(mat: SurfaceMat, opts: { opacity?: number; color?: THREE.ColorRepresentation } = {}): THREE.MeshLambertMaterial {
  const opacity = opts.opacity ?? 1;
  if (isPhotoMat(mat)) return photoMaterial(mat, opacity, opts.color ?? '#ffffff');
  const m = new THREE.MeshLambertMaterial({ color: opts.color ?? '#ffffff', transparent: opacity < 1, opacity });
  const textured = mat !== 'plain';
  const spec = textured ? SURFACES[mat as ProcMat] : null;
  const tex = textured ? texture(mat as ProcMat, spec!) : null;
  if (textured) m.defines = { SURF_TEX: '' };
  m.customProgramCacheKey = () => (textured ? 'surface-tex' : 'surface-plain');
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTex = { value: tex?.tex ?? null };
    shader.uniforms.uScale = { value: spec?.scale ?? 1 };
    shader.uniforms.uBump = { value: spec?.bump ?? 0 };
    shader.uniforms.uContrast = { value: spec?.contrast ?? 0 };
    shader.uniforms.uMean = { value: tex?.mean ?? 1 };
    shader.uniforms.uMacro = { value: new THREE.Vector2(1 / SURFACE_MACRO.period, SURFACE_MACRO.strength) };
    shader.vertexShader = worldVaryings(shader.vertexShader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNormal;
        uniform sampler2D uTex;
        uniform float uScale, uBump, uContrast, uMean;
        uniform vec2 uMacro;
        float surfHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float surfNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
          return mix(mix(surfHash(i), surfHash(i + vec2(1.0, 0.0)), u.x), mix(surfHash(i + vec2(0.0, 1.0)), surfHash(i + vec2(1.0, 1.0)), u.x), u.y);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 an = abs(vWNormal);
        vec2 suv = an.y > 0.5 ? vWPos.xz : (an.x > 0.5 ? vWPos.zy : vWPos.xy);
        float surfH = 0.0;
        #ifdef SURF_TEX
          float tl = texture2D(uTex, suv / uScale).r;
          surfH = tl;
          diffuseColor.rgb *= mix(1.0, tl / uMean, uContrast);
        #endif
        // Large-scale variation so repeats do not read as a grid.
        float mac = surfNoise(suv * uMacro.x) * 0.65 + surfNoise(suv * uMacro.x * 2.7 + 13.1) * 0.35;
        diffuseColor.rgb *= 1.0 + (mac - 0.5) * 2.0 * uMacro.y;
        // Slight darkening toward the bottom of walls (fake ambient occlusion).
        if (an.y < 0.5) diffuseColor.rgb *= mix(0.78, 1.0, clamp(vWPos.y / 2.5, 0.0, 1.0));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        #ifdef SURF_TEX
          // Bump from the texture brightness (screen-space derivatives, like three's bumpMap).
          vec2 dH = vec2(dFdx(surfH), dFdy(surfH)) * uBump;
          vec3 sX = dFdx(-vViewPosition), sY = dFdy(-vViewPosition);
          vec3 r1 = cross(sY, normal), r2 = cross(normal, sX);
          float det = dot(sX, r1) * faceDirection;
          vec3 grad = sign(det) * (dH.x * r1 + dH.y * r2);
          normal = normalize(abs(det) * normal - grad);
        #endif`);
  };
  return m;
}
