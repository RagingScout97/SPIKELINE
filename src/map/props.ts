/**
 * Draws a map's dressing props (MapDef.props): trees, bins, dumpsters, barrels,
 * pallets, lamps, wall units, pipes, wall trim, fake windows and backdrop
 * buildings. Every prop is a few parts (a shared geometry + a material +
 * a local transform); all parts with the same geometry and material become one
 * InstancedMesh, so hundreds of props cost a handful of draw calls.
 *
 * Collision is not made here: see propColliders.ts.
 */
import * as THREE from 'three';
import type { MapPropDef } from './MapTypes';
import type { SurfaceMat } from '../data/surfaces';
import { surfaceMaterial } from './surfaces';

type GeoKey = 'box' | 'cyl6' | 'cyl12' | 'ico' | 'cone6' | 'cone12';
/** A surface material, or one of the special prop materials. */
type MatKey = SurfaceMat | 'leaf' | 'glow' | 'glass';

interface Part { geo: GeoKey; mat: MatKey; color: string; m: THREE.Matrix4; shadow?: boolean }

const GEOS: Record<GeoKey, () => THREE.BufferGeometry> = {
  box: () => new THREE.BoxGeometry(1, 1, 1),
  cyl6: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
  cyl12: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
  ico: () => new THREE.IcosahedronGeometry(0.5, 1),
  cone6: () => new THREE.ConeGeometry(0.5, 1, 6),
  cone12: () => new THREE.ConeGeometry(0.5, 1, 12),
};

function makeMaterial(k: MatKey): THREE.Material {
  if (k === 'leaf') return new THREE.MeshLambertMaterial({ flatShading: true });
  if (k === 'glow') return new THREE.MeshBasicMaterial({ fog: true });
  if (k === 'glass') return new THREE.MeshLambertMaterial({ emissive: '#0d1520' });
  return surfaceMaterial(k);
}

/** Deterministic 0..1 hash of a position (same props look the same every load). */
function hash(x: number, z: number, salt = 0): number {
  const s = Math.sin(x * 12.9898 + z * 78.233 + salt * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

const tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler();
/** Local box/cylinder transform: centre (x, y, z), size (sx, sy, sz), optional rotation. */
function local(x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 {
  tmpQ.setFromEuler(tmpE.set(rx, ry, rz));
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), tmpQ.clone(), new THREE.Vector3(sx, sy, sz));
}

/** The parts of one prop in its own space (base centre at origin, front toward +Z). */
function propParts(p: MapPropDef): Part[] {
  const c = p.color;
  const [px, , pz] = p.pos;
  const out: Part[] = [];
  const add = (geo: GeoKey, mat: MatKey, color: string, m: THREE.Matrix4, shadow = true) => out.push({ geo, mat, color, m, shadow });
  switch (p.kind) {
    case 'tree': {
      const h = hash(px, pz);
      add('cyl6', 'planks', '#6b4a32', local(0, 1.6, 0, 0.42, 3.2, 0.42));
      add('cyl6', 'planks', '#6b4a32', local(0.35, 2.9, 0, 0.18, 1.4, 0.18, 0, 0, -0.7));
      const greens = ['#4f7a35', '#5d8a3c', '#43692f', '#6a9440'];
      const blobs: [number, number, number, number][] = [[0, 4.6, 0, 3.4], [0.9, 4.0, 0.5, 2.4], [-0.8, 4.2, -0.4, 2.6], [0.2, 5.6, -0.3, 2.2], [-0.4, 3.7, 0.9, 2.0]];
      blobs.forEach(([x, y, z, r], i) => add('ico', 'leaf', c ?? greens[Math.floor(hash(px, pz, i) * greens.length)], local(x, y, z, r * (0.9 + h * 0.2), r * 0.85, r, 0, h * 6 + i, 0)));
      break;
    }
    case 'pine': {
      add('cyl6', 'planks', '#5a3e2a', local(0, 1.2, 0, 0.36, 2.4, 0.36));
      const greens = ['#2f5a34', '#356640', '#2a5030'];
      [[2.2, 3.2, 3.4], [3.8, 2.6, 2.8], [5.2, 1.9, 2.3], [6.4, 1.2, 1.8]].forEach(([y, r, h], i) =>
        add('cone6', 'leaf', c ?? greens[i % greens.length], local(0, y, 0, r * 2, h, r * 2, 0, hash(px, pz, i) * 3, 0)));
      break;
    }
    case 'bin': {
      const col = c ?? '#2f6b3f';
      add('box', 'plain', col, local(0, 0.52, 0, 0.62, 0.92, 0.72));
      add('box', 'plain', col, local(0, 1.02, -0.03, 0.66, 0.07, 0.8));       // lid
      add('box', 'plain', '#2a2a2a', local(0, 0.98, -0.4, 0.5, 0.05, 0.06));  // handle
      add('cyl12', 'plain', '#1c1c1c', local(-0.26, 0.1, -0.34, 0.2, 0.08, 0.2, 0, 0, Math.PI / 2));
      add('cyl12', 'plain', '#1c1c1c', local(0.26, 0.1, -0.34, 0.2, 0.08, 0.2, 0, 0, Math.PI / 2));
      break;
    }
    case 'dumpster': {
      const col = c ?? '#2f5c6e';
      add('box', 'sheet', col, local(0, 0.68, 0, 1.9, 1.08, 1.1));
      add('box', 'sheet', '#2b2f33', local(0, 1.27, 0.02, 1.94, 0.1, 1.12, -0.08, 0, 0));  // lid
      add('box', 'tread', '#55585c', local(0, 0.16, 0, 1.7, 0.16, 0.95));                  // base skid
      for (const x of [-0.7, 0.7]) add('cyl12', 'plain', '#1c1c1c', local(x, 0.08, 0.42, 0.16, 0.1, 0.16, 0, 0, Math.PI / 2));
      add('box', 'plain', '#d9b23a', local(0, 0.95, 0.56, 1.4, 0.08, 0.02), false);       // hazard stripe
      break;
    }
    case 'barrel': {
      const col = c ?? '#3d5f8a';
      add('cyl12', 'sheet', col, local(0, 0.46, 0, 0.6, 0.92, 0.6));
      for (const y of [0.22, 0.7]) add('cyl12', 'sheet', col, local(0, y, 0, 0.635, 0.05, 0.635));
      add('cyl12', 'plain', '#2c2c2c', local(0, 0.925, 0, 0.56, 0.015, 0.56), false);
      break;
    }
    case 'pallet': {
      const layers = p.stack ?? 1;
      for (let l = 0; l < layers; l++) {
        const y = l * 0.15, tone = l % 2 ? '#b89468' : '#c9a577';
        for (const z of [-0.42, 0, 0.42]) add('box', 'planks', '#9c7a52', local(0, y + 0.05, z, 1.2, 0.09, 0.12));
        for (let i = 0; i < 5; i++) add('box', 'planks', tone, local(-0.5 + i * 0.25, y + 0.12, 0, 0.17, 0.03, 1.0));
      }
      break;
    }
    case 'lamp': {
      add('cyl12', 'plain', '#3b3f44', local(0, 2.8, 0, 0.16, 5.6, 0.16));
      add('cyl12', 'plain', '#3b3f44', local(0, 0.25, 0, 0.3, 0.5, 0.3));
      add('box', 'plain', '#3b3f44', local(0, 5.5, 0.6, 0.1, 0.1, 1.2));
      add('box', 'plain', '#2c2f33', local(0, 5.42, 1.15, 0.36, 0.14, 0.5));
      add('box', 'glow', '#fff1c8', local(0, 5.34, 1.15, 0.28, 0.03, 0.4), false);
      break;
    }
    case 'ac': {
      add('box', 'sheet', c ?? '#c9cdd0', local(0, 0.36, 0.25, 0.95, 0.72, 0.5));
      add('cyl12', 'plain', '#2a2d30', local(0.15, 0.36, 0.505, 0.5, 0.02, 0.5, Math.PI / 2, 0, 0), false);
      add('box', 'plain', '#8d9296', local(0.15, 0.36, 0.52, 0.52, 0.04, 0.02), false);
      add('box', 'plain', '#8d9296', local(0, -0.04, 0.3, 0.06, 0.08, 0.5));                  // bracket
      add('cyl6', 'plain', '#d6d6d6', local(-0.38, -0.5, 0.06, 0.05, 1.0, 0.05), false);       // drain line
      break;
    }
    case 'pipe': {
      const len = p.size?.[0] ?? 4, r = p.size?.[1] ?? 0.22;
      add('cyl12', 'sheet', c ?? '#8a8f94', local(0, 0, 0, r, len, r, 0, 0, Math.PI / 2));
      for (let x = -len / 2 + 0.6; x < len / 2; x += 2.2) add('box', 'plain', '#4a4e52', local(x, 0, -r * 0.6, 0.08, r * 1.4, r * 1.2), false);
      break;
    }
    case 'cone': {
      add('cone12', 'plain', c ?? '#e8641e', local(0, 0.38, 0, 0.34, 0.72, 0.34));
      add('cyl12', 'plain', '#f2f2f2', local(0, 0.42, 0, 0.215, 0.1, 0.215), false);
      add('box', 'plain', '#2c2c2c', local(0, 0.02, 0, 0.46, 0.04, 0.46));
      break;
    }
    case 'deco': {
      const [sx, sy, sz] = p.size ?? [1, 1, 1];
      add('box', p.mat ?? 'cement', c ?? '#9a9a9a', local(0, sy / 2, 0, sx, sy, sz));
      break;
    }
    case 'crateframe': {
      // Corner posts and rims on a cover crate (size = the crate), slightly proud of its faces.
      const [sx, sy, sz] = p.size ?? [1, 1, 1], t = 0.12, e = 0.025, col = c ?? '#6e5236';
      for (const x of [-1, 1]) for (const z of [-1, 1]) add('box', 'planks', col, local(x * (sx / 2 - t / 2 + e), sy / 2, z * (sz / 2 - t / 2 + e), t, sy + 0.01, t));
      for (const y of [t / 2, sy - t / 2]) {
        add('box', 'planks', col, local(0, y, 0, sx + 2 * e, t, sz + 2 * e));
      }
      if (sy > 1.3) add('box', 'planks', col, local(0, sy / 2, 0, sx + 2 * e, t, sz + 2 * e));
      break;
    }
    case 'window': {
      // Fake window on a wall face: frame, recessed dark glass, mullion and sill. size = [w, h, -].
      const [w, h] = p.size ?? [1.6, 1.4, 0], col = c ?? '#3a3e44';
      add('box', 'plain', col, local(0, h / 2, 0.06, w, h, 0.12), false);
      add('box', 'glass', '#33475a', local(0, h / 2, 0.075, w - 0.18, h - 0.18, 0.12), false);
      add('box', 'plain', col, local(0, h / 2, 0.14, 0.07, h - 0.18, 0.04), false);
      add('box', 'plain', col, local(0, h * 0.55, 0.14, w - 0.18, 0.06, 0.04), false);
      add('box', 'cement', '#b9b4aa', local(0, -0.06, 0.12, w + 0.2, 0.12, 0.24), false);
      break;
    }
    case 'building': {
      // Backdrop block: walls, a parapet, rooftop boxes and rows of lit / dark windows.
      const [sx, sy, sz] = p.size ?? [12, 16, 12], mat = p.mat ?? 'brickwork', col = c ?? '#c9a98a';
      add('box', mat, col, local(0, sy / 2, 0, sx, sy, sz));
      add('box', 'cement', '#8d8a86', local(0, sy + 0.4, 0, sx + 0.3, 0.8, sz + 0.3));
      add('box', 'sheet', '#9aa0a5', local(sx * 0.2, sy + 1.2, -sz * 0.15, 2.4, 1.6, 1.8));
      if (hash(px, pz, 9) > 0.4) add('cyl12', 'sheet', '#7f858a', local(-sx * 0.25, sy + 1.6, sz * 0.2, 2.2, 2.4, 2.2));
      const floorH = 3.2, colW = 2.8;
      for (const face of [0, 1, 2, 3]) {
        const along = face % 2 ? sz : sx, depth = face % 2 ? sx : sz;
        const cols = Math.floor((along - 1.6) / colW), rows = Math.floor((sy - 2.5) / floorH);
        const yaw = face * Math.PI / 2;
        for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
          const u = -((cols - 1) * colW) / 2 + k * colW, y = 2.2 + r * floorH;
          const lit = hash(px + u, pz + y, face) > 0.78;
          const ox = Math.sin(yaw) * (depth / 2 + 0.03) + Math.cos(yaw) * u;
          const oz = Math.cos(yaw) * (depth / 2 + 0.03) - Math.sin(yaw) * u;
          add('box', lit ? 'glow' : 'glass', lit ? '#f3d9a0' : '#2c3a48', local(ox, y + 0.8, oz, 1.4, 1.6, 0.06, 0, yaw, 0), false);
        }
      }
      break;
    }
  }
  return out;
}

export interface BuiltProps { group: THREE.Group; dispose(): void }

/** Builds instanced meshes for `props` into a new group. */
export function buildProps(props: readonly MapPropDef[]): BuiltProps {
  const group = new THREE.Group();
  group.name = 'props';
  const batches = new Map<string, { geo: GeoKey; mat: MatKey; shadow: boolean; items: { m: THREE.Matrix4; color: string }[] }>();
  const world = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  for (const p of props) {
    const s = p.scale ?? 1;
    q.setFromAxisAngle(up, p.yaw ?? 0);
    world.compose(new THREE.Vector3(...p.pos), q, new THREE.Vector3(s, s, s));
    for (const part of propParts(p)) {
      const key = `${part.geo}|${part.mat}|${part.shadow !== false}`;
      let b = batches.get(key);
      if (!b) batches.set(key, b = { geo: part.geo, mat: part.mat, shadow: part.shadow !== false, items: [] });
      b.items.push({ m: new THREE.Matrix4().multiplyMatrices(world, part.m), color: part.color });
    }
  }
  const disposables: { dispose(): void }[] = [];
  const geos = new Map<GeoKey, THREE.BufferGeometry>();
  const col = new THREE.Color();
  for (const b of batches.values()) {
    let g = geos.get(b.geo);
    if (!g) { g = GEOS[b.geo](); geos.set(b.geo, g); disposables.push(g); }
    const mat = makeMaterial(b.mat);
    disposables.push(mat);
    const mesh = new THREE.InstancedMesh(g, mat, b.items.length);
    b.items.forEach((it, i) => { mesh.setMatrixAt(i, it.m); mesh.setColorAt(i, col.set(it.color)); });
    mesh.castShadow = b.shadow;
    mesh.receiveShadow = true;
    mesh.name = `props:${b.geo}:${b.mat}`;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return { group, dispose() { for (const d of disposables) d.dispose(); } };
}
