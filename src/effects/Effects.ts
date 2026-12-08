/**
 * Pooled short-lived visual effects driven by gameplay events: travelling bullet
 * tracers (bright core + soft glow), third-person muzzle flashes, bullet-hole
 * decals, impact sparks and hit bursts. Everything is pre-allocated; nothing is
 * created per frame. Tuning: data/feedback.ts.
 */
import * as THREE from 'three';
import type { V3 } from '../utils/math';
import { FEEDBACK } from '../data/feedback';

interface Tracer {
  core: THREE.Mesh; glow: THREE.Mesh; trail: THREE.Mesh;
  /** Seconds since fired (trail fade). */
  age: number;
  from: THREE.Vector3; dir: THREE.Vector3; len: number;
  /** Distance the streak head has travelled (m); < 0 = inactive. */
  s: number; fade: number;
}
interface Puff { mesh: THREE.Mesh; life: number; maxLife: number; vel: THREE.Vector3 }
interface Flash { mesh: THREE.Mesh; life: number }
interface Decal { mesh: THREE.Mesh; life: number }

const TRACER_POOL = 64;
const PUFF_POOL = 160;
const FLASH_POOL = 16;

const T = FEEDBACK.tracer, M = FEEDBACK.muzzle, D = FEEDBACK.decal;

export class Effects {
  private tracers: Tracer[] = [];
  private puffs: Puff[] = [];
  private flashes: Flash[] = [];
  private decals: Decal[] = [];
  private tracerIdx = 0;
  private puffIdx = 0;
  private flashIdx = 0;
  private decalIdx = 0;
  private group = new THREE.Group();
  /** Unit cylinder along +Y from y 0 to 1, radius 1 (scaled per streak). */
  private tracerGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
  private puffGeo = new THREE.BoxGeometry(1, 1, 1);
  private flashGeo = new THREE.OctahedronGeometry(0.5, 0);
  private decalGeo = new THREE.CircleGeometry(0.5, 8);
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene) {
    this.group.name = 'effects';
    this.tracerGeo.translate(0, 0.5, 0);
    for (let i = 0; i < TRACER_POOL; i++) {
      // Solid core (reads on bright sky and floors), additive glow, faint full-path trail.
      const core = new THREE.Mesh(this.tracerGeo, new THREE.MeshBasicMaterial({ color: '#fff3b0', transparent: true, opacity: 0, depthWrite: false }));
      const glow = new THREE.Mesh(this.tracerGeo, new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
      const trail = new THREE.Mesh(this.tracerGeo, new THREE.MeshBasicMaterial({ color: '#ffe8a8', transparent: true, opacity: 0, depthWrite: false }));
      for (const m of [core, glow, trail]) { m.visible = false; m.frustumCulled = false; m.renderOrder = 2; this.group.add(m); }
      this.tracers.push({ core, glow, trail, age: 0, from: new THREE.Vector3(), dir: new THREE.Vector3(), len: 0, s: -1, fade: 0 });
    }
    for (let i = 0; i < PUFF_POOL; i++) {
      const mesh = new THREE.Mesh(this.puffGeo, new THREE.MeshBasicMaterial({ color: '#cccccc', transparent: true, opacity: 0, depthWrite: false }));
      mesh.visible = false;
      this.group.add(mesh);
      this.puffs.push({ mesh, life: 0, maxLife: 0.35, vel: new THREE.Vector3() });
    }
    for (let i = 0; i < FLASH_POOL; i++) {
      const mesh = new THREE.Mesh(this.flashGeo, new THREE.MeshBasicMaterial({ color: '#ffd27a', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
      mesh.visible = false; mesh.renderOrder = 2;
      this.group.add(mesh);
      this.flashes.push({ mesh, life: 0 });
    }
    for (let i = 0; i < D.pool; i++) {
      const mesh = new THREE.Mesh(this.decalGeo, new THREE.MeshBasicMaterial({
        color: '#141414', transparent: true, opacity: 0, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }));
      mesh.visible = false;
      mesh.scale.setScalar(D.size);
      this.group.add(mesh);
      this.decals.push({ mesh, life: 0 });
    }
    scene.add(this.group);
  }

  /** A bright streak that travels from `from` to `to` (bullet tracer). */
  tracer(from: V3, to: V3, color = '#fff3b0', glow = '#ffb347'): void {
    const t = this.tracers[this.tracerIdx];
    this.tracerIdx = (this.tracerIdx + 1) % TRACER_POOL;
    t.from.set(from.x, from.y, from.z);
    t.dir.set(to.x - from.x, to.y - from.y, to.z - from.z);
    t.len = t.dir.length();
    if (t.len < 0.05) { t.s = -1; return; }
    t.dir.divideScalar(t.len);
    t.s = 0; t.fade = T.fade; t.age = 0;
    (t.core.material as THREE.MeshBasicMaterial).color.set(color);
    (t.glow.material as THREE.MeshBasicMaterial).color.set(glow);
    (t.trail.material as THREE.MeshBasicMaterial).color.set(color);
    t.core.quaternion.setFromUnitVectors(this.up, t.dir);
    t.glow.quaternion.copy(t.core.quaternion);
    t.trail.quaternion.copy(t.core.quaternion);
    t.trail.position.copy(t.from);
    // Short shots: start with the whole streak visible so it still reads.
    if (t.len < T.length) t.s = Math.min(t.len, T.speed * T.minLife);
    this.placeTracer(t);
  }

  private placeTracer(t: Tracer): void {
    const head = Math.min(t.s, t.len), tail = Math.max(0, Math.min(t.s - T.length, t.len));
    const seg = head - tail;
    const vis = seg > 0.01;
    t.core.visible = vis; t.glow.visible = vis;
    if (!vis) return;
    this.tmpA.copy(t.from).addScaledVector(t.dir, tail);
    t.core.position.copy(this.tmpA); t.glow.position.copy(this.tmpA);
    t.core.scale.set(T.radius, seg, T.radius);
    t.glow.scale.set(T.glowRadius, seg, T.glowRadius);
    t.trail.scale.set(T.trailRadius, head, T.trailRadius);
    t.trail.visible = t.age < T.trailLife;
  }

  /** A short star-shaped flash (third-person muzzle flash). */
  muzzleFlash(at: V3, color = '#ffd27a'): void {
    const f = this.flashes[this.flashIdx];
    this.flashIdx = (this.flashIdx + 1) % FLASH_POOL;
    f.mesh.position.set(at.x, at.y, at.z);
    f.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    f.mesh.scale.setScalar(M.size);
    (f.mesh.material as THREE.MeshBasicMaterial).color.set(color);
    f.life = M.life;
    f.mesh.visible = true;
  }

  /** A bullet hole flat on the surface at `at` facing `normal`. */
  decal(at: V3, normal: V3): void {
    const d = this.decals[this.decalIdx];
    this.decalIdx = (this.decalIdx + 1) % D.pool;
    d.mesh.position.set(at.x + normal.x * 0.004, at.y + normal.y * 0.004, at.z + normal.z * 0.004);
    this.tmpB.set(at.x + normal.x, at.y + normal.y, at.z + normal.z);
    d.mesh.lookAt(this.tmpB);
    d.mesh.rotateZ(Math.random() * Math.PI);
    d.life = D.life;
    (d.mesh.material as THREE.MeshBasicMaterial).opacity = 0.85;
    d.mesh.visible = true;
  }

  /** A burst of small cubes at a point (bullet impact or character hit). */
  burst(at: V3, normal: V3, color: string, count = 5, speed = 2.5, size: number = FEEDBACK.impact.size): void {
    for (let i = 0; i < count; i++) {
      const p = this.puffs[this.puffIdx];
      this.puffIdx = (this.puffIdx + 1) % PUFF_POOL;
      p.mesh.position.set(at.x + normal.x * 0.03, at.y + normal.y * 0.03, at.z + normal.z * 0.03);
      p.vel.set(normal.x + (Math.random() - 0.5) * 1.6, normal.y + Math.random() * 0.8, normal.z + (Math.random() - 0.5) * 1.6)
        .normalize().multiplyScalar(speed * (0.5 + Math.random() * 0.7));
      (p.mesh.material as THREE.MeshBasicMaterial).color.set(color);
      p.life = p.maxLife = 0.25 + Math.random() * 0.25;
      p.mesh.scale.setScalar(size * (0.6 + Math.random() * 0.8));
      p.mesh.visible = true;
    }
  }

  /** Tracers whose streak is on screen right now (tests / debug). */
  get activeTracers(): number { let n = 0; for (const t of this.tracers) if (t.s >= 0) n++; return n; }
  /** Bullet holes currently shown (tests / debug). */
  get activeDecals(): number { let n = 0; for (const d of this.decals) if (d.life > 0) n++; return n; }

  update(dt: number): void {
    for (const t of this.tracers) {
      if (t.s < 0) continue;
      t.age += dt;
      const tk = Math.max(0, 1 - t.age / T.trailLife);
      (t.trail.material as THREE.MeshBasicMaterial).opacity = T.trailOpacity * tk * tk;
      if (t.age >= T.trailLife) t.trail.visible = false;
      // Head travels to the impact; once there the streak stays put and fades.
      if (t.s < t.len) { t.s = Math.min(t.len, t.s + T.speed * dt); this.placeTracer(t); }
      const reached = t.s >= t.len;
      if (reached) t.fade -= dt;
      const k = reached ? Math.max(0, t.fade / T.fade) : 1;
      (t.core.material as THREE.MeshBasicMaterial).opacity = T.opacity * k;
      (t.glow.material as THREE.MeshBasicMaterial).opacity = T.glowOpacity * k;
      if (reached && t.fade <= 0) {
        t.core.visible = false; t.glow.visible = false;
        if (t.age >= T.trailLife) t.s = -1;
      }
    }
    for (const f of this.flashes) {
      if (f.life <= 0) continue;
      f.life -= dt;
      const m = f.mesh.material as THREE.MeshBasicMaterial;
      if (f.life <= 0) { f.mesh.visible = false; m.opacity = 0; continue; }
      m.opacity = f.life / M.life;
    }
    for (const d of this.decals) {
      if (d.life <= 0) continue;
      d.life -= dt;
      if (d.life <= 0) { d.mesh.visible = false; continue; }
      if (d.life < D.fade) (d.mesh.material as THREE.MeshBasicMaterial).opacity = 0.85 * (d.life / D.fade);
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

  /** Clears every bullet hole (map / round change). */
  clearDecals(): void { for (const d of this.decals) { d.life = 0; d.mesh.visible = false; } }

  dispose(): void {
    this.group.parent?.remove(this.group);
    this.tracerGeo.dispose(); this.puffGeo.dispose(); this.flashGeo.dispose(); this.decalGeo.dispose();
    for (const t of this.tracers) for (const m of [t.core, t.glow, t.trail]) (m.material as THREE.Material).dispose();
    for (const p of this.puffs) (p.mesh.material as THREE.Material).dispose();
    for (const f of this.flashes) (f.mesh.material as THREE.Material).dispose();
    for (const d of this.decals) (d.mesh.material as THREE.Material).dispose();
  }
}
