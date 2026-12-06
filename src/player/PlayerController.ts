/**
 * Turns human input into actions for the local Combatant: mouse look, movement
 * intent, ADS, weapon switching, reloading, firing and recoil recovery.
 */
import type { InputManager } from '../utils/InputManager';
import type { Combatant } from '../entities/Combatant';
import type { CollisionWorld } from '../physics/CollisionWorld';
import type { ShootingSystem } from '../weapons/ShootingSystem';
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';
import { stepMover, horizontalSpeed, type MoveIntent } from './Movement';
import { GAME } from '../data/game';
import { MOVEMENT } from '../data/movement';
import type { WeaponSlot } from '../data/weapons';
import { clamp, damp } from '../utils/math';
import { cycleSlot, wheelDirection } from './WheelSwitch';
import type { WheelMode } from '../data/controls';

const SLOT_ACTIONS: [Parameters<InputManager['pressed']>[0], WeaponSlot][] = [
  ['slotPrimary', 'primary'], ['slotSecondary', 'secondary'], ['slotMelee', 'melee'], ['slotSpike', 'spike'],
];

export class PlayerController {
  /** Smoothed 0..1 ADS blend for camera zoom and viewmodel. */
  adsBlend = 0;
  sensitivity = 1;
  /** Mouse movement this frame (for viewmodel sway). */
  lookDX = 0;
  lookDY = 0;
  /** True on the frame a shot was fired. */
  firedThisFrame = false;
  /** Set by the game to block input (menus, buy phase freeze). */
  enabled = true;
  /** Buy phase: can look and switch weapons but not move. */
  moveLocked = false;
  /** Outside the live round weapons cannot fire. */
  fireLocked = false;
  /** Scroll-wheel weapon switching setting. */
  wheelMode: WheelMode = 'normal';
  private recoilPitch = 0;
  private recoilYaw = 0;
  private stepDist = 0;
  private readonly intent: MoveIntent = { forward: 0, right: 0, jump: false, walk: false, crouch: false, yaw: 0 };

  constructor(private input: InputManager, private world: CollisionWorld, private shooting: ShootingSystem,
    private bus: EventBus<GameEvents>) {}

  /** Advances the local player by dt. `muzzle` gives the world muzzle point for tracers. */
  update(c: Combatant, dt: number, muzzle: () => { x: number; y: number; z: number }): void {
    this.firedThisFrame = false;
    const mouse = this.input.consumeMouse();
    // Always drain the wheel so notches scrolled in a menu never fire later.
    const wheel = this.input.consumeWheel();
    this.lookDX = mouse.dx; this.lookDY = mouse.dy;
    if (!c.alive) { c.ads = false; this.adsBlend = 0; return; }

    const active = this.enabled;
    // ---- Look (slower while scoped so sniping stays controllable).
    const w = c.weapon;
    const zoom = 1 + (((w?.def.ads.fovScale ?? 1) - 1) * this.adsBlend);
    const sens = GAME.mouseSensitivity * this.sensitivity * zoom;
    if (active) {
      c.yaw -= mouse.dx * sens;
      c.pitch = clamp(c.pitch - mouse.dy * sens, -1.5, 1.5);
    }

    // ---- Weapon switching / reload.
    if (active) {
      let target: WeaponSlot | null = null;
      for (const [action, slot] of SLOT_ACTIONS) if (this.input.pressed(action) && c.loadout[slot]) target = slot;
      // Wheel: not while scoped in, so the wheel never fights the zoom.
      const scoped = !!w?.def.ads.scoped && this.adsBlend > 0.5;
      const dir = scoped ? 0 : wheelDirection(wheel, this.wheelMode);
      if (!target && dir) target = cycleSlot(c.activeSlot, s => !!c.loadout[s], dir);
      if (target && c.activeSlot !== target) {
        c.activeSlot = target;
        c.loadout[target]!.equip();
        this.bus.emit('weaponSwitch', { id: c.id, weaponId: c.loadout[target]!.def.id });
      }
      if (this.input.pressed('reload') && w?.startReload()) this.bus.emit('reloadStart', { id: c.id, weaponId: w.def.id, time: w.def.reloadTime });
    }

    // ---- ADS.
    const canAds = !!w && w.def.category !== 'knife' && w.def.category !== 'spike' && !w.reloading;
    c.ads = active && canAds && this.input.mouseDown(2);
    c.interact = active && this.input.isDown('interact');
    const adsTime = w?.def.ads.time ?? 0.15;
    this.adsBlend = clamp(this.adsBlend + (c.ads ? dt : -dt) / adsTime, 0, 1);

    // ---- Movement.
    const i = this.intent;
    const canMove = active && !this.moveLocked;
    i.forward = canMove ? (this.input.isDown('forward') ? 1 : 0) - (this.input.isDown('back') ? 1 : 0) : 0;
    i.right = canMove ? (this.input.isDown('right') ? 1 : 0) - (this.input.isDown('left') ? 1 : 0) : 0;
    i.jump = canMove && this.input.isDown('jump');
    i.walk = active && this.input.isDown('walk');
    i.crouch = active && this.input.isDown('crouch');
    i.yaw = c.yaw;
    let speedMult = (w?.def.moveSpeedMult ?? 1) * c.status.speedMult();
    if (c.ads) speedMult *= w!.def.ads.moveSpeedMult;
    const m = c.mover;
    stepMover(m, i, this.world, dt, speedMult);
    if (m.justJumped) this.bus.emit('jump', { id: c.id });
    if (m.justLanded) this.bus.emit('land', { id: c.id, speed: 0 });
    // Footsteps: loud when running, silent when walking/crouching (tactical sound cue).
    const hs = horizontalSpeed(m);
    if (m.body.grounded && hs > 0.5) {
      this.stepDist += hs * dt;
      if (this.stepDist > 2.2) {
        this.stepDist = 0;
        this.bus.emit('footstep', { id: c.id, pos: c.pos, loud: !i.walk && !m.crouching && hs > MOVEMENT.walkSpeed + 0.3 });
      }
    }

    // ---- Firing.
    if (w) {
      const trigger = active && !this.fireLocked && this.input.mouseDown(0);
      w.update(dt, trigger);
      const wasReloading = w.reloading;
      if (w.tryFire(trigger)) {
        const res = this.shooting.fire(c, muzzle());
        this.firedThisFrame = true;
        // Recoil kicks the view; ADS reduces it slightly.
        const k = c.ads ? 0.8 : 1;
        c.pitch = clamp(c.pitch + res.recoil.pitch * k, -1.5, 1.5);
        c.yaw += res.recoil.yaw * k;
        this.recoilPitch += res.recoil.pitch * k;
        this.recoilYaw += res.recoil.yaw * k;
        if (w.reloading && !wasReloading) this.bus.emit('reloadStart', { id: c.id, weaponId: w.def.id, time: w.def.reloadTime });
      } else if (!trigger || w.cooldown <= 0) {
        // Recover toward the pre-spray aim once not firing.
        const f = damp(w.def.recoil.recovery, dt);
        const dp = this.recoilPitch * f, dyw = this.recoilYaw * f;
        c.pitch -= dp; c.yaw -= dyw;
        this.recoilPitch -= dp; this.recoilYaw -= dyw;
      }
    }
  }

  /** Clears accumulated recoil (spawn / weapon switch). */
  resetRecoil(): void { this.recoilPitch = 0; this.recoilYaw = 0; }
}
