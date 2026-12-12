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
import { buildWeaponModel, revolverCylinder } from './WeaponModels';
import { modelOf, type WeaponCategory, type WeaponDef, type WeaponModelKind } from '../data/weapons';
import {
  VM_ADS_SIGHT_DIST, VM_EQUIP, VM_KNIFE, VM_MAG_RELOAD, VM_PLACEMENT, VM_RELOAD_FEEL, VM_REVOLVER_RELOAD, VM_SHELL_RELOAD, VM_SHOT,
} from '../data/viewmodel';
import { DEFAULT_SKIN } from '../data/weaponSkins';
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
/** 0 -> 1 -> 0 bump over [a, a + w]. */
const bump = (t: number, a: number, w: number): number => Math.sin(Math.PI * seg(t, a, a + w));
/** Knife-draw spin pivot: where the right hand holds the grip (holder space, see poseArms). */
const KNIFE_PIVOT = { y: -0.02, z: 0.02 } as const;
const LONG_GUNS: readonly WeaponCategory[] = ['rifle', 'smg', 'sniper', 'shotgun'];
type PartName = 'mag' | 'bolt' | 'slide' | 'pump' | 'shell' | 'cyl';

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
  /** Seconds since the last knife slash started (>= VM_KNIFE.duration = idle). */
  private knifeT = 99;
  /** 1 = forehand (right to left), -1 = backhand; flips every slash. */
  private knifeSide = -1;
  private model: WeaponModelKind = 'pistol';
  /**
   * Skin id for a weapon id (the local player's choice); null = factory.
   * Game wires this to WeaponSkinChoice + Progression.level.
   */
  skinFor: ((weaponId: string) => string) | null = null;
  /** Blowback (1 at the shot, decays) and the fire-cycle clock for pump / bolt. */
  private blow = 0;
  private cycleT = 1;
  private cycleDur = 1;
  private armMat: THREE.MeshLambertMaterial;
  private gloveMat: THREE.MeshLambertMaterial;
  private armR: THREE.Group;
  private armL: THREE.Group;
  private cache = new Map<string, THREE.Group>();
  private tmp = new THREE.Vector3();
  private hand = new THREE.Vector3();
  private dir = new THREE.Vector3();
  /** Camera-space holder position while fully aimed (sight on crosshair). */
  private adsPos: [number, number, number] = [0, 0, 0];
  private parts: Partial<Record<PartName, Part>> = {};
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

  /**
   * Switches the displayed weapon: a weapon definition (its own model and the
   * local player's skin for it) or just a category (factory model).
   * Models are cached per model kind + skin.
   */
  setWeapon(w: WeaponCategory | WeaponDef): void {
    if (this.weapon) this.holder.remove(this.weapon);
    const category = typeof w === 'string' ? w : w.category;
    const kind = typeof w === 'string' ? w : modelOf(w);
    const skin = (typeof w === 'string' ? null : this.skinFor?.(w.id)) ?? DEFAULT_SKIN;
    this.category = category;
    this.model = kind;
    const key = `${kind}:${skin}`;
    let model = this.cache.get(key);
    if (!model) { model = buildWeaponModel(kind, { viewmodel: true, skin }); this.cache.set(key, model); }
    this.weapon = model;
    this.holder.add(model);
    this.muzzle = model.getObjectByName('muzzle') ?? null;
    const aim = model.getObjectByName('aim');
    const dist = VM_ADS_SIGHT_DIST[kind];
    this.adsPos = aim && dist !== undefined
      ? [-aim.position.x, -aim.position.y, -dist - aim.position.z]
      : [...VM_PLACEMENT[category].ads];

    this.parts = {};
    for (const name of ['mag', 'bolt', 'slide', 'pump', 'shell', 'cyl'] as const) {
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
    if (this.category === 'knife') { this.knifeT = 0; this.knifeSide = -this.knifeSide; return; }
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
    this.knifeT = Math.min(99, this.knifeT + dt);
    this.blow *= Math.exp(-VM_SHOT.blowbackReturn * dt);
    this.cycleT = Math.min(1e3, this.cycleT + dt);

    let x = hip[0] + (ads[0] - hip[0]) * a + bobX + this.swayX * swayK;
    let y = hip[1] + (ads[1] - hip[1]) * a + bobY + this.swayY * swayK - s.crouch * 0.01 * (1 - a);
    let z = hip[2] + (ads[2] - hip[2]) * a + this.kick * 0.05;
    let rx = this.kickRot * 0.08, ry = this.swayX * 2 * swayK, rz = 0;

    const t = s.reload;
    if (t >= 0 && this.model === 'revolver') {
      // Cant the gun left to open the cylinder; tip the muzzle up to dump the empties.
      const RV = VM_REVOLVER_RELOAD;
      const k = smooth(seg(t, 0, 0.12)) * (1 - smooth(seg(t, 0.88, 1)));
      x -= 0.03 * k; y += 0.05 * k; rz += 0.45 * k; ry += 0.2 * k;
      rx += RV.dumpPitch * bump(t, RV.dumpStart, RV.dumpEnd - RV.dumpStart);
      y += 0.015 * bump(t, RV.swingIn[1] - 0.04, 0.08); // flick closed
    } else if (t >= 0) {
      // Tilt the gun so the magazine well faces the camera, hold, then tilt back.
      const R = VM_MAG_RELOAD;
      const k = smooth(seg(t, 0, R.tiltIn)) * (1 - smooth(seg(t, R.tiltOut, 1))) * (R.tiltScale[this.category] ?? 1);
      x += R.tiltPos[0] * k; y += R.tiltPos[1] * k; z += R.tiltPos[2] * k;
      rx += R.tiltRot[0] * k; ry += R.tiltRot[1] * k; rz += R.tiltRot[2] * k;
      const feel = VM_RELOAD_FEEL[this.category];
      if (feel) {
        // The new magazine is slapped home, then the bolt / slide snaps forward.
        y += feel.seatJolt * bump(t, R.insertEnd - 0.02, 0.08);
        rx += feel.seatJolt * 3 * bump(t, R.insertEnd - 0.02, 0.08);
        z += feel.chargeJolt * bump(t, R.chargeEnd - 0.01, 0.07);
        rz += feel.roll * k;
      }
    }
    if (s.equip >= 0) {
      const k = 1 - s.equip;
      y -= VM_EQUIP.dropY * k * k; rx -= VM_EQUIP.pitch * k * k;
      if (this.category === 'pistol') rz += VM_EQUIP.pistolTwist * k * k;
      if (LONG_GUNS.includes(this.category)) { rz -= VM_EQUIP.rollIn * k * k; x += 0.08 * k * k; }
    }
    if (this.category === 'knife') {
      const K = VM_KNIFE, u = this.knifeT / K.duration;
      rz += Math.sin(this.bobPhase * 0.5) * K.idleTilt;
      if (u < 1) {
        // Wind up, cut fast across the screen, recover; backhands mirror the forehand.
        let a: number, c: number;
        if (u < K.windEnd) { a = smooth(u / K.windEnd); c = 0; }
        else if (u < K.cutEnd) { const q = seg(u, K.windEnd, K.cutEnd); c = 1 - (1 - q) ** 3; a = 1 - c; }
        else { a = 0; c = 1 - smooth(seg(u, K.cutEnd, 1)); }
        const m = this.knifeSide, W = K.wind, C = K.cut;
        x += m * (W.x * a + C.x * c); y += m * (W.y * a + C.y * c); z += W.z * a + C.z * c;
        rx += m * (W.rx * a + C.rx * c); ry += m * (W.ry * a + C.ry * c); rz += m * (W.rz * a + C.rz * c);
      }
    }
    this.holder.position.set(x, y, z);
    this.holder.rotation.set(rx, ry, rz);
    // Knife draw: the blade spins in the hand (pivot = grip), the arm stays put.
    if (this.weapon) {
      const flip = this.category === 'knife' && s.equip >= 0 ? -Math.PI * 2 * VM_EQUIP.knifeFlips * smooth(1 - s.equip) : 0;
      this.weapon.rotation.set(flip, 0, 0);
      const c = Math.cos(flip), sn = Math.sin(flip), py = KNIFE_PIVOT.y, pz = KNIFE_PIVOT.z;
      // position = pivot - R·pivot, so the grip point does not move.
      this.weapon.position.set(0, py - (c * py - sn * pz), pz - (sn * py + c * pz));
    }

    this.animateMechanism(s.reload, s.equip);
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
  private animateMechanism(reload: number, equip = -1): void {
    const P = this.parts, cat = this.category;
    for (const p of Object.values(P)) {
      p.obj.position.copy(p.rest); p.obj.rotation.set(0, 0, 0);
      p.obj.visible = !p.obj.userData.reloadOnly;
    }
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
    if (equip >= 0 && reload < 0) this.equipCharge(equip);

    if (reload < 0) return;
    if (this.model === 'revolver') { this.revolverReload(reload); return; }
    if (cat === 'shotgun' && this.model === 'shotgun') { this.shellReload(reload); return; }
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

  /** End of the draw: the support hand racks the pump / works the bolt / charging handle. */
  private equipCharge(e: number): void {
    const E = VM_EQUIP, P = this.parts;
    if (e < E.chargeStart || e >= E.chargeEnd || !this.fore) return;
    const u = seg(e, E.chargeStart, E.chargeEnd);
    if (P.pump) {
      const back = Math.sin(Math.PI * u) * VM_SHOT.pumpTravel;
      P.pump.obj.position.z += back;
      this.hand.z += back;
      return;
    }
    const lever = P.slide ?? P.bolt;
    if (!lever || this.model === 'revolver') return;
    if (this.category === 'sniper') { this.boltAction(lever, u, 1); return; }
    const reach = smooth(seg(u, 0, 0.35)) * (1 - smooth(seg(u, 0.75, 1)));
    const pull = Math.sin(Math.PI * seg(u, 0.3, 0.75)) * VM_MAG_RELOAD.chargeTravel;
    lever.obj.position.z = lever.rest.z + pull;
    const ch = this.charge;
    this.hand.lerp(this.tmp.set(ch.x, ch.y, ch.z + pull), reach);
  }

  /** Revolver: swing the cylinder out, speed loader in, swing it closed. */
  private revolverReload(t: number): void {
    const RV = VM_REVOLVER_RELOAD, P = this.parts, cyl = P.cyl, loader = P.mag;
    if (!cyl || !loader || !this.fore) return;
    const open = smooth(seg(t, RV.swingOut[0], RV.swingOut[1])) * (1 - smooth(seg(t, RV.swingIn[0], RV.swingIn[1])));
    cyl.obj.rotation.z = RV.swing * open;
    // Where the cylinder's rear face is when fully swung out.
    const info = revolverCylinder();
    const px = cyl.rest.x, py = cyl.rest.y;
    const vx = info.centre.x - px, vy = info.centre.y - py, ca = Math.cos(RV.swing), sa = Math.sin(RV.swing);
    const tx = px + vx * ca - vy * sa, ty = py + vx * sa + vy * ca;
    const seat = loader.rest.z - 0.022; // rounds fully in the chambers
    const fore = this.fore;
    if (t >= RV.loaderShown && t < RV.loaderGone) {
      loader.obj.visible = true;
      const ins = smooth(seg(t, RV.insertStart, RV.insertEnd));
      const off = RV.loaderOffset * (1 - smooth(seg(t, RV.loaderShown, RV.insertStart)));
      loader.obj.position.set(tx, ty - off, seat + 0.022 * (1 - ins) + off * 0.6);
      this.hand.set(loader.obj.position.x, loader.obj.position.y - 0.01, loader.obj.position.z + 0.06);
      return;
    }
    // Support hand: thumbs the cylinder out, drops away, later pushes it closed.
    const out = this.tmp.set(tx - 0.03, ty - 0.03, info.rearZ + 0.02);
    if (t < RV.loaderShown) {
      const k = smooth(seg(t, 0, RV.swingOut[1])) * (1 - smooth(seg(t, RV.dumpStart, RV.loaderShown)));
      const low = new THREE.Vector3(tx - 0.05, ty - RV.loaderOffset - 0.02, info.rearZ + 0.12);
      this.hand.lerpVectors(low, out, k);
      if (t < RV.dumpStart) this.hand.lerpVectors(fore, out, smooth(seg(t, 0, RV.swingOut[1])));
      return;
    }
    const k = smooth(seg(t, RV.loaderGone, RV.swingIn[1]));
    const k2 = smooth(seg(t, RV.swingIn[1], 1));
    this.hand.lerpVectors(out, fore, k2 > 0 ? k2 : 0);
    if (k2 === 0) this.hand.copy(out).lerp(new THREE.Vector3(info.centre.x - 0.03, info.centre.y - 0.03, info.rearZ + 0.02), k);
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
