/**
 * Binds a Combatant (logic) to a CharacterModel (visuals) each frame.
 */
import * as THREE from 'three';
import { CharacterModel } from './CharacterModel';
import type { Combatant } from './Combatant';
import type { CharacterAnimState, CharacterPalette } from './ModelTypes';
import { horizontalSpeed } from '../player/Movement';
import { labelSprite } from '../map/MapBuilder';

export class CharacterView {
  readonly model: CharacterModel;
  private anim: CharacterAnimState = { speed: 0, crouch: 0, pitch: 0, grounded: true, aiming: false, dead: 0 };
  private weaponId = '';
  private tag: THREE.Sprite | null = null;

  constructor(readonly combatant: Combatant, palette: CharacterPalette, scene: THREE.Scene) {
    this.model = new CharacterModel(palette);
    this.model.root.name = `char:${combatant.name}`;
    scene.add(this.model.root);
  }

  /** Floating name tag above the head (allies only); null removes it. */
  setTag(text: string | null, color = '#ffffff'): void {
    if (this.tag) { this.model.root.remove(this.tag); this.tag.material.map?.dispose(); this.tag.material.dispose(); this.tag = null; }
    if (!text) return;
    this.tag = labelSprite(text, color, 0.28);
    this.tag.position.y = 2.15;
    this.tag.material.depthTest = false;
    this.tag.renderOrder = 10;
    this.model.root.add(this.tag);
  }

  update(dt: number): void {
    const c = this.combatant;
    if (this.tag) this.tag.visible = c.alive;
    const w = c.weapon;
    const id = w?.def.id ?? '';
    if (id !== this.weaponId) { this.weaponId = id; this.model.setWeapon(w ? w.def.category : null); }
    const p = c.pos;
    this.model.root.position.set(p.x, p.y, p.z);
    this.model.root.rotation.y = c.yaw;
    const a = this.anim;
    a.speed = horizontalSpeed(c.mover);
    a.crouch = c.mover.crouch;
    a.pitch = c.pitch;
    a.grounded = c.mover.body.grounded;
    a.aiming = c.ads;
    a.dead = c.alive ? 0 : Math.min(1, c.deadTime / 0.6);
    this.model.update(dt, a);
  }

  dispose(): void {
    this.setTag(null);
    this.model.root.parent?.remove(this.model.root);
    this.model.dispose();
  }
}
