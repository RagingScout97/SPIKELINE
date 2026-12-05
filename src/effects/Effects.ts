/**
 * Pooled short-lived visual effects driven by gameplay events: bullet tracers,
 * impact puffs and hit sparks. Everything is pre-allocated; nothing is created
 * per frame.
 */
import * as THREE from 'three';
import type { V3 } from '../utils/math';

interface Tracer { mesh: THREE.Mesh; life: number; maxLife: number }
interface Puff { mesh: THREE.Mesh; life: number; maxLife: number; vel: THREE.Vector3 }

const TRACER_POOL = 48;
const PUFF_POOL = 96;

export class Effects {
  private tracers: Tracer[] = [];
  private puffs: Puff[] = [];
  private tracerIdx = 0;
  private puffIdx = 0;
  private group = new THREE.Group();
  private tracerGeo = new THREE.CylinderGeometry(0.012, 0.012, 1, 4, 1, true);
  private puffGeo = new THREE.BoxGeometry(0.08, 0.08, 0.08);
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene) {
    this.group.name = 'effects';
    // The cylinder's axis is Y; shift so it spans y 0..1 and can be scaled to a length.
    this.tracerGeo.translate(0, 0.5, 0);
    for (let i = 0; i < TRACER_POOL; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#fff3b0', transparent: true, opacity: 0, depthWrite: false });
      const mesh = new THREE.Mesh(this.tracerGeo, mat);
      mesh.visible = false; mesh.frustumCulled = false;
      this.group.add(mesh);
      this.tracers.push({ mesh, life: 0, maxLife: 0.06 });
    }
    for (let i = 0; i < PUFF_POOL; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#cccccc', transparent: true, opacity: 0, depthWrite: false });
      const mesh = new THREE.Mesh(this.puffGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.puffs.push({ mesh, life: 0, maxLife: 0.35, vel: new THREE.Vector3() });
    }
    scene.add(this.group);
  }

  /** A bright streak from `from` to `to` that fades quickly. */
  tracer(from: V3, to: V3, color = '#fff3b0'): void {
    const t = this.tracers[this.tracerIdx];
    this.tracerIdx = (this.tracerIdx + 1) % TRACER_POOL;
    this.tmpA.set(from.x, from.y, from.z);
    this.tmpB.set(to.x - from.x, to.y - from.y, to.z - from.z);
    const len = this.tmpB.length();
    if (len < 0.01) return;
    t.mesh.position.copy(this.tmpA);
    t.mesh.quaternion.setFromUnitVectors(this.up, this.tmpB.divideScalar(len));
    t.mesh.scale.set(1, len, 1);
    (t.mesh.material as THREE.MeshBasicMaterial).color.set(color);
    t.life = t.maxLife;
    t.mesh.visible = true;
  }

  /** A burst of small cubes at a point (bullet impact or character hit). */
  burst(at: V3, normal: V3, color: string, count = 5, speed = 2.5): void {
    for (let i = 0; i < count; i++) {
      const p = this.puffs[this.puffIdx];
      this.puffIdx = (this.puffIdx + 1) % PUFF_POOL;
      p.mesh.position.set(at.x + normal.x * 0.03, at.y + normal.y * 0.03, at.z + normal.z * 0.03);
      p.vel.set(normal.x + (Math.random() - 0.5) * 1.6, normal.y + Math.random() * 0.8, normal.z + (Math.random() - 0.5) * 1.6)
        .normalize().multiplyScalar(speed * (0.5 + Math.random() * 0.7));
      (p.mesh.material as THREE.MeshBasicMaterial).color.set(color);
      p.life = p.maxLife = 0.25 + Math.random() * 0.2;
      p.mesh.scale.setScalar(0.6 + Math.random() * 0.8);
      p.mesh.visible = true;
    }
  }

  update(dt: number): void {
    for (const t of this.tracers) {
      if (t.life <= 0) continue;
      t.life -= dt;
      const m = t.mesh.material as THREE.MeshBasicMaterial;
      if (t.life <= 0) { t.mesh.visible = false; m.opacity = 0; continue; }
      m.opacity = 0.85 * (t.life / t.maxLife);
    }
    for (const p of this.puffs) {
      if (p.life <= 0) continue;
      p.life -= dt;
      const m = p.mesh.material as THREE.MeshBasicMaterial;
      if (p.life <= 0) { p.mesh.visible = false; m.opacity = 0; continue; }
      p.vel.y -= 9 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      m.opacity = p.life / p.maxLife;
    }
  }

  dispose(): void {
    this.group.parent?.remove(this.group);
    this.tracerGeo.dispose(); this.puffGeo.dispose();
    for (const t of this.tracers) (t.mesh.material as THREE.Material).dispose();
    for (const p of this.puffs) (p.mesh.material as THREE.Material).dispose();
  }
}
