/**
 * Turns a MapDef (pure data) into three.js meshes and CollisionWorld colliders.
 * Blocks are batched into one InstancedMesh per material kind (per-instance
 * colour), so a few hundred blocks cost only a handful of draw calls.
 */
import * as THREE from 'three';
import { CollisionWorld, MASK } from '../physics/CollisionWorld';
import type { BlockKind, MapDef, MapRampDef } from './MapTypes';

/** Adds a world-space grid + soft vertical gradient to a Lambert material (readability of motion/scale). */
function gridMaterial(opts: { opacity?: number; grid: number; strength: number }): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ color: '#ffffff', transparent: (opts.opacity ?? 1) < 1, opacity: opts.opacity ?? 1 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uGrid = { value: opts.grid };
    shader.uniforms.uStrength = { value: opts.strength };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNormal;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vec4 wp4 = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp4 = instanceMatrix * wp4;
        #endif
        wp4 = modelMatrix * wp4;
        vWPos = wp4.xyz;
        vWNormal = normalize(mat3(modelMatrix) * objectNormal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNormal;\nuniform float uGrid;\nuniform float uStrength;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 an = abs(vWNormal);
        vec2 uv = an.y > 0.5 ? vWPos.xz : (an.x > 0.5 ? vWPos.zy : vWPos.xy);
        vec2 g = abs(fract(uv / uGrid - 0.5) - 0.5) * uGrid;
        float line = 1.0 - smoothstep(0.0, 0.04, min(g.x, g.y));
        diffuseColor.rgb *= 1.0 - line * uStrength;
        // Slight darkening toward the bottom of walls (fake ambient occlusion).
        if (an.y < 0.5) diffuseColor.rgb *= mix(0.78, 1.0, clamp(vWPos.y / 2.5, 0.0, 1.0));`);
  };
  return m;
}

const KIND_STYLE: Record<BlockKind, { grid: number; strength: number; shadow: boolean; opacity?: number }> = {
  floor: { grid: 2, strength: 0.12, shadow: true },
  wall: { grid: 2, strength: 0.08, shadow: true },
  cover: { grid: 1, strength: 0.18, shadow: true },
  trim: { grid: 4, strength: 0.0, shadow: true },
  ceiling: { grid: 2, strength: 0.08, shadow: true },
  glass: { grid: 1, strength: 0.0, shadow: false, opacity: 0.25 },
  boundary: { grid: 4, strength: 0.1, shadow: true },
};

export interface BuiltMap {
  root: THREE.Group;
  dispose(): void;
}

/** Builds meshes into `scene` and colliders into `world`. Returns a handle for disposal. */
export function buildMap(def: MapDef, world: CollisionWorld, scene: THREE.Scene): BuiltMap {
  const root = new THREE.Group();
  root.name = `map:${def.name}`;
  const disposables: { dispose(): void }[] = [];
  const unit = new THREE.BoxGeometry(1, 1, 1);
  disposables.push(unit);

  // ---- Blocks → colliders + instanced meshes grouped by kind.
  const byKind = new Map<BlockKind, typeof def.blocks>();
  for (const b of def.blocks) {
    world.addBox({ x: b.min[0], y: b.min[1], z: b.min[2] }, { x: b.max[0], y: b.max[1], z: b.max[2] }, b.mask ?? MASK.ALL, b.kind);
    const k = b.kind ?? 'wall';
    if (!byKind.has(k)) byKind.set(k, []);
    byKind.get(k)!.push(b);
  }
  const m4 = new THREE.Matrix4(), pos = new THREE.Vector3(), scl = new THREE.Vector3(), q = new THREE.Quaternion(), col = new THREE.Color();
  for (const [kind, blocks] of byKind) {
    const style = KIND_STYLE[kind];
    const mat = gridMaterial({ grid: style.grid, strength: style.strength, opacity: style.opacity });
    disposables.push(mat);
    const mesh = new THREE.InstancedMesh(unit, mat, blocks.length);
    blocks.forEach((b, i) => {
      pos.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
      scl.set(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
      m4.compose(pos, q, scl);
      mesh.setMatrixAt(i, m4);
      mesh.setColorAt(i, col.set(b.color));
    });
    mesh.castShadow = style.shadow && kind !== 'floor';
    mesh.receiveShadow = true;
    mesh.name = `blocks:${kind}`;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    root.add(mesh);
  }

  // ---- Ramps.
  for (const r of def.ramps) {
    world.addRamp({ minX: r.min[0], minZ: r.min[1], maxX: r.max[0], maxZ: r.max[1], axis: r.axis, y0: r.y0, y1: r.y1, baseY: r.baseY });
    const geo = rampGeometry(r);
    const mat = gridMaterial({ grid: 1, strength: 0.12 });
    mat.color.set(r.color);
    disposables.push(geo, mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    root.add(mesh);
  }

  // ---- Plant sites: glowing floor zone + border.
  for (const s of def.sites) {
    const w = s.max[0] - s.min[0], d = s.max[1] - s.min[1];
    const tex = siteTexture(s.id);
    disposables.push(tex);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const geo = new THREE.PlaneGeometry(w, d);
    disposables.push(mat, geo);
    const decal = new THREE.Mesh(geo, mat);
    decal.rotation.x = -Math.PI / 2;
    decal.position.set((s.min[0] + s.max[0]) / 2, s.y + 0.02, (s.min[1] + s.max[1]) / 2);
    decal.name = `site:${s.id}`;
    root.add(decal);
  }

  // ---- Floating labels.
  for (const l of def.labels) {
    const sprite = labelSprite(l.text, l.color ?? '#ffffff', l.size ?? 2.2);
    disposables.push(sprite.material.map!, sprite.material);
    sprite.position.set(...l.position);
    root.add(sprite);
  }

  scene.add(root);
  return {
    root,
    dispose() {
      scene.remove(root);
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * A wedge: rectangular footprint, sloped top, vertical sides down to baseY, or,
 * with `stairs`, that many steps whose front edges touch the slope.
 */
export function rampGeometry(r: MapRampDef): THREE.BufferGeometry {
  const [x0, z0] = r.min, [x1, z1] = r.max;
  if (r.stairs && r.stairs > 1) return stairsGeometry(r);
  const h = (x: number, z: number): number => {
    const t = r.axis === 'x' ? (x - x0) / (x1 - x0) : (z - z0) / (z1 - z0);
    return r.y0 + (r.y1 - r.y0) * t;
  };
  const b = r.baseY;
  // Corners: top (a,b,c,d) and bottom.
  const T = [[x0, h(x0, z0), z0], [x1, h(x1, z0), z0], [x1, h(x1, z1), z1], [x0, h(x0, z1), z1]] as const;
  const B = [[x0, b, z0], [x1, b, z0], [x1, b, z1], [x0, b, z1]] as const;
  const quads: (readonly (readonly [number, number, number])[])[] = [
    [T[0], T[3], T[2], T[1]], // top
    [B[0], B[1], T[1], T[0]], // -z side
    [B[1], B[2], T[2], T[1]], // +x side
    [B[2], B[3], T[3], T[2]], // +z side
    [B[3], B[0], T[0], T[3]], // -x side
  ];
  const posArr: number[] = [];
  for (const qd of quads) {
    for (const idx of [0, 1, 2, 0, 2, 3]) posArr.push(...qd[idx]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  g.computeVertexNormals();
  return g;
}

function stairsGeometry(r: MapRampDef): THREE.BufferGeometry {
  const n = Math.round(r.stairs!), [x0, z0] = r.min, [x1, z1] = r.max;
  const lo = r.axis === 'x' ? x0 : z0, len = (r.axis === 'x' ? x1 - x0 : z1 - z0) / n;
  const up = r.y1 > r.y0; // rising toward +axis
  const low = Math.min(r.y0, r.y1), rise = Math.abs(r.y1 - r.y0);
  const pos: number[] = [];
  for (let i = 0; i < n; i++) {
    const k = up ? i : n - 1 - i; // step index counted from the low end
    const top = low + ((k + 1) / n) * rise, h = Math.max(0.01, top - r.baseY);
    const a = lo + i * len;
    const box = new THREE.BoxGeometry(r.axis === 'x' ? len : x1 - x0, h, r.axis === 'x' ? z1 - z0 : len).toNonIndexed();
    box.translate(r.axis === 'x' ? a + len / 2 : (x0 + x1) / 2, r.baseY + h / 2, r.axis === 'x' ? (z0 + z1) / 2 : a + len / 2);
    pos.push(...(box.getAttribute('position').array as Float32Array));
    box.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function siteTexture(id: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 256, 256);
  g.fillStyle = 'rgba(255, 60, 60, 0.18)';
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(255, 80, 60, 0.9)';
  g.lineWidth = 10;
  g.setLineDash([22, 14]);
  g.strokeRect(6, 6, 244, 244);
  g.setLineDash([]);
  g.fillStyle = 'rgba(255, 255, 255, 0.55)';
  g.font = 'bold 150px sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(id, 128, 136);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Camera-facing text sprite from a canvas texture (no external fonts/assets). */
export function labelSprite(text: string, color: string, height: number): THREE.Sprite {
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const font = 'bold 96px sans-serif';
  g.font = font;
  const w = Math.ceil(g.measureText(text).width) + 48;
  c.width = w; c.height = 128;
  g.font = font;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 12; g.strokeStyle = 'rgba(0,0,0,0.55)';
  g.strokeText(text, w / 2, 68);
  g.fillStyle = color;
  g.fillText(text, w / 2, 68);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: true });
  const s = new THREE.Sprite(mat);
  s.scale.set(height * (w / 128), height, 1);
  return s;
}
