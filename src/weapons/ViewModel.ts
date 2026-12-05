/**
 * First-person weapon + arms, drawn in the SceneManager's viewmodel scene.
 * Handles bob, sway, recoil kick, ADS, reload and equip animations, and the
 * muzzle flash. The viewCamera stays at the origin looking down -Z, so the
 * model's local transform is directly its screen placement.
 */
import * as THREE from 'three';
import { buildWeaponModel } from './WeaponModels';
import type { WeaponCategory } from '../data/weapons';
import { damp } from '../utils/math';

/** Hip / ADS placement per weapon category (camera-space metres). */
const PLACEMENT: Record<WeaponCategory, { hip: [number, number, number]; ads: [number, number, number] }> = {
  rifle: { hip: [0.2, -0.2, -0.42], ads: [0, -0.125, -0.32] },
  smg: { hip: [0.2, -0.2, -0.4], ads: [0, -0.12, -0.3] },
  sniper: { hip: [0.21, -0.21, -0.45], ads: [0, -0.13, -0.3] },
  shotgun: { hip: [0.2, -0.21, -0.42], ads: [0, -0.13, -0.32] },
  pistol: { hip: [0.17, -0.17, -0.38], ads: [0, -0.1, -0.3] },
  knife: { hip: [0.2, -0.22, -0.38], ads: [0.2, -0.22, -0.38] },
  spike: { hip: [0.18, -0.24, -0.42], ads: [0.18, -0.24, -0.42] },
};

/**
 * Aim-down-sights: distance (m) from the eye to the weapon's `aim` marker. The
 * marker is placed exactly on the screen centre, so the sight lines up with
 * the crosshair. Weapons without a marker use PLACEMENT[..].ads.
 */
const ADS_SIGHT_DIST: Partial<Record<WeaponCategory, number>> = {
  rifle: 0.24, smg: 0.24, pistol: 0.36, shotgun: 0.85,
};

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
  private arms: THREE.Group;
  private armMat: THREE.MeshLambertMaterial;
  private gloveMat: THREE.MeshLambertMaterial;
  private cache = new Map<WeaponCategory, THREE.Group>();
  private tmp = new THREE.Vector3();
  /** Camera-space holder position while fully aimed (sight on crosshair). */
  private adsPos: [number, number, number] = [0, 0, 0];

  constructor(scene: THREE.Scene, sleeveColor: string) {
    this.root.name = 'viewmodel';
    this.root.add(this.holder);
    this.armMat = new THREE.MeshLambertMaterial({ color: sleeveColor });
    this.gloveMat = new THREE.MeshLambertMaterial({ color: '#2b2b30' });
    this.arms = new THREE.Group();
    this.holder.add(this.arms);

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
    const dist = ADS_SIGHT_DIST[category];
    this.adsPos = aim && dist !== undefined
      ? [-aim.position.x, -aim.position.y, -dist - aim.position.z]
      : [...PLACEMENT[category].ads];
    this.buildArms(category);
  }

  /** Simple sleeves + gloves holding the weapon (right hand on grip, left on foregrip). */
  private buildArms(category: WeaponCategory): void {
    for (const c of [...this.arms.children]) { this.arms.remove(c); (c as THREE.Mesh).geometry?.dispose(); }
    const sleeve = new THREE.BoxGeometry(0.09, 0.09, 0.42);
    const glove = new THREE.BoxGeometry(0.075, 0.075, 0.1);
    const right = new THREE.Group();
    const rs = new THREE.Mesh(sleeve, this.armMat); rs.position.set(0.03, -0.06, 0.24);
    const rg = new THREE.Mesh(glove, this.gloveMat); rg.position.set(0, -0.03, 0.02);
    right.add(rs, rg); right.rotation.x = 0.25;
    this.arms.add(right);
    if (category !== 'knife' && category !== 'pistol') {
      const fore = category === 'sniper' ? -0.42 : category === 'smg' ? -0.2 : -0.32;
      const left = new THREE.Group();
      const ls = new THREE.Mesh(sleeve, this.armMat); ls.position.set(-0.12, -0.08, 0.2); ls.rotation.y = -0.6;
      const lg = new THREE.Mesh(glove, this.gloveMat); lg.position.set(-0.01, -0.045, 0);
      left.add(ls, lg); left.position.z = fore;
      this.arms.add(left);
    } else if (category === 'pistol') {
      const lg = new THREE.Mesh(glove, this.gloveMat); lg.position.set(-0.05, -0.04, 0.02);
      this.arms.add(lg);
    }
  }

  setSleeveColor(color: string): void { this.armMat.color.set(color); }

  /** Called when a shot is fired: muzzle flash + kick. */
  onShot(strength = 1): void {
    if (this.category === 'knife') { this.knifeSwing = 1; return; }
    this.kick = Math.min(1.5, this.kick + 0.6 * strength);
    this.kickRot = Math.min(1.5, this.kickRot + 0.5 * strength);
    this.flashTime = 0.05;
  }

  /** World-space muzzle position for tracers, using the main camera's transform. */
  muzzleWorld(worldCamera: THREE.Camera, out: THREE.Vector3): THREE.Vector3 {
    if (!this.muzzle) return worldCamera.getWorldPosition(out);
    this.root.updateMatrixWorld();
    this.muzzle.getWorldPosition(this.tmp); // view space (view camera at origin, identity)
    return out.copy(this.tmp).applyMatrix4(worldCamera.matrixWorld);
  }

  update(dt: number, s: ViewModelState): void {
    const hip = PLACEMENT[this.category].hip, ads = this.adsPos;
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

    let x = hip[0] + (ads[0] - hip[0]) * a + bobX + this.swayX * swayK;
    let y = hip[1] + (ads[1] - hip[1]) * a + bobY + this.swayY * swayK - s.crouch * 0.01;
    let z = hip[2] + (ads[2] - hip[2]) * a + this.kick * 0.05;
    let rx = this.kickRot * 0.08, ry = this.swayX * 2 * swayK, rz = 0;

    if (s.reload >= 0) {
      // Dip down and roll during the middle of the reload.
      const k = Math.sin(Math.PI * Math.min(1, s.reload * 1.05));
      y -= 0.12 * k; rx -= 0.5 * k; rz += 0.5 * k;
    }
    if (s.equip >= 0) {
      const k = 1 - s.equip;
      y -= 0.3 * k * k; rx -= 0.8 * k * k;
    }
    if (this.knifeSwing > 0) {
      const k = Math.sin(this.knifeSwing * Math.PI);
      x -= 0.15 * k; rz += 1.0 * k; ry += 0.6 * k; z -= 0.1 * k;
    }
    this.holder.position.set(x, y, z);
    this.holder.rotation.set(rx, ry, rz);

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

  setVisible(v: boolean): void { this.root.visible = v; }

  dispose(): void {
    this.root.parent?.remove(this.root);
    this.armMat.dispose(); this.gloveMat.dispose();
    this.flash.geometry.dispose(); (this.flash.material as THREE.Material).dispose();
  }
}
