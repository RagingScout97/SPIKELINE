/**
 * Top-level orchestrator: owns every system and runs the frame in a fixed order
 *   input → player → match/AI (or training) → effects → camera → HUD → render.
 * Systems talk through the EventBus; Game only wires them together.
 *
 * Modes: 'match' (5v5 spike plant/defuse vs bots, Stage 2) and 'training'
 * (Stage 1 range with dummies).
 */
import * as THREE from 'three';
import { SceneManager } from './SceneManager';
import { EventBus } from './EventBus';
import type { GameEvents } from './events';
import { InputManager } from '../utils/InputManager';
import { CollisionWorld } from '../physics/CollisionWorld';
import { buildMap, type BuiltMap } from '../map/MapBuilder';
import { FOUNDRY } from '../map/maps/foundry';
import type { MapDef } from '../map/MapTypes';
import { Combatant } from '../entities/Combatant';
import { CharacterView } from '../entities/CharacterView';
import { PlayerController } from '../player/PlayerController';
import { ShootingSystem } from '../weapons/ShootingSystem';
import { WeaponInstance, computeSpread } from '../weapons/WeaponLogic';
import { ViewModel } from '../weapons/ViewModel';
import { Effects } from '../effects/Effects';
import { SpikeView } from '../effects/SpikeView';
import { GameHUD, type HudSnapshot } from '../ui/GameHUD';
import { MatchHUD, type BoardRow, type MatchSnapshot } from '../ui/MatchHUD';
import { MainMenu } from '../ui/MainMenu';
import { BuyMenu, type ItemState } from '../ui/BuyMenu';
import { Minimap, type MinimapMarker } from '../ui/Minimap';
import { AbilityBar, type AbilitySlotView } from '../ui/AbilityBar';
import { AgentSelect } from '../ui/AgentSelect';
import { AbilityView } from '../effects/AbilityView';
import { ABILITY_SLOTS, type AbilitySlot } from '../abilities/types';
import { AGENTS } from '../data/agents';
import type { ShopItemId } from '../data/economy';
import type { Settings } from '../ui/Settings';
import { TrainingRange, type DummyKind } from '../gameplay/TrainingRange';
import { MatchController } from '../gameplay/MatchController';
import { WEAPONS, ARMOR, type WeaponSlot } from '../data/weapons';
import { TEAMS, SKIN_TONES, type TeamId } from '../data/teams';
import { GAME } from '../data/game';
import { RULES } from '../data/rules';
import { makeRng, type Rng } from '../utils/rng';
import { eyeHeight } from '../player/Movement';
import { MASK } from '../physics/CollisionWorld';
import { GameAudio } from '../audio/GameAudio';
import { Synth } from '../audio/Synth';
import { audioContext } from '../hook';

export type GameState = 'menu' | 'playing' | 'paused';
export type GameMode = 'match' | 'training';

const TRAINING_PRIMARIES = ['rifle', 'smg', 'sniper', 'shotgun'] as const;
const DUMMY_KINDS: DummyKind[] = ['static', 'strafe', 'sentry', 'sentry', 'static', 'strafe'];
/** Seconds after death before the camera switches to spectating a teammate. */
const SPECTATE_DELAY = 2;
/** Seconds between minimap "spotted enemy" line-of-sight refreshes. */
const SPOT_INTERVAL = 0.2;
/** Minimap: enemies further than this from every ally are never spotted. */
const SPOT_RANGE = 60;
const SLOT_KEYS: Record<AbilitySlot, string> = { ability1: 'Z', ability2: 'Q', signature: 'E', ultimate: 'X' };
/** Highlight colour for enemies revealed by recon abilities. */
const REVEAL_COLOR = '#ff3040';

export class Game {
  readonly bus = new EventBus<GameEvents>();
  readonly sm: SceneManager;
  readonly input: InputManager;
  readonly world = new CollisionWorld();
  readonly rng: Rng;
  combatants: Combatant[] = [];
  player!: Combatant;
  state: GameState = 'menu';
  mode: GameMode = 'match';
  /** When true (tests / ?manual=1) input works without pointer lock. */
  manual = false;
  match: MatchController | null = null;

  private mapDef: MapDef = FOUNDRY;
  private map: BuiltMap;
  private views: CharacterView[] = [];
  private controller: PlayerController;
  private shooting: ShootingSystem;
  private viewmodel: ViewModel;
  private effects: Effects;
  private spikeView: SpikeView;
  private hud: GameHUD;
  private matchHud: MatchHUD;
  private menu: MainMenu;
  private buyMenu: BuyMenu;
  private abilityBar: AbilityBar;
  private agentSelect: AgentSelect;
  private abilityView: AbilityView;
  /** Agent the human plays (kept for "Play again"). */
  agentId: string = AGENTS[0].id;
  private slotViews: AbilitySlotView[] = [];
  private highlighted = new Set<number>();
  private minimap: Minimap;
  /** Procedural sound output (Web Audio) and the event → sound mapping. */
  readonly synth = new Synth(audioContext);
  private audio: GameAudio;
  private markers: MinimapMarker[] = Array.from({ length: 16 }, () => ({ x: 0, z: 0, kind: 'ally' as const, color: '#fff' }));
  private spotted = new Set<number>();
  private spotTimer = 0;
  private eyeA = { x: 0, y: 0, z: 0 };
  private eyeB = { x: 0, y: 0, z: 0 };
  private training: TrainingRange | null = null;
  private nextId = 1;
  private primaryIdx = 0;
  private time = 0;
  private menuCamAngle = 0;
  private spectateIdx = 0;
  private tmpV = new THREE.Vector3();
  private muzzleOut = { x: 0, y: 0, z: 0 };
  private snapshot: HudSnapshot;
  private matchSnap: MatchSnapshot = { mySide: 'attackers', aliveAtk: 5, aliveDef: 5, spikeText: null, spikeClass: '', progress: null, spectating: null, credits: 0, income: null };

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement, seed: number) {
    this.rng = makeRng(seed);
    this.sm = new SceneManager(canvas);
    this.input = new InputManager(canvas);
    this.sm.setAtmosphere(this.mapDef.skyColor, this.mapDef.fogColor);
    this.map = buildMap(this.mapDef, this.world, this.sm.scene);
    this.effects = new Effects(this.sm.scene);
    this.spikeView = new SpikeView(this.sm.scene);
    this.shooting = new ShootingSystem(this.world, this.bus, this.rng, () => this.combatants);
    this.controller = new PlayerController(this.input, this.world, this.shooting, this.bus);
    this.viewmodel = new ViewModel(this.sm.viewScene, TEAMS.attackers.primary);

    // ---- UI.
    this.hud = new GameHUD(uiRoot, this.bus, () => this.player?.id ?? -1, (id) => {
      const c = this.combatants.find(x => x.id === id);
      return c ? { name: c.name, team: c.team } : null;
    });
    this.hud.positionOf = (id) => { const c = this.combatants.find(x => x.id === id); return c ? { x: c.pos.x, z: c.pos.z } : null; };
    this.hud.el.classList.add('hidden');
    this.matchHud = new MatchHUD(uiRoot, () => this.startMatch(), () => this.quitToMenu());
    this.matchHud.setVisible(false);
    this.menu = new MainMenu(uiRoot, {
      onPlay: () => { this.menu.show('none'); this.agentSelect.show(true); },
      onTraining: () => this.play('training'),
      onResume: () => this.resume(),
      onQuitToMenu: () => this.quitToMenu(),
      onSettingsChanged: (s) => this.applySettings(s),
    });
    this.buyMenu = new BuyMenu(uiRoot, (id) => this.buyItem(id), (id) => this.sellItem(id), () => this.buyMenu.show(false),
      (slot) => this.buyAbility(slot as AbilitySlot, true), (slot) => this.buyAbility(slot as AbilitySlot, false));
    this.abilityBar = new AbilityBar(uiRoot);
    this.abilityBar.setVisible(false);
    this.agentSelect = new AgentSelect(uiRoot, (id) => { this.agentId = id; this.play('match', id); }, () => this.menu.show('main'));
    this.abilityView = new AbilityView(this.sm.scene);
    this.minimap = new Minimap(uiRoot, this.mapDef);
    this.minimap.setVisible(false);
    this.input.onUnlock = () => {
      this.buyMenu.show(false);
      if (this.state === 'playing' && !this.manual) this.pause();
    };

    // ---- Audio: browsers only start sound after a gesture, so unlock on any click / key press.
    this.audio = new GameAudio(this.bus, this.synth, {
      playerId: () => this.player?.id ?? -1,
      playerTeam: () => this.player?.team ?? 'attackers',
      posOf: (id) => this.combatants.find(c => c.id === id)?.pos ?? null,
      spike: () => this.match ? this.match.spike : null,
      spikeFuse: RULES.spikeTimer,
    });
    const unlockAudio = (): void => this.synth.unlock();
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);

    // ---- Event → effects / announcements.
    this.bus.on('tracer', (e) => {
      const shooter = this.combatants.find(c => c.id === e.shooterId);
      this.effects.tracer(e.from, e.to, shooter?.team === 'defenders' ? '#9fe8ff' : '#fff3b0');
    });
    this.bus.on('impact', (e) => this.effects.burst(e.point, e.normal, '#d8d2c4', 5, 2.2));
    this.bus.on('hit', (e) => this.effects.burst(e.point, { x: 0, y: 1, z: 0 }, e.zone === 'head' ? '#ffd166' : '#ff4d5e', e.zone === 'head' ? 9 : 6, 2.8));
    this.bus.on('weaponSwitch', (e) => {
      if (e.id === this.player?.id) { this.viewmodel.setWeapon(WEAPONS[e.weaponId].category); this.controller.resetRecoil(); }
    });
    this.bus.on('round', (e) => this.onRoundEvent(e));
    this.bus.on('spike', (e) => {
      if (this.mode !== 'match') return;
      if (e.kind === 'planted') this.hud.announce('SPIKE PLANTED', `Site ${e.site}`, '#ff4d5e', 2.5);
      else if (e.kind === 'defused') this.hud.announce('SPIKE DEFUSED', '', '#3dc8ff', 2.5);
    });

    this.snapshot = {
      hp: 100, maxHp: GAME.maxHealth, armor: 0, weaponName: '', ammo: 0, reserve: 0, magSize: 1, reload: -1, spread: 0,
      fovDeg: GAME.fov, scoped: false, alive: true, respawnIn: 0, activeSlot: 'primary', slots: [], yaw: 0, x: 0, z: 0, hint: null,
    };
    this.applySettings(this.menu.settings);
    // Build the match roster up front so the menu backdrop has characters in it.
    this.setupMatch();
  }

  // ---------------------------------------------------------------- roster setup
  private clearRoster(): void {
    for (const v of this.views) v.dispose();
    this.views = [];
    this.combatants = [];
    this.match?.dispose();
    this.match = null;
    this.training = null;
  }

  private createCombatant(name: string, team: TeamId, isPlayer: boolean): Combatant {
    const c = new Combatant(this.nextId++, name, team, isPlayer, GAME.maxHealth);
    this.combatants.push(c);
    if (!isPlayer) {
      const t = TEAMS[team];
      const skin = SKIN_TONES[c.id % SKIN_TONES.length];
      this.views.push(new CharacterView(c, { primary: t.primary, secondary: t.secondary, accent: t.accent, skin }, this.sm.scene));
    } else {
      this.player = c;
    }
    return c;
  }

  private setupMatch(): void {
    this.clearRoster();
    this.mode = 'match';
    this.match = new MatchController(this.bus, this.world, this.shooting, this.mapDef, this.rng,
      { createCombatant: (n, t, p) => this.createCombatant(n, t, p) });
  }

  private setupTraining(): void {
    this.clearRoster();
    this.mode = 'training';
    this.training = new TrainingRange(this.world, this.shooting, this.rng);
    this.createCombatant('You', 'attackers', true);
    this.player.loadout.primary = new WeaponInstance(WEAPONS.rifle);
    this.player.loadout.secondary = new WeaponInstance(WEAPONS.pistol);
    this.player.loadout.melee = new WeaponInstance(WEAPONS.knife);
    this.player.activeSlot = 'primary';
    this.spawnTrainingPlayer();
    this.mapDef.dummies.forEach((p, i) => {
      const kind = DUMMY_KINDS[i % DUMMY_KINDS.length];
      const c = this.createCombatant(`${kind === 'sentry' ? 'Sentry' : 'Dummy'} ${i + 1}`, 'defenders', false);
      if (kind === 'sentry') { c.loadout.secondary = new WeaponInstance(WEAPONS.pistol); c.activeSlot = 'secondary'; }
      else c.health.armor = 25;
      this.training!.add(c, kind, { x: p[0], y: p[1], z: p[2] }, 0);
    });
    this.refreshPlayerVisuals();
  }

  private spawnTrainingPlayer(): void {
    const spawns = this.mapDef.spawns.attackers;
    const s = spawns[Math.floor(this.rng() * spawns.length)];
    this.player.placeAt(s[0], s[1], s[2], Math.PI);
    this.player.health.reset(ARMOR.heavy.value);
    for (const slot of ['primary', 'secondary', 'melee'] as WeaponSlot[]) this.player.loadout[slot]?.refill();
    this.controller.resetRecoil();
    this.bus.emit('spawn', { id: this.player.id });
  }

  /** Viewmodel weapon + sleeve colour + ally name tags follow the player's current side. */
  private refreshPlayerVisuals(): void {
    this.viewmodel.setSleeveColor(TEAMS[this.player.team].primary);
    if (this.player.weapon) this.viewmodel.setWeapon(this.player.weapon.def.category);
    this.controller.resetRecoil();
    for (const v of this.views) {
      const c = v.combatant;
      v.setTag(this.mode === 'match' && c.squad === this.player.squad ? c.name : null, TEAMS[c.team].accent);
    }
  }

  private startMatch(agentId: string = this.agentId): void {
    this.agentId = agentId;
    if (this.mode !== 'match' || !this.match) this.setupMatch();
    this.abilityView.clear();
    this.matchHud.hideResults();
    this.matchHud.setVisible(true);
    this.minimap.setVisible(true);
    this.match!.start(agentId);
    this.setupAbilityHud();
    this.refreshPlayerVisuals();
    this.state = 'playing';
    this.menu.show('none');
    this.input.lock();
  }

  private onRoundEvent(e: GameEvents['round']): void {
    if (this.mode !== 'match' || !this.match) return;
    const m = this.match;
    if (e.kind === 'buyStart') {
      this.refreshPlayerVisuals();
      this.spectateIdx = 0;
      const side = TEAMS[this.player.team];
      this.hud.announce(`ROUND ${e.round}`, `BUY PHASE · YOU ARE ${side.name.toUpperCase()} · B TO BUY`, side.ui, 3);
    } else if (e.kind === 'liveStart') {
      this.buyMenu.show(false);
      this.hud.announce('ROUND START', this.player.team === 'attackers' ? 'Plant the spike at A or B' : 'Defend sites A and B', '#f2f4f8', 2);
    } else if (e.kind === 'roundEnd') {
      const won = e.winner === this.player.team;
      this.buyMenu.show(false);
      // Income is credited by MatchController's listener, which runs after this one.
      queueMicrotask(() => {
        const inc = m.economy.lastIncome.get(this.player.id) ?? 0;
        this.hud.announce(won ? 'ROUND WON' : 'ROUND LOST', `${e.reason ?? ''}${inc ? `  ·  +¤${inc}` : ''}`, won ? '#5dff9d' : '#ff4d5e', RULES.roundEndTime);
      });
    } else if (e.kind === 'sideSwap') {
      this.hud.announce('SWITCHING SIDES', '', '#ffd166', 3);
    } else if (e.kind === 'matchEnd') {
      this.hud.announce(null);
      const won = m.rounds.winner === this.player.squad;
      this.buyMenu.show(false);
      this.matchHud.showResults(won, m.rounds.score, m.rounds.history.map(h => ({ squad: h.winnerSquad, reason: h.reason })), this.boardRows());
      this.input.unlock();
    }
  }

  // ---------------------------------------------------------------- state changes
  /** Starts a mode. Match: with the given agent (defaults to the last one picked). */
  play(mode: GameMode, agentId?: string): void {
    this.agentSelect.show(false);
    if (mode === 'match') {
      this.startMatch(agentId ?? this.agentId);
    } else {
      this.setupTraining();
      this.matchHud.setVisible(false);
      this.minimap.setVisible(false);
      this.buyMenu.show(false);
      this.abilityBar.setVisible(false);
      this.abilityView.clear();
      this.state = 'playing';
      this.menu.show('none');
      this.input.lock();
      this.hud.announce('TRAINING', 'Shoot the dummies · sentries shoot back · B: cycle primary weapon', '#f2f4f8', 3.5);
    }
    this.hud.el.classList.remove('hidden');
  }

  pause(): void {
    if (this.match?.phase === 'matchEnd') return; // results screen has its own buttons
    this.state = 'paused';
    this.menu.show('pause');
  }

  resume(): void {
    this.state = 'playing';
    this.menu.show('none');
    this.input.lock();
  }

  quitToMenu(): void {
    this.state = 'menu';
    this.hud.el.classList.add('hidden');
    this.hud.announce(null);
    this.matchHud.hideResults();
    this.matchHud.setVisible(false);
    this.minimap.setVisible(false);
    this.buyMenu.show(false);
    this.abilityBar.setVisible(false);
    this.abilityBar.setStatus(0, 0);
    this.abilityView.clear();
    this.menu.show('main');
    this.setupMatch();
  }

  applySettings(s: Settings): void {
    this.controller.sensitivity = s.sensitivity;
    this.sm.setBaseFov(s.fov);
    this.snapshot.fovDeg = s.fov;
    this.synth.setVolume(s.volume);
    (this.hud.el.querySelector('#fps') as HTMLElement).style.display = s.showFps ? '' : 'none';
  }

  // ---------------------------------------------------------------- frame
  /** Advances the whole game by dt seconds and renders (unless draw is false). */
  frame(dt: number, draw = true): void {
    dt = Math.min(dt, GAME.maxDeltaTime);
    this.time += dt;
    if (this.state === 'playing') this.tick(dt);
    else this.menuCamera(dt);
    this.effects.update(dt);
    if (this.match) {
      this.spikeView.update(dt, this.match.spike);
      this.abilityView.update(dt, this.match.abilities.entities, this.player.squad);
    }
    for (const v of this.views) v.update(dt);
    this.updateListener();
    this.audio.update(dt);
    if (draw) this.sm.render(this.state === 'playing' && this.player.alive && !this.snapshot.scoped);
    this.input.endFrame();
  }

  private tick(dt: number): void {
    const p = this.player;
    const m = this.match;
    // Buy menu: B toggles it during the buy phase; it closes itself when buying ends.
    const canBuy = !!m && m.phase === 'buy' && p.alive;
    if (!canBuy) this.buyMenu.show(false);
    else if (this.input.pressed('buy')) this.buyMenu.show(!this.buyMenu.open);
    if (this.buyMenu.open) {
      this.buyMenu.setVirtualCursor(this.input.locked);
      const mv = this.input.consumeMouse();
      this.buyMenu.moveCursor(mv.dx, mv.dy);
      if (this.input.mousePressed(0)) this.buyMenu.click(0);
      if (this.input.mousePressed(2)) this.buyMenu.click(2);
    }
    this.controller.enabled = (this.manual || this.input.locked) && m?.phase !== 'matchEnd' && !this.buyMenu.open;
    this.controller.moveLocked = !!m && m.movementLocked;
    this.controller.fireLocked = !!m && !m.combatLive;

    // Training-only: B cycles the primary weapon (the buy menu replaces this in Stage 3).
    if (this.mode === 'training' && this.controller.enabled && this.input.pressed('buy')) {
      this.primaryIdx = (this.primaryIdx + 1) % TRAINING_PRIMARIES.length;
      p.loadout.primary = new WeaponInstance(WEAPONS[TRAINING_PRIMARIES[this.primaryIdx]]);
      p.activeSlot = 'primary';
      p.loadout.primary.equip();
      this.bus.emit('weaponSwitch', { id: p.id, weaponId: p.loadout.primary.def.id });
    }

    if (m && this.controller.enabled && p.alive) {
      for (const slot of ABILITY_SLOTS) if (this.input.pressed(slot)) m.abilities.activate(p, slot);
    }

    this.updateCamera();
    const prevWeapon = p.weapon;
    this.controller.update(p, dt, () => {
      this.viewmodel.muzzleWorld(this.sm.camera, this.tmpV);
      this.muzzleOut.x = this.tmpV.x; this.muzzleOut.y = this.tmpV.y; this.muzzleOut.z = this.tmpV.z;
      return this.muzzleOut;
    });
    if (this.controller.firedThisFrame) this.viewmodel.onShot(p.weapon?.def.category === 'sniper' || p.weapon?.def.category === 'shotgun' ? 1.8 : 1);

    if (m) {
      m.update(dt);
      if (!p.alive && this.input.mousePressed(0)) this.spectateIdx++; // cycle spectate target
    } else if (this.training) {
      if (!p.alive) {
        p.deadTime += dt;
        if (p.deadTime >= GAME.playerRespawnSeconds) this.spawnTrainingPlayer();
      }
      this.training.update(dt, p);
    }
    // Weapon changed outside the controller (spike pickup/plant, round reset).
    if (p.weapon !== prevWeapon && p.weapon) this.viewmodel.setWeapon(p.weapon.def.category);

    this.updateCamera();

    const w = p.weapon;
    const b = p.mover.body;
    this.viewmodel.update(dt, {
      moveFrac: Math.min(1, Math.hypot(b.vel.x, b.vel.z) / 6.2),
      grounded: b.grounded,
      ads: this.controller.adsBlend,
      lookDX: this.controller.lookDX, lookDY: this.controller.lookDY,
      reload: w && w.reloading ? 1 - w.reloadLeft / w.def.reloadTime : -1,
      equip: w && w.equipLeft > 0 ? 1 - w.equipLeft / w.def.equipTime : -1,
      crouch: p.mover.crouch,
    });
    const fovScale = w && p.alive ? 1 + (w.def.ads.fovScale - 1) * this.controller.adsBlend : 1;
    this.sm.setZoom(fovScale);

    this.updateHud(dt);
  }

  /** Living teammate to spectate after death, or null. */
  private spectateTarget(): Combatant | null {
    if (!this.match || this.player.alive || this.player.deadTime < SPECTATE_DELAY) return null;
    const mates = this.combatants.filter(c => c !== this.player && c.alive && c.squad === this.player.squad);
    if (!mates.length) return null;
    return mates[this.spectateIdx % mates.length];
  }

  private updateCamera(): void {
    const p = this.player, cam = this.sm.camera;
    const spec = this.spectateTarget();
    for (const v of this.views) v.model.setVisible(v.combatant !== spec);
    if (spec) {
      cam.position.set(spec.pos.x, spec.pos.y + eyeHeight(spec.mover), spec.pos.z);
      cam.rotation.set(spec.pitch, spec.yaw, 0);
    } else if (p.alive) {
      cam.position.set(p.pos.x, p.pos.y + eyeHeight(p.mover), p.pos.z);
      // Concussed: the view sways.
      const cc = Math.min(1, p.status.concuss);
      cam.rotation.set(p.pitch + Math.sin(this.time * 5.3) * 0.03 * cc, p.yaw + Math.sin(this.time * 3.1) * 0.05 * cc, Math.sin(this.time * 4.2) * 0.06 * cc);
    } else {
      // Death cam: sink to the floor and tilt.
      const k = Math.min(1, p.deadTime / 0.6);
      cam.position.set(p.pos.x, p.pos.y + eyeHeight(p.mover) * (1 - 0.75 * k), p.pos.z);
      cam.rotation.set(p.pitch * (1 - k) - 0.4 * k, p.yaw, 0.5 * k);
    }
    cam.updateMatrixWorld();
  }

  /** Ears follow the camera; world sounds only play in-game. */
  private updateListener(): void {
    this.audio.active = this.state === 'playing';
    const cam = this.sm.camera, e = cam.matrixWorld.elements, l = this.audio.listener;
    l.pos.x = cam.position.x; l.pos.y = cam.position.y; l.pos.z = cam.position.z;
    l.right.x = e[0]; l.right.y = e[1]; l.right.z = e[2];
  }

  private menuCamera(dt: number): void {
    this.menuCamAngle += dt * 0.05;
    const cam = this.sm.camera;
    cam.position.set(Math.sin(this.menuCamAngle) * 70, 45, Math.cos(this.menuCamAngle) * 70);
    cam.lookAt(0, 0, 0);
    this.sm.setZoom(1);
  }

  private fmtTime(t: number): string {
    const s = Math.max(0, Math.ceil(t));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  private updateHud(dt: number): void {
    const p = this.player, w = p.weapon, s = this.snapshot;
    s.hp = p.health.hp; s.armor = p.health.armor;
    s.alive = p.alive || !!this.spectateTarget();
    s.respawnIn = this.mode === 'training' ? GAME.playerRespawnSeconds - p.deadTime : 0;
    s.weaponName = w?.def.name ?? '';
    s.ammo = w?.ammo ?? 0; s.reserve = w?.reserve ?? 0; s.magSize = w?.def.magSize ?? 1;
    s.reload = w && w.reloading ? 1 - w.reloadLeft / w.def.reloadTime : -1;
    s.spread = w ? computeSpread(w.def, w, this.shooting.accuracyOf(p)) : 0;
    s.fovDeg = this.sm.camera.fov;
    s.scoped = p.alive && !!w && w.def.ads.scoped && this.controller.adsBlend > 0.9;
    s.activeSlot = p.activeSlot;
    s.slots = [
      { key: '1', label: p.loadout.primary?.def.name ?? 'Primary', filled: !!p.loadout.primary, slot: 'primary' },
      { key: '2', label: p.loadout.secondary?.def.name ?? 'Secondary', filled: !!p.loadout.secondary, slot: 'secondary' },
      { key: '3', label: 'Knife', filled: !!p.loadout.melee, slot: 'melee' },
      { key: '4', label: 'Spike', filled: !!p.loadout.spike, slot: 'spike' },
    ];
    s.yaw = p.yaw; s.x = p.pos.x; s.z = p.pos.z;
    s.hint = this.manual || this.input.locked ? null : 'Click to capture the mouse';

    const m = this.match;
    if (m && this.mode === 'match') {
      const r = m.rounds, sp = m.spike;
      const mySide = p.team, enemySide: TeamId = mySide === 'attackers' ? 'defenders' : 'attackers';
      const label = r.phase === 'buy' ? `Buy phase · Round ${r.round}` : r.phase === 'planted' ? 'Spike planted' :
        r.phase === 'roundEnd' ? 'Round over' : r.phase === 'matchEnd' ? 'Match over' : `Round ${r.round}`;
      const score = r.score;
      const mine = score[p.squad], theirs = score[p.squad === 0 ? 1 : 0];
      this.hud.setTopBar(mine, theirs, this.fmtTime(r.timeLeft), label, TEAMS[mySide].ui, TEAMS[enemySide].ui);

      // Interaction prompts.
      if (!s.hint && p.alive) {
        if (sp.phase === 'carried' && sp.carrierId === p.id) {
          s.hint = sp.siteAt(p.pos) ? (r.phase === 'live' ? 'Hold F to plant the spike (stand still)' : null) : 'You carry the spike — take it to site A or B';
        } else if (sp.phase === 'planted' && p.team === 'defenders' && Math.hypot(p.pos.x - sp.pos.x, p.pos.z - sp.pos.z) < RULES.spikeInteractRange + 1) {
          s.hint = 'Hold F to defuse (stand still)';
        }
      }
      if (!s.hint && r.phase === 'buy' && p.alive && !this.buyMenu.open) s.hint = 'Press B to open the buy menu';
      const ms = this.matchSnap;
      ms.credits = m.economy.get(p.id);
      ms.income = r.phase === 'buy' ? (m.economy.lastIncome.get(p.id) ?? null) : null;
      this.buyMenu.update({ credits: ms.credits, timeLeft: r.timeLeft, state: this.itemState, abilityState: this.abilityItemState });
      this.drawMinimap(dt);
      this.updateAbilityHud();
      ms.mySide = mySide;
      ms.aliveAtk = m.alive('attackers'); ms.aliveDef = m.alive('defenders');
      if (sp.phase === 'planted') { ms.spikeText = `SPIKE PLANTED · ${sp.site} · ${Math.ceil(sp.timer)}s`; ms.spikeClass = 'planted'; }
      else if (sp.phase === 'carried' && mySide === 'attackers') {
        const carrier = this.combatants.find(c => c.id === sp.carrierId);
        ms.spikeText = carrier === p ? 'YOU HAVE THE SPIKE' : `SPIKE · ${carrier?.name ?? ''}`; ms.spikeClass = 'carried';
      } else if (sp.phase === 'dropped' && mySide === 'attackers') { ms.spikeText = 'SPIKE DROPPED'; ms.spikeClass = 'dropped'; }
      else { ms.spikeText = null; ms.spikeClass = ''; }
      const nearSpike = Math.hypot(p.pos.x - sp.pos.x, p.pos.z - sp.pos.z) < 3;
      if (sp.plantingId === p.id && sp.plantProgress > 0) ms.progress = { label: 'PLANTING', value: sp.plantProgress };
      else if (sp.defusingId === p.id || (sp.phase === 'planted' && sp.defuseProgress > 0 && p.team === 'defenders' && nearSpike))
        ms.progress = { label: sp.defusingId === p.id ? 'DEFUSING' : 'DEFUSE PROGRESS', value: sp.defuseProgress, checkpoint: true };
      else ms.progress = null;
      const spec = this.spectateTarget();
      ms.spectating = spec ? `${spec.name}  (click to switch)` : null;
      this.matchHud.update(ms);
      this.matchHud.showScoreboard(this.input.isDown('scoreboard') && r.phase !== 'matchEnd', this.boardRows(), [mine, theirs], r.round);
    } else {
      this.hud.setTopBar(p.kills, p.deaths, this.fmtTime(this.time), 'Training · Kills / Deaths');
    }
    this.hud.update(dt, s);
  }

  private boardRows(): BoardRow[] {
    const m = this.match!;
    return this.combatants.map(c => {
      const st = m.stats.get(c.id)!;
      return {
        id: c.id, name: c.name, squad: (c.squad === this.player.squad ? 0 : 1) as 0 | 1, team: c.team, alive: c.alive, me: c === this.player,
        kills: st.kills, deaths: st.deaths, assists: st.assists, damage: st.damage,
        weapon: c.loadout.primary?.def.name ?? c.loadout.secondary?.def.name ?? '-',
        credits: c.squad === this.player.squad ? m.economy.get(c.id) : null,
        armor: c.alive ? c.health.armor : 0,
        agent: m.abilities.stateOf(c)?.agent.name ?? '',
      };
    });
  }

  // ---------------------------------------------------------------- buying
  /** Buy-menu state of a shop item for the human (bound once, no per-frame closure). */
  private itemState = (id: ShopItemId): ItemState => {
    const m = this.match!, eco = m.economy, p = this.player;
    if (eco.canSell(p, id)) return 'sell';
    if (eco.owns(p, id)) return 'owned';
    return eco.check(p, id) === 'credits' ? 'poor' : 'buy';
  };

  private abilityItemState = (slot: string): { state: ItemState; charges: number; max: number } => {
    const m = this.match!, st = m.abilities.stateOf(this.player), def = m.abilities.defOf(this.player, slot as AbilitySlot);
    if (!st || !def) return { state: 'poor', charges: 0, max: 0 };
    const i = ABILITY_SLOTS.indexOf(slot as AbilitySlot), charges = st.charges[i];
    const state: ItemState = st.bought[i] > 0 ? 'sell' : charges >= def.maxCharges ? 'owned' : m.economy.get(this.player.id) < def.price ? 'poor' : 'buy';
    return { state, charges, max: def.maxCharges };
  };

  private buyAbility(slot: AbilitySlot, buy: boolean): void {
    const m = this.match;
    if (!m) return;
    if (buy) m.abilities.buyCharge(this.player, slot, m.economy);
    else m.abilities.sellCharge(this.player, slot, m.economy);
  }

  /** Ability bar + buy-menu ability row for the human's agent. */
  private setupAbilityHud(): void {
    const st = this.match!.abilities.stateOf(this.player);
    if (!st) return;
    this.abilityBar.setAgent(st.agent);
    this.abilityBar.setVisible(true);
    this.slotViews = st.agent.abilities.map(def => ({ def, key: SLOT_KEYS[def.slot], charges: 0, recharge: 0, usable: false }));
    this.buyMenu.setAbilities(st.agent.abilities.filter(a => a.price > 0).map(a => ({
      slot: a.slot, key: SLOT_KEYS[a.slot], name: a.name, price: a.price, description: a.description, color: a.color,
    })), st.agent.name);
  }

  private updateAbilityHud(): void {
    const m = this.match!, p = this.player, ab = m.abilities, st = ab.stateOf(p);
    if (st) {
      for (let i = 0; i < 4; i++) {
        const v = this.slotViews[i];
        if (!v) continue;
        v.charges = st.charges[i];
        v.recharge = i === 2 && st.recharge > 0 && v.def.recharge > 0 ? 1 - st.recharge / v.def.recharge : 0;
        if (i === 3) v.ult = { points: st.ult, cost: v.def.ultPoints ?? 7 };
        v.usable = ab.check(p, v.def.slot) === 'ok' || (!ab.enabled && (i === 3 ? st.ult >= (v.def.ultPoints ?? 7) : st.charges[i] > 0));
      }
      this.abilityBar.update(this.slotViews);
    }
    const alive = p.alive;
    this.abilityBar.setStatus(alive ? p.status.blindAlpha() : 0, alive ? Math.min(1, p.status.nearsight / 0.4) : 0);
    // Enemies revealed by recon glow through the scene for the human.
    for (const v of this.views) {
      const c = v.combatant;
      const want = c.alive && c.squad !== p.squad && c.status.reveal > 0;
      if (want !== this.highlighted.has(c.id)) {
        v.model.setHighlight(want ? REVEAL_COLOR : null);
        if (want) this.highlighted.add(c.id); else this.highlighted.delete(c.id);
      }
    }
  }

  private buyItem(id: ShopItemId): void {
    if (!this.match || this.match.buy(this.player, id) !== 'ok') return;
    if (this.player.weapon) this.bus.emit('weaponSwitch', { id: this.player.id, weaponId: this.player.weapon.def.id });
  }

  private sellItem(id: ShopItemId): void {
    if (!this.match || !this.match.sell(this.player, id)) return;
    if (this.player.weapon) this.bus.emit('weaponSwitch', { id: this.player.id, weaponId: this.player.weapon.def.id });
  }

  /** Allies, self, line-of-sight-spotted enemies and the spike (if your side would know where it is). */
  private drawMinimap(dt: number): void {
    const m = this.match!, p = this.player, sp = m.spike;
    this.spotTimer -= dt;
    if (this.spotTimer <= 0) {
      this.spotTimer = SPOT_INTERVAL;
      this.spotted.clear();
      for (const e of this.combatants) {
        if (!e.alive || e.squad === p.squad) continue;
        e.eye(this.eyeB);
        for (const a of this.combatants) {
          if (!a.alive || a.squad !== p.squad) continue;
          const dx = a.pos.x - e.pos.x, dz = a.pos.z - e.pos.z;
          if (dx * dx + dz * dz > SPOT_RANGE * SPOT_RANGE) continue;
          if (m.abilities.canSee(a.eye(this.eyeA), this.eyeB)) { this.spotted.add(e.id); break; }
        }
      }
    }
    let n = 0;
    const put = (x: number, z: number, kind: MinimapMarker['kind'], color: string, yaw = 0) => {
      if (n >= this.markers.length) return;
      const mk = this.markers[n++];
      mk.x = x; mk.z = z; mk.kind = kind; mk.color = color; mk.yaw = yaw;
    };
    const knowsSpike = sp.phase === 'planted' || (p.team === 'attackers' && sp.phase === 'dropped');
    if (knowsSpike) put(sp.pos.x, sp.pos.z, 'spike', '#ff4d5e');
    for (const c of this.combatants) {
      if (!c.alive || c === p) continue;
      if (c.squad === p.squad) put(c.pos.x, c.pos.z, sp.phase === 'carried' && sp.carrierId === c.id ? 'carrier' : 'ally', TEAMS[c.team].ui);
      else if (this.spotted.has(c.id) || c.status.reveal > 0) put(c.pos.x, c.pos.z, 'enemy', TEAMS[c.team].ui);
    }
    if (p.alive) put(p.pos.x, p.pos.z, 'self', '#ffffff', p.yaw);
    this.minimap.draw(dt, p.team === 'attackers', this.markers, n);
  }

  /** Re-locks the pointer when the player clicks the canvas while playing. */
  handleCanvasClick(): void {
    if (this.state === 'playing' && !this.input.locked && this.match?.phase !== 'matchEnd') this.input.lock();
  }

  /** Read-only summary for the automated test hook. */
  debugState(): Record<string, unknown> {
    const p = this.player;
    const base: Record<string, unknown> = {
      state: this.state, mode: this.mode,
      pos: { ...p.pos }, yaw: p.yaw, pitch: p.pitch, grounded: p.mover.body.grounded, crouch: p.mover.crouch,
      hp: p.health.hp, armor: p.health.armor, alive: p.alive, kills: p.kills, deaths: p.deaths, team: p.team,
      weapon: p.weapon?.def.id, ammo: p.weapon?.ammo, reserve: p.weapon?.reserve, reloading: p.weapon?.reloading,
    };
    if (this.training) base.dummies = this.training.dummies.map(d => ({ name: d.c.name, kind: d.kind, hp: d.c.health.hp, alive: d.c.alive, pos: { ...d.c.pos } }));
    if (this.match) {
      const m = this.match;
      base.round = { phase: m.phase, round: m.rounds.round, timeLeft: m.rounds.timeLeft, score: [...m.rounds.score], history: m.rounds.history.map(h => `${h.winnerSide}:${h.reason}`) };
      base.spike = { phase: m.spike.phase, site: m.spike.site, carrierId: m.spike.carrierId, timer: m.spike.timer };
      base.credits = m.economy.get(p.id);
      const ast = m.abilities.stateOf(p);
      base.agent = p.agentId;
      base.abilities = ast ? { charges: [...ast.charges], ult: ast.ult, recharge: ast.recharge } : null;
      base.status = { blind: p.status.blind, nearsight: p.status.nearsight, reveal: p.status.reveal, concuss: p.status.concuss, move: p.status.move };
      base.entities = m.abilities.entities.map(e => ({ kind: e.kind, state: e.state, pos: { ...e.pos }, blocksSight: e.blocksSight, owner: e.ownerId }));
      base.buyOpen = this.buyMenu.open;
      base.loadout = { primary: p.loadout.primary?.def.id ?? null, secondary: p.loadout.secondary?.def.id ?? null };
      base.aliveCounts = { attackers: m.alive('attackers'), defenders: m.alive('defenders') };
    }
    return base;
  }
}
