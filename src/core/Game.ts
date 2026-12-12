/**
 * Top-level orchestrator: owns every system and runs the frame in a fixed order
 *   input → player → match/AI (or training) → effects → camera → HUD → render.
 * Systems talk through the EventBus; Game only wires them together.
 *
 * Modes: 'match' (5v5 spike plant/defuse vs bots, Stage 2), 'training'
 * (dummies + unlimited abilities on the small Crucible arena), 'duel'
 * (1v1 online against a real player, see gameplay/DuelController) and the
 * deathmatch modes 'tdm' / 'ffa' vs bots on the small maps (DeathmatchController).
 * The menu starts any of them through startMatch(config: MatchConfig).
 */
import * as THREE from 'three';
import { SceneManager } from './SceneManager';
import { EventBus } from './EventBus';
import type { GameEvents } from './events';
import { InputManager } from '../utils/InputManager';
import { CollisionWorld } from '../physics/CollisionWorld';
import { buildMap, type BuiltMap } from '../map/MapBuilder';
import { FOUNDRY } from '../map/maps/foundry';
import { matchMap, mapForMode, MATCH_MAPS, SMALL_MAPS } from '../map/maps';
import { MAP_SHOTS, TOUR, type Shot } from '../data/mapShots';
import { ARENA } from '../map/maps/arena';
import { PARKOUR } from '../map/maps/parkour';
import { ParkourRun } from '../gameplay/ParkourRun';
import { AbilitySystem } from '../abilities/AbilitySystem';
import { DuelController, type DuelEvent } from '../gameplay/DuelController';
import { OnlineLobby } from '../ui/OnlineLobby';
import { RelayLink, type NetLink } from '../net/NetLink';
import { quickMatch, hostRoom, joinRoom, normaliseCode, describeError, type Matchmaking } from '../net/PeerMatchmaker';
import { cleanName } from '../net/protocol';
import { DUEL } from '../data/duel';
import type { MapDef } from '../map/MapTypes';
import { Combatant } from '../entities/Combatant';
import { CharacterView } from '../entities/CharacterView';
import { PlayerController } from '../player/PlayerController';
import { ShootingSystem } from '../weapons/ShootingSystem';
import { WeaponInstance, computeSpread } from '../weapons/WeaponLogic';
import { ViewModel } from '../weapons/ViewModel';
import { weaponSkinChoice } from '../gameplay/WeaponSkinChoice';
import { SKINNABLE_WEAPONS } from '../data/weaponSkins';
import { Effects } from '../effects/Effects';
import { SpikeView } from '../effects/SpikeView';
import { GameHUD, type HudSnapshot } from '../ui/GameHUD';
import { MatchHUD, type BoardRow, type MatchSnapshot } from '../ui/MatchHUD';
import { MainMenu } from '../ui/MainMenu';
import { BuyMenu, type ItemState } from '../ui/BuyMenu';
import { Minimap, type MinimapMarker } from '../ui/Minimap';
import { AbilityBar, type AbilitySlotView } from '../ui/AbilityBar';
import type { AgentSelect } from '../ui/AgentSelect';
import { SkinChoice } from '../gameplay/SkinChoice';
import { AbilityView } from '../effects/AbilityView';
import { ABILITY_SLOTS, type AbilitySlot } from '../abilities/types';
import { AGENTS } from '../data/agents';
import type { ShopItemId } from '../data/economy';
import type { Settings } from '../ui/Settings';
import { DEFAULT_BINDINGS, keyLabel, resolveBindings, type Action } from '../data/controls';
import { GRAPHICS } from '../data/graphics';
import { TrainingRange, type DummyKind } from '../gameplay/TrainingRange';
import { TouchControls } from '../ui/TouchControls';
import { isTouchDevice } from '../utils/device';
import { MatchController, type MatchSlot } from '../gameplay/MatchController';
import { NetSession, type GameLink, type StartInfo } from '../net/NetSession';
import { RelayBackend, type NetBackend } from '../net/transport';
import { PeerBackend } from '../net/peerBackend';
import { NetHost, NetClient, type ClientEvent } from '../net/sync';
import { SpikeNetAdapter } from '../gameplay/SpikeNetAdapter';
import { DmNetAdapter } from '../gameplay/DmNetAdapter';
import type { ModeAdapter } from '../net/sync';
import { MODE_INFO } from './matchConfig';
import { DeathmatchController, type DmMode } from '../gameplay/DeathmatchController';
import { DeathmatchHUD, type DmRowInfo } from '../ui/DeathmatchHUD';
import { isHostile } from '../entities/Combatant';
import type { MatchConfig } from './matchConfig';
import { WEAPONS, ARMOR, type WeaponSlot } from '../data/weapons';
import { TEAMS, SKIN_TONES, FFA_COLORS, type TeamId } from '../data/teams';
import { GAME } from '../data/game';
import { MOVEMENT } from '../data/movement';
import { FEEDBACK } from '../data/feedback';
import { RULES } from '../data/rules';
import { makeRng, type Rng } from '../utils/rng';
import { eyeHeight } from '../player/Movement';
import { MASK } from '../physics/CollisionWorld';
import { GameAudio } from '../audio/GameAudio';
import { Synth } from '../audio/Synth';
import { Music } from '../audio/Music';
import { audioContext, params } from '../hook';
import { AccountClient, type StatKind } from '../net/account';
import { Progression, matchXp, parkourXp, type XpAward } from '../gameplay/Progression';
import { XpBanner } from '../ui/XpBanner';

export type GameState = 'menu' | 'playing' | 'paused';
export type GameMode = 'match' | 'training' | 'duel' | 'tdm' | 'ffa';

const TRAINING_PRIMARIES = ['rifle', 'smg', 'sniper', 'shotgun', 'burst', 'marksman', 'lmg', 'autoshotgun'] as const;
const DUMMY_KINDS: DummyKind[] = ['static', 'strafe', 'sentry', 'sentry', 'static', 'strafe'];
/** Seconds after death before the camera switches to spectating a teammate. */
const SPECTATE_DELAY = 2;
/** Seconds between minimap "spotted enemy" line-of-sight refreshes. */
const SPOT_INTERVAL = 0.2;
/** Minimap: enemies further than this from every ally are never spotted. */
const SPOT_RANGE = 60;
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
  /** Online 1v1 (mode 'duel'). */
  duel: DuelController | null = null;
  /** Online room / quick match before the match starts. */
  session: NetSession | null = null;
  /** Online 5v5: this machine hosts (runs the simulation) … */
  netHost: NetHost | null = null;
  /** … or mirrors the host's match. */
  netClient: NetClient | null = null;
  private netLink: GameLink | null = null;
  /** Team Deathmatch / Free for All vs bots (modes 'tdm' / 'ffa'). */
  dm: DeathmatchController | null = null;
  /** Map id requested through startMatch (wins over ?map= and the menu setting). */
  private requestedMap: string | null = null;
  private dmHud: DeathmatchHUD;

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
  /** Background music (off under automation: navigator.webdriver). */
  readonly music = new Music(typeof navigator === 'undefined' || !navigator.webdriver);
  private audio: GameAudio;
  private markers: MinimapMarker[] = Array.from({ length: 16 }, () => ({ x: 0, z: 0, kind: 'ally' as const, color: '#fff' }));
  private spotted = new Set<number>();
  private spotTimer = 0;
  private eyeA = { x: 0, y: 0, z: 0 };
  private eyeB = { x: 0, y: 0, z: 0 };
  private training: TrainingRange | null = null;
  /** Parkour timer while training on a map with a course (Skyrun). */
  private parkour: ParkourRun | null = null;
  /** Seconds until a finished parkour run resets to the start line. */
  private parkourResetIn = 0;
  /** Seconds the game has been playing without holding the mouse (see lockWatchdog). */
  private unlockedFor = 0;
  /** On-screen controls (phones / tablets only). */
  private touch: TouchControls | null = null;
  /** Abilities outside a 5v5 match (training sandbox, duel). */
  private sandboxAbilities: AbilitySystem | null = null;
  private lobby: OnlineLobby;
  /** Player accounts (log in, profile stats, published maps). */
  readonly account: AccountClient;
  /** Level, XP and profile picture (saved in this browser). */
  readonly progress = new Progression((() => { try { return localStorage; } catch { return null; } })());
  /** Skin picked per agent (saved in this browser; agent select changes it). */
  readonly skins = SkinChoice.fromBrowser();
  /** "+XP / level up" banner after a match or parkour finish. */
  private xpBanner!: XpBanner;
  /** Local player's headshot kills since the last match report. */
  private headshotTally = 0;
  private matchmaking: Matchmaking | null = null;
  private uiRoot: HTMLElement;
  private nextId = 1;
  private primaryIdx = 0;
  private time = 0;
  private menuCamAngle = 0;
  /** A fixed menu camera (map picture capture); null = the menu tour. */
  menuShot: Shot | null = null;
  /** Menu tour: current shot and seconds into it. */
  private tourIdx = 0;
  private tourT = 0;
  /** Black overlay faded in and out between tour shots. */
  private menuFade: HTMLDivElement | null = null;
  /** Callout labels of the loaded map (hidden behind the menu). */
  private labelCache: { root: THREE.Object3D; list: THREE.Object3D[] } | null = null;

  /** Callout label sprites of the map currently built. */
  private get labelSprites(): THREE.Object3D[] {
    if (this.labelCache?.root !== this.map.root) {
      const list: THREE.Object3D[] = [];
      this.map.root.traverse((o) => { if ((o as THREE.Sprite).isSprite) list.push(o); });
      this.labelCache = { root: this.map.root, list };
    }
    return this.labelCache.list;
  }
  private spectateIdx = 0;
  private tmpV = new THREE.Vector3();
  private muzzleOut = { x: 0, y: 0, z: 0 };
  private tracerFrom = { x: 0, y: 0, z: 0 };
  private tmpMuzzle = new THREE.Vector3();
  private dmgNumPt = new THREE.Vector3();
  /** View flinch (rad) from taking damage; recovers over time. */
  private flinch = 0;
  private flinchSide = 1;
  /** Player armor last frame (armor-break cue). */
  private lastArmor = 0;
  /** Camera eases up after a step-up / ledge climb (m below the true eye, decays to 0). */
  private camStepOffset = 0;
  private camLastY = NaN;
  private snapshot: HudSnapshot;
  private matchSnap: MatchSnapshot = { mySide: 'attackers', aliveAtk: 5, aliveDef: 5, spikeText: null, spikeClass: '', progress: null, spectating: null, credits: 0, income: null };

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement, seed: number) {
    this.rng = makeRng(seed);
    this.uiRoot = uiRoot;
    const touch = isTouchDevice();
    this.sm = new SceneManager(canvas, touch);
    this.input = new InputManager(canvas);
    this.input.touchMode = touch;
    this.sm.setAtmosphere(this.mapDef.skyColor, this.mapDef.fogColor);
    this.map = buildMap(this.mapDef, this.world, this.sm.scene);
    this.effects = new Effects(this.sm.scene);
    this.spikeView = new SpikeView(this.sm.scene);
    this.shooting = new ShootingSystem(this.world, this.bus, this.rng, () => this.combatants);
    this.controller = new PlayerController(this.input, this.world, this.shooting, this.bus);
    this.viewmodel = new ViewModel(this.sm.viewScene, TEAMS.attackers.primary);
    this.viewmodel.skinFor = (id) => weaponSkinChoice().effectiveId(id, this.progress.level);

    // ---- UI.
    this.hud = new GameHUD(uiRoot, this.bus, () => this.player?.id ?? -1, (id) => {
      const c = this.combatants.find(x => x.id === id);
      return c ? { name: c.name, team: c.team } : null;
    });
    this.hud.positionOf = (id) => { const c = this.combatants.find(x => x.id === id); return c ? { x: c.pos.x, z: c.pos.z } : null; };
    this.hud.el.classList.add('hidden');
    this.matchHud = new MatchHUD(uiRoot, () => (this.netLink ? this.quitToMenu() : this.startSpikeMatch()), () => this.quitToMenu());
    this.dmHud = new DeathmatchHUD(uiRoot, () => { if (this.netLink) this.quitToMenu(); else if (this.dm) this.startDeathmatch(this.dm.mode, null); }, () => this.quitToMenu());
    this.matchHud.setVisible(false);
    // ?api= points the game at another account server (tests).
    this.account = new AccountClient(params.get('api') ?? undefined);
    void this.account.restore();
    this.xpBanner = new XpBanner(uiRoot);
    this.bus.on('kill', (e) => { if (e.killerId === this.player?.id && e.headshot && e.victimId !== e.killerId) this.headshotTally++; });
    this.menu = new MainMenu(uiRoot, {
      onStartMatch: (config) => this.startMatch(config),
      onResume: () => this.resume(),
      onQuitToMenu: () => this.quitToMenu(),
      onSettingsChanged: (s) => this.applySettings(s),
      onOpenEditor: () => this.openEditor?.(),
      onParkour: () => this.playParkour(),
    }, this.account, this.progress);
    this.buyMenu = new BuyMenu(uiRoot, (id) => this.buyItem(id), (id) => this.sellItem(id), () => this.buyMenu.show(false),
      (slot) => this.buyAbility(slot as AbilitySlot, true), (slot) => this.buyAbility(slot as AbilitySlot, false));
    this.abilityBar = new AbilityBar(uiRoot);
    this.abilityBar.setVisible(false);
    this.agentSelect = this.menu.agentSelect;
    this.agentSelect.skins = this.skins;
    this.agentSelect.levelOf = () => this.progress.level;
    this.lobby = new OnlineLobby(uiRoot, {
      onQuickMatch: (name) => this.beginMatchmaking('quick', name),
      onCreateRoom: (name) => this.beginMatchmaking('create', name),
      onJoinRoom: (name, code) => this.beginMatchmaking('join', name, code),
      onCancel: () => { this.cancelMatchmaking(); this.lobby.show('none'); this.menu.show('play'); },
      onBack: () => { this.cancelMatchmaking(); this.lobby.show('none'); this.menu.show('main'); },
      onRematch: () => this.duel?.requestRematch(),
      onLeave: () => this.quitToMenu(),
    }, () => this.account.displayName);
    this.abilityView = new AbilityView(this.sm.scene);
    this.minimap = new Minimap(uiRoot, this.mapDef);
    this.minimap.setVisible(false);
    if (touch) {
      document.documentElement.classList.add('touch');
      const hint = document.createElement('div');
      hint.id = 'rotate-hint';
      hint.innerHTML = '<div>⟳</div>Turn your phone sideways to play';
      document.body.appendChild(hint);
      this.touch = new TouchControls(document.body, this.input, {
        onPause: () => { this.input.unlock(); if (this.state === 'playing' && !this.lobby.isOpen) this.pause(); },
        nextSlotCode: () => this.nextSlotCode(),
      });
    }
    this.input.onUnlock = () => {
      this.buyMenu.show(false);
      if (this.state === 'playing' && !this.manual && !this.lobby.isOpen) this.pause();
    };

    // ---- Audio: browsers only start sound after a gesture, so unlock on any click / key press.
    this.audio = new GameAudio(this.bus, this.synth, {
      playerId: () => this.player?.id ?? -1,
      playerTeam: () => this.player?.team ?? 'attackers',
      posOf: (id) => this.combatants.find(c => c.id === id)?.pos ?? null,
      spike: () => this.match && this.mode === 'match' ? this.match.spike : null,
      spikeFuse: RULES.spikeTimer,
      clear: (a, b) => this.world.lineClear(a, b, MASK.VISION),
    });
    const unlockAudio = (): void => this.synth.unlock();
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);

    // ---- Event → effects / announcements.
    this.bus.on('tracer', (e) => {
      const shooter = this.combatants.find(c => c.id === e.shooterId);
      const from = shooter && shooter !== this.player ? this.gunMuzzle(shooter, this.tracerFrom) : e.from;
      const def = shooter?.team === 'defenders';
      this.effects.tracer(from, e.to, def ? '#c9f3ff' : '#fff6c8', def ? '#3dc8ff' : '#ffb347');
    });
    // Other players' / bots' guns flash once per trigger pull (yours has the viewmodel flash).
    this.bus.on('shot', (e) => {
      const shooter = this.combatants.find(c => c.id === e.shooterId);
      if (!shooter || shooter === this.player) return;
      this.effects.muzzleFlash(this.gunMuzzle(shooter, this.tracerFrom));
    });
    this.bus.on('impact', (e) => {
      this.effects.burst(e.point, e.normal, '#e8dcc0', FEEDBACK.impact.count, FEEDBACK.impact.speed);
      if (!e.owner) this.effects.decal(e.point, e.normal); // ability walls are not decorated
    });
    this.bus.on('hit', (e) => {
      const head = e.zone === 'head';
      this.effects.burst(e.point, { x: 0, y: 1, z: 0 }, head ? '#ffd166' : '#ff4d5e', head ? FEEDBACK.hitBurst.headCount : FEEDBACK.hitBurst.count, FEEDBACK.hitBurst.speed, 0.07);
      this.views.find(v => v.combatant.id === e.victimId)?.model.flashHit(head);
      if (e.attackerId === this.player?.id && e.victimId !== e.attackerId && this.menu.settings.damageNumbers) this.showDamageNumber(e.point, e.damage, head, e.killed);
      if (e.victimId === this.player?.id && e.attackerId !== e.victimId) {
        const H = FEEDBACK.hurt;
        this.flinch = Math.min(H.flinchMax, this.flinch + e.damage * H.flinchPerDamage);
        this.flinchSide = Math.random() < 0.5 ? -1 : 1;
      }
    });
    this.bus.on('ability', (e) => this.abilityView.onEvent(e.abilityId, e.phase, e.pos ?? this.combatants.find(c => c.id === e.id)?.pos ?? null));
    this.bus.on('weaponSwitch', (e) => {
      if (e.id === this.player?.id) { this.viewmodel.setWeapon(WEAPONS[e.weaponId]); this.controller.resetRecoil(); }
    });
    this.bus.on('round', (e) => { if (e.kind === 'buyStart') this.effects.clearDecals(); this.onRoundEvent(e); });
    this.bus.on('dmRespawn', (e) => { if (e.id === this.player?.id) this.refreshPlayerVisuals(); });
    this.bus.on('dmMatchEnd', () => queueMicrotask(() => this.onDeathmatchEnd()));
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
    // Ctrl+W / closing the tab mid-game asks "Leave site?" first.
    addEventListener('beforeunload', this.onBeforeUnload);
    // Build the match roster up front so the menu backdrop has characters in it.
    this.setupMatch();
  }

  // ---------------------------------------------------------------- roster setup
  private clearRoster(): void {
    this.effects.clearDecals();
    for (const v of this.views) v.dispose();
    this.views = [];
    this.combatants = [];
    this.match?.dispose();
    this.match = null;
    this.training = null;
    this.duel?.dispose();
    this.duel = null;
    this.dm?.dispose();
    this.dm = null;
    this.sandboxAbilities?.dispose();
    this.sandboxAbilities = null;
    this.netHost?.dispose();
    this.netHost = null;
    this.netClient?.dispose();
    this.netClient = null;
    this.highlighted.clear();
    // Ids restart per roster, so every machine in an online match numbers combatants alike.
    this.nextId = 1;
  }

  /**
   * A full-screen tool drawn instead of the game while the state is 'menu'
   * (the map editor). Set by whoever opens it; null = normal menu backdrop.
   */
  external: { update(dt: number): void; render(): void } | null = null;
  /** Opens the map editor (installed by main.ts). */
  openEditor: (() => void) | null = null;
  /** When set, quitting a game goes here instead of the main menu (back to the editor). */
  onQuit: (() => void) | null = null;
  /** Map for training / walk tests; null = Crucible with dummies. */
  private trainingMap: MapDef | null = null;

  /** Shows a full-screen tool (the editor) over the menu; `onQuit` runs when a test game started from it ends. */
  enterTool(tool: { update(dt: number): void; render(): void }, onQuit: () => void): void {
    this.external = tool;
    this.onQuit = onQuit;
    this.menu.show('none');
  }

  /** Leaves the tool for the main menu. */
  leaveTool(): void {
    this.external = null;
    this.onQuit = null;
    this.menu.show('main');
  }

  /** Skyrun from the main menu: the parkour course in training mode (unlimited abilities, no targets). */
  playParkour(): void {
    this.trainingMap = PARKOUR;
    this.play('training', this.agentId);
    this.hud.announce('SKYRUN', `Reach the finish · hold ${this.keyName('jump')} into a ledge to mantle · ${this.abilityKeys()}: unlimited abilities`, '#9cf2c8', 5);
  }

  /** Walks around `def` alone (map editor walk test): training rules, no dummies. */
  walkTest(def: MapDef): void {
    this.trainingMap = def;
    this.menu.quitToEditor = !!this.onQuit;
    this.play('training');
    this.hud.announce('WALK TEST', `${def.name} · Esc → Back to editor`, '#ffd166', 4);
  }

  /** Plays a (custom) map against bots; Quit / Main menu returns to the editor when onQuit is set. */
  playMapVsBots(mapId: string, mode: 'ffa' | 'tdm'): void {
    this.trainingMap = null;
    this.menu.quitToEditor = !!this.onQuit;
    this.startMatch({ mode, mapId, agentId: this.agentId });
  }

  /** Swaps the level: meshes, colliders, atmosphere and minimap. */
  private loadMap(def: MapDef): void {
    if (def === this.mapDef) return;
    this.abilityView.clear();
    this.map.dispose();
    this.world.clear();
    this.mapDef = def;
    for (const c of this.combatants) c.mover.mantle = def.mantle ?? 0;
    this.sm.setAtmosphere(def.skyColor, def.fogColor);
    this.map = buildMap(def, this.world, this.sm.scene);
    this.tourIdx = 0;
    this.tourT = 0;
    const visible = this.minimap.canvas.style.display !== 'none';
    this.minimap.dispose();
    this.minimap = new Minimap(this.uiRoot, def);
    this.minimap.setVisible(visible);
  }

  /** The ability system in play (match, training sandbox or duel), if any. */
  get abilities(): AbilitySystem | null { return this.match?.abilities ?? this.dm?.abilities ?? this.sandboxAbilities; }

  private createCombatant(name: string, team: TeamId, isPlayer: boolean): Combatant {
    const c = new Combatant(this.nextId++, name, team, isPlayer, GAME.maxHealth);
    c.mover.mantle = this.mapDef.mantle ?? 0;
    this.combatants.push(c);
    if (!isPlayer) {
      const t = this.mode === 'ffa' ? FFA_COLORS[(c.id - 1) % FFA_COLORS.length] : TEAMS[team];
      const skin = SKIN_TONES[c.id % SKIN_TONES.length];
      this.views.push(new CharacterView(c, { primary: t.primary, secondary: t.secondary, accent: t.accent, skin }, this.sm.scene));
    } else {
      this.player = c;
      c.skinId = this.skins.get(this.agentId, this.progress.level);
    }
    return c;
  }

  /** The 5v5 map to play: ?map=<id> (tests) overrides the menu choice; unknown ids mean Foundry. */

  private selectedMatchMap(): MapDef {
    return matchMap(this.requestedMap ?? params.get('map') ?? this.menu.settings.map).def;
  }

  private setupMatch(): void {
    this.clearRoster();
    this.loadMap(this.selectedMatchMap());
    this.mode = 'match';
    this.match = new MatchController(this.bus, this.world, this.shooting, this.mapDef, this.rng,
      { createCombatant: (n, t, p) => this.createCombatant(n, t, p) });
  }

  private setupTraining(): void {
    this.clearRoster();
    this.loadMap(this.trainingMap ?? ARENA);
    this.mode = 'training';
    this.parkour = this.mapDef.parkour ? new ParkourRun(this.mapDef.parkour) : null;
    this.parkourResetIn = 0;
    this.training = new TrainingRange(this.world, this.shooting, this.rng);
    this.createCombatant('You', 'attackers', true);
    this.player.squad = 0;
    this.sandboxAbilities = new AbilitySystem(this.world, this.bus, this.rng, this.shooting, () => this.combatants, []);
    this.sandboxAbilities.setAgent(this.player, this.agentId);
    this.sandboxAbilities.enabled = true;
    this.player.loadout.primary = new WeaponInstance(WEAPONS.rifle);
    this.player.loadout.secondary = new WeaponInstance(WEAPONS.pistol);
    this.player.loadout.melee = new WeaponInstance(WEAPONS.knife);
    this.player.activeSlot = 'primary';
    this.spawnTrainingPlayer();
    if (!this.trainingMap) this.mapDef.dummies.forEach((p, i) => {
      const kind = DUMMY_KINDS[i % DUMMY_KINDS.length];
      const c = this.createCombatant(`${kind === 'sentry' ? 'Sentry' : 'Dummy'} ${i + 1}`, 'defenders', false);
      c.squad = 1;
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
    if (this.player.weapon) this.viewmodel.setWeapon(this.player.weapon.def);
    this.controller.resetRecoil();
    for (const v of this.views) {
      const c = v.combatant;
      v.setTag((this.mode === 'match' || this.mode === 'tdm') && c.squad === this.player.squad ? c.name : null, TEAMS[c.team].accent);
    }
  }

  /**
   * Starts a match from the menu's MatchConfig: 'spike' → the 5v5 round match,
   * 'tdm' / 'ffa' → deathmatch vs bots on a small map, 'training' → the range,
   * 'duel' → the online 1v1 lobby. With `online`, spike/tdm/ffa/duel go
   * through beginOnline (room / quick match; only spike is synced so far).
   */
  startMatch(config: MatchConfig): void {
    if (config.online && config.mode !== 'training') { this.beginOnline(config); return; }
    if (config.agentId) this.agentId = config.agentId;
    this.agentSelect.show(false);
    this.lobby.show('none');
    switch (config.mode) {
      case 'spike':
        this.requestedMap = config.mapId || null;
        if (this.match && this.mapDef !== this.selectedMatchMap()) this.setupMatch();
        this.play('match', this.agentId);
        break;
      case 'tdm':
      case 'ffa':
        this.startDeathmatch(config.mode, config.mapId);
        break;
      case 'training':
        this.play('training', this.agentId);
        break;
      case 'duel':
        this.menu.show('none');
        // The menu already picked quick / host / join: go straight to matchmaking.
        if (config.online) this.beginMatchmaking(config.online.role === 'host' ? 'create' : config.online.role, this.lobby.name, config.online.code ?? '');
        else this.lobby.openLobby(params.get('join') ?? undefined);
        break;
    }
  }

  /** Team Deathmatch / Free for All vs bots on a small map (`mapId` null = same map again). */
  private startDeathmatch(mode: DmMode, mapId: string | null): void {
    const def = mapId === null && this.dm ? this.mapDef : mapForMode(mode, mapId).def;
    this.clearRoster();
    this.loadMap(def);
    this.mode = mode;
    this.dm = new DeathmatchController(this.bus, this.world, this.shooting, this.mapDef, this.rng,
      { createCombatant: (n, t, p) => this.createCombatant(n, t, p) }, mode);
    this.dm.start(this.agentId);
    this.abilityView.clear();
    this.matchHud.hideResults();
    this.matchHud.setVisible(false);
    this.dmHud.hideResults();
    this.buyMenu.show(false);
    this.minimap.setVisible(true);
    this.setupAbilityHud();
    this.refreshPlayerVisuals();
    this.hud.el.classList.remove('hidden');
    const r = this.dm.rules;
    this.hud.announce(mode === 'tdm' ? 'TEAM DEATHMATCH' : 'FREE FOR ALL',
      `${mode === 'tdm' ? `First team to ${r.killLimit} kills` : `First to ${r.killLimit} kills · everyone is an enemy`} · ${this.keyName('buy')}: change weapon`, '#ffd166', 3);
    this.state = 'playing';
    this.menu.show('none');
    this.input.lock();
  }

  private onDeathmatchEnd(): void {
    const dm = this.dm;
    if (!dm) return;
    this.hud.announce(null);
    this.dmHud.showBoard(false, null, -1, this.dmRowInfo, '');
    this.dmHud.showResults(dm.state, this.player.id, dm.humanWon(), this.dmRowInfo);
    this.reportMatch(dm.humanWon(), dm.statOf(this.player.id)?.assists ?? 0);
    if (this.state === 'paused') { this.state = 'playing'; this.menu.show('none'); }
    this.input.unlock();
  }

  private dmRowInfo = (id: number): DmRowInfo => {
    const c = this.combatants.find(x => x.id === id);
    return { agent: (c && this.abilities?.stateOf(c)?.agent.name) ?? '', weapon: c?.loadout.primary?.def.name ?? '-', alive: !!c?.alive };
  };

  private startSpikeMatch(agentId: string = this.agentId): void {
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
      this.reportMatch(won);
      this.input.unlock();
    }
  }

  // ---------------------------------------------------------------- state changes
  /** Starts a mode. Match: with the given agent (defaults to the last one picked). */
  play(mode: GameMode, agentId?: string): void {
    this.agentSelect.show(false);
    if (mode === 'tdm' || mode === 'ffa') {
      if (agentId) this.agentId = agentId;
      this.startDeathmatch(mode, this.requestedMap ?? params.get('map'));
      return;
    }
    if (mode === 'match') {
      this.startSpikeMatch(agentId ?? this.agentId);
    } else {
      if (agentId) this.agentId = agentId;
      this.setupTraining();
      this.matchHud.setVisible(false);
      this.minimap.setVisible(true);
      this.buyMenu.show(false);
      this.abilityView.clear();
      this.setupAbilityHud();
      this.refreshPlayerVisuals();
      this.state = 'playing';
      this.menu.show('none');
      this.input.lock();
      this.hud.announce('TRAINING', `Unlimited abilities: ${this.abilityKeys()} · ${this.keyName('buy')}: cycle primary weapon · sentries shoot back`, '#f2f4f8', 4);
    }
    this.hud.el.classList.remove('hidden');
  }

  pause(): void {
    if (this.mode === 'match' && this.match?.phase === 'matchEnd') return; // results screen has its own buttons
    if (this.dm?.phase === 'matchEnd') return;
    if (this.lobby.isOpen) return;
    this.state = 'paused';
    this.matchHud.showScoreboard(false, [], null, '');
    this.dmHud.showBoard(false, null, -1, this.dmRowInfo, '');
    this.menu.show('pause');
  }

  resume(): void {
    this.state = 'playing';
    this.menu.show('none');
    this.input.lock();
  }

  /**
   * Adds the finished match to the signed-in player's profile: online if it
   * was played against people (room, quick match, 1v1), otherwise vs bots.
   * Training and editor tests are not counted.
   */
  private reportMatch(won: boolean, assists = 0): void {
    const headshots = this.headshotTally;
    this.headshotTally = 0;
    if (this.onQuit || !this.player) return; // editor test runs earn nothing
    this.showXp(this.progress.award(matchXp({ won, kills: this.player.kills, assists, headshots: Math.min(headshots, this.player.kills) })));
    if (!this.account.signedIn) return;
    const kind: StatKind = this.netLink || this.duel ? 'online' : 'bots';
    const p = this.player;
    this.account.reportMatch({
      kind, matchId: crypto.randomUUID(), won,
      kills: p.kills, deaths: p.deaths, assists, headshots: Math.min(headshots, p.kills),
    }).catch((e: Error) => console.warn('match not recorded:', e.message));
  }

  quitToMenu(): void {
    this.headshotTally = 0;
    this.cancelMatchmaking();
    this.duel?.leave();
    this.netLink?.close();
    this.netLink = null;
    this.lobby.show('none');
    this.state = 'menu';
    this.hud.el.classList.add('hidden');
    this.hud.announce(null);
    this.matchHud.hideResults();
    this.matchHud.setVisible(false);
    this.matchHud.showScoreboard(false, [], null, '');
    this.dmHud.hideResults();
    this.dmHud.showBoard(false, null, -1, this.dmRowInfo, '');
    this.requestedMap = null;
    this.minimap.setVisible(false);
    this.buyMenu.show(false);
    this.abilityBar.setVisible(false);
    this.abilityBar.setStatus(0, 0);
    this.abilityView.clear();
    this.trainingMap = null;
    this.menu.quitToEditor = false;
    this.setupMatch();
    if (this.onQuit) { this.menu.show('none'); this.onQuit(); return; }
    this.menu.show('main');
  }

  /** Mid-game (or while matchmaking), leaving the page needs a confirmation. */
  private onBeforeUnload = (e: BeforeUnloadEvent): void => {
    if (this.manual || (this.state === 'menu' && !this.matchmaking && !this.session)) return;
    e.preventDefault();
    e.returnValue = ''; // older Chromium needs this for the prompt
  };

  /** Display name of the first key bound to an action (HUD prompts). */
  private keyName(a: Action): string { return keyLabel(this.input.bindings[a][0]); }

  /** "Z Q E X" with the current bindings. */
  private abilityKeys(): string { return ABILITY_SLOTS.map(sl => this.slotKey(sl)).join(' '); }

  /** Key label shown on an ability slot. */
  private slotKey(slot: AbilitySlot): string { return keyLabel(this.input.bindings[slot][0]); }

  applySettings(s: Settings): void {
    // Touch controls send the default key codes, so phones always use the defaults.
    this.input.bindings = this.input.touchMode ? { ...DEFAULT_BINDINGS } : resolveBindings(s.bindings);
    for (const v of this.slotViews) v.key = this.slotKey(v.def.slot);
    this.sm.setQuality(GRAPHICS[s.graphics]);
    this.input.fullscreen = s.fullscreen && !this.manual;
    this.controller.wheelMode = s.wheel;
    this.controller.sensitivity = s.sensitivity;
    this.sm.setBaseFov(s.fov);
    this.snapshot.fovDeg = s.fov;
    this.synth.setVolume(s.volume);
    this.synth.setBusVolume('sfx', s.sfxVolume);
    this.synth.setBusVolume('steps', s.stepVolume);
    this.synth.setBusVolume('ui', s.uiVolume);
    this.music.setVolume(s.volume * s.musicVolume);
    (this.hud.el.querySelector('#fps') as HTMLElement).style.display = s.showFps ? '' : 'none';
    // A new 5v5 map picked on the main menu: rebuild the backdrop match on it.
    if (this.state === 'menu' && this.match && this.mapDef !== this.selectedMatchMap()) this.setupMatch();
  }

  // ---------------------------------------------------------------- frame
  /** Advances the whole game by dt seconds and renders (unless draw is false). */
  frame(dt: number, draw = true): void {
    dt = Math.min(dt, GAME.maxDeltaTime);
    this.time += dt;
    // An online duel keeps running while the pause menu is open.
    if (this.external && this.state === 'menu') {
      this.external.update(dt);
      if (draw) this.external.render();
      this.input.endFrame();
      return;
    }
    this.music.update(dt, this.state !== 'playing');
    if (this.state === 'playing' || (this.state === 'paused' && (this.mode === 'duel' || this.netLink))) this.tick(dt);
    else this.menuCamera(dt);
    if (this.state !== 'menu') {
      // Labels and the tour fade belong to play / the menu only.
      for (const l of this.labelSprites) l.visible = true;
      if (this.menuFade && this.menuFade.style.opacity !== '0') this.menuFade.style.opacity = '0';
    }
    this.effects.update(dt);
    if (this.match) this.spikeView.update(dt, this.match.spike);
    const ab = this.abilities;
    if (ab) this.abilityView.update(dt, ab.entities, this.player.squad, this.sm.camera);
    for (const v of this.views) v.update(dt);
    this.updateTouch();
    this.updateListener();
    this.audio.update(dt);
    if (draw) this.sm.render(this.state !== 'menu' && this.player.alive && !this.snapshot.scoped);
    this.input.endFrame();
  }

  private tick(dt: number): void {
    this.lockWatchdog(dt);
    const p = this.player;
    const m = this.match;
    // Buy menu: B toggles it during the buy phase; it closes itself when buying ends.
    const canBuy = !!m && m.phase === 'buy' && p.alive;
    if (!canBuy) this.buyMenu.show(false);
    else if (this.input.pressed('buy')) this.buyMenu.show(!this.buyMenu.open);
    if (this.buyMenu.open) {
      this.buyMenu.setVirtualCursor(this.input.locked && !this.input.touchMode);
      const mv = this.input.consumeMouse();
      this.buyMenu.moveCursor(mv.dx, mv.dy);
      if (this.input.mousePressed(0)) this.buyMenu.click(0);
      if (this.input.mousePressed(2)) this.buyMenu.click(2);
    }
    const duel = this.duel, dm = this.dm;
    this.controller.enabled = (this.manual || this.input.locked) && m?.phase !== 'matchEnd' && !this.buyMenu.open && this.state === 'playing'
      && !this.lobby.isOpen && (!duel || (duel.phase !== 'matchEnd' && duel.phase !== 'disconnected')) && dm?.phase !== 'matchEnd';
    this.controller.moveLocked = (!!m && m.movementLocked) || (!!duel && duel.moveLocked) || (!!dm && dm.movementLocked);
    this.controller.fireLocked = (!!m && !m.combatLive) || (!!duel && !duel.combatLive) || (!!dm && !dm.combatLive);

    // Deathmatch: B cycles the primary (now while spawn-protected, else next life).
    if (dm && this.controller.enabled && this.input.pressed('buy')) {
      const id = dm.cyclePrimary(p);
      this.netClient?.action('cycle', null);
      if (p.weapon) this.bus.emit('weaponSwitch', { id: p.id, weaponId: p.weapon.def.id });
      this.hud.announce(null);
      this.hud.announce(WEAPONS[id].name.toUpperCase(), dm.statOf(p.id)!.protectedFor > 0 || dm.phase === 'countdown' ? 'Equipped' : 'Equipped on your next spawn', '#f2f4f8', 1.5);
    }

    // Duel: B picks the primary during the freeze.
    if (duel && this.controller.enabled && this.input.pressed('buy')) {
      const id = duel.cyclePrimary();
      if (id) this.bus.emit('weaponSwitch', { id: p.id, weaponId: id });
    }

    // Training-only: B cycles the primary weapon (the buy menu replaces this in Stage 3).
    if (this.mode === 'training' && this.controller.enabled && this.input.pressed('buy')) {
      this.primaryIdx = (this.primaryIdx + 1) % TRAINING_PRIMARIES.length;
      p.loadout.primary = new WeaponInstance(WEAPONS[TRAINING_PRIMARIES[this.primaryIdx]]);
      p.activeSlot = 'primary';
      p.loadout.primary.equip();
      this.bus.emit('weaponSwitch', { id: p.id, weaponId: p.loadout.primary.def.id });
    }

    const abil = this.abilities;
    if (abil && this.controller.enabled && p.alive) {
      for (const slot of ABILITY_SLOTS) {
        if (!this.input.pressed(slot)) continue;
        if (duel) duel.castLocal(slot); else if (this.netClient) this.netClient.castLocal(slot); else abil.activate(p, slot);
      }
    }

    this.updateCamera();
    const prevWeapon = p.weapon;
    this.controller.update(p, dt, () => {
      this.viewmodel.muzzleWorld(this.sm.camera, this.tmpV);
      this.muzzleOut.x = this.tmpV.x; this.muzzleOut.y = this.tmpV.y; this.muzzleOut.z = this.tmpV.z;
      return this.muzzleOut;
    });
    if (this.controller.firedThisFrame && p.weapon) {
      const cat = p.weapon.def.category;
      this.viewmodel.onShot(cat === 'sniper' || cat === 'shotgun' ? 1.8 : 1, 1 / p.weapon.def.fireRate);
    }

    if (m) {
      if (this.netClient) { this.netClient.update(dt); m.clientUpdate(dt); }
      else { this.netHost?.beforeSim(dt); m.update(dt); this.netHost?.afterSim(dt); }
      if (!p.alive && this.input.mousePressed(0)) this.spectateIdx++; // cycle spectate target
    } else if (duel) {
      duel.update(dt);
    } else if (dm) {
      if (this.netClient) { this.netClient.update(dt); dm.clientUpdate(dt); }
      else { this.netHost?.beforeSim(dt); dm.update(dt); this.netHost?.afterSim(dt); }
    } else if (this.training) {
      if (!p.alive) {
        p.deadTime += dt;
        if (p.deadTime >= GAME.playerRespawnSeconds) this.spawnTrainingPlayer();
      }
      const sb = this.sandboxAbilities;
      if (sb) { this.refillTrainingAbilities(); sb.preMove(); }
      this.training.update(dt, p);
      sb?.update(dt);
      if (this.parkour) this.tickParkour(dt);
    }
    // Weapon changed outside the controller (spike pickup/plant, round reset).
    if (p.weapon !== prevWeapon && p.weapon) this.viewmodel.setWeapon(p.weapon.def);

    this.smoothStepUp(dt);
    this.updateHurt(dt);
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

  /**
   * Third-person gun muzzle of `c`: the muzzle marker of its visible weapon
   * model, or (no model shown) eye + right/down/forward offsets along its aim.
   */
  private gunMuzzle(c: Combatant, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    const view = this.views.find(v => v.combatant === c);
    if (view && view.model.muzzleWorld(this.tmpMuzzle)) {
      out.x = this.tmpMuzzle.x; out.y = this.tmpMuzzle.y; out.z = this.tmpMuzzle.z;
      return out;
    }
    c.eye(out);
    const M = FEEDBACK.muzzle, sy = Math.sin(c.yaw), cy = Math.cos(c.yaw), sp = Math.sin(c.pitch), cp = Math.cos(c.pitch);
    // forward = (-sin yaw · cos pitch, sin pitch, -cos yaw · cos pitch); right = (cos yaw, 0, -sin yaw)
    out.x += -sy * cp * M.offsetForward + cy * M.offsetRight;
    out.y += sp * M.offsetForward - M.offsetDown;
    out.z += -cy * cp * M.offsetForward - sy * M.offsetRight;
    return out;
  }

  /** Floating damage number at a world point, projected to the screen. */
  private showDamageNumber(p: { x: number; y: number; z: number }, dmg: number, head: boolean, kill: boolean): void {
    const v = this.dmgNumPt.set(p.x, p.y + 0.25, p.z).project(this.sm.camera);
    if (v.z > 1) return; // behind the camera
    this.hud.damageNumber((v.x * 0.5 + 0.5) * innerWidth, (-v.y * 0.5 + 0.5) * innerHeight, Math.round(dmg), head, kill);
  }

  /** Taking damage: flinch recovery and the armor-break cue. */
  private updateHurt(dt: number): void {
    this.flinch *= Math.exp(-FEEDBACK.hurt.flinchRecover * dt);
    if (this.flinch < 1e-4) this.flinch = 0;
    const p = this.player, armor = p.alive ? p.health.armor : 0;
    if (p.alive && this.lastArmor > 0 && armor <= 0) { this.hud.armorBreak(); this.audio.cue('armor_break', 0.6); }
    this.lastArmor = armor;
  }

  /**
   * A grounded rise bigger than a ramp's per-frame change (a stair step or a ledge
   * climb) moves the body instantly; the camera keeps its height and eases up.
   * Respawns and teleports (big jumps) are not smoothed.
   */
  private smoothStepUp(dt: number): void {
    const p = this.player;
    if (!p.alive) { this.camLastY = NaN; this.camStepOffset = 0; return; }
    const y = p.pos.y, rise = y - this.camLastY;
    if (p.mover.body.grounded && rise > MOVEMENT.stepSmoothMin && rise < MOVEMENT.ledgeClimb + 0.1) this.camStepOffset -= rise;
    this.camLastY = y;
    this.camStepOffset *= Math.exp(-MOVEMENT.stepSmoothRate * dt);
    if (this.camStepOffset > -1e-3) this.camStepOffset = 0;
  }

  private updateCamera(): void {
    const p = this.player, cam = this.sm.camera;
    const spec = this.spectateTarget();
    const ghost = this.duel && !this.duel.remotePresent ? this.combatants[1] : null;
    for (const v of this.views) v.model.setVisible(v.combatant !== spec && v.combatant !== ghost);
    if (spec) {
      cam.position.set(spec.pos.x, spec.pos.y + eyeHeight(spec.mover), spec.pos.z);
      cam.rotation.set(spec.pitch, spec.yaw, 0);
    } else if (p.alive) {
      cam.position.set(p.pos.x, p.pos.y + eyeHeight(p.mover) + this.camStepOffset, p.pos.z);
      // Concussed: the view sways.
      const cc = Math.min(1, p.status.concuss);
      // Taking damage: a short flinch kick up and to one side.
      const fl = this.flinch;
      cam.rotation.set(p.pitch + fl + Math.sin(this.time * 5.3) * 0.03 * cc, p.yaw + fl * 0.5 * this.flinchSide + Math.sin(this.time * 3.1) * 0.05 * cc, fl * 0.6 * this.flinchSide + Math.sin(this.time * 4.2) * 0.06 * cc);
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
    const f = l.forward ??= { x: 0, y: 0, z: -1 }, u = l.up ??= { x: 0, y: 1, z: 0 };
    u.x = e[4]; u.y = e[5]; u.z = e[6];
    f.x = -e[8]; f.y = -e[9]; f.z = -e[10];
  }

  /** Id of the loaded map in the registry ('arena' = Crucible, '' = editor / unknown). */
  private get mapId(): string {
    if (this.mapDef === ARENA) return 'arena';
    return [...MATCH_MAPS, ...SMALL_MAPS].find(m => m.def === this.mapDef)?.id ?? '';
  }

  /**
   * Shows a map behind the menu (map picture capture, tests): 5v5 maps get
   * the backdrop match with its characters, small maps and Crucible just the map.
   */
  showMenuMap(id: string): void {
    const big = MATCH_MAPS.find(m => m.id === id);
    if (big) { this.requestedMap = id; this.setupMatch(); return; }
    const small = SMALL_MAPS.find(m => m.id === id);
    this.loadMap(small ? small.def : id === 'parkour' ? PARKOUR : ARENA);
  }

  /** Registry id of the map a mode + map pick plays on ('arena' for 1v1 / training). */
  private menuMapId(mode: MatchConfig['mode'], mapId: string): string {
    return mode === 'duel' || mode === 'training' ? 'arena' : mapForMode(mode, mapId).id;
  }

  /** The map-card camera shot for a map id (picture capture). */
  cardShot(id: string): Shot | null { return MAP_SHOTS[id]?.card ?? null; }

  private menuCamera(dt: number): void {
    const cam = this.sm.camera;
    for (const l of this.labelSprites) l.visible = false;
    const shots = MAP_SHOTS[this.mapId]?.tour ?? [];
    let shot = this.menuShot, k = 0, fade = 0;
    if (!shot && shots.length) {
      // Tour: hold each shot, drifting forward, with a short fade through black between shots.
      this.tourT += dt;
      if (this.tourT >= TOUR.holdSeconds) { this.tourT -= TOUR.holdSeconds; this.tourIdx = (this.tourIdx + 1) % shots.length; }
      shot = shots[this.tourIdx % shots.length];
      k = this.tourT / TOUR.holdSeconds;
      const half = TOUR.fadeSeconds / 2;
      fade = shots.length > 1 ? Math.max(0, 1 - this.tourT / half, 1 - (TOUR.holdSeconds - this.tourT) / half) : 0;
    }
    if (shot) {
      const [px, py, pz] = shot.pos, [lx, ly, lz] = shot.look;
      const len = Math.hypot(lx - px, ly - py, lz - pz) || 1;
      const d = (shot.drift ?? TOUR.drift) * k / len;
      cam.position.set(px + (lx - px) * d, py + (ly - py) * d, pz + (lz - pz) * d);
      cam.lookAt(lx, ly, lz);
      const fov = shot.fov ?? TOUR.fov;
      if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    } else {
      // No shots for this map (editor maps): a slow high orbit.
      this.menuCamAngle += dt * 0.05;
      const { min, max } = this.mapDef.bounds;
      const cx = (min[0] + max[0]) / 2, cz = (min[1] + max[1]) / 2;
      const r = Math.max(max[0] - min[0], max[1] - min[1]) * 0.54;
      cam.position.set(cx + Math.sin(this.menuCamAngle) * r, 45, cz + Math.cos(this.menuCamAngle) * r);
      cam.lookAt(cx, 0, cz);
      this.sm.setZoom(1);
    }
    if (!this.menuFade) {
      this.menuFade = document.createElement('div');
      this.menuFade.id = 'menu-fade';
      this.uiRoot.prepend(this.menuFade);
    }
    this.menuFade.style.opacity = fade.toFixed(3);
  }

  /** Parkour course: timer, checkpoints, fall resets and the finish. */
  private tickParkour(dt: number): void {
    const run = this.parkour!, p = this.player;
    if (this.parkourResetIn > 0) {
      this.parkourResetIn -= dt;
      if (this.parkourResetIn <= 0) { run.reset(); this.spawnTrainingPlayer(); }
      return;
    }
    const e = run.update(p.pos, dt);
    if (!e) return;
    if (e.type === 'checkpoint') this.hud.announce(`CHECKPOINT ${e.index}`, this.fmtSplit(run.time), '#7ef0c4', 1.5);
    else if (e.type === 'fell') {
      p.placeAt(e.respawn[0], e.respawn[1], e.respawn[2], Math.PI);
      p.status.clear();
    } else if (e.type === 'finish') {
      this.hud.announce(e.record ? 'NEW BEST' : 'FINISH', `${this.fmtSplit(e.time)} · best ${this.fmtSplit(e.best)}`, '#ffe08a', 3);
      this.parkourResetIn = 3;
      this.showXp(this.progress.award(parkourXp(e.record)));
    }
  }

  /** Shows what an XP award did (and is the single place awards surface). */
  private showXp(a: XpAward): void { this.xpBanner.show(a); }

  /** m:ss.cc for parkour times. */
  private fmtSplit(t: number): string {
    const cs = Math.floor(t * 100);
    return `${Math.floor(cs / 6000)}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
  }

  private fmtTime(t: number): string {
    const s = Math.max(0, Math.ceil(t));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  private updateHud(dt: number): void {
    const p = this.player, w = p.weapon, s = this.snapshot;
    s.hp = p.health.hp; s.armor = p.health.armor;
    s.alive = p.alive || !!this.spectateTarget();
    s.respawnIn = this.mode === 'training' ? GAME.playerRespawnSeconds - p.deadTime : this.dm ? this.dm.statOf(p.id)?.respawnIn ?? 0 : 0;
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
    s.hint = this.manual || this.input.locked ? null : this.input.touchMode ? 'Tap the screen to play' : 'Click to capture the mouse';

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
          s.hint = sp.siteAt(p.pos) ? (r.phase === 'live' ? `Hold ${this.keyName('interact')} to plant the spike (stand still)` : null) : 'You carry the spike — take it to site A or B';
        } else if (sp.phase === 'planted' && p.team === 'defenders' && Math.hypot(p.pos.x - sp.pos.x, p.pos.z - sp.pos.z) < RULES.spikeInteractRange + 1) {
          s.hint = `Hold ${this.keyName('interact')} to defuse (stand still)`;
        }
      }
      if (!s.hint && r.phase === 'buy' && p.alive && !this.buyMenu.open) s.hint = `Press ${this.keyName('buy')} to open the buy menu`;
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
      this.matchHud.showScoreboard(this.input.isDown('scoreboard') && r.phase !== 'matchEnd', this.boardRows(), [mine, theirs], `ROUND ${r.round}`);
    } else if (this.dm) {
      this.updateDeathmatchHud(dt);
    } else if (this.duel) {
      const d = this.duel;
      const label = d.phase === 'waiting' ? 'Waiting for opponent…' : d.phase === 'pre' ? `Round ${d.round} · B: change weapon` :
        d.phase === 'live' ? `Round ${d.round} · vs ${d.remoteName}` : d.phase === 'end' ? 'Round over' : d.phase === 'matchEnd' ? 'Match over' : 'Disconnected';
      const ping = d.rtt >= 0 ? ` · ${d.rtt} ms` : '';
      const mySide = p.team, enemySide: TeamId = mySide === 'attackers' ? 'defenders' : 'attackers';
      this.hud.setTopBar(d.score[0], d.score[1], this.fmtTime(d.timeLeft), label + ping, TEAMS[mySide].ui, TEAMS[enemySide].ui);
      if (!s.hint && d.phase === 'pre' && p.alive) s.hint = `Press ${this.keyName('buy')} to change weapon (${p.loadout.primary?.def.name ?? ''}) · first to ${DUEL.roundsToWin}`;
      this.drawDuelMinimap(dt);
      this.updateAbilityHud();
      const showBoard = this.boardKeyHeld() && d.phase !== 'matchEnd' && d.phase !== 'disconnected';
      this.matchHud.showScoreboard(showBoard, showBoard ? this.simpleBoardRows() : [], [d.score[0], d.score[1]],
        `${d.phase === 'waiting' ? 'WAITING' : `ROUND ${d.round}`} · FIRST TO ${DUEL.roundsToWin}${ping ? ` ·${ping.slice(2)} PING` : ''}`, ['You', 'Opponent']);
    } else {
      if (this.parkour) this.hud.setTopBar(this.parkour.checkpoint, this.mapDef.parkour!.checkpoints.length - 1, this.fmtSplit(this.parkour.time), `${this.mapDef.name} · checkpoints`);
      else this.hud.setTopBar(p.kills, p.deaths, this.fmtTime(this.time), 'Training · Kills / Deaths');
      this.drawDuelMinimap(dt);
      this.updateAbilityHud();
      const showBoard = this.boardKeyHeld();
      this.matchHud.showScoreboard(showBoard, showBoard ? this.simpleBoardRows() : [], null, `TRAINING · ${this.fmtTime(this.time)}`, ['You', 'Targets']);
    }
    this.hud.update(dt, s);
  }

  /** Deathmatch top bar, hints, minimap and Tab scoreboard. */
  private updateDeathmatchHud(dt: number): void {
    const dm = this.dm!, st = dm.state, p = this.player, s = this.snapshot;
    const me = dm.statOf(p.id);
    const time = st.phase === 'countdown' ? this.fmtTime(st.countdown) : this.fmtTime(st.timeLeft);
    if (dm.mode === 'tdm') {
      const mine = st.teamScore[p.squad as 0 | 1], theirs = st.teamScore[p.squad === 0 ? 1 : 0];
      const enemy: TeamId = p.team === 'attackers' ? 'defenders' : 'attackers';
      this.hud.setTopBar(mine, theirs, time, `Team Deathmatch · first to ${st.killLimit}`, TEAMS[p.team].ui, TEAMS[enemy].ui);
    } else {
      const lead = dm.leader();
      const best = Math.max(0, ...st.players.filter(x => x.id !== p.id).map(x => x.kills));
      this.hud.setTopBar(me?.kills ?? 0, best, time, `Free for All · #${dm.placeOf(p.id)} · first to ${st.killLimit}${lead && lead.id !== p.id ? ` · lead: ${lead.name}` : ''}`, '#ffd166', '#ff4d5e');
    }
    if (!s.hint && p.alive && me && me.protectedFor > 0) s.hint = `Spawn protection · ${this.keyName('buy')}: change weapon (${WEAPONS[me.primary].name})`;
    if (!s.hint && st.phase === 'countdown') s.hint = `Starting in ${Math.ceil(st.countdown)} · ${this.keyName('buy')}: change weapon`;
    this.drawDeathmatchMinimap(dt);
    this.updateAbilityHud();
    const show = this.boardKeyHeld() && st.phase !== 'matchEnd';
    this.dmHud.showBoard(show, st, p.id, this.dmRowInfo, `${dm.mode === 'tdm' ? 'TEAM DEATHMATCH' : 'FREE FOR ALL'} · ${this.mapDef.name.toUpperCase()} · ${time}`);
  }

  /** Deathmatch minimap: self, teammates (TDM), and enemies in an ally's sight or revealed. */
  private drawDeathmatchMinimap(dt: number): void {
    const p = this.player, ab = this.abilities!;
    this.spotTimer -= dt;
    if (this.spotTimer <= 0) {
      this.spotTimer = SPOT_INTERVAL;
      this.spotted.clear();
      for (const e of this.combatants) {
        if (!e.alive || !isHostile(e, p)) continue;
        e.eye(this.eyeB);
        for (const a of this.combatants) {
          if (!a.alive || (a !== p && isHostile(a, p)) || isHostile(a, e) === false) continue;
          const dx = a.pos.x - e.pos.x, dz = a.pos.z - e.pos.z;
          if (dx * dx + dz * dz > SPOT_RANGE * SPOT_RANGE) continue;
          if (ab.canSee(a.eye(this.eyeA), this.eyeB)) { this.spotted.add(e.id); break; }
        }
      }
    }
    let n = 0;
    const put = (x: number, z: number, kind: MinimapMarker['kind'], color: string, yaw = 0) => {
      if (n >= this.markers.length) return;
      const mk = this.markers[n++];
      mk.x = x; mk.z = z; mk.kind = kind; mk.color = color; mk.yaw = yaw;
    };
    for (const c of this.combatants) {
      if (!c.alive || c === p) continue;
      if (!isHostile(c, p)) put(c.pos.x, c.pos.z, 'ally', TEAMS[c.team].ui);
      else if (this.spotted.has(c.id) || c.status.reveal > 0) put(c.pos.x, c.pos.z, 'enemy', this.mode === 'ffa' ? '#ff4d5e' : TEAMS[c.team].ui);
    }
    if (p.alive) put(p.pos.x, p.pos.z, 'self', '#ffffff', p.yaw);
    this.minimap.draw(dt, p.team === 'attackers', this.markers, n);
  }

  /** Tab held, and no overlay (lobby, results) is on top. */
  private boardKeyHeld(): boolean {
    return this.input.isDown('scoreboard') && !this.lobby.isOpen;
  }

  /** Scoreboard rows for modes without match stats (duel, training): K/D only. */
  private simpleBoardRows(): BoardRow[] {
    const ab = this.abilities;
    return this.combatants.map(c => ({
      id: c.id, name: c.name, squad: (c === this.player ? 0 : 1) as 0 | 1, team: c.team, alive: c.alive, me: c === this.player,
      kills: c.kills, deaths: c.deaths, assists: null, damage: null,
      weapon: c.weapon?.def.name ?? c.loadout.primary?.def.name ?? '-',
      credits: null,
      armor: c.alive ? c.health.armor : 0,
      agent: ab?.stateOf(c)?.agent.name ?? '',
    }));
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
    this.netClient?.action(buy ? 'buyAb' : 'sellAb', slot);
    if (buy) m.abilities.buyCharge(this.player, slot, m.economy);
    else m.abilities.sellCharge(this.player, slot, m.economy);
  }

  /** Ability bar + buy-menu ability row for the human's agent. */
  private setupAbilityHud(): void {
    const st = this.abilities?.stateOf(this.player);
    if (!st) return;
    this.abilityBar.setAgent(st.agent);
    this.abilityBar.setVisible(true);
    this.slotViews = st.agent.abilities.map(def => ({ def, key: this.slotKey(def.slot), charges: 0, recharge: 0, usable: false }));
    this.buyMenu.setAbilities(st.agent.abilities.filter(a => a.price > 0).map(a => ({
      slot: a.slot, key: this.slotKey(a.slot), name: a.name, price: a.price, description: a.description, color: a.color,
    })), st.agent.name);
  }

  private updateAbilityHud(): void {
    const ab = this.abilities;
    if (!ab) return;
    const p = this.player, st = ab.stateOf(p);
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
    this.netClient?.action('buy', id);
    if (!this.match || this.match.buy(this.player, id) !== 'ok') return;
    if (this.player.weapon) this.bus.emit('weaponSwitch', { id: this.player.id, weaponId: this.player.weapon.def.id });
  }

  private sellItem(id: ShopItemId): void {
    this.netClient?.action('sell', id);
    if (!this.match || !this.match.sell(this.player, id)) return;
    if (this.player.weapon) this.bus.emit('weaponSwitch', { id: this.player.id, weaponId: this.player.weapon.def.id });
  }

  /** Training: every ability is always ready. */
  private refillTrainingAbilities(): void {
    const st = this.sandboxAbilities?.stateOf(this.player);
    if (!st) return;
    for (let i = 0; i < 3; i++) st.charges[i] = st.agent.abilities[i].maxCharges;
    st.ult = st.agent.abilities[3].ultPoints ?? 7;
  }

  /** Duel / training minimap: self, plus opponents in line of sight or revealed. */
  private drawDuelMinimap(dt: number): void {
    const p = this.player, ab = this.abilities!;
    let n = 0;
    const put = (x: number, z: number, kind: MinimapMarker['kind'], color: string, yaw = 0) => {
      const mk = this.markers[n++];
      mk.x = x; mk.z = z; mk.kind = kind; mk.color = color; mk.yaw = yaw;
    };
    for (const c of this.combatants) {
      if (c === p || !c.alive) continue;
      if (this.duel && !this.duel.remotePresent) continue;
      if (c.status.reveal > 0 || (p.alive && ab.canSee(p.eye(this.eyeA), c.eye(this.eyeB)))) put(c.pos.x, c.pos.z, 'enemy', TEAMS[c.team].ui);
    }
    if (p.alive) put(p.pos.x, p.pos.z, 'self', '#ffffff', p.yaw);
    this.minimap.draw(dt, p.team === 'attackers', this.markers, n);
  }

  // ---------------------------------------------------------------- online duel
  private beginMatchmaking(kind: 'quick' | 'create' | 'join', name: string, code = ''): void {
    this.cancelMatchmaking();
    const nick = cleanName(name);
    // Automated checks bridge two pages instead of using the internet.
    if (params.get('net') === 'relay') { this.startDuel(new RelayLink(kind !== 'join'), nick); return; }
    const status = (t: string) => this.lobby.setStatus(t);
    let mm: Matchmaking;
    if (kind === 'quick') mm = quickMatch(status);
    else if (kind === 'create') mm = hostRoom((c) => this.lobby.setCode(c), status);
    else {
      const c = normaliseCode(code);
      if (!c) { this.lobby.setError('Enter the 5-character room code your friend sent you.'); return; }
      mm = joinRoom(c, status);
    }
    this.matchmaking = mm;
    this.lobby.setCode(null);
    this.lobby.show('searching');
    mm.result.then((link) => {
      if (this.matchmaking !== mm) { link.close(); return; }
      this.matchmaking = null;
      this.startDuel(link, nick);
    }, (err) => {
      if (this.matchmaking !== mm) return;
      this.matchmaking = null;
      const msg = describeError(err);
      if (msg) this.lobby.setError(msg); else this.lobby.openLobby();
    });
  }

  private cancelMatchmaking(): void {
    this.matchmaking?.cancel();
    this.matchmaking = null;
    this.session?.leave();
    this.session = null;
  }

  // ---------------------------------------------------------------- online rooms (5v5)
  /**
   * Online entry for every mode: 'duel' uses the 1v1 matchmaker; other modes a
   * NetSession room / quick match (lobby view, then startOnlineMatch).
   */
  beginOnline(cfg: MatchConfig, name: string = this.lobby.name): void {
    this.cancelMatchmaking();
    const role = cfg.online?.role ?? 'host';
    if (cfg.agentId) this.agentId = cfg.agentId;
    this.menu.show('none');
    this.agentSelect.show(false);
    if (cfg.mode === 'duel' && !cfg.online?.anyMode) {
      this.lobby.openLobby();
      this.beginMatchmaking(role === 'quick' ? 'quick' : role === 'host' ? 'create' : 'join', name, cfg.online?.code ?? '');
      return;
    }
    const backend: NetBackend = params.get('net') === 'loopback' ? new RelayBackend() : new PeerBackend();
    const opts = { name: cleanName(name), agent: this.agentId, skin: this.skins.get(this.agentId, this.progress.level), wskins: this.myWeaponSkins(), team: cfg.online?.team ?? 'auto', backend };
    const s = role === 'join' ? NetSession.join(cfg.online?.code ?? '', opts) : role === 'quick' ? NetSession.quickMatch(cfg, opts) : NetSession.host(cfg, opts);
    this.session = s;
    // The menu's lobby screens (ui/LobbyView.ts) show the room / search.
    const lv = this.menu.lobbyView;
    lv.open(role === 'quick' ? 'search' : 'room', cfg, { isHost: role === 'host', mapName: this.menu.mapName(cfg.mode, cfg.mapId), mapId: this.menuMapId(cfg.mode, cfg.mapId) });
    lv.setCanStart(role === 'host');
    lv.setBots(s.bots, role === 'host' && MODE_INFO[cfg.mode].maxPlayers > 2);
    lv.onBotsChange = (on) => s.setBots(on);
    lv.onTeamChange = (t) => s.setTeam(t);
    lv.onReady = (r) => s.setReady(r);
    lv.onStart = () => {
      const why = s.startBlocker();
      if (why) lv.setStatus(why); else s.start();
    };
    lv.onSearchExpired = null; // the session starts itself when the search ends
    lv.onCancel = () => { if (this.session === s) { s.leave(); this.session = null; } };
    const live = () => this.session === s && lv.isOpen;
    s.on('status', (t) => { if (!live()) return; if (s.code) lv.setCode(s.code); lv.setStatus(t); });
    s.on('players', (pl) => {
      if (!live()) return;
      if (lv.config && lv.config.mode !== s.mode) lv.setMode(s.mode, this.menu.mapName(s.mode, s.mapId), this.menuMapId(s.mode, s.mapId));
      if (s.code) lv.setCode(s.code);
      lv.setBots(s.bots, role === 'host' && MODE_INFO[s.mode].maxPlayers > 2);
      lv.setPlayers(pl.map(p => ({ id: String(p.pid), name: p.name, team: MODE_INFO[s.mode].teams ? p.side : null, host: p.host, ready: p.ready, me: p.pid === s.localPid })));
    });
    s.on('search', (e) => { if (live()) lv.setSearch(e.secondsLeft, e.found); });
    s.on('error', (t) => {
      if (this.session !== s) return;
      this.session = null;
      // "Join with code": no team / FFA room with that code — try a 1v1 room.
      if (role === 'join' && cfg.online?.anyMode && s.failKind === 'missing') {
        lv.close();
        this.lobby.openLobby();
        this.beginMatchmaking('join', name, cfg.online.code ?? '');
        return;
      }
      if (lv.isOpen) lv.setError(t); else this.lobby.setError(t);
    });
    s.on('start', (st) => {
      if (this.session !== s) { st.link.close(); return; }
      this.session = null;
      this.startOnlineMatch(st);
    });
  }

  /** The room started: build the match (spike / tdm / ffa) from the host's roster and wire the sync. */
  private startOnlineMatch(info: StartInfo): void {
    if (info.mode !== 'spike' && info.mode !== 'tdm' && info.mode !== 'ffa') {
      info.link.close();
      this.menu.lobbyView.setError(`${MODE_INFO[info.mode]?.label ?? info.mode} is not available online.`);
      return;
    }
    this.lobby.show('none');
    this.menu.show('none'); // also closes the lobby view
    this.agentSelect.show(false);
    this.clearRoster();
    const me = info.roster.find(r => r.pid === info.localPid);
    if (me) this.agentId = me.agent;
    const roster: MatchSlot[] = info.roster.map(r => ({
      name: r.name, side: r.side, agent: r.agent,
      control: r.pid === info.localPid ? 'local' : r.pid >= 0 ? 'remote' : 'bot',
    }));
    const create = { createCombatant: (n: string, t: TeamId, p: boolean) => this.createCombatant(n, t, p) };
    this.abilityView.clear();
    this.dmHud.hideResults();
    this.matchHud.hideResults();
    this.buyMenu.show(false);
    this.minimap.setVisible(true);
    let players: Combatant[], local: Combatant, abilities: AbilitySystem, mode: ModeAdapter;
    if (info.mode === 'spike') {
      this.loadMap(matchMap(info.mapId).def);
      this.mode = 'match';
      const m = this.match = new MatchController(this.bus, this.world, this.shooting, this.mapDef, this.rng, create, { roster, simulate: info.isHost });
      this.matchHud.setVisible(true);
      m.start(this.agentId);
      players = m.players; local = m.human; abilities = m.abilities; mode = new SpikeNetAdapter(m);
    } else {
      this.loadMap(mapForMode(info.mode, info.mapId).def);
      this.mode = info.mode;
      const dm = this.dm = new DeathmatchController(this.bus, this.world, this.shooting, this.mapDef, this.rng, create, info.mode, { roster, simulate: info.isHost });
      this.matchHud.setVisible(false);
      dm.start(this.agentId);
      players = dm.players; local = dm.human!; abilities = dm.abilities;
      mode = new DmNetAdapter(dm, info.isHost ? undefined : { bus: this.bus, local });
      const r = dm.rules;
      this.hud.announce(info.mode === 'tdm' ? 'TEAM DEATHMATCH' : 'FREE FOR ALL',
        `Online · ${info.mode === 'tdm' ? `first team to ${r.killLimit} kills` : `first to ${r.killLimit} kills`} · ${this.keyName('buy')}: change weapon`, '#ffd166', 3);
    }
    // Other humans wear the skin they picked (CharacterView keeps it only if it fits their agent).
    info.roster.forEach((r, i) => { if (r.pid >= 0 && players[i] && players[i] !== local) { if (r.skin) players[i].skinId = r.skin; players[i].weaponSkins = r.wskins ?? null; } });
    const deps = { link: info.link, bus: this.bus, world: this.world, shooting: this.shooting, abilities, combatants: () => players, local, mode };
    this.netLink = info.link;
    if (info.isHost) {
      const pidToId = new Map<number, number>();
      info.roster.forEach((r, i) => { if (r.pid >= 0) pidToId.set(r.pid, players[i].id); });
      this.netHost = new NetHost(deps, pidToId);
      this.netHost.onLeft = (_c, name) => this.hud.announce(`${name.toUpperCase()} LEFT`, 'A bot took over', '#ffd166', 2.5);
    } else {
      this.netClient = new NetClient(deps);
      this.netClient.onEvent = (e) => this.onNetClientEvent(e);
    }
    this.setupAbilityHud();
    this.refreshPlayerVisuals();
    this.hud.el.classList.remove('hidden');
    this.state = 'playing';
    this.input.lock();
  }

  private onNetClientEvent(e: ClientEvent): void {
    if (e.kind === 'left') { this.hud.announce(`${e.name.toUpperCase()}`, 'A player left — a bot took over', '#ffd166', 2.5); return; }
    this.hud.announce(null);
    this.buyMenu.show(false);
    this.netLink = null;
    this.lobby.showDisconnected(e.reason);
    if (this.state === 'paused') { this.state = 'playing'; this.menu.show('none'); }
    this.input.unlock();
  }

  /** Connected: build the duel on Crucible and drop the player in. */
  private startDuel(link: NetLink, name: string): void {
    this.lobby.show('none');
    this.menu.show('none');
    this.agentSelect.show(false);
    this.clearRoster();
    this.loadMap(ARENA);
    this.mode = 'duel';
    const host = link.isHost;
    const local = this.createCombatant(name, host ? 'attackers' : 'defenders', true);
    const remote = this.createCombatant('Opponent', host ? 'defenders' : 'attackers', false);
    // Something in hand while waiting for the host's first round.
    local.loadout.primary = new WeaponInstance(WEAPONS[DUEL.primaries[0]]);
    local.loadout.secondary = new WeaponInstance(WEAPONS.pistol);
    local.loadout.melee = new WeaponInstance(WEAPONS.knife);
    local.activeSlot = 'primary';
    const sp = host ? this.mapDef.spawns.attackers[0] : this.mapDef.spawns.defenders[0];
    local.placeAt(sp[0], sp[1], sp[2], host ? Math.PI : 0);
    local.health.reset(DUEL.armor);
    this.sandboxAbilities = new AbilitySystem(this.world, this.bus, this.rng, this.shooting, () => this.combatants, []);
    this.duel = new DuelController({
      bus: this.bus, shooting: this.shooting, abilities: this.sandboxAbilities, local, remote, link, map: this.mapDef, name, agentId: this.agentId, skinId: this.skins.get(this.agentId, this.progress.level), weaponSkins: this.myWeaponSkins(),
    });
    this.duel.onEvent = (e) => this.onDuelEvent(e);
    this.matchHud.setVisible(false);
    this.buyMenu.show(false);
    this.abilityView.clear();
    this.minimap.setVisible(true);
    this.setupAbilityHud();
    this.refreshPlayerVisuals();
    this.hud.el.classList.remove('hidden');
    this.hud.announce('CONNECTING…', 'Waiting for your opponent to answer', '#f2f4f8', DUEL.helloTimeout);
    this.state = 'playing';
    this.input.lock();
  }

  private onDuelEvent(e: DuelEvent): void {
    const d = this.duel!;
    if (e.kind === 'connected') {
      this.hud.announce(`VS ${e.name.toUpperCase()}`, 'Online 1v1 · Crucible', '#ffd166', 3);
    } else if (e.kind === 'pre') {
      if (e.round === 1) for (const c of this.combatants) { c.kills = 0; c.deaths = 0; } // new match / rematch
      if (this.lobby.isOpen) { this.lobby.show('none'); if (this.state === 'playing') this.input.lock(); }
      this.refreshPlayerVisuals();
      if (this.player.weapon) this.viewmodel.setWeapon(this.player.weapon.def);
      this.hud.announce(`ROUND ${e.round}`, `vs ${d.remoteName} · ${this.keyName('buy')}: change weapon · ${this.abilityKeys()}: abilities`, TEAMS[this.player.team].ui, 3);
    } else if (e.kind === 'live') {
      this.hud.announce('FIGHT', '', '#f2f4f8', 1.5);
    } else if (e.kind === 'end') {
      const t = e.winner === 'local' ? ['ROUND WON', '#5dff9d'] : e.winner === 'remote' ? ['ROUND LOST', '#ff4d5e'] : ['DRAW', '#ffd166'];
      this.hud.announce(t[0], `${d.score[0]} – ${d.score[1]}`, t[1], DUEL.roundEndTime);
    } else if (e.kind === 'matchEnd') {
      this.hud.announce(null);
      this.lobby.showResults(e.won, d.score[0], d.score[1], d.remoteName);
      this.reportMatch(e.won);
      if (this.state === 'paused') { this.state = 'playing'; this.menu.show('none'); }
      this.input.unlock();
    } else if (e.kind === 'rematchRequested') {
      this.lobby.rematchAsked();
    } else if (e.kind === 'disconnected') {
      this.hud.announce(null);
      this.lobby.showDisconnected(e.reason);
      if (this.state === 'paused') { this.state = 'playing'; this.menu.show('none'); }
      this.input.unlock();
    }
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

  /** Touch: which on-screen buttons the current mode needs, and whether the controls show at all. */
  private updateTouch(): void {
    const t = this.touch;
    if (!t) return;
    const m = this.match, d = this.duel;
    const over = (this.mode === 'match' && m?.phase === 'matchEnd') || (!!d && (d.phase === 'matchEnd' || d.phase === 'disconnected')) || this.dm?.phase === 'matchEnd';
    t.setVisible(this.state === 'playing' && (this.input.locked || this.manual) && !this.buyMenu.open && !this.lobby.isOpen && !over);
    if (!t.visible) return;
    t.setContext({
      interact: this.mode === 'match',
      buy: this.mode === 'match' ? m?.phase === 'buy' : d ? d.phase === 'pre' || d.phase === 'waiting' : this.mode === 'training' || !!this.dm,
      buyLabel: this.mode === 'match' ? 'BUY' : 'WEAPON',
      abilities: !!this.abilities,
    });
  }

  /** Next weapon slot key for the touch SWAP button (primary → sidearm → knife → …). */
  private nextSlotCode(): string | null {
    const p = this.player;
    const order = [['primary', 'Digit1'], ['secondary', 'Digit2'], ['melee', 'Digit3']] as const;
    const i = order.findIndex(([s]) => s === p.activeSlot);
    for (let k = 1; k <= order.length; k++) {
      const [slot, code] = order[(Math.max(0, i) + k) % order.length];
      if (p.loadout[slot]) return code;
    }
    return null;
  }

  /** Re-locks the pointer when the player clicks the canvas while playing. */
  /**
   * A refused or dropped pointer lock (browser re-lock cooldown after Esc, a lock
   * asked for outside a click, a fullscreen switch) used to leave the match
   * running with a free cursor that could wander onto another monitor. Playing
   * without the mouse for longer than GAME.lockGraceSeconds pauses instead, so
   * Resume (a real click) takes the mouse again. The end-of-match results and
   * online lobby screens are meant to be unlocked and are left alone.
   */
  private lockWatchdog(dt: number): void {
    const free = this.state === 'playing' && !this.manual && !this.input.touchMode && !this.input.locked
      && !this.lobby.isOpen && this.match?.phase !== 'matchEnd' && this.dm?.phase !== 'matchEnd';
    this.unlockedFor = free ? this.unlockedFor + dt : 0;
    if (this.unlockedFor > GAME.lockGraceSeconds) { this.unlockedFor = 0; this.pause(); }
  }

  /** The weapon skins this player has equipped (unlocked ones only), for other players to see. */
  private myWeaponSkins(): Record<string, string> {
    const c = weaponSkinChoice();
    return Object.fromEntries(SKINNABLE_WEAPONS.map(w => [w, c.effectiveId(w, this.progress.level)]));
  }

  handleCanvasClick(): void {
    if (this.state === 'playing' && !this.input.locked && this.match?.phase !== 'matchEnd' && this.dm?.phase !== 'matchEnd' && !this.lobby.isOpen) this.input.lock();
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
    if (this.duel) {
      const d = this.duel;
      base.duel = { phase: d.phase, round: d.round, score: [...d.score], timeLeft: d.timeLeft, host: d.isHost, remoteName: d.remoteName,
        remote: { alive: d.remoteHp > 0 && this.combatants[1]?.alive, pos: { ...this.combatants[1].pos }, hp: d.remoteHp } };
      base.agent = p.agentId;
    }
    if (this.abilities && !this.match && !this.dm) {
      const st = this.abilities.stateOf(p);
      base.abilities = st ? { charges: [...st.charges], ult: st.ult } : null;
      base.entities = this.abilities.entities.map(e => ({ kind: e.kind, owner: e.ownerId }));
      base.agent = p.agentId;
    }
    if (this.netHost || this.netClient) {
      base.online = {
        host: !!this.netHost, peers: this.netLink?.peers().length ?? 0, rejected: this.netHost?.rejected ?? 0, moveRejects: this.netHost?.moveRejects ?? 0, lastMoveReject: this.netHost?.lastMoveReject ?? "",
        synced: this.netClient?.synced ?? true, seq: this.netClient?.lastSeq ?? 0, connected: this.netClient?.connected ?? true,
      };
      base.players = this.combatants.map(c => ({ id: c.id, name: c.name, team: c.team, alive: c.alive, hp: c.health.hp, pos: { ...c.pos }, me: c === this.player }));
    }
    if (this.session) base.session = { host: this.session.isHost, code: this.session.code, players: this.session.players.map(p => ({ name: p.name, side: p.side, pid: p.pid })) };
    if (this.dm) {
      base.dm = this.dm.snapshot();
      base.agent = p.agentId;
      base.resultsOpen = this.dmHud.resultsOpen;
      base.boardOpen = this.dmHud.boardOpen;
    }
    base.map = this.mapDef.name;

    base.lobby = this.lobby.isOpen;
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
