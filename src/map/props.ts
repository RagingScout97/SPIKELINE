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
type MatKey = SurfaceMat | 'leaf' | 'glow' | 'glass' | 'water';

interface Part { geo: GeoKey; mat: MatKey; color: string; m: THREE.Matrix4; shadow?: boolean }

const GEOS: Record<GeoKey, () => THREE.BufferGeometry> = {
  box: () => new THREE.BoxGeometry(1, 1, 1),
  cyl6: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
  cyl12: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
  ico: () => new THREE.IcosahedronGeometry(0.5, 1),
  cone6: () => new THREE.ConeGeometry(0.5, 1, 6),
  cone12: () => new THREE.ConeGeometry(0.5, 1, 12),
};

/** Props (trim, plinths, ledges) are often flush with a wall or floor face: bias them in front so they never z-fight. */
function makeMaterial(k: MatKey): THREE.Material {
  const m = baseMaterial(k);
  m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -4;
  return m;
}

function baseMaterial(k: MatKey): THREE.Material {
  if (k === 'leaf') return new THREE.MeshLambertMaterial({ flatShading: true });
  if (k === 'glow') return new THREE.MeshBasicMaterial({ fog: true });
  if (k === 'glass') return new THREE.MeshLambertMaterial({ emissive: '#0d1520' });
  if (k === 'water') return new THREE.MeshPhongMaterial({ specular: '#ffd2a8', shininess: 90 });
  return surfaceMaterial(k);
}

/** Prop kinds whose parts cast sun shadows (the rest only receive them). */
const SHADOW_KINDS = new Set<MapPropDef['kind']>(['tree', 'pine', 'palm', 'dumpster', 'container']);

/** Deterministic 0..1 hash of a position (same props look the same every load). */
function hash(x: number, z: number, salt = 0): number {
  const s = Math.sin(x * 12.9898 + z * 78.233 + salt * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

// Order YXZ: tilt (x) first, then turn (y) - palm fronds droop, then fan out.
const tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler(0, 0, 0, 'YXZ');
/** Local box/cylinder transform: centre (x, y, z), size (sx, sy, sz), optional rotation. */
function local(x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 {
  tmpQ.setFromEuler(tmpE.set(rx, ry, rz, 'YXZ'));
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), tmpQ.clone(), new THREE.Vector3(sx, sy, sz));
}

/** The parts of one prop in its own space (base centre at origin, front toward +Z). */
function propParts(p: MapPropDef): Part[] {
  const c = p.color;
  const [px, , pz] = p.pos;
  const out: Part[] = [];
  // Only large props cast shadows: every shadow-casting batch costs a draw call in the shadow pass.
  const shadow = SHADOW_KINDS.has(p.kind);
  const add = (geo: GeoKey, mat: MatKey, color: string, m: THREE.Matrix4, _detail = true) => out.push({ geo, mat, color, m, shadow });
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
      add('box', 'sheet', '#55585c', local(0, 0.16, 0, 1.7, 0.16, 0.95));                  // base skid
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
      add('cyl12', 'plain', '#d6d6d6', local(-0.38, -0.5, 0.06, 0.05, 1.0, 0.05), false);      // drain line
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
    case 'palm': {
      // Leaning segmented trunk and a crown of drooping fronds.
      const lean = 0.18 + hash(px, pz) * 0.12, segs = 6, segH = 0.95;
      let x = 0, y = 0;
      for (let i = 0; i < segs; i++) {
        add('cyl6', 'planks', i % 2 ? '#8a6a48' : '#7a5c3e', local(x, y + segH / 2, 0, 0.36 - i * 0.025, segH + 0.04, 0.36 - i * 0.025, 0, 0, -lean * (i / segs)));
        x += Math.sin(lean * (i / segs)) * segH; y += Math.cos(lean * (i / segs)) * segH;
      }
      for (let f = 0; f < 8; f++) {
        const a = (f / 8) * Math.PI * 2 + hash(px, pz, 2), droop = 0.35 + hash(px, pz, f) * 0.25;
        const cx = x + Math.sin(a) * 1.25, cz = Math.cos(a) * 1.25;
        add('box', 'leaf', f % 2 ? '#4f8a3a' : '#5f9a42', local(cx, y - 0.25, cz, 0.6, 0.06, 2.6, droop, a, 0));
      }
      for (let k = 0; k < 3; k++) add('ico', 'leaf', '#6b4a2a', local(x + Math.sin(k * 2.1) * 0.25, y - 0.3, Math.cos(k * 2.1) * 0.25, 0.26, 0.26, 0.26));
      break;
    }
    case 'bollard': {
      add('cyl12', 'plain', c ?? '#2d3135', local(0, 0.3, 0, 0.42, 0.6, 0.42));
      add('cyl12', 'plain', c ?? '#2d3135', local(0, 0.66, 0, 0.56, 0.14, 0.56));
      add('cyl12', 'plain', '#e0b23c', local(0, 0.48, 0, 0.44, 0.06, 0.44), false);
      break;
    }
    case 'stall': {
      // Market stall: timber counter, four posts, striped awning.
      const awn = c ?? '#c0453a';
      add('box', 'planks', '#a07850', local(0, 0.5, 0, 2.6, 1.0, 1.0));
      add('box', 'planks', '#c9a477', local(0, 1.03, 0.05, 2.7, 0.06, 1.1));
      for (const x of [-1.25, 1.25]) for (const z of [-0.45, 0.85]) add('box', 'planks', '#6e5236', local(x, 1.4, z, 0.08, 2.8, 0.08));
      for (let i = 0; i < 6; i++) add('box', 'plain', i % 2 ? '#f1e6d2' : awn, local(-1.3 + 0.22 + i * 0.43, 2.75, 0.3, 0.43, 0.05, 1.7, -0.25, 0, 0));
      for (let i = 0; i < 4; i++) add('box', 'plain', ['#e2a33a', '#6fa24a', '#c8502e', '#e6d36a'][i], local(-0.9 + i * 0.6, 1.16, 0.15, 0.44, 0.2, 0.34));
      break;
    }
    case 'container': {
      // ISO shipping container (6.1 x 2.6 x 2.45) with corner posts, rails and doors at +X.
      const col = c ?? '#b8432f';
      add('box', 'sheet', col, local(0, 1.3, 0, 6.0, 2.5, 2.35));
      for (const x of [-1, 1]) for (const z of [-1, 1]) add('box', 'plain', '#3a3d40', local(x * 2.99, 1.3, z * 1.17, 0.14, 2.6, 0.14));
      for (const y of [0.07, 2.53]) for (const z of [-1, 1]) add('box', 'plain', '#3a3d40', local(0, y, z * 1.17, 6.1, 0.14, 0.14));
      for (const z of [-0.6, 0.6]) add('box', 'plain', '#55585c', local(3.01, 1.3, z, 0.03, 2.2, 0.05), false); // door bars
      break;
    }
    case 'crane': {
      // Ship-to-shore gantry crane (backdrop): A-frame legs, a high boom reaching over the water (+X).
      const col = c ?? '#d9a62a';
      for (const x of [-6, 6]) for (const z of [-7, 7]) add('box', 'sheet', col, local(x, 15, z, 1.2, 30, 1.2));
      for (const z of [-7, 7]) add('box', 'sheet', col, local(0, 29.5, z, 13.2, 1.4, 1.2));
      for (const z of [-7, 7]) add('box', 'sheet', col, local(0, 12, z, 12, 0.9, 0.9));
      add('box', 'sheet', col, local(14, 31, 0, 58, 1.8, 3.2));                      // boom
      add('box', 'sheet', '#c8cccf', local(4, 28.6, 0, 3.2, 2.2, 3.0));              // machinery house
      add('box', 'glass', '#33475a', local(9, 28.8, 0, 2.2, 1.8, 2.4), false);       // cab
      add('box', 'sheet', col, local(-4, 37, 0, 1.2, 12, 1.2, 0, 0, 0.25));          // A-frame
      add('box', 'plain', '#2c2f33', local(20, 19, 0, 0.1, 22, 0.1), false);         // hoist cable
      add('box', 'sheet', '#8a8f94', local(20, 8, 0, 2.6, 0.6, 6.2));                // spreader
      break;
    }
    case 'ship': {
      // Container ship hull with a bridge tower aft and stacks of containers.
      const hull = c ?? '#24364a';
      add('box', 'sheet', hull, local(0, 4, 0, 14, 8, 90));
      add('box', 'plain', '#9c3a2e', local(0, 0.6, 0, 14.1, 1.2, 90.1), false);        // boot topping
      add('cone6', 'sheet', hull, local(0, 4, 47, 14, 8, 8, Math.PI / 2, 0, 0));
      add('box', 'plaster', '#e8e4dc', local(0, 14, -36, 13, 12, 9));                  // bridge
      add('box', 'glass', '#33475a', local(0, 18.4, -31.4, 12, 1.4, 0.2), false);
      add('box', 'sheet', '#c64a3a', local(0, 22, -38, 3, 5, 3));                      // funnel
      const cols = ['#b8432f', '#2f7f9e', '#d9a62a', '#4f7a4f', '#8a8f94', '#e8e4dc'];
      for (let row = 0; row < 9; row++) for (let tier = 0; tier < 3; tier++) for (let k = 0; k < 4; k++) {
        if (hash(px + row, pz + k, tier) < 0.12 * tier) continue;
        add('box', 'sheet', cols[Math.floor(hash(row, k, tier + 5) * cols.length)], local(-4.9 + k * 3.25, 9.3 + tier * 2.62, -25 + row * 6.9, 3.1, 2.55, 6.4));
      }
      break;
    }
    case 'water': {
      const [sx, sy, sz] = p.size ?? [100, 1, 100];
      add('box', 'water', c ?? '#2b6074', local(0, sy / 2, 0, sx, sy, sz), false);
      break;
    }
    case 'awning': {
      // Market awning over a stall box (size = the box): corner posts and a sloped striped canopy.
      const [sx, sy, sz] = p.size ?? [2, 1.2, 2], col = c ?? '#c0453a', top = Math.max(2.6, sy + 1.3);
      for (const x of [-1, 1]) for (const z of [-1, 1]) add('box', 'planks', '#6e5236', local(x * (sx / 2 + 0.05), top / 2, z * (sz / 2 + 0.05), 0.08, top, 0.08));
      const stripes = Math.max(3, Math.round((sx + 0.6) / 0.42)), sw = (sx + 0.6) / stripes;
      for (let i = 0; i < stripes; i++) add('box', 'plain', i % 2 ? '#f1e6d2' : col, local(-(sx + 0.6) / 2 + sw * (i + 0.5), top + 0.05, 0, sw, 0.05, sz + 0.7, -0.18, 0, 0));
      add('box', 'plain', col, local(0, top - 0.22, -(sz + 0.7) / 2 * Math.cos(0.18) + 0.02, sx + 0.6, 0.3, 0.03, 0, 0, 0), false); // valance
      break;
    }
    case 'lanternglow': {
      // Paper lantern shell around a lantern block: glowing body, dark caps and ribs.
      const [sx, sy, sz] = p.size ?? [1, 0.9, 1], col = c ?? '#ffcf4d';
      add('box', 'glow', col, local(0, sy / 2, 0, sx + 0.04, sy * 0.82, sz + 0.04), false);
      for (const y of [0.04, sy - 0.04]) add('box', 'plain', '#2a1c1c', local(0, y, 0, sx + 0.1, 0.1, sz + 0.1), false);
      for (const x of [-1, 1]) add('box', 'plain', '#5a2a22', local(x * (sx / 2 + 0.03), sy / 2, 0, 0.03, sy * 0.8, 0.06), false);
      add('box', 'plain', '#c8423a', local(0, -0.25, 0, 0.06, 0.4, 0.06), false); // tassel
      break;
    }
    case 'lanternstring': {
      // A sagging wire from pos to pos + [dx, 0, dz] with small glowing lanterns hanging from it.
      const [dx, sag, dz] = p.size ?? [10, 0.8, 0], n = Math.max(4, Math.round(Math.hypot(dx, dz) / 2.2));
      const at = (t: number): [number, number, number] => [dx * t, -sag * 4 * t * (1 - t), dz * t];
      for (let i = 0; i < n; i++) {
        const [x0, y0, z0] = at(i / n), [x1, y1, z1] = at((i + 1) / n);
        const len = Math.hypot(x1 - x0, y1 - y0, z1 - z0), hz = Math.hypot(x1 - x0, z1 - z0);
        add('box', 'plain', '#2a2422', local((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, 0.03, 0.03, len, Math.atan2(-(y1 - y0), hz), Math.atan2(x1 - x0, z1 - z0), 0), false);
        if (i === 0) continue;
        const glow = i % 3 === 0 ? '#ff6f61' : i % 3 === 1 ? '#ffcf4d' : '#ffe9a8';
        add('box', 'glow', glow, local(x0, y0 - 0.32, z0, 0.3, 0.38, 0.3), false);
        add('box', 'plain', '#2a1c1c', local(x0, y0 - 0.11, z0, 0.2, 0.05, 0.2), false);
      }
      break;
    }
    case 'parasol': {
      const col = c ?? '#f07a5a';
      add('cyl12', 'plain', '#e8e2d6', local(0, 1.2, 0, 0.07, 2.4, 0.07));
      add('cone12', 'plain', col, local(0, 2.55, 0, 2.9, 0.55, 2.9));
      add('cone12', 'plain', '#f6efe2', local(0, 2.56, 0, 1.2, 0.56, 1.2), false);
      add('ico', 'plain', '#e8e2d6', local(0, 2.86, 0, 0.12, 0.12, 0.12), false);
      add('cyl12', 'plain', '#d8d0c0', local(0, 0.04, 0, 0.6, 0.08, 0.6));
      break;
    }
    case 'pagodaroof': {
      // Two flared tiers of tiled roof with up-turned corners and a gold finial (size = footprint).
      const [sx, , sz] = p.size ?? [8, 0, 8], col = c ?? '#2f2a36', m = p.mat ?? 'sheet';
      add('box', m, col, local(0, 0.15, 0, sx + 1.8, 0.3, sz + 1.8));
      add('box', m, col, local(0, 0.55, 0, sx + 0.6, 0.5, sz + 0.6));
      add('box', m, col, local(0, 1.15, 0, sx * 0.62, 0.3, sz * 0.62));
      add('box', m, col, local(0, 1.5, 0, sx * 0.42, 0.45, sz * 0.42));
      add('box', 'plain', m === 'sheet' ? '#c8423a' : '#8a6a44', local(0, 0.95, 0, sx * 0.5, 0.35, sz * 0.5), false);
      for (const x of [-1, 1]) for (const z of [-1, 1]) {
        add('box', m, col, local(x * (sx / 2 + 0.75), 0.42, z * (sz / 2 + 0.75), 0.35, 0.25, 0.9, x * z > 0 ? -0.5 : 0.5, Math.PI / 4, 0), false);
      }
      add('cone6', 'plain', '#e7b43c', local(0, 2.1, 0, 0.35, 0.8, 0.35), false);
      add('ico', 'plain', '#e7b43c', local(0, 1.78, 0, 0.3, 0.3, 0.3), false);
      break;
    }
    case 'deco': {
      const [sx, sy, sz] = p.size ?? [1, 1, 1];
      add('box', p.mat ?? 'cement', c ?? '#9a9a9a', local(0, sy / 2, 0, sx, sy, sz));
      break;
    }
    case 'crateframe': {
      // Corner posts and rims on a cover crate (size = the crate), slightly proud of its faces.
      const [sx, sy, sz] = p.size ?? [1, 1, 1], t = 0.12, e = 0.025, col = c ?? '#6e5236', fm = p.mat ?? 'planks';
      for (const x of [-1, 1]) for (const z of [-1, 1]) add('box', fm, col, local(x * (sx / 2 - t / 2 + e), sy / 2, z * (sz / 2 - t / 2 + e), t, sy + 0.01, t));
      for (const y of [t / 2, sy - t / 2]) {
        add('box', fm, col, local(0, y, 0, sx + 2 * e, t, sz + 2 * e));
      }
      if (sy > 1.3 && fm === 'planks') add('box', fm, col, local(0, sy / 2, 0, sx + 2 * e, t, sz + 2 * e));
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
      // One batch per geometry + material: a batch casts shadows when any of its parts does.
      const key = `${part.geo}|${part.mat}`;
      let b = batches.get(key);
      if (!b) batches.set(key, b = { geo: part.geo, mat: part.mat, shadow: false, items: [] });
      if (part.shadow) b.shadow = true;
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
