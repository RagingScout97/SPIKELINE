/**
 * Instanced camera-facing sprite batches for ability VFX (smoke, fire, glows).
 *
 * One InstancedBufferGeometry quad per batch = one draw call however many
 * sprites. Every frame the caller push()es sprites into pre-allocated staging
 * arrays, then flush() copies them into the GPU attributes (sorted back to
 * front for alpha-blended smoke). Nothing is allocated per frame.
 *
 * Shared texture: a 2×2 atlas baked once at startup (no image files):
 *   tile 0, 1  billowy smoke puffs (fBm-eroded soft blobs, two variants)
 *   tile 2     soft glow (hot core + wide halo) for sparks, cores, embers
 *   tile 3     flame tongue (noisy teardrop, base at the bottom)
 * Alpha holds the shape; RGB holds detail luminance used for shading.
 */
import * as THREE from 'three';

export const TILE_SMOKE_A = 0;
export const TILE_SMOKE_B = 1;
export const TILE_GLOW = 2;
export const TILE_FLAME = 3;

// ------------------------------------------------------------------ procedural atlas

function hash2(ix: number, iy: number, seed: number): number {
  let n = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967295;
}

/** Tileable value noise (period px × py cells). */
function vnoise(x: number, y: number, px: number, py: number, seed: number): number {
  const fx = Math.floor(x), fy = Math.floor(y);
  const tx = x - fx, ty = y - fy;
  const ux = tx * tx * (3 - 2 * tx), uy = ty * ty * (3 - 2 * ty);
  const x0 = ((fx % px) + px) % px, x1 = (x0 + 1) % px;
  const y0 = ((fy % py) + py) % py, y1 = (y0 + 1) % py;
  const a = hash2(x0, y0, seed), b = hash2(x1, y0, seed), c = hash2(x0, y1, seed), d = hash2(x1, y1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(u: number, v: number, base: number, octaves: number, seed: number): number {
  let sum = 0, amp = 0.5, norm = 0, p = base;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(u * p, v * p, p, p, seed + o * 31);
    norm += amp; amp *= 0.5; p *= 2;
  }
  return sum / norm;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number): number => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Bakes the 2×2 VFX atlas (RGBA8, `tile` px per tile). */
export function bakeVfxAtlas(tile = 128): THREE.DataTexture {
  const size = tile * 2;
  const data = new Uint8Array(size * size * 4);
  for (let t = 0; t < 4; t++) {
    const ox = (t % 2) * tile, oy = Math.floor(t / 2) * tile;
    for (let y = 0; y < tile; y++) {
      const v = (y + 0.5) / tile, ny = v * 2 - 1;
      for (let x = 0; x < tile; x++) {
        const u = (x + 0.5) / tile, nx = u * 2 - 1;
        const r = Math.sqrt(nx * nx + ny * ny);
        let lum = 1, a = 0;
        if (t <= 1) {
          // Billowy puff: a few overlapping lobes eroded by fBm, soft everywhere.
          const seed = t === 0 ? 113 : 271;
          const n = fbm(u, v, 3, 5, seed);
          const fine = fbm(u, v, 8, 3, seed + 7);
          const shape = (1 - r) * 1.35 + (n - 0.5) * 1.25;
          a = smooth(0.0, 0.5, shape) * smooth(1.0, 0.7, r);
          a = Math.pow(a, 1.15);
          lum = 0.55 + 0.45 * clamp01(n * 0.6 + fine * 0.6);
        } else if (t === 2) {
          const g = clamp01(1 - r);
          a = g * g * 0.6 + Math.pow(g, 6) * 0.4;
          lum = 1;
        } else {
          // Flame tongue: wide round base low in the tile, licking tip at the top.
          const n = fbm(u, v * 0.6, 4, 4, 911);
          const cy = 0.32;
          const dy = v < cy ? (v - cy) * 3.2 : (v - cy) * 1.45;
          const w = 1 + (n - 0.5) * 0.9;
          const d = Math.sqrt((nx * 1.9 * w) ** 2 + dy * dy * 1.1);
          a = smooth(1.0, 0.25, d + (n - 0.5) * 0.35) * smooth(1.0, 0.85, v);
          lum = 0.55 + 0.45 * smooth(0.9, 0.1, d);
        }
        const i = ((oy + y) * size + ox + x) * 4;
        const l = Math.round(clamp01(lum) * 255);
        data[i] = l; data[i + 1] = l; data[i + 2] = l;
        data[i + 3] = Math.round(clamp01(a) * 255);
      }
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** Soft radial glow (RGBA8) for flat ground decals. */
export function bakeRadialTexture(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const nx = ((x + 0.5) / size) * 2 - 1, ny = ((y + 0.5) / size) * 2 - 1;
    const r = Math.sqrt(nx * nx + ny * ny);
    const n = fbm(x / size, y / size, 4, 3, 57);
    const a = smooth(1.0, 0.35, r + (n - 0.5) * 0.3);
    const i = (y * size + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = 255;
    data[i + 3] = Math.round(a * 255);
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// ------------------------------------------------------------------ shaders

const VERT = /* glsl */`
attribute vec3 iPos;
attribute vec4 iParams; // size, rotation, tile, floorY (−1e5 = none)
attribute vec4 iColor;
varying vec2 vUv;
varying vec4 vColor;
varying float vShade;
varying float vFloorK;
varying float vNearK;
#include <fog_pars_vertex>
void main() {
  vec4 mvPosition = viewMatrix * vec4(iPos, 1.0);
  float c = cos(iParams.y), s = sin(iParams.y);
  vec2 p = position.xy;
  vec2 rp = vec2(c * p.x - s * p.y, s * p.x + c * p.y) * iParams.x;
  mvPosition.xy += rp;
  float t = iParams.z;
  vUv = (vec2(mod(t, 2.0), floor(t / 2.0)) + uv) * 0.5;
  vShade = p.y + 0.5;
  vColor = iColor;
  // World height of this corner (camera right/up rows of the view matrix) for the soft floor fade.
  float wy = iPos.y + viewMatrix[1][0] * rp.x + viewMatrix[1][1] * rp.y;
  vFloorK = iParams.w < -1e4 ? 1.0 : (wy - iParams.w);
  vNearK = -mvPosition.z;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */`
uniform sampler2D uMap;
uniform float uFloorSoft;
varying vec2 vUv;
varying vec4 vColor;
varying float vShade;
varying float vFloorK;
varying float vNearK;
#include <fog_pars_fragment>
void main() {
  vec4 tex = texture2D(uMap, vUv);
  float a = tex.a * vColor.a;
  a *= clamp(vFloorK / uFloorSoft, 0.0, 1.0);
  a *= smoothstep(0.08, 0.6, vNearK);
  if (a < 0.003) discard;
#ifdef SMOKE
  // Fake top light: bright crowns, shadowed undersides, texture detail for billows.
  vec3 col = vColor.rgb * mix(0.52, 1.08, vShade) * (0.55 + 0.6 * tex.r);
#else
  vec3 col = vColor.rgb * (0.55 + 0.9 * tex.r);
#endif
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
#ifdef SMOKE
  #include <fog_fragment>
#endif
}`;

// ------------------------------------------------------------------ batch

/** Flags the first `n` instances of `a` for upload. */
function mark(a: THREE.InstancedBufferAttribute, n: number): void {
  a.clearUpdateRanges();
  a.addUpdateRange(0, n * a.itemSize);
  a.needsUpdate = true;
}

/** A pool of camera-facing sprites drawn in one call. */
export class SpriteBatch {
  readonly mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private aPos: THREE.InstancedBufferAttribute;
  private aPar: THREE.InstancedBufferAttribute;
  private aCol: THREE.InstancedBufferAttribute;
  // Staging (unsorted) data.
  private sPos: Float32Array;
  private sPar: Float32Array;
  private sCol: Float32Array;
  private depth: Float32Array;
  private order: number[] = [];
  private byDepth = (a: number, b: number): number => this.depth[b] - this.depth[a];
  count = 0;

  constructor(readonly capacity: number, map: THREE.Texture, readonly smoke: boolean) {
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = quad.index;
    this.geo.setAttribute('position', quad.getAttribute('position'));
    this.geo.setAttribute('uv', quad.getAttribute('uv'));
    const mk = (n: number): THREE.InstancedBufferAttribute => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * n), n);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.aPos = mk(3); this.aPar = mk(4); this.aCol = mk(4);
    this.geo.setAttribute('iPos', this.aPos);
    this.geo.setAttribute('iParams', this.aPar);
    this.geo.setAttribute('iColor', this.aCol);
    this.geo.instanceCount = 0;
    this.sPos = new Float32Array(capacity * 3);
    this.sPar = new Float32Array(capacity * 4);
    this.sCol = new Float32Array(capacity * 4);
    this.depth = new Float32Array(capacity);
    const mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uMap: { value: null }, uFloorSoft: { value: 0.6 } }]),
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, depthTest: true,
      blending: smoke ? THREE.NormalBlending : THREE.AdditiveBlending,
      fog: true,
      defines: smoke ? { SMOKE: '' } : {},
    });
    mat.uniforms.uMap.value = map;
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = smoke ? 6 : 7;
    this.mesh.name = smoke ? 'vfx-smoke' : 'vfx-glow';
  }

  /** Starts a new frame. */
  begin(): void { this.count = 0; }

  /** Adds one sprite (linear RGB colour); ignored when the batch is full. `floorY` = undefined for no floor fade. */
  push(x: number, y: number, z: number, size: number, rot: number, tile: number,
    r: number, g: number, b: number, a: number, floorY = -1e5): void {
    if (this.count >= this.capacity || a <= 0.002 || size <= 0.001) return;
    const i = this.count++;
    this.sPos[i * 3] = x; this.sPos[i * 3 + 1] = y; this.sPos[i * 3 + 2] = z;
    this.sPar[i * 4] = size; this.sPar[i * 4 + 1] = rot; this.sPar[i * 4 + 2] = tile; this.sPar[i * 4 + 3] = floorY;
    this.sCol[i * 4] = r; this.sCol[i * 4 + 1] = g; this.sCol[i * 4 + 2] = b; this.sCol[i * 4 + 3] = a > 1 ? 1 : a;
  }

  /** Uploads this frame's sprites (alpha-blended batches sorted far → near from `camera`). */
  flush(camera: THREE.Camera | null): void {
    const n = this.count;
    const P = this.aPos.array as Float32Array, Q = this.aPar.array as Float32Array, C = this.aCol.array as Float32Array;
    if (this.smoke && camera && n > 1) {
      const e = camera.matrixWorld.elements;
      const cx = e[12], cy = e[13], cz = e[14], fx = -e[8], fy = -e[9], fz = -e[10];
      const order = this.order;
      order.length = n;
      for (let i = 0; i < n; i++) {
        order[i] = i;
        this.depth[i] = (this.sPos[i * 3] - cx) * fx + (this.sPos[i * 3 + 1] - cy) * fy + (this.sPos[i * 3 + 2] - cz) * fz;
      }
      order.sort(this.byDepth);
      for (let k = 0; k < n; k++) {
        const i = order[k];
        P[k * 3] = this.sPos[i * 3]; P[k * 3 + 1] = this.sPos[i * 3 + 1]; P[k * 3 + 2] = this.sPos[i * 3 + 2];
        for (let j = 0; j < 4; j++) { Q[k * 4 + j] = this.sPar[i * 4 + j]; C[k * 4 + j] = this.sCol[i * 4 + j]; }
      }
    } else {
      P.set(this.sPos.subarray(0, n * 3));
      Q.set(this.sPar.subarray(0, n * 4));
      C.set(this.sCol.subarray(0, n * 4));
    }
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n > 0) { mark(this.aPos, n); mark(this.aPar, n); mark(this.aCol, n); }
  }

  dispose(): void {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
