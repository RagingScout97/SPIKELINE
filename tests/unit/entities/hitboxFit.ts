/**
 * Measures how well the posed hitboxes match a CharacterModel's mesh by casting
 * a grid of horizontal rays from the front and the side.
 */
import * as THREE from 'three';
import { CharacterModel } from '../../../src/entities/CharacterModel';
import { rayHitboxes } from '../../../src/entities/hitboxes';
import type { HoldKind } from '../../../src/data/movement';

export type Zone = 'head' | 'body' | 'legs';
export interface FitReport {
  /** Mesh hits that also hit some hitbox. */
  recall: number;
  /** Of those, the hitbox zone equals the anatomical zone. */
  zoneAgree: number;
  /** Hitbox hits that also hit the mesh. */
  precision: number;
  /** Per-zone recall. */
  zoneRecall: Record<Zone, number>;
  samples: number;
}

/** Anatomical zone of a mesh part; the pelvis/belt sits on the body/legs line and accepts either. */
function anatomy(o: THREE.Object3D, m: CharacterModel): Zone | 'pelvis' | 'weapon' | null {
  const j = m.joints;
  for (let p: THREE.Object3D | null = o; p; p = p.parent) {
    if (p === j.holder) return 'weapon';
    if (p === j.neck) return 'head';
    if (p === j.legL || p === j.legR) return 'legs';
    if (p === j.spine) return 'body';
    if (p === j.hips) return 'pelvis';
  }
  return null;
}

/** Pose a model (settled), then compare mesh vs hitboxes. */
export function measureFit(model: CharacterModel, crouch: number, yaw: number, hold: HoldKind): FitReport {
  for (let i = 0; i < 120; i++) model.update(1 / 60, { speed: 0, crouch, pitch: 0, grounded: true, aiming: false, dead: 0 });
  model.root.rotation.y = yaw;
  model.root.updateMatrixWorld(true);
  const pose = { pos: { x: 0, y: 0, z: 0 }, yaw, crouch, hold };
  const rc = new THREE.Raycaster();
  let meshHits = 0, both = 0, agree = 0, boxHits = 0, boxAndMesh = 0;
  const zHits: Record<Zone, number> = { head: 0, body: 0, legs: 0 }, zBoth: Record<Zone, number> = { head: 0, body: 0, legs: 0 };
  const o = new THREE.Vector3(), d = new THREE.Vector3();
  for (const side of [false, true]) {
    for (let u = -0.6; u <= 0.6; u += 0.02) {
      for (let y = 0.01; y <= 2.0; y += 0.02) {
        if (side) { o.set(-3, y, u); d.set(1, 0, 0); } else { o.set(u, y, -3); d.set(0, 0, 1); }
        rc.set(o, d);
        const hit = rc.intersectObject(model.root, true).find(h => (h.object as THREE.Mesh).isMesh && anatomy(h.object, model) !== 'weapon');
        const part = hit ? anatomy(hit.object, model) as Zone | 'pelvis' : null;
        const zone: Zone | null = part === 'pelvis' ? 'body' : part;
        const box = rayHitboxes(pose, o, d, 10)?.zone ?? null;
        if (box) { boxHits++; if (zone) boxAndMesh++; }
        if (zone) {
          meshHits++; zHits[zone]++;
          if (box) { both++; zBoth[zone]++; if (box === zone || (part === 'pelvis' && box === 'legs')) agree++; }
        }
      }
    }
  }
  return {
    recall: both / meshHits, zoneAgree: agree / Math.max(1, both), precision: boxAndMesh / Math.max(1, boxHits),
    zoneRecall: { head: zBoth.head / Math.max(1, zHits.head), body: zBoth.body / Math.max(1, zHits.body), legs: zBoth.legs / Math.max(1, zHits.legs) },
    samples: meshHits,
  };
}
