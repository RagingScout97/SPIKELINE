/**
 * Binds a Combatant (logic) to a CharacterModel (visuals) each frame.
 */
import * as THREE from 'three';
import { CharacterModel } from './CharacterModel';
import type { Combatant } from './Combatant';
import type { CharacterAnimState, CharacterPalette } from './ModelTypes';
import { horizontalSpeed } from '../player/Movement';
import { labelSprite } from '../map/MapBuilder';
import { kitForSkin, randomSkin, skinById } from '../data/agentSkins';
import { modelOf } from '../data/weapons';

export class CharacterView {
  readonly model: CharacterModel;
  private anim: CharacterAnimState = { speed: 0, crouch: 0, pitch: 0, grounded: true, aiming: false, dead: 0 };
  private weaponId = '';
  /** Skin id per weapon id for this character (set for the local player's own body); null = factory skins. */
  weaponSkin: ((weaponId: string) => string) | null = null;
  private agentId: string | null = null;
  private skinId: string | null = null;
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
    const skin = !w ? undefined : this.weaponSkin ? this.weaponSkin(w.def.id) : c.weaponSkins?.[w.def.id];
    const id = w ? `${w.def.id}:${skin ?? ''}` : '';
    if (id !== this.weaponId) { this.weaponId = id; this.model.setWeapon(w ? modelOf(w.def) : null, skin); }
    if (c.agentId !== this.agentId || c.skinId !== this.skinId) {
      // Bots (and anyone without a skin of their agent) get a random skin of it.
      if (!c.isPlayer && c.agentId && skinById(c.skinId)?.agentId !== c.agentId) c.skinId = randomSkin(c.agentId)?.id ?? '';
      this.agentId = c.agentId;
      this.skinId = c.skinId;
      this.model.setKit(kitForSkin(c.agentId, c.skinId));
    }
    const p = c.pos;
    this.model.root.position.set(p.x, p.y, p.z);
    this.model.root.rotation.y = c.yaw;
    const a = this.anim;
    a.speed = horizontalSpeed(c.mover);
    // Heading of the velocity relative to the facing (same angle convention as yaw).
    const v = c.mover.body.vel;
    a.moveDir = a.speed > 0.2 ? Math.atan2(-v.x, -v.z) - c.yaw : 0;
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
