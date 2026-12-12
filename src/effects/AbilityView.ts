/**
 * Renders ability entities from their generic ShapeDesc (Stage 3b): smokes,
 * projectiles, walls, zones, traps, orbs. Meshes are created when an entity
 * first has a shape and disposed when it disappears; geometry is shared.
 *
 * Shapes with an `fx` are drawn (wholly or partly) with pooled camera-facing
 * sprites from two instanced batches (alpha-blended smoke sorted far → near,
 * and additive glow): 2 draw calls for every ability particle on screen.
 *  - entity-bound sprites are recomputed every frame from the entity (smoke
 *    volumes, telegraphs, halos), so they follow gameplay exactly;
 *  - free particles (flames, sparks, trails, dust, bursts) live in a fixed
 *    ring pool and are simulated here.
 * Nothing here affects gameplay: smoke sight-blocking stays a sphere test in
 * AbilitySystem; the sprites only make it look like smoke.
 */
import * as THREE from 'three';
import type { AbilityEntity, ShapeDesc } from '../abilities/types';
import type { V3 } from '../utils/math';
import { SpriteBatch, TILE_FLAME, TILE_GLOW, TILE_SMOKE_A, bakeRadialTexture, bakeVfxAtlas } from './SpriteBatch';

const GEO = {
  sphere: new THREE.SphereGeometry(0.5, 20, 14),
  box: new THREE.BoxGeometry(1, 1, 1),
  cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 14),
  ring: new THREE.RingGeometry(0.46, 0.5, 48).rotateX(-Math.PI / 2),
  orb: new THREE.IcosahedronGeometry(0.5, 1),
  beam: new THREE.BoxGeometry(1, 0.04, 0.04),
};
const DISC = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

/** fx drawn only with sprites (the plain mesh is hidden). */
const SPRITE_ONLY: ReadonlySet<string> = new Set(['smoke', 'fire', 'flare', 'shock', 'wave', 'darkwave']);

const PARTICLES = 1600;
const TAU = Math.PI * 2;

interface Item {
  mesh: THREE.Mesh; type: ShapeDesc['type']; glow: boolean; seen: boolean;
  fx: ShapeDesc['fx'];
  /** Flat additive glow on the ground (fire). */
  decal: THREE.Mesh | null;
  /** Last position (trails) and distance accumulated toward the next trail puff. */
  lx: number; ly: number; lz: number; hasLast: boolean; trailAcc: number;
  /** Fractional particles owed to the emitter. */
  emit: number;
  /** One-shot flag (wave eruption). */
  done: boolean;
}

interface Particle {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  age: number; life: number; delay: number;
  s0: number; s1: number; rot: number; spin: number;
  r: number; g: number; b: number; a: number;
  tile: number; smoke: boolean; drag: number; grav: number; floor: number; fadeIn: number;
}

/** Deterministic 0..1 hash of (entity, index, salt) for entity-bound sprites. */
function h01(uid: number, i: number, k: number): number {
  let n = (uid * 374761393 + i * 668265263 + k * 1442695041) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n ^= n >>> 16;
  return (n >>> 0) / 4294967295;
}

export class AbilityView {
  private items = new Map<number, Item>();
  private time = 0;
  private atlas = bakeVfxAtlas(128);
  private radial = bakeRadialTexture(64);
  private smoke = new SpriteBatch(1400, this.atlas, true);
  private glow = new SpriteBatch(2200, this.atlas, false);
  private parts: Particle[] = [];
  private partIdx = 0;
  private seed = 0x9e3779b9;
  private col = new THREE.Color();
  private camPos = new THREE.Vector3();
  private camFwd = new THREE.Vector3(0, 0, -1);
  private camera: THREE.Camera | null = null;
  private fwd = { x: 0, y: 0, z: 0 };

  constructor(private scene: THREE.Scene) {
    scene.add(this.smoke.mesh, this.glow.mesh);
    for (let i = 0; i < PARTICLES; i++) {
      this.parts.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 1, life: 0, delay: 0, s0: 0, s1: 0, rot: 0, spin: 0,
        r: 1, g: 1, b: 1, a: 0, tile: 0, smoke: false, drag: 0, grav: 0, floor: -1e5, fadeIn: 0 });
    }
  }

  /** Seeded 0..1 random (mulberry32) — deterministic, no Math.random. */
  private rnd(): number {
    let t = (this.seed = (this.seed + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Live free particles (tests / debug). */
  get activeParticles(): number { let n = 0; for (const p of this.parts) if (p.age < p.life) n++; return n; }
  /** Sprites drawn last frame: [smoke, glow] (tests / debug). */
  get spriteCounts(): [number, number] { return [this.smoke.count, this.glow.count]; }

  /**
   * Syncs meshes and sprites with `entities`. `viewerSquad` hides
   * enemy-only-invisible items (traps). `camera` sorts the smoke and fills
   * the view when it is inside a smoke.
   */
  update(dt: number, entities: readonly AbilityEntity[], viewerSquad: number, camera?: THREE.Camera): void {
    this.time += dt;
    this.camera = camera ?? null;
    if (camera) { camera.getWorldPosition(this.camPos); camera.getWorldDirection(this.camFwd); }
    this.smoke.begin(); this.glow.begin();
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
        it = { mesh, type: s.type, glow, seen: true, fx: undefined, decal: null, lx: e.pos.x, ly: e.pos.y, lz: e.pos.z, hasLast: false, trailAcc: 0, emit: 0, done: false };
        this.items.set(e.uid, it);
      }
      it.seen = true;
      const visible = !s.allyOnly || e.squad === viewerSquad;
      if (s.fx !== it.fx) { it.fx = s.fx; if (visible) this.enter(e, s, it); }
      this.place(e, s, it, visible);
      if (visible) {
        if (s.trail) this.trail(e, s, it);
        if (s.fx) this.drawFx(e, s, it, dt);
      }
      it.lx = e.pos.x; it.ly = e.pos.y; it.lz = e.pos.z; it.hasLast = true;
    }
    for (const [uid, it] of this.items) if (!it.seen) this.drop(uid, it);
    this.simulate(dt);
    this.smoke.flush(this.camera);
    this.glow.flush(null);
  }

  /** Positions the plain mesh (hidden for sprite-only fx). */
  private place(e: AbilityEntity, s: ShapeDesc, it: Item, visible: boolean): void {
    const m = it.mesh, mat = m.material as THREE.MeshBasicMaterial | THREE.MeshLambertMaterial;
    m.visible = visible && !(s.fx && SPRITE_ONLY.has(s.fx));
    if (!m.visible) return;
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

  private drop(uid: number, it: Item): void {
    this.scene.remove(it.mesh);
    (it.mesh.material as THREE.Material).dispose();
    if (it.decal) { this.scene.remove(it.decal); (it.decal.material as THREE.Material).dispose(); }
    this.items.delete(uid);
  }

  /** Removes everything (match reset). */
  clear(): void {
    for (const [uid, it] of this.items) this.drop(uid, it);
    for (const p of this.parts) p.age = p.life = 0;
    this.smoke.begin(); this.glow.begin(); this.smoke.flush(null); this.glow.flush(null);
  }

  /** Ability bus events with no entity of their own (Dash, Overdrive) and bounce sparks. */
  onEvent(abilityId: string, phase: string, pos: V3 | null): void {
    if (!pos) return;
    if (abilityId === 'dash' && phase === 'activate') {
      this.col.set('#ff7a80');
      for (let i = 0; i < 18; i++) {
        const a = this.rnd() * TAU, sp = 3 + this.rnd() * 4;
        this.spawn(pos.x, pos.y + 0.3 + this.rnd() * 1.3, pos.z, Math.cos(a) * sp, (this.rnd() - 0.3) * 1.5, Math.sin(a) * sp,
          0.25 + this.rnd() * 0.15, 0.28, 0.05, TILE_GLOW, false, 0.9, 4);
      }
      this.col.set('#cfc6bc');
      for (let i = 0; i < 8; i++) {
        const a = this.rnd() * TAU, sp = 1.5 + this.rnd() * 1.5;
        this.spawn(pos.x, pos.y + 0.25, pos.z, Math.cos(a) * sp, 0.4, Math.sin(a) * sp, 0.6 + this.rnd() * 0.3, 0.45, 1.4, TILE_SMOKE_A + (i & 1), true, 0.35, 3);
      }
    } else if (abilityId === 'overdrive' && phase === 'activate') {
      this.col.set('#ff2f5f');
      for (let i = 0; i < 26; i++) {
        const a = this.rnd() * TAU, r = 0.4 + this.rnd() * 0.5;
        this.spawn(pos.x + Math.cos(a) * r, pos.y + this.rnd() * 0.4, pos.z + Math.sin(a) * r, Math.cos(a) * 0.6, 3 + this.rnd() * 3, Math.sin(a) * 0.6,
          0.5 + this.rnd() * 0.4, 0.3, 0.05, TILE_GLOW, false, 0.9, 1.5);
      }
    } else if (phase === 'bounce') {
      this.col.set('#ffe7b0');
      for (let i = 0; i < 5; i++) {
        this.spawn(pos.x, pos.y, pos.z, (this.rnd() - 0.5) * 4, 1 + this.rnd() * 2.5, (this.rnd() - 0.5) * 4, 0.2 + this.rnd() * 0.15, 0.12, 0.03, TILE_GLOW, false, 0.9, 2, 9);
      }
    }
  }

  // ---------------------------------------------------------------- particles

  /** Starts a free particle using this.col as its colour. */
  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number,
    tile: number, smoke: boolean, a: number, drag = 0, grav = 0, delay = 0, floor = -1e5, fadeIn = 0.04): void {
    const p = this.parts[this.partIdx];
    this.partIdx = (this.partIdx + 1) % PARTICLES;
    p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz;
    p.age = 0; p.life = life; p.delay = delay; p.s0 = s0; p.s1 = s1;
    p.rot = this.rnd() * TAU; p.spin = (this.rnd() - 0.5) * (smoke ? 0.6 : 2);
    p.r = this.col.r; p.g = this.col.g; p.b = this.col.b; p.a = a;
    p.tile = tile; p.smoke = smoke; p.drag = drag; p.grav = grav; p.floor = floor; p.fadeIn = fadeIn;
  }

  private simulate(dt: number): void {
    for (const p of this.parts) {
      if (p.age >= p.life) continue;
      if (p.delay > 0) { p.delay -= dt; continue; }
      p.age += dt;
      if (p.age >= p.life) continue;
      const damp = Math.max(0, 1 - p.drag * dt);
      p.vx *= damp; p.vy = p.vy * damp - p.grav * dt; p.vz *= damp;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.rot += p.spin * dt;
      const k = p.age / p.life;
      const size = p.s0 + (p.s1 - p.s0) * (1 - (1 - k) * (1 - k));
      const fin = p.fadeIn > 0 ? Math.min(1, p.age / p.fadeIn) : 1;
      const a = p.a * fin * (p.smoke ? 1 - k * k : 1 - k);
      (p.smoke ? this.smoke : this.glow).push(p.x, p.y, p.z, size, p.rot, p.tile, p.r, p.g, p.b, a, p.floor);
    }
  }

  // ---------------------------------------------------------------- per-fx drawing

  /** Forward unit vector of a box (local −Z) / beam (local +X) shape. */
  private forward(s: ShapeDesc, beam: boolean): V3 {
    const y = s.yaw ?? 0, p = s.pitch ?? 0, f = this.fwd;
    if (beam) { f.x = Math.cos(p) * Math.cos(y); f.y = Math.sin(p); f.z = -Math.cos(p) * Math.sin(y); }
    else { f.x = -Math.sin(y) * Math.cos(p); f.y = Math.sin(p); f.z = -Math.cos(y) * Math.cos(p); }
    return f;
  }

  /** One-shot bursts when an entity's fx starts (pop, ignition, blast, hook). */
  private enter(e: AbilityEntity, s: ShapeDesc, it: Item): void {
    const P = e.pos;
    switch (s.fx) {
      case 'flare': {
        this.col.setRGB(1, 1, 1);
        this.spawn(P.x, P.y, P.z, 0, 0, 0, 0.12, 4, 5, TILE_GLOW, false, 1, 0, 0, 0, -1e5, 0);
        this.spawn(P.x, P.y, P.z, 0, 0, 0, 0.4, 1.5, 11, TILE_GLOW, false, 1, 0, 0, 0, -1e5, 0);
        this.col.set('#fff4b0');
        for (let i = 0; i < 40; i++) {
          const u = this.rnd() * 2 - 1, a = this.rnd() * TAU, r = Math.sqrt(1 - u * u), sp = 8 + this.rnd() * 8;
          this.spawn(P.x, P.y, P.z, Math.cos(a) * r * sp, u * sp, Math.sin(a) * r * sp, 0.3 + this.rnd() * 0.25, 0.2, 0.04, TILE_GLOW, false, 1, 5, 4);
        }
        this.col.set('#d9d4c8');
        for (let i = 0; i < 6; i++) {
          this.spawn(P.x, P.y, P.z, (this.rnd() - 0.5) * 2, 0.4 + this.rnd() * 0.5, (this.rnd() - 0.5) * 2, 1.1 + this.rnd() * 0.4, 0.6, 1.9, i & 1, true, 0.28, 1.5, 0, 0, -1e5, 0.1);
        }
        break;
      }
      case 'fire': {
        const ground = P.y - s.size.y / 2;
        this.col.set('#ffb35c');
        this.spawn(P.x, ground + 0.6, P.z, 0, 0, 0, 0.35, 1, 6, TILE_GLOW, false, 1, 0, 0, 0, -1e5, 0);
        for (let i = 0; i < 22; i++) {
          const a = this.rnd() * TAU, sp = 3 + this.rnd() * 4;
          this.spawn(P.x, ground + 0.3, P.z, Math.cos(a) * sp, 3 + this.rnd() * 4, Math.sin(a) * sp, 0.5 + this.rnd() * 0.4, 0.14, 0.04, TILE_GLOW, false, 1, 1.5, 9);
        }
        it.decal = new THREE.Mesh(DISC, new THREE.MeshBasicMaterial({ map: this.radial, color: '#ff5a14', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
        it.decal.renderOrder = 4;
        this.scene.add(it.decal);
        break;
      }
      case 'shock': {
        const f = this.forward(s, false);
        const L = s.size.z, tanH = Math.min(2, s.size.x / (1.2 * Math.max(0.1, L)));
        const rx = Math.cos(s.yaw ?? 0), rz = -Math.sin(s.yaw ?? 0);
        const ox = P.x - f.x * L / 2, oy = P.y - f.y * L / 2, oz = P.z - f.z * L / 2;
        this.col.set(s.color);
        this.spawn(ox + f.x * 0.8, oy + f.y * 0.8, oz + f.z * 0.8, f.x * 4, f.y * 4, f.z * 4, 0.2, 0.8, 2.6, TILE_GLOW, false, 1, 0, 0, 0, -1e5, 0);
        for (let i = 0; i < 66; i++) {
          const front = i < 16;
          const u = front ? (i / 15) * 2 - 1 : this.rnd() * 2 - 1, v = (this.rnd() * 2 - 1) * 0.45;
          let dx = f.x + rx * u * tanH, dy = f.y + v * tanH, dz = f.z + rz * u * tanH;
          const n = Math.hypot(dx, dy, dz) || 1; dx /= n; dy /= n; dz /= n;
          const sp = (L / 0.3) * (front ? 1 : 0.5 + 0.5 * this.rnd());
          this.spawn(ox + dx * 0.6, oy + dy * 0.6, oz + dz * 0.6, dx * sp, dy * sp, dz * sp, front ? 0.3 : 0.3 + this.rnd() * 0.1,
            front ? 1.0 : 0.25, front ? 1.8 : 0.9, TILE_GLOW, false, front ? 0.75 : 0.9, front ? 1.2 : 2.5);
        }
        this.col.set('#cbbfb2');
        for (let i = 0; i < 16; i++) {
          const u = this.rnd() * 2 - 1;
          let dx = f.x + rx * u * tanH, dz = f.z + rz * u * tanH;
          const n = Math.hypot(dx, dz) || 1; dx /= n; dz /= n;
          const sp = (L / 0.6) * (0.4 + 0.6 * this.rnd());
          this.spawn(ox + dx, oy - 0.7, oz + dz, dx * sp, 0.6, dz * sp, 0.7 + this.rnd() * 0.3, 0.5, 2.2, i & 1, true, 0.35, 2.2);
        }
        break;
      }
      case 'rope': {
        const f = this.forward(s, true), L = s.size.x / 2;
        this.col.set(s.color);
        for (let i = 0; i < 12; i++) {
          this.spawn(P.x + f.x * L, P.y + f.y * L, P.z + f.z * L, (this.rnd() - 0.5) * 5 - f.x * 2, (this.rnd() - 0.3) * 4, (this.rnd() - 0.5) * 5 - f.z * 2,
            0.25 + this.rnd() * 0.2, 0.18, 0.04, TILE_GLOW, false, 1, 3, 8);
        }
        break;
      }
      default: break;
    }
  }

  private drawFx(e: AbilityEntity, s: ShapeDesc, it: Item, dt: number): void {
    switch (s.fx) {
      case 'smoke': this.drawSmoke(e, s, it, dt, s.color, s.size.x / 2, s.opacity, s.ground); break;
      case 'fire': this.drawFire(e, s, it, dt); break;
      case 'flash': this.drawFlash(e, s, it, dt); break;
      case 'wave': this.drawWave(e, s, it); break;
      case 'seeker': this.drawSeeker(e, s); break;
      case 'pad': this.drawPad(e, s, it, dt); break;
      case 'rope': this.drawRope(e, s); break;
      case 'vortex': this.drawVortex(e, s); break;
      case 'darkwave': this.drawDarkwave(e, s, it, dt); break;
      default: break;
    }
  }

  /**
   * A billowing smoke volume of radius R: a cluster of big soft puffs spread
   * through the sphere (Fibonacci directions, flattened, drifting and slowly
   * turning), plus wisps curling off the surface. Fills the view from inside.
   */
  private drawSmoke(e: AbilityEntity, _s: ShapeDesc, it: Item, dt: number, color: string, R: number, op: number, ground?: number): void {
    if (R < 0.05 || op <= 0.01) return;
    const P = e.pos, t = this.time, uid = e.uid;
    const floor = ground ?? -1e5;
    this.col.set(color);
    const n = Math.max(8, Math.min(24, Math.round(5 + R * 4)));
    for (let i = 0; i < n; i++) {
      const h1 = h01(uid, i, 1), h2 = h01(uid, i, 2), h3 = h01(uid, i, 3), h4 = h01(uid, i, 4);
      const yN = 1 - 2 * (i + 0.5) / n, rr = Math.sqrt(1 - yN * yN), th = i * 2.39996 + h1 * 0.8;
      const dist = R * (0.28 + 0.4 * h2);
      const wob = t * 0.25 + h3 * TAU;
      const x = P.x + Math.cos(th) * rr * dist + Math.sin(wob) * R * 0.07;
      const y = P.y + yN * dist * 0.72 + Math.sin(wob * 1.3) * R * 0.04;
      const z = P.z + Math.sin(th) * rr * dist + Math.cos(wob * 0.8) * R * 0.07;
      const size = R * (1.05 + 0.45 * h4) * (1 + 0.05 * Math.sin(t * 0.4 + h2 * 6));
      const rot = h1 * TAU + t * (0.04 + 0.08 * h3) * (h4 > 0.5 ? 1 : -1);
      const shade = 0.86 + 0.22 * h2;
      this.smoke.push(x, y, z, size, rot, i & 1, this.col.r * shade, this.col.g * shade, this.col.b * shade, op * 0.88, floor);
    }
    // Wisps curling off the surface.
    it.emit += dt * R * 1.3 * op;
    while (it.emit >= 1) {
      it.emit -= 1;
      const u = this.rnd() * 1.4 - 0.4, a = this.rnd() * TAU, r = Math.sqrt(1 - u * u);
      const dx = Math.cos(a) * r, dz = Math.sin(a) * r;
      this.spawn(P.x + dx * R * 0.85, P.y + u * R * 0.6, P.z + dz * R * 0.85, dx * 0.3, 0.12, dz * 0.3,
        2.6 + this.rnd(), R * 0.45, R * 0.8, TILE_SMOKE_A + (this.rnd() < 0.5 ? 1 : 0), true, 0.32 * op, 0.1, 0, 0, floor, 0.8);
    }
    // Camera inside the volume: a veil right in front of the eye so it reads as smoke, not a hollow cluster.
    if (this.camera) {
      const cx = this.camPos.x - P.x, cy = this.camPos.y - P.y, cz = this.camPos.z - P.z;
      const d = Math.hypot(cx, cy, cz);
      if (d < R * 0.95) {
        const k = Math.min(1, (R * 0.95 - d) / (R * 0.3)) * op;
        const f = this.camFwd;
        this.smoke.push(this.camPos.x + f.x * 0.9, this.camPos.y + f.y * 0.9, this.camPos.z + f.z * 0.9, 5, t * 0.05, TILE_SMOKE_A,
          this.col.r * 0.9, this.col.g * 0.9, this.col.b * 0.9, 0.92 * k);
      }
    }
  }

  /** Burning ground patch: glowing scorch decal, licking flame tongues, embers and a little dark smoke. */
  private drawFire(e: AbilityEntity, s: ShapeDesc, it: Item, dt: number): void {
    const P = e.pos, R = s.size.x / 2, ground = P.y - s.size.y / 2;
    const k = Math.max(0, Math.min(1, s.opacity / 0.55));
    const flick = 0.85 + 0.15 * Math.sin(this.time * 17) * Math.sin(this.time * 7.3);
    if (it.decal) {
      it.decal.position.set(P.x, ground + 0.04, P.z);
      it.decal.scale.set(R * 2.4, 1, R * 2.4);
      (it.decal.material as THREE.MeshBasicMaterial).opacity = 0.9 * k * flick;
    }
    // Low heat haze.
    this.col.set('#ff5a10');
    this.glow.push(P.x, ground + 0.5, P.z, R * 2.2, 0, TILE_GLOW, this.col.r, this.col.g, this.col.b, 0.16 * k * flick);
    it.emit += dt * 34 * R * k;
    let guard = 0;
    while (it.emit >= 1 && guard++ < 40) {
      it.emit -= 1;
      const rr = R * 0.95 * Math.sqrt(this.rnd()), a = this.rnd() * TAU;
      const x = P.x + Math.cos(a) * rr, z = P.z + Math.sin(a) * rr;
      const centre = 1.15 - 0.45 * rr / R;
      const c = this.rnd();
      this.col.set(c < 0.35 ? '#ffd27a' : c < 0.8 ? '#ff7b00' : '#ff3d00');
      this.spawn(x, ground + 0.15, z, (this.rnd() - 0.5) * 0.4, 1.3 + this.rnd() * 1.3, (this.rnd() - 0.5) * 0.4,
        0.45 + this.rnd() * 0.4, (0.55 + 0.55 * this.rnd()) * centre, 0.15, TILE_FLAME, false, 0.85, 0.6, -0.8, 0, ground, 0.08);
      const p = this.parts[(this.partIdx + PARTICLES - 1) % PARTICLES];
      p.rot = (this.rnd() - 0.5) * 0.35; p.spin = 0; // flames stay upright
      const r2 = this.rnd();
      if (r2 < 0.2) {
        this.col.set('#ffb347');
        this.spawn(x, ground + 0.3, z, (this.rnd() - 0.5) * 1.6, 2.5 + this.rnd() * 2.5, (this.rnd() - 0.5) * 1.6,
          1 + this.rnd() * 0.7, 0.09, 0.03, TILE_GLOW, false, 1, 0.6, -0.4);
      } else if (r2 < 0.27) {
        this.col.set('#2e2724');
        this.spawn(x, ground + 1.3, z, (this.rnd() - 0.5) * 0.3, 0.9 + this.rnd() * 0.4, (this.rnd() - 0.5) * 0.3,
          2 + this.rnd() * 0.5, 0.9, 2.6, TILE_SMOKE_A + (this.rnd() < 0.5 ? 1 : 0), true, 0.3 * k, 0.2, 0, 0, -1e5, 0.4);
      }
    }
  }

  /** Flash grenade: hot core + halo; during the windup it swells and strobes, sucking in sparks. */
  private drawFlash(e: AbilityEntity, s: ShapeDesc, it: Item, dt: number): void {
    const P = e.pos, c = s.charge ?? 0, t = this.time;
    const strobe = c > 0 ? 0.5 + 0.5 * Math.sin(t * (28 + 50 * c)) : 0.5 + 0.5 * Math.sin(t * 9);
    this.col.set(s.color);
    const { r, g, b } = this.col;
    // Wide soft bloom (readable at range against a bright sky), halo, and an HDR-white core.
    this.glow.push(P.x, P.y, P.z, 2.2 + c * 4.5 + strobe * c * 2, 0, TILE_GLOW, r * 2.5, g * 2.5, b * 2.5, 0.45 + 0.4 * c);
    this.glow.push(P.x, P.y, P.z, 1.0 + c * 2.4 + strobe * (0.3 + c * 1.2), t * 0.7, TILE_GLOW, r * 3, g * 3, b * 3, 1);
    this.glow.push(P.x, P.y, P.z, 0.5 + c * 0.8, 0, TILE_GLOW, 4, 4, 3.6, 1);
    if (c <= 0) return;
    // Anticipation: sparks drawn inward to the core.
    it.emit += dt * 80 * c;
    this.col.set('#fffbe0');
    while (it.emit >= 1) {
      it.emit -= 1;
      const u = this.rnd() * 2 - 1, a = this.rnd() * TAU, r = Math.sqrt(1 - u * u), d = 1.2 + this.rnd() * 0.6;
      const dx = Math.cos(a) * r, dz = Math.sin(a) * r;
      this.spawn(P.x + dx * d, P.y + u * d, P.z + dz * d, -dx * d / 0.18, -u * d / 0.18, -dz * d / 0.18, 0.18, 0.14, 0.05, TILE_GLOW, false, 1);
    }
  }

  /** Breach Wave / Earthbreaker: glowing lane rails + travelling pulses while charging, a rolling eruption on trigger. */
  private drawWave(e: AbilityEntity, s: ShapeDesc, it: Item): void {
    const f = this.forward(s, false), P = e.pos, L = s.size.z, W = s.size.x, op = s.opacity, t = this.time;
    const rx = Math.cos(s.yaw ?? 0), rz = -Math.sin(s.yaw ?? 0);
    const ox = P.x - f.x * L / 2, oy = P.y - f.y * L / 2, oz = P.z - f.z * L / 2;
    const erupted = s.size.y > 1;
    this.col.set(s.color);
    const { r, g, b } = this.col;
    const c = Math.max(0, Math.min(1, (op - 0.15) / 0.35));
    const steps = Math.min(24, Math.max(4, Math.round(L / 1.4)));
    for (let j = 0; j <= steps; j++) {
      const d = (j / steps) * L, fl = 0.6 + 0.4 * Math.sin(t * 11 + j * 1.7);
      const a = (erupted ? op : 0.3 + 0.6 * c) * fl;
      for (let side = -1; side <= 1; side += 2) {
        this.glow.push(ox + f.x * d + rx * side * W / 2, oy + f.y * d - 0.6, oz + f.z * d + rz * side * W / 2, 0.6 + 0.5 * c, 0, TILE_GLOW, r * 1.5, g * 1.5, b * 1.5, a);
      }
    }
    if (!erupted) {
      for (let k = 0; k < 4; k++) {
        const d = ((t * L / 0.9 + k * L / 4) % L);
        this.glow.push(ox + f.x * d, oy + f.y * d - 0.5, oz + f.z * d, Math.min(4, W * 0.7), 0, TILE_GLOW, r, g, b, 0.35 + 0.45 * c);
      }
      return;
    }
    if (it.done) return;
    it.done = true;
    // Eruption rolls down the lane over 0.3 s.
    const big = W > 6;
    for (let d = 0; d <= L; d += 1) {
      const delay = (d / L) * 0.3;
      for (let m = 0; m < (big ? 3 : 3); m++) {
        const lat = (this.rnd() - 0.5) * W;
        const x = ox + f.x * d + rx * lat, y = oy + f.y * d - 0.9, z = oz + f.z * d + rz * lat;
        this.col.set(s.color);
        this.spawn(x, y, z, f.x * 2, 3 + this.rnd() * 3, f.z * 2, 0.5 + this.rnd() * 0.2, 0.8, 2 + W * 0.06, TILE_GLOW, false, 1, 1.5, 4, delay);
        if (big || m === 0) {
          this.col.set(big ? '#8c7259' : '#c7b2a6');
          this.spawn(x, y + 0.3, z, (this.rnd() - 0.5), 1 + this.rnd() * 1.5, (this.rnd() - 0.5), 0.9 + this.rnd() * 0.4,
            big ? 1 : 0.6, big ? 2.6 : 1.6, TILE_SMOKE_A + (m & 1), true, big ? 0.5 : 0.3, 1.5, 0, delay);
        }
        if (big && m === 0) {
          this.col.set('#5a4636');
          this.spawn(x, y + 0.2, z, (this.rnd() - 0.5) * 3, 5 + this.rnd() * 4, (this.rnd() - 0.5) * 3, 0.9, 0.3, 0.25, TILE_SMOKE_A, true, 0.95, 0, 14, delay);
        }
      }
    }
  }

  /** Seeker drone: halo + orbiting motes (trail comes from shape.trail). */
  private drawSeeker(e: AbilityEntity, s: ShapeDesc): void {
    const P = e.pos, t = this.time;
    this.col.set(s.color);
    const { r, g, b } = this.col;
    this.glow.push(P.x, P.y, P.z, 1.1 + 0.2 * Math.sin(t * 9), 0, TILE_GLOW, r, g, b, 0.7);
    for (let i = 0; i < 3; i++) {
      const a = t * 5 + i * TAU / 3;
      this.glow.push(P.x + Math.cos(a) * 0.45, P.y + Math.sin(a * 1.3) * 0.15, P.z + Math.sin(a) * 0.45, 0.16, 0, TILE_GLOW, r, g, b, 0.95);
    }
  }

  /** Launch pad: rotating rim lights, soft halo and motes streaming upward. */
  private drawPad(e: AbilityEntity, s: ShapeDesc, it: Item, dt: number): void {
    const P = e.pos, R = s.size.x / 2, t = this.time;
    this.col.set(s.color);
    const { r, g, b } = this.col;
    this.glow.push(P.x, P.y + 0.2, P.z, R * 2.4, 0, TILE_GLOW, r, g, b, 0.22);
    for (let i = 0; i < 14; i++) {
      const a = t * 1.2 + i * TAU / 14;
      this.glow.push(P.x + Math.cos(a) * R, P.y + 0.1, P.z + Math.sin(a) * R, 0.3, 0, TILE_GLOW, r, g, b, 0.55 + 0.35 * Math.sin(t * 6 + i));
    }
    it.emit += dt * 14;
    while (it.emit >= 1) {
      it.emit -= 1;
      const a = this.rnd() * TAU, rr = R * Math.sqrt(this.rnd());
      this.col.set(s.color);
      this.spawn(P.x + Math.cos(a) * rr, P.y + 0.1, P.z + Math.sin(a) * rr, 0, 2.5 + this.rnd() * 1.5, 0, 0.7 + this.rnd() * 0.3, 0.17, 0.05, TILE_GLOW, false, 0.9);
    }
  }

  /** Grapple line: shimmering beads along the rope and a glowing hook head. */
  private drawRope(e: AbilityEntity, s: ShapeDesc): void {
    const f = this.forward(s, true), P = e.pos, L = s.size.x, t = this.time;
    this.col.set(s.color);
    const { r, g, b } = this.col;
    const n = Math.min(40, Math.max(2, Math.round(L / 0.5)));
    for (let k = 0; k < n; k++) {
      const d = ((k + 0.5) / n - 0.5) * L;
      this.glow.push(P.x + f.x * d, P.y + f.y * d, P.z + f.z * d, 0.16, 0, TILE_GLOW, r, g, b, 0.35 + 0.3 * Math.sin(t * 22 - k * 0.9));
    }
    this.glow.push(P.x + f.x * L / 2, P.y + f.y * L / 2, P.z + f.z * L / 2, 0.7 + 0.1 * Math.sin(t * 15), 0, TILE_GLOW, r, g, b, 0.9);
  }

  /** Gravity well: motes spiralling into the centre. */
  private drawVortex(e: AbilityEntity, s: ShapeDesc): void {
    const P = e.pos, R = s.size.x / 2, t = this.time, op = s.opacity;
    this.col.set(s.color);
    const { r, g, b } = this.col;
    for (let i = 0; i < 48; i++) {
      const h = h01(e.uid, i, 9);
      const frac = 1 - ((t * 0.55 + h) % 1);
      const a = h * TAU + (1 - frac) * 4 + t * 0.6;
      const rr = R * frac;
      const fade = Math.min(1, frac * 4) * Math.min(1, (1 - frac) * 6);
      this.glow.push(P.x + Math.cos(a) * rr, P.y + 0.25 + (1 - frac) * 0.9, P.z + Math.sin(a) * rr, 0.4 + 0.5 * frac, 0, TILE_GLOW, r * 1.4, g * 1.4, b * 1.4, op * fade);
    }
    this.glow.push(P.x, P.y + 0.6, P.z, 1.6 + 0.3 * Math.sin(t * 5), 0, TILE_GLOW, r, g, b, op * 0.45);
  }

  /** Blackout: a dark cloud boiling around the caster, then a ring of dark smoke racing outward. */
  private drawDarkwave(e: AbilityEntity, s: ShapeDesc, it: Item, dt: number): void {
    const P = e.pos, R = s.size.x / 2;
    if (R <= 1.6) {
      this.drawSmoke(e, s, it, dt * 0.5, '#2a2036', R * 1.2, Math.min(1, s.opacity * 1.4), undefined);
      return;
    }
    this.col.set('#1d1528');
    const op = Math.min(1, s.opacity * 1.8);
    const n = 40;
    for (let i = 0; i < n; i++) {
      const a = i * TAU / n + h01(e.uid, i, 5) * 0.2;
      this.smoke.push(P.x + Math.cos(a) * R, P.y + 0.6 + h01(e.uid, i, 6) * 0.8, P.z + Math.sin(a) * R, 2.5 + R * 0.12, a, i & 1,
        this.col.r, this.col.g, this.col.b, op * 0.8);
    }
  }

  /** Trail puffs/sparks dropped along the path since the last frame. */
  private trail(e: AbilityEntity, s: ShapeDesc, it: Item): void {
    if (!it.hasLast) return;
    const dx = e.pos.x - it.lx, dy = e.pos.y - it.ly, dz = e.pos.z - it.lz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1e-4 || dist > 6) return;
    const glow = s.trail === 'glow', spacing = glow ? 0.09 : 0.16;
    it.trailAcc += dist;
    let k = 0;
    if (glow) this.col.set(s.color); else this.col.set('#c3cad4');
    while (it.trailAcc >= spacing && k++ < 12) {
      it.trailAcc -= spacing;
      const f = 1 - it.trailAcc / dist;
      const x = it.lx + dx * f, y = it.ly + dy * f, z = it.lz + dz * f;
      if (glow) this.spawn(x, y, z, 0, 0, 0, 0.3, Math.max(0.22, s.size.x * 1.7), 0.03, TILE_GLOW, false, 0.85, 0, 0, 0, -1e5, 0);
      else this.spawn(x, y, z, (this.rnd() - 0.5) * 0.3, 0.2, (this.rnd() - 0.5) * 0.3, 0.8, 0.2, 0.7, TILE_SMOKE_A + (k & 1), true, 0.45, 0.5, 0, 0, -1e5, 0.05);
    }
    if (k >= 12) it.trailAcc = 0;
  }

  dispose(): void {
    this.clear();
    this.scene.remove(this.smoke.mesh, this.glow.mesh);
    this.smoke.dispose(); this.glow.dispose();
    this.atlas.dispose(); this.radial.dispose();
  }
}
