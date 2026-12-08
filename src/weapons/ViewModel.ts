/**
 * First-person weapon + arms, drawn in the SceneManager's viewmodel scene.
 * Handles bob, sway, recoil kick, ADS, equip, the muzzle flash and the
 * weapon mechanisms: magazine reloads (old mag drops, the support hand brings
 * a new one, then charges the bolt / slide), shotgun shell loading, pistol
 * slide and rifle bolt blowback, the shotgun pump and the sniper bolt cycle.
 * The viewCamera stays at the origin looking down -Z, so the model's local
 * transform is directly its screen placement. Tunables: src/data/viewmodel.ts.
 */
import * as THREE from 'three';
import { buildWeaponModel } from './WeaponModels';
import type { WeaponCategory } from '../data/weapons';
import { VM_ADS_SIGHT_DIST, VM_EQUIP, VM_MAG_RELOAD, VM_PLACEMENT, VM_SHELL_RELOAD, VM_SHOT } from '../data/viewmodel';
import { damp } from '../utils/math';

export interface ViewModelState {
  /** Horizontal speed fraction (0..1) for bob. */
  moveFrac: number;
  grounded: boolean;
  /** 0..1 ADS blend. */
  ads: number;
  /** Mouse delta this frame (pixels) for sway. */
  lookDX: number;
  lookDY: number;
  /** 0..1 progress of the current reload, or -1. */
  reload: number;
  /** 0..1 progress of the current equip, or -1. */
  equip: number;
  crouch: number;
}

/** 0..1 progress of t through [a, b], clamped. */
function seg(t: number, a: number, b: number): number {
  return t <= a ? 0 : t >= b ? 1 : (t - a) / (b - a);
}
const smooth = (k: number): number => k * k * (3 - 2 * k);

/** Moving part handle: the object and its rest transform. */
interface Part { obj: THREE.Object3D; rest: THREE.Vector3 }

/** One arm: glove at the group origin, sleeve running back along +Z toward the elbow. */
function makeArm(sleeveMat: THREE.Material, gloveMat: THREE.Material, name: string): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.09), gloveMat);
  const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.024, 0.06), gloveMat);
  thumb.position.set(0.03, 0.03, -0.03);
  const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.085, 0.04), gloveMat);
  cuff.position.z = 0.06;
  const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.095, 0.44), sleeveMat);
  sleeve.position.z = 0.3;
  g.add(palm, thumb, cuff, sleeve);
  return g;
}

const _Z = new THREE.Vector3(0, 0, 1);

export class ViewModel {
  /** Root placed in the viewmodel scene. */
  readonly root = new THREE.Group();
  private holder = new THREE.Group();
  private weapon: THREE.Group | null = null;
  private category: WeaponCategory = 'pistol';
  private muzzle: THREE.Object3D | null = null;
  private flash: THREE.Mesh;
  private flashLight: THREE.PointLight;
  private flashTime = 0;
  private kick = 0;
  private kickRot = 0;
  private bobPhase = 0;
  private swayX = 0;
  private swayY = 0;
  private knifeSwing = 0;
  /** Blowback (1 at the shot, decays) and the fire-cycle clock for pump / bolt. */
  private blow = 0;
  private cycleT = 1;
  private cycleDur = 1;
  private armMat: THREE.MeshLambertMaterial;
  private gloveMat: THREE.MeshLambertMaterial;
  private armR: THREE.Group;
  private armL: THREE.Group;
  private cache = new Map<WeaponCategory, THREE.Group>();
  private tmp = new THREE.Vector3();
  private hand = new THREE.Vector3();
  private dir = new THREE.Vector3();
  /** Camera-space holder position while fully aimed (sight on crosshair). */
  private adsPos: [number, number, number] = [0, 0, 0];
  private parts: Partial<Record<'mag' | 'bolt' | 'slide' | 'pump' | 'shell', Part>> = {};
  /** Model-space support-hand points. */
  private fore: THREE.Vector3 | null = null;
  private magBottom = new THREE.Vector3();
  private charge = new THREE.Vector3();

  constructor(scene: THREE.Scene, sleeveColor: string) {
    this.root.name = 'viewmodel';
    this.root.add(this.holder);
    this.armMat = new THREE.MeshLambertMaterial({ color: sleeveColor });
    this.gloveMat = new THREE.MeshLambertMaterial({ color: '#2b2b30' });
    this.armR = makeArm(this.armMat, this.gloveMat, 'handR');
    this.armL = makeArm(this.armMat, this.gloveMat, 'handL');
    this.holder.add(this.armR, this.armL);

    const flashMat = new THREE.MeshBasicMaterial({ color: '#ffd27a', transparent: true, opacity: 0.95, depthWrite: false });
    this.flash = new THREE.Mesh(new THREE.OctahedronGeometry(0.05, 0), flashMat);
    this.flash.visible = false;
    this.flashLight = new THREE.PointLight('#ffb347', 0, 3);
    this.holder.add(this.flash, this.flashLight);
    scene.add(this.root);
  }

  /** Switches the displayed weapon (models are cached per category). */
  setWeapon(category: WeaponCategory): void {
    if (this.weapon) this.holder.remove(this.weapon);
    this.category = category;
    let model = this.cache.get(category);
    if (!model) { model = buildWeaponModel(category, { viewmodel: true }); this.cache.set(category, model); }
    this.weapon = model;
    this.holder.add(model);
    this.muzzle = model.getObjectByName('muzzle') ?? null;
    const aim = model.getObjectByName('aim');
    const dist = VM_ADS_SIGHT_DIST[category];
    this.adsPos = aim && dist !== undefined
      ? [-aim.position.x, -aim.position.y, -dist - aim.position.z]
      : [...VM_PLACEMENT[category].ads];

    this.parts = {};
    for (const name of ['mag', 'bolt', 'slide', 'pump', 'shell'] as const) {
      const obj = model.getObjectByName(name);
      if (!obj) continue;
      const rest = (obj.userData.rest as THREE.Vector3 | undefined) ?? obj.position.clone();
      obj.position.copy(rest); obj.rotation.set(0, 0, 0);
      this.parts[name] = { obj, rest };
    }
    this.blow = 0; this.cycleT = 1;
    // Support hand: the foregrip, or cupping the grip for one-handed guns.
    const fg = model.userData.foregrip as THREE.Vector3 | null;
    this.fore = category === 'knife' || category === 'spike' ? null
      : category === 'pistol' ? new THREE.Vector3(-0.035, -0.05, 0.02)
        : fg ? fg.clone() : null;
    const mag = this.parts.mag;
    if (mag) {
      // Bottom centre of the magazine in model space (its meshes' bounds relative to the model).
      model.updateMatrixWorld(true);
      const inv = new THREE.Matrix4().copy(model.matrixWorld).invert();
      const box = new THREE.Box3(), mb = new THREE.Box3(), rel = new THREE.Matrix4();
      mag.obj.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.computeBoundingBox();
        box.union(mb.copy(m.geometry.boundingBox!).applyMatrix4(rel.multiplyMatrices(inv, m.matrixWorld)));
      });
      box.getCenter(this.magBottom);
      this.magBottom.y = box.min.y;
    }
    const lever = this.parts.slide ?? this.parts.bolt;
    if (lever) {
      this.charge.copy(lever.rest);
      if (category === 'sniper') this.charge.x += 0.07; // bolt knob, right side
      else this.charge.x -= 0.03; // left side of the action
      if (category === 'pistol') this.charge.z += 0.06; // rear serrations
    }
    this.armL.visible = this.fore !== null;
  }

  setSleeveColor(color: string): void { this.armMat.color.set(color); }

  /**
   * Called when a shot is fired: muzzle flash, kick and the mechanism cycle.
   * @param strength  kick multiplier
   * @param cycle     seconds between shots (1 / fireRate): pump and bolt actions fit inside it
   */
  onShot(strength = 1, cycle = 0.1): void {
    if (this.category === 'knife') { this.knifeSwing = 1; return; }
    this.kick = Math.min(1.5, this.kick + 0.6 * strength);
    this.kickRot = Math.min(1.5, this.kickRot + 0.5 * strength);
    this.flashTime = 0.05;
    this.blow = 1;
    this.cycleT = 0;
    this.cycleDur = Math.max(0.05, Math.min(VM_SHOT.maxCycle, cycle));
  }

  /** World-space muzzle position for tracers, using the main camera's transform. */
  muzzleWorld(worldCamera: THREE.Camera, out: THREE.Vector3): THREE.Vector3 {
    if (!this.muzzle) return worldCamera.getWorldPosition(out);
    this.root.updateMatrixWorld();
    this.muzzle.getWorldPosition(this.tmp); // view space (view camera at origin, identity)
    return out.copy(this.tmp).applyMatrix4(worldCamera.matrixWorld);
  }

  update(dt: number, s: ViewModelState): void {
    const hip = VM_PLACEMENT[this.category].hip, ads = this.adsPos;
    const a = s.ads;
    // Bob (only on ground), reduced while aiming.
    if (s.grounded) this.bobPhase += dt * (4 + 6 * s.moveFrac) * (s.moveFrac > 0.05 ? 1 : 0.3);
    const bobAmt = (s.grounded ? 0.012 + 0.018 * s.moveFrac : 0.004) * (1 - a * 0.85);
    const bobX = Math.sin(this.bobPhase) * bobAmt;
    const bobY = -Math.abs(Math.cos(this.bobPhase)) * bobAmt;
    // Sway lags behind mouse look.
    this.swayX += (-s.lookDX * 0.0004 - this.swayX) * damp(10, dt);
    this.swayY += (s.lookDY * 0.0004 - this.swayY) * damp(10, dt);
    const swayK = 1 - a * 0.8;

    this.kick += (0 - this.kick) * damp(14, dt);
    this.kickRot += (0 - this.kickRot) * damp(10, dt);
    this.knifeSwing = Math.max(0, this.knifeSwing - dt * 4);
    this.blow *= Math.exp(-VM_SHOT.blowbackReturn * dt);
    this.cycleT = Math.min(1e3, this.cycleT + dt);

    let x = hip[0] + (ads[0] - hip[0]) * a + bobX + this.swayX * swayK;
    let y = hip[1] + (ads[1] - hip[1]) * a + bobY + this.swayY * swayK - s.crouch * 0.01;
    let z = hip[2] + (ads[2] - hip[2]) * a + this.kick * 0.05;
    let rx = this.kickRot * 0.08, ry = this.swayX * 2 * swayK, rz = 0;

    if (s.reload >= 0) {
      // Tilt the gun so the magazine well faces the camera, hold, then tilt back.
      const R = VM_MAG_RELOAD;
      const k = smooth(seg(s.reload, 0, R.tiltIn)) * (1 - smooth(seg(s.reload, R.tiltOut, 1))) * (R.tiltScale[this.category] ?? 1);
      x += R.tiltPos[0] * k; y += R.tiltPos[1] * k; z += R.tiltPos[2] * k;
      rx += R.tiltRot[0] * k; ry += R.tiltRot[1] * k; rz += R.tiltRot[2] * k;
    }
    if (s.equip >= 0) {
      const k = 1 - s.equip;
      y -= VM_EQUIP.dropY * k * k; rx -= VM_EQUIP.pitch * k * k;
      if (this.category === 'pistol') rz += VM_EQUIP.pistolTwist * k * k;
      if (this.category === 'knife') rx -= Math.PI * 2 * VM_EQUIP.knifeFlips * smooth(k);
    }
    if (this.knifeSwing > 0) {
      const k = Math.sin(this.knifeSwing * Math.PI);
      x -= 0.15 * k; rz += 1.0 * k; ry += 0.6 * k; z -= 0.1 * k;
    }
    this.holder.position.set(x, y, z);
    this.holder.rotation.set(rx, ry, rz);

    this.animateMechanism(s.reload);
    this.poseArms();

    // Muzzle flash.
    if (this.flashTime > 0 && this.muzzle) {
      this.flashTime -= dt;
      this.muzzle.getWorldPosition(this.tmp);
      this.holder.worldToLocal(this.tmp);
      this.flash.position.copy(this.tmp);
      this.flash.rotation.z += 1.3;
      this.flash.visible = true;
      this.flashLight.position.copy(this.tmp);
      this.flashLight.intensity = 3;
    } else {
      this.flash.visible = false;
      this.flashLight.intensity = 0;
    }
  }

  /** Moves the weapon's parts and sets `this.hand` (model space) for the support hand. */
  private animateMechanism(reload: number): void {
    const P = this.parts, cat = this.category;
    for (const p of Object.values(P)) { p.obj.position.copy(p.rest); p.obj.rotation.set(0, 0, 0); }
    if (P.shell) P.shell.obj.visible = false;
    if (P.mag) P.mag.obj.visible = true;
    if (this.fore) this.hand.copy(this.fore);

    // --- per-shot cycle ---
    const u = this.cycleT / this.cycleDur;
    if (P.slide) P.slide.obj.position.z += VM_SHOT.slideTravel * this.blow;
    if (P.bolt && cat !== 'sniper') P.bolt.obj.position.z += VM_SHOT.boltTravel * this.blow;
    if (P.pump && u < 1) {
      const back = Math.sin(Math.PI * seg(u, VM_SHOT.pumpStart, VM_SHOT.pumpEnd)) * VM_SHOT.pumpTravel;
      P.pump.obj.position.z += back;
      this.hand.z += back;
    }
    if (P.bolt && cat === 'sniper' && u < 1) this.boltAction(P.bolt, u, 1);

    if (reload < 0) return;
    if (cat === 'shotgun') { this.shellReload(reload); return; }
    this.magReload(reload);
  }

  /**
   * Sniper bolt: lift, pull back, push forward, lower. `u` runs 0..1 through
   * the five keys in VM_SHOT.boltKeys; `amount` scales the whole motion.
   */
  private boltAction(bolt: Part, u: number, amount: number): void {
    const [k0, k1, k2, k3, k4] = VM_SHOT.boltKeys;
    const lift = smooth(seg(u, k0, k1)) * (1 - smooth(seg(u, k3, k4)));
    const pull = smooth(seg(u, k1, k2)) * (1 - smooth(seg(u, k2, k3)));
    bolt.obj.rotation.z = VM_SHOT.boltLift * lift * amount;
    bolt.obj.position.z = bolt.rest.z + VM_SHOT.boltPull * pull * amount;
  }

  /** Magazine swap + charge, driven by reload progress t. */
  private magReload(t: number): void {
    const R = VM_MAG_RELOAD, P = this.parts, mag = P.mag;
    if (!mag || !this.fore) return;
    // Magazine position.
    let off = 0;
    if (t >= R.dropStart && t < R.dropEnd) { const k = seg(t, R.dropStart, R.dropEnd); off = -R.dropDistance * k * k; }
    else if (t >= R.dropEnd && t < R.newMagShown) mag.obj.visible = false;
    else if (t >= R.newMagShown && t < R.insertEnd) off = -R.newMagOffset * (1 - smooth(seg(t, R.insertStart, R.insertEnd)));
    mag.obj.position.y += off;

    // Support hand keyframes (model space).
    const mb = this.magBottom, fore = this.fore, ch = this.charge;
    const keys: [number, number, number, number][] = [
      [0, fore.x, fore.y, fore.z],
      [R.dropStart, mb.x, mb.y, mb.z],
      [R.dropEnd, mb.x - 0.04, mb.y - 0.12, mb.z + 0.06],
      [R.newMagShown, mb.x, mb.y - R.newMagOffset, mb.z],
      [R.insertStart, mb.x, mb.y - R.newMagOffset, mb.z],
      [R.insertEnd, mb.x, mb.y, mb.z],
      [R.chargeStart - 0.04, ch.x, ch.y, ch.z],
      [R.chargeEnd, ch.x, ch.y, ch.z + R.chargeTravel],
      [1, fore.x, fore.y, fore.z],
    ];
    if (t >= R.insertStart && t < R.insertEnd) {
      this.hand.set(mb.x, mb.y + off, mb.z); // hand stays on the new magazine as it seats
    } else {
      let i = 0;
      while (i < keys.length - 2 && t >= keys[i + 1][0]) i++;
      const [t0, ax, ay, az] = keys[i], [t1, bx, by, bz] = keys[i + 1];
      const k = smooth(seg(t, t0, t1));
      this.hand.set(ax + (bx - ax) * k, ay + (by - ay) * k, az + (bz - az) * k);
    }

    // Charging: slide / bolt goes back with the hand, then snaps home.
    const lever = P.slide ?? P.bolt;
    if (!lever) return;
    if (this.category === 'sniper') {
      // Open the bolt before the swap, close it at the charge.
      const open = smooth(seg(t, 0.02, R.dropStart)) * (1 - smooth(seg(t, R.chargeStart, R.chargeEnd)));
      this.boltAction(lever, 0.42, open);
      return;
    }
    const pull = t >= R.chargeStart && t < R.chargeEnd ? seg(t, R.chargeStart, R.chargeEnd) : 0;
    lever.obj.position.z = lever.rest.z + R.chargeTravel * pull;
  }

  /** Shotgun: load shells one at a time through the loading port. */
  private shellReload(t: number): void {
    const S = VM_SHELL_RELOAD, shell = this.parts.shell;
    if (!shell || !this.fore) return;
    const start = this.tmp.copy(shell.rest).add(new THREE.Vector3(0, -S.shellOffset - 0.03, 0.02));
    if (t < S.start) {
      const k = smooth(t / S.start);
      this.hand.lerpVectors(this.fore, start, k);
      return;
    }
    if (t >= S.end) {
      const k = smooth(seg(t, S.end, 1));
      this.hand.lerpVectors(start, this.fore, k);
      return;
    }
    const v = seg(t, S.start, S.end) * S.shells;
    const f = v - Math.floor(v);
    const up = smooth(seg(f, 0.25, 0.75));
    const off = -S.shellOffset * (1 - up);
    shell.obj.visible = f < 0.8;
    shell.obj.position.y = shell.rest.y + off;
    this.hand.set(shell.rest.x, shell.rest.y + off - 0.03, shell.rest.z + 0.02);
  }

  /** Right hand on the grip; left hand on `this.hand`; sleeves aimed at fixed elbow points. */
  private poseArms(): void {
    this.placeArm(this.armR, this.tmp.set(0, -0.02, 0.02), 0.14, -0.3, 0.42);
    if (this.armL.visible) this.placeArm(this.armL, this.hand, -0.26, -0.34, 0.3);
  }

  private placeArm(arm: THREE.Group, hand: THREE.Vector3, ex: number, ey: number, ez: number): void {
    arm.position.copy(hand);
    this.dir.set(ex - hand.x, ey - hand.y, ez - hand.z).normalize();
    arm.quaternion.setFromUnitVectors(_Z, this.dir);
  }

  setVisible(v: boolean): void { this.root.visible = v; }

  dispose(): void {
    this.root.parent?.remove(this.root);
    for (const arm of [this.armR, this.armL]) arm.traverse(o => (o as THREE.Mesh).geometry?.dispose());
    this.armMat.dispose(); this.gloveMat.dispose();
    this.flash.geometry.dispose(); (this.flash.material as THREE.Material).dispose();
  }
}
