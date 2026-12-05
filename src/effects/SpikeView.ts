/**
 * Renders the spike in the world when it is dropped or planted: the primitive
 * spike model, a pulsing red light (faster as detonation nears), a ground ring,
 * and the detonation blast sphere.
 */
import * as THREE from 'three';
import type { SpikeInfo } from '../gameplay/SpikeSystem';
import { buildWeaponModel } from '../weapons/WeaponModels';
import { RULES } from '../data/rules';

export class SpikeView {
  private root = new THREE.Group();
  private model: THREE.Group;
  private light = new THREE.PointLight('#ff3040', 0, 8);
  private ring: THREE.Mesh;
  private blast: THREE.Mesh;
  private blastT = -1;
  private beat = 0;

  constructor(scene: THREE.Scene) {
    this.model = buildWeaponModel('spike');
    this.model.scale.setScalar(1.4);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.6, 0.75, 32),
      new THREE.MeshBasicMaterial({ color: '#ff3040', transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.03;
    this.light.position.y = 0.8;
    this.root.add(this.model, this.light, this.ring);
    this.root.visible = false;
    this.blast = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16),
      new THREE.MeshBasicMaterial({ color: '#ffb070', transparent: true, opacity: 0, depthWrite: false }));
    this.blast.visible = false;
    scene.add(this.root, this.blast);
  }

  update(dt: number, s: SpikeInfo): void {
    const show = s.phase === 'dropped' || s.phase === 'planted' || s.phase === 'defused';
    this.root.visible = show;
    if (show) {
      this.root.position.set(s.pos.x, s.pos.y, s.pos.z);
      const planted = s.phase === 'planted';
      // Beep rate: 1 Hz → 6 Hz over the fuse.
      const urgency = planted ? 1 - s.timer / RULES.spikeTimer : 0;
      this.beat += dt * (planted ? 1 + urgency * 5 : 0.6);
      const pulse = Math.max(0, Math.sin(this.beat * Math.PI * 2)) ** 4;
      this.light.intensity = s.phase === 'defused' ? 0 : planted ? 2 + pulse * 10 : 1 + pulse * 2;
      const rm = this.ring.material as THREE.MeshBasicMaterial;
      rm.color.set(s.phase === 'defused' ? '#3dc8ff' : '#ff3040');
      rm.opacity = s.phase === 'defused' ? 0.6 : 0.3 + pulse * 0.6;
      this.ring.scale.setScalar(1 + pulse * 0.4);
      this.model.rotation.y = planted ? 0 : this.model.rotation.y + dt;
    }
    if (s.phase === 'detonated' && this.blastT < 0) {
      this.blastT = 0;
      this.blast.position.set(s.pos.x, s.pos.y, s.pos.z);
    }
    if (this.blastT >= 0 && this.blastT < 1.5) {
      this.blastT += dt;
      const k = Math.min(1, this.blastT / 0.6);
      this.blast.visible = true;
      this.blast.scale.setScalar(1 + k * RULES.spikeBlastRadius);
      (this.blast.material as THREE.MeshBasicMaterial).opacity = 0.75 * (1 - this.blastT / 1.5);
    } else this.blast.visible = false;
    if (s.phase !== 'detonated') this.blastT = -1;
  }

  dispose(): void {
    this.root.parent?.remove(this.root);
    this.blast.parent?.remove(this.blast);
    this.ring.geometry.dispose(); (this.ring.material as THREE.Material).dispose();
    this.blast.geometry.dispose(); (this.blast.material as THREE.Material).dispose();
  }
}
