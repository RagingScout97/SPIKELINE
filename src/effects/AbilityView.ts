/**
 * Renders ability entities from their generic ShapeDesc (Stage 3b): smokes,
 * projectiles, walls, zones, traps, orbs. Meshes are created when an entity
 * first has a shape and disposed when it disappears; geometry is shared.
 */
import * as THREE from 'three';
import type { AbilityEntity, ShapeDesc } from '../abilities/types';

const GEO = {
  sphere: new THREE.SphereGeometry(0.5, 20, 14),
  box: new THREE.BoxGeometry(1, 1, 1),
  cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 14),
  ring: new THREE.RingGeometry(0.46, 0.5, 48).rotateX(-Math.PI / 2),
  orb: new THREE.IcosahedronGeometry(0.5, 1),
  beam: new THREE.BoxGeometry(1, 0.04, 0.04),
};

interface Item { mesh: THREE.Mesh; type: ShapeDesc['type']; glow: boolean; seen: boolean }

export class AbilityView {
  private items = new Map<number, Item>();
  private time = 0;

  constructor(private scene: THREE.Scene) {}

  /** Syncs meshes with `entities`. `viewerSquad` hides enemy-only-invisible items (traps). */
  update(dt: number, entities: readonly AbilityEntity[], viewerSquad: number): void {
    this.time += dt;
    for (const it of this.items.values()) it.seen = false;
    for (const e of entities) {
      const s = e.shape;
      if (!s || e.dead) continue;
      let it = this.items.get(e.uid);
      const glow = !!s.glow;
      if (it && (it.type !== s.type || it.glow !== glow)) { this.drop(e.uid, it); it = undefined; }
      if (!it) {
        const mat = glow
          ? new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false })
          : new THREE.MeshLambertMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false });
        const mesh = new THREE.Mesh(GEO[s.type], mat);
        mesh.renderOrder = 5;
        this.scene.add(mesh);
        it = { mesh, type: s.type, glow, seen: true };
        this.items.set(e.uid, it);
      }
      it.seen = true;
      const m = it.mesh, mat = m.material as THREE.MeshBasicMaterial | THREE.MeshLambertMaterial;
      m.visible = !s.allyOnly || e.squad === viewerSquad;
      mat.color.set(s.color);
      mat.opacity = s.opacity;
      const pulse = s.pulse ? 1 + Math.sin(this.time * s.pulse * Math.PI * 2) * 0.12 : 1;
      m.position.set(e.pos.x, e.pos.y, e.pos.z);
      // YXZ: tilt first (beam length = local X → about Z; box forward = local −Z → about X), then yaw.
      const pitch = s.pitch ?? 0;
      if (s.type === 'beam') m.rotation.set(0, s.yaw ?? 0, pitch, 'YXZ');
      else m.rotation.set(pitch, s.yaw ?? 0, 0, 'YXZ');
      if (s.type === 'sphere' || s.type === 'orb') m.scale.setScalar(Math.max(0.01, s.size.x) * pulse);
      else if (s.type === 'ring') m.scale.set(s.size.x * pulse, 1, s.size.x * pulse);
      else if (s.type === 'cylinder') m.scale.set(s.size.x * pulse, s.size.y, s.size.x * pulse);
      else m.scale.set(s.size.x, s.size.y || 1, s.size.z || 1);
      if (s.type === 'orb') m.rotation.y = this.time * 1.5;
    }
    for (const [uid, it] of this.items) if (!it.seen) this.drop(uid, it);
  }

  private drop(uid: number, it: Item): void {
    this.scene.remove(it.mesh);
    (it.mesh.material as THREE.Material).dispose();
    this.items.delete(uid);
  }

  /** Removes everything (match reset). */
  clear(): void { for (const [uid, it] of this.items) this.drop(uid, it); }
}
