/**
 * In-browser map editor (`?editor`, or Map Editor on the main menu). Draws the
 * map being edited in its own scene with the game's renderer, and lets the
 * player place / move / resize boxes, walls, platforms, ramps, stairs, spawns,
 * sites and orbs on a snapping grid. It validates the map, walk-tests it,
 * plays it against bots, and saves / loads / imports / exports JSON.
 *
 * The map data and every edit are pure (mapFile.ts, ops.ts); this class is the
 * view + input. Design: Stage 6 CP5.
 */
import * as THREE from 'three';
import { EDITOR } from '../data/editor';
import { blockSurface, labelSprite, rampGeometry } from '../map/MapBuilder';
import { surfaceMaterial } from '../map/surfaces';
import { DEFAULT_RAMP_SURFACE, DEFAULT_SURFACE, SURFACE_MATS, type SurfaceMat } from '../data/surfaces';
import type { MapDef, Vec3T } from '../map/MapTypes';
import { MATCH_MAPS, SMALL_MAPS } from '../map/maps';
import { ARENA } from '../map/maps/arena';
import { allBlocks, compileMap, fromMapDef, newMapFile, parseMapFile, serializeMapFile, snap, validateMap, type MapFile, type MapIssue } from './mapFile';
import { MapStore } from './mapStore';
import { boundsOf, duplicate, exists, moveBy, place, points, remove, rotate90, type ItemKind, type PlaceTool, type Sel } from './ops';

/** What the editor needs from the game. */
export interface EditorHost {
  renderer: THREE.WebGLRenderer;
  /** Element the editor's panels are added to. */
  root: HTMLElement;
  /** Walk around the map alone (training rules, no bots). */
  walkTest(def: MapDef): void;
  /** Play a saved map against bots. */
  playBots(mapId: string, mode: 'ffa' | 'tdm'): void;
  /** Leave the editor (back to the main menu). */
  exit(): void;
  /** Saved maps changed: re-register them for the menu. */
  mapsChanged(): void;
  /** Published maps on the account server (absent = no publishing). */
  community?: CommunityMaps;
}

/** What the editor needs from the account server to publish and download maps. */
export interface CommunityMaps {
  /** True if a player is signed in (publishing needs an account). */
  readonly signedIn: boolean;
  /** Publishes `data` (a map file), or updates the map published from saved map `localId`. Returns the published id. */
  publish(localId: string, name: string, data: string): Promise<string>;
  /** Newest published maps. */
  list(): Promise<{ id: string; name: string; author: string; downloads: number }[]>;
  /** A published map's file text. */
  get(id: string): Promise<string>;
}

type Tool = 'select' | PlaceTool;
const TOOLS: readonly { id: Tool; label: string; key: string; tip: string }[] = [
  { id: 'select', label: 'Select', key: '1', tip: 'Click to select, drag to move' },
  { id: 'cover', label: 'Crate', key: '2', tip: 'Waist-high cover you can jump on' },
  { id: 'wall', label: 'Wall', key: '3', tip: 'Full-height wall' },
  { id: 'platform', label: 'Platform', key: '4', tip: 'Raised floor (walkable top)' },
  { id: 'ramp', label: 'Ramp', key: '5', tip: 'Slope between floors' },
  { id: 'stairs', label: 'Stairs', key: '6', tip: 'Stairs (walks like a ramp)' },
  { id: 'dm', label: 'Spawn', key: '7', tip: 'Free for All / TDM spawn point' },
  { id: 'att', label: 'Atk spawn', key: '8', tip: 'Team spawn (attackers / west team)' },
  { id: 'def', label: 'Def spawn', key: '9', tip: 'Team spawn (defenders / east team)' },
  { id: 'orb', label: 'Orb', key: '0', tip: 'Ultimate orb pickup' },
  { id: 'siteA', label: 'Site A', key: '', tip: 'Spike plant zone A' },
  { id: 'siteB', label: 'Site B', key: '', tip: 'Spike plant zone B' },
];
const POINT_COLOR: Record<'dm' | 'att' | 'def' | 'orb', number> = { dm: 0xffe066, att: 0xff8a4c, def: 0x4cc9ff, orb: 0xc77dff };
const KINDS = ['floor', 'wall', 'cover', 'trim', 'ceiling', 'glass'] as const;
const esc = (s: string): string => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

export class Editor {
  /** The map being edited. */
  file: MapFile = newMapFile();
  /** Its saved id (null until saved). */
  savedId: string | null = null;
  sel: Sel | null = null;
  tool: Tool = 'select';
  grid: number = EDITOR.grid;
  issues: MapIssue[] = [];
  /** True when `issues` is the result of validating the current state. */
  validated = false;
  dirty = false;
  active = false;

  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1500);
  private content = new THREE.Group();
  private overlay = new THREE.Group();
  private pickables: THREE.Object3D[] = [];
  private materials = new Map<string, THREE.Material>();
  private target = new THREE.Vector3();
  private yaw = 0.6;
  private pitch = 0.95;
  private dist = 55;
  private keys = new Set<string>();
  private ray = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private drag: { mode: 'move' | 'orbit' | 'pan'; x: number; y: number; planeY: number; start: THREE.Vector3 | null; moved: { x: number; y: number; z: number }; snapshot: string } | null = null;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private el: HTMLElement;
  private ui: HTMLElement;
  private toastEl: HTMLElement;
  private exitArmed = false;
  private importInput: HTMLInputElement;

  constructor(private host: EditorHost, private store: MapStore) {
    this.scene.background = new THREE.Color('#1a1f27');
    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x40362c, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(30, 60, 20);
    this.scene.add(sun, this.content, this.overlay);
    this.el = document.createElement('div');
    this.el.id = 'editor';
    this.el.className = 'hidden';
    this.ui = document.createElement('div');
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'ed-toast';
    this.el.append(this.ui, this.toastEl);
    this.host.root.appendChild(this.el);
    this.importInput = document.createElement('input');
    this.importInput.type = 'file';
    this.importInput.accept = '.json,application/json';
    this.importInput.addEventListener('change', () => void this.importFile());
    this.el.addEventListener('click', this.onClick);
    this.el.addEventListener('change', this.onField);
    this.el.addEventListener('keydown', (e) => { if ((e.target as HTMLElement).tagName === 'INPUT' && e.key === 'Enter') (e.target as HTMLInputElement).blur(); });
  }

  // ---------------------------------------------------------------- lifecycle

  /** Shows the editor (optionally on a given file). */
  open(file?: MapFile, savedId: string | null = null): void {
    if (file) { this.file = file; this.savedId = savedId; this.undoStack = []; this.redoStack = []; this.dirty = false; this.sel = null; this.frameAll(); }
    this.active = true;
    this.el.classList.remove('hidden');
    const c = this.host.renderer.domElement;
    c.addEventListener('pointerdown', this.onDown);
    c.addEventListener('wheel', this.onWheel, { passive: false });
    c.addEventListener('contextmenu', this.noMenu);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('beforeunload', this.onUnload);
    this.rebuild();
    this.renderUi();
  }

  /** Hides the editor and releases its input. */
  close(): void {
    this.active = false;
    this.el.classList.add('hidden');
    const c = this.host.renderer.domElement;
    c.removeEventListener('pointerdown', this.onDown);
    c.removeEventListener('wheel', this.onWheel);
    c.removeEventListener('contextmenu', this.noMenu);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('beforeunload', this.onUnload);
    this.keys.clear();
    this.drag = null;
  }

  /** Per-frame: keyboard camera pan. */
  update(dt: number): void {
    if (!this.active) return;
    const k = this.keys, sp = EDITOR.panSpeed * (this.dist / 30) * dt;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw), rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const f = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0), r = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    this.target.x += (fx * f + rx * r) * sp;
    this.target.z += (fz * f + rz * r) * sp;
    this.placeCamera();
  }

  /** Draws the editor view. */
  render(): void {
    const r = this.host.renderer, c = r.domElement;
    const aspect = c.clientWidth / Math.max(1, c.clientHeight);
    if (Math.abs(this.camera.aspect - aspect) > 1e-3) { this.camera.aspect = aspect; this.camera.updateProjectionMatrix(); }
    r.clear();
    r.render(this.scene, this.camera);
  }

  // ---------------------------------------------------------------- edits (public for tests / tooling)

  /** Records the current state for undo (call before a change). */
  checkpoint(): void {
    this.undoStack.push(serializeMapFile(this.file));
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.dirty = true;
  }

  undo(): void { this.swapHistory(this.undoStack, this.redoStack); }
  redo(): void { this.swapHistory(this.redoStack, this.undoStack); }

  /** Places the current tool's piece at world (x, z) on the surface height y (snapped). */
  placeAt(tool: PlaceTool, x: number, y: number, z: number): Sel {
    this.checkpoint();
    this.sel = place(this.file, tool, snap(x, this.grid), Math.round(y * 100) / 100, snap(z, this.grid));
    this.changed();
    return this.sel;
  }

  setTool(t: Tool): void { this.tool = t; this.renderUi(); }

  select(s: Sel | null): void { this.sel = s && exists(this.file, s) ? s : null; this.rebuildOverlay(); this.renderUi(); }

  /** Runs validation, shows the result, returns the compiled map. */
  validate(): MapDef {
    const { issues, def } = validateMap(this.file);
    this.issues = issues;
    this.validated = true;
    this.rebuildOverlay();
    this.renderUi();
    return def;
  }

  /** Saves to this browser. */
  save(): string {
    const saved = this.store.save(this.file, this.savedId ?? undefined);
    this.savedId = saved.id;
    this.dirty = false;
    this.host.mapsChanged();
    this.toast(`Saved "${this.file.name}"`);
    this.renderUi();
    return saved.id;
  }

  /** Loads JSON text (an import). Returns an error message, or null on success. */
  loadJson(text: string): string | null {
    try { this.open(parseMapFile(text), null); this.dirty = true; this.toast(`Imported "${this.file.name}"`); return null; }
    catch (e) { const m = (e as Error).message; this.toast(`Import failed: ${m}`, true); return m; }
  }

  // ---------------------------------------------------------------- scene

  /** Shared material for a surface + colour (textured like the game, so the editor shows the real look). */
  private material(color: string, opacity = 1, surf: SurfaceMat = 'plain'): THREE.Material {
    const key = `${surf}/${color}/${opacity}`;
    let m = this.materials.get(key);
    if (!m) {
      m = surfaceMaterial(surf, { color, opacity });
      m.depthWrite = opacity >= 1;
      this.materials.set(key, m);
    }
    return m;
  }

  private clearGroup(g: THREE.Group): void {
    for (const o of [...g.children]) {
      g.remove(o);
      o.traverse((x) => {
        const m = x as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const sm = (x as THREE.Sprite).material as THREE.SpriteMaterial | undefined;
        if (x instanceof THREE.Sprite && sm) { sm.map?.dispose(); sm.dispose(); }
        if (x instanceof THREE.LineSegments || x instanceof THREE.GridHelper) (x.material as THREE.Material).dispose();
      });
    }
  }

  /** Rebuilds every mesh from the file (cheap enough for editor-sized maps). */
  private rebuild(): void {
    this.clearGroup(this.content);
    this.pickables = [];
    const f = this.file;
    const tag = (o: THREE.Object3D, t: ItemKind | 'shell', i: number) => { o.userData = { t, i }; this.pickables.push(o); };
    const shellCount = allBlocks(f).length - f.blocks.length;
    allBlocks(f).forEach((b, k) => {
      const w = b.max[0] - b.min[0], h = b.max[1] - b.min[1], d = b.max[2] - b.min[2];
      if (w <= 0 || h <= 0 || d <= 0) return;
      const shell = k < shellCount, boundary = b.kind === 'boundary';
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.material(b.color, boundary ? 0.25 : b.kind === 'glass' ? 0.4 : 1, blockSurface(f, b)));
      m.position.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
      this.content.add(m);
      if (shell) { if (!boundary) tag(m, 'shell', -1); }
      else if (!boundary) tag(m, 'block', k - shellCount);
    });
    f.ramps.forEach((r, i) => {
      const m = new THREE.Mesh(rampGeometry(r), this.material(r.color, 1, r.mat ?? DEFAULT_RAMP_SURFACE));
      this.content.add(m);
      tag(m, 'ramp', i);
    });
    f.sites.forEach((s, i) => {
      const w = s.max[0] - s.min[0], d = s.max[1] - s.min[1];
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), this.material('#ff5a4a', 0.35));
      m.position.set((s.min[0] + s.max[0]) / 2, s.y + 0.04, (s.min[1] + s.max[1]) / 2);
      const l = labelSprite(s.id, '#ffffff', 2.4);
      l.position.set(m.position.x, s.y + 2.2, m.position.z);
      this.content.add(m, l);
      tag(m, 'site', i);
    });
    for (const t of ['dm', 'att', 'def', 'orb'] as const) {
      points(f, t).forEach((p, i) => {
        const g = t === 'orb' ? new THREE.SphereGeometry(0.45, 14, 10) : new THREE.CylinderGeometry(0.4, 0.4, 1.8, 14);
        const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: POINT_COLOR[t], emissive: POINT_COLOR[t], emissiveIntensity: 0.35 }));
        m.position.set(p[0], p[1] + (t === 'orb' ? 1 : 0.9), p[2]);
        this.content.add(m);
        tag(m, t, i);
      });
    }
    const [x0, z0] = f.bounds.min, [x1, z1] = f.bounds.max, size = Math.ceil(Math.max(x1 - x0, z1 - z0));
    const grid = new THREE.GridHelper(size, Math.max(1, Math.round(size / 2)), 0x8899aa, 0x3b4452);
    grid.position.set((x0 + x1) / 2, 0.015, (z0 + z1) / 2);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.45;
    this.content.add(grid);
    this.rebuildOverlay();
  }

  /** Selection box and issue markers. */
  private rebuildOverlay(): void {
    this.clearGroup(this.overlay);
    if (exists(this.file, this.sel)) {
      const b = boundsOf(this.file, this.sel);
      const box = new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max)).expandByScalar(0.04);
      const h = new THREE.Box3Helper(box, 0xffd23f);
      this.overlay.add(h);
    }
    for (const is of this.issues) {
      if (!is.at) continue;
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.35, 10, 8), new THREE.MeshBasicMaterial({ color: is.level === 'error' ? 0xff3b4a : 0xffb02e }));
      m.position.set(is.at[0], is.at[1] + 2.4, is.at[2]);
      this.overlay.add(m);
    }
  }

  private changed(): void {
    if (!exists(this.file, this.sel)) this.sel = null;
    this.issues = [];
    this.validated = false;
    this.rebuild();
    this.renderUi();
  }

  private swapHistory(from: string[], to: string[]): void {
    const prev = from.pop();
    if (!prev) return;
    to.push(serializeMapFile(this.file));
    this.file = parseMapFile(prev);
    this.dirty = true;
    this.changed();
  }

  // ---------------------------------------------------------------- camera

  private placeCamera(): void {
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    this.camera.position.set(this.target.x + Math.sin(this.yaw) * cp * this.dist, this.target.y + sp * this.dist, this.target.z + Math.cos(this.yaw) * cp * this.dist);
    this.camera.lookAt(this.target);
  }

  private frameAll(): void {
    const [x0, z0] = this.file.bounds.min, [x1, z1] = this.file.bounds.max;
    this.target.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
    this.dist = Math.min(EDITOR.maxZoom, Math.max(x1 - x0, z1 - z0) * 1.15);
    this.placeCamera();
  }

  /** Moves the camera to look at a point. */
  focus(p: Vec3T): void { this.target.set(p[0], p[1], p[2]); this.dist = Math.min(this.dist, 24); this.placeCamera(); }

  // ---------------------------------------------------------------- mouse

  private setRay(e: PointerEvent | MouseEvent): void {
    const r = this.host.renderer.domElement.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
  }

  /** Where the ray meets the horizontal plane y. */
  private onPlane(y: number): THREE.Vector3 | null {
    const d = this.ray.ray.direction, o = this.ray.ray.origin;
    if (Math.abs(d.y) < 1e-6) return null;
    const t = (y - o.y) / d.y;
    return t > 0 ? o.clone().addScaledVector(d, t) : null;
  }

  private noMenu = (e: Event): void => e.preventDefault();

  private onDown = (e: PointerEvent): void => {
    if (!this.active) return;
    this.exitArmed = false;
    if (e.button === 2 || e.button === 1) {
      this.drag = { mode: e.shiftKey || e.button === 1 ? 'pan' : 'orbit', x: e.clientX, y: e.clientY, planeY: 0, start: null, moved: { x: 0, y: 0, z: 0 }, snapshot: '' };
      return;
    }
    if (e.button !== 0) return;
    this.setRay(e);
    const hit = this.ray.intersectObjects(this.pickables, false)[0];
    if (this.tool !== 'select') {
      // Rest on the surface hit (a top face) or the ground.
      let y = 0, x: number, z: number;
      if (hit && hit.face && hit.face.normal.y > 0.5) { y = hit.point.y; x = hit.point.x; z = hit.point.z; }
      else { const p = this.onPlane(0); if (!p) return; x = p.x; z = p.z; }
      this.placeAt(this.tool, x, y, z);
      return;
    }
    const ud = hit?.object.userData as { t?: ItemKind | 'shell'; i?: number } | undefined;
    if (!ud || !ud.t || ud.t === 'shell') { this.select(null); return; }
    this.select({ t: ud.t, i: ud.i ?? 0 });
    const b = boundsOf(this.file, this.sel!);
    const planeY = b.min[1];
    const start = this.onPlane(planeY);
    this.drag = { mode: 'move', x: e.clientX, y: e.clientY, planeY, start, moved: { x: 0, y: 0, z: 0 }, snapshot: serializeMapFile(this.file) };
  };

  private onMove = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || !this.active) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (d.mode === 'orbit') {
      this.yaw -= dx * 0.006;
      this.pitch = Math.min(1.53, Math.max(0.12, this.pitch + dy * 0.006));
      d.x = e.clientX; d.y = e.clientY;
      this.placeCamera();
      return;
    }
    if (d.mode === 'pan') {
      const s = this.dist * 0.0016, rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw), fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
      this.target.x += (-dx * rx + dy * fx) * s;
      this.target.z += (-dx * rz + dy * fz) * s;
      d.x = e.clientX; d.y = e.clientY;
      this.placeCamera();
      return;
    }
    if (!d.start || !exists(this.file, this.sel)) return;
    this.setRay(e);
    const p = this.onPlane(d.planeY);
    if (!p) return;
    const want = { x: snap(p.x - d.start.x, this.grid), y: 0, z: snap(p.z - d.start.z, this.grid) };
    if (want.x === d.moved.x && want.z === d.moved.z) return;
    if (d.moved.x === 0 && d.moved.z === 0) this.checkpointFrom(d.snapshot);
    moveBy(this.file, this.sel, want.x - d.moved.x, 0, want.z - d.moved.z);
    d.moved = want;
    this.issues = [];
    this.validated = false;
    this.rebuild();
  };

  private onUp = (): void => {
    if (this.drag?.mode === 'move') this.renderUi();
    this.drag = null;
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.dist = Math.min(EDITOR.maxZoom, Math.max(EDITOR.minZoom, this.dist * Math.pow(1.0015, e.deltaY)));
    this.placeCamera();
  };

  private checkpointFrom(snapshot: string): void {
    this.undoStack.push(snapshot);
    this.redoStack = [];
    this.dirty = true;
  }

  // ---------------------------------------------------------------- keyboard

  private onKeyUp = (e: KeyboardEvent): void => { this.keys.delete(e.code); };

  private onKey = (e: KeyboardEvent): void => {
    if (!this.active) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    if (ctrl && e.code === 'KeyY') { e.preventDefault(); this.redo(); return; }
    if (ctrl && e.code === 'KeyS') { e.preventDefault(); this.save(); return; }
    if (ctrl && e.code === 'KeyD') { e.preventDefault(); this.act('dup'); return; }
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) { this.keys.add(e.code); return; }
    const t = TOOLS.find(x => x.key && `Digit${x.key}` === e.code);
    if (t) { this.setTool(t.id); return; }
    switch (e.code) {
      case 'Escape': if (this.tool !== 'select') this.setTool('select'); else this.select(null); break;
      case 'Delete': case 'Backspace': this.act('del'); break;
      case 'KeyR': this.act('rot'); break;
      case 'KeyF': if (exists(this.file, this.sel)) { const b = boundsOf(this.file, this.sel); this.focus([(b.min[0] + b.max[0]) / 2, b.min[1], (b.min[2] + b.max[2]) / 2]); } else this.frameAll(); break;
      case 'KeyQ': this.nudge(0, -this.grid, 0); break;
      case 'KeyE': this.nudge(0, this.grid, 0); break;
      case 'ArrowLeft': this.nudge(-this.grid, 0, 0); break;
      case 'ArrowRight': this.nudge(this.grid, 0, 0); break;
      case 'ArrowUp': this.nudge(0, 0, -this.grid); break;
      case 'ArrowDown': this.nudge(0, 0, this.grid); break;
      default: return;
    }
    e.preventDefault();
  };

  private nudge(dx: number, dy: number, dz: number): void {
    if (!exists(this.file, this.sel)) return;
    this.checkpoint();
    moveBy(this.file, this.sel, dx, dy, dz);
    this.changed();
  }

  /** Toolbar / keyboard actions on the selection. */
  private act(a: 'del' | 'dup' | 'rot'): void {
    if (!exists(this.file, this.sel)) return;
    this.checkpoint();
    if (a === 'del') { remove(this.file, this.sel); this.sel = null; }
    else if (a === 'dup') this.sel = duplicate(this.file, this.sel, this.grid * 2) ?? this.sel;
    else rotate90(this.file, this.sel);
    this.changed();
  }

  private onUnload = (e: BeforeUnloadEvent): void => {
    if (!this.dirty) return;
    e.preventDefault();
    e.returnValue = '';
  };

  // ---------------------------------------------------------------- UI

  private toast(msg: string, bad = false): void {
    const t = this.toastEl;
    t.textContent = msg;
    t.className = `ed-toast show${bad ? ' bad' : ''}`;
    clearTimeout((t as unknown as { _h?: number })._h);
    (t as unknown as { _h?: number })._h = window.setTimeout(() => t.classList.remove('show'), 2600);
  }

  private renderUi(): void {
    const f = this.file;
    const tools = TOOLS.map(t => `<button class="ed-tool ${this.tool === t.id ? 'on' : ''}" data-tool="${t.id}" title="${esc(t.tip)}">${t.label}${t.key ? `<kbd>${t.key}</kbd>` : ''}</button>`).join('');
    const errs = this.issues.filter(i => i.level === 'error').length, warns = this.issues.length - errs;
    const issueList = this.issues.length
      ? this.issues.map((is, k) => `<li class="${is.level}" data-issue="${k}">${is.level === 'error' ? '✖' : '⚠'} ${esc(is.msg)}</li>`).join('')
      : `<li class="ok">${this.validated ? '✔ No problems found.' : 'Press Validate to check the map.'}</li>`;
    const half = f.shell ? `<label>Size X<input type="number" step="1" min="${EDITOR.minHalfSize * 2}" max="${EDITOR.maxHalfSize * 2}" data-f="sizeX" value="${f.bounds.max[0] - f.bounds.min[0]}"></label>
        <label>Size Z<input type="number" step="1" min="${EDITOR.minHalfSize * 2}" max="${EDITOR.maxHalfSize * 2}" data-f="sizeZ" value="${f.bounds.max[1] - f.bounds.min[1]}"></label>
        <label>Floor<input type="color" data-f="floor" value="${f.shell.floor}"></label>
        <label>Walls<input type="color" data-f="wall" value="${f.shell.wall}"></label>` : '';
    this.ui.innerHTML = `
      <div class="ed-top">
        <input class="ed-name" data-f="name" maxlength="40" value="${esc(f.name)}" aria-label="Map name">
        <span class="ed-state">${this.savedId ? (this.dirty ? 'unsaved changes' : 'saved') : 'not saved yet'}</span>
        <button data-act="new">New</button><button data-act="open">Open</button><button data-act="save">Save</button>
        <button data-act="import">Import</button><button data-act="export">Export</button>${this.host.community ? '<button data-act="publish">Publish</button>' : ''}
        <span class="sep"></span>
        <button data-act="undo" ${this.undoStack.length ? '' : 'disabled'}>Undo</button><button data-act="redo" ${this.redoStack.length ? '' : 'disabled'}>Redo</button>
        <span class="sep"></span>
        <button data-act="validate">Validate</button><button class="go" data-act="walk">Walk test</button><button class="go" data-act="bots">Play vs bots</button>
        <button data-act="exit" class="ed-exit">Exit</button>
      </div>
      <div class="ed-tools">${tools}
        <label class="ed-grid">Grid<select data-f="grid">${EDITOR.grids.map(g => `<option value="${g}" ${g === this.grid ? 'selected' : ''}>${g} m</option>`).join('')}</select></label>
      </div>
      <div class="ed-side">
        <section><h3>${this.sel ? 'Selected' : 'Nothing selected'}</h3>${this.propsHtml()}</section>
        <section><h3>Map</h3>
          <div class="ed-fields">${half}
          <label>Sky<input type="color" data-f="sky" value="${f.sky}"></label>
          <label>Fog<input type="color" data-f="fog" value="${f.fog}"></label>
          ${(['floor', 'wall', 'cover', 'boundary'] as const).map(k => `<label>${k[0].toUpperCase() + k.slice(1)} surface<select data-f="surf-${k}">${SURFACE_MATS.map(m => `<option ${(f.surfaces?.[k] ?? DEFAULT_SURFACE[k]) === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>`).join('')}</div>
          <div class="ed-count">${f.blocks.length} blocks · ${f.ramps.length} ramps · ${f.dmSpawns.length} spawns · ${f.spawns.attackers.length}/${f.spawns.defenders.length} team spawns · ${f.sites.length} sites · ${f.ultOrbs.length} orbs</div>
        </section>
        <section><h3>Check ${this.validated ? `<span class="${errs ? 'bad' : 'good'}">${errs} errors · ${warns} warnings</span>` : ''}</h3><ul class="ed-issues">${issueList}</ul></section>
      </div>
      <div class="ed-help">Left click: ${this.tool === 'select' ? 'select · drag: move' : 'place'} · Right drag: orbit · Shift+right / middle drag: pan · Wheel: zoom · WASD: move view · Q/E: down/up · Arrows: nudge · R: rotate · Ctrl+D: duplicate · Del: delete · F: focus · Ctrl+Z/Y: undo/redo · Esc: select tool</div>
      <div class="ed-open hidden"></div>`;
  }

  private propsHtml(): string {
    const s = this.sel, f = this.file;
    if (!exists(f, s)) return '<div class="ed-hint">Pick a tool and click the map to place it, or select something to edit it.</div>';
    const n = (label: string, key: string, v: number, step = this.grid) => `<label>${label}<input type="number" step="${step}" data-p="${key}" value="${+v.toFixed(3)}"></label>`;
    const actions = `<div class="ed-acts"><button data-act="rot">Rotate (R)</button>${s.t !== 'site' ? '<button data-act="dup">Duplicate</button>' : ''}<button data-act="del" class="bad">Delete</button></div>`;
    if (s.t === 'block') {
      const b = f.blocks[s.i];
      return `<div class="ed-kind">Block</div><div class="ed-fields">
        ${n('X', 'bx', (b.min[0] + b.max[0]) / 2)}${n('Z', 'bz', (b.min[2] + b.max[2]) / 2)}${n('Bottom Y', 'by', b.min[1], 0.05)}
        ${n('Width X', 'bw', b.max[0] - b.min[0])}${n('Depth Z', 'bd', b.max[2] - b.min[2])}${n('Height', 'bh', b.max[1] - b.min[1], 0.05)}
        <label>Colour<input type="color" data-p="color" value="${b.color}"></label>
        <label>Kind<select data-p="kind">${KINDS.map(k => `<option ${b.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
        ${this.matSelect(b.mat, `map default (${f.surfaces?.[b.kind ?? 'wall'] ?? DEFAULT_SURFACE[b.kind ?? 'wall']})`)}</div>
        <div class="ed-hint">Kind "floor" tops are walkable for bots; jump reach is 1.45 m.</div>${actions}`;
    }
    if (s.t === 'ramp') {
      const r = f.ramps[s.i];
      return `<div class="ed-kind">${r.stairs ? 'Stairs' : 'Ramp'} (uphill ${r.y1 > r.y0 ? '+' : '−'}${r.axis.toUpperCase()})</div><div class="ed-fields">
        ${n('X', 'rx', (r.min[0] + r.max[0]) / 2)}${n('Z', 'rz', (r.min[1] + r.max[1]) / 2)}${n('Base Y', 'rb', r.baseY, 0.05)}
        ${n('Width X', 'rw', r.max[0] - r.min[0])}${n('Depth Z', 'rd', r.max[1] - r.min[1])}${n('Rise', 'rh', Math.abs(r.y1 - r.y0), 0.05)}
        <label>Colour<input type="color" data-p="color" value="${r.color}"></label>
        ${this.matSelect(r.mat, `default (${DEFAULT_RAMP_SURFACE})`)}</div>${actions}`;
    }
    if (s.t === 'site') {
      const z = f.sites[s.i];
      return `<div class="ed-kind">Site ${z.id}</div><div class="ed-fields">
        ${n('X', 'sx', (z.min[0] + z.max[0]) / 2)}${n('Z', 'sz', (z.min[1] + z.max[1]) / 2)}${n('Floor Y', 'sy', z.y, 0.05)}
        ${n('Width X', 'sw', z.max[0] - z.min[0])}${n('Depth Z', 'sd', z.max[1] - z.min[1])}</div>${actions}`;
    }
    const p = points(f, s.t)[s.i];
    const name = { dm: 'Spawn point', att: 'Attacker spawn', def: 'Defender spawn', orb: 'Ultimate orb' }[s.t];
    return `<div class="ed-kind">${name} ${s.i + 1}</div><div class="ed-fields">${n('X', 'px', p[0])}${n('Y', 'py', p[1], 0.05)}${n('Z', 'pz', p[2])}</div>${actions}`;
  }

  /** Surface material dropdown ('' = default). */
  private matSelect(cur: SurfaceMat | undefined, defLabel: string): string {
    return `<label>Material<select data-p="mat"><option value="" ${cur ? '' : 'selected'}>${esc(defLabel)}</option>${SURFACE_MATS.map(m => `<option value="${m}" ${cur === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>`;
  }

  /** A property / map field edited. */
  private onField = (e: Event): void => {
    const input = e.target as HTMLInputElement | HTMLSelectElement;
    const f = this.file;
    const v = Number(input.value), ok = Number.isFinite(v);
    if (input.dataset.f) {
      const k = input.dataset.f;
      if (k === 'grid') { if (ok && v > 0) this.grid = v; return; }
      this.checkpoint();
      if (k === 'name') f.name = input.value.trim().slice(0, 40) || 'Untitled';
      else if (k === 'sky') f.sky = input.value;
      else if (k === 'fog') f.fog = input.value;
      else if ((k === 'floor' || k === 'wall') && f.shell) f.shell[k] = input.value;
      else if (k.startsWith('surf-')) (f.surfaces ??= {})[k.slice(5) as 'floor' | 'wall' | 'cover' | 'boundary'] = input.value as SurfaceMat;
      else if ((k === 'sizeX' || k === 'sizeZ') && ok) {
        const h = Math.min(EDITOR.maxHalfSize, Math.max(EDITOR.minHalfSize, Math.round(v / 2)));
        const i = k === 'sizeX' ? 0 : 1;
        f.bounds.min[i] = -h; f.bounds.max[i] = h;
      }
      this.changed();
      return;
    }
    const p = input.dataset.p, s = this.sel;
    if (!p || !exists(f, s)) return;
    if (p !== 'color' && p !== 'kind' && p !== 'mat' && !ok) return;
    if (p === 'mat') {
      this.checkpoint();
      const it = s.t === 'block' ? f.blocks[s.i] : s.t === 'ramp' ? f.ramps[s.i] : null;
      if (it) { if (input.value) it.mat = input.value as SurfaceMat; else delete it.mat; }
      this.changed();
      return;
    }
    this.checkpoint();
    const pos = Math.max(0.05, v);
    if (s.t === 'block') {
      const b = f.blocks[s.i];
      const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2;
      let w = b.max[0] - b.min[0], d = b.max[2] - b.min[2], h = b.max[1] - b.min[1], x = cx, z = cz, y = b.min[1];
      if (p === 'bx') x = v; else if (p === 'bz') z = v; else if (p === 'by') y = v;
      else if (p === 'bw') w = pos; else if (p === 'bd') d = pos; else if (p === 'bh') h = pos;
      else if (p === 'color') b.color = input.value;
      else if (p === 'kind') b.kind = input.value as typeof b.kind;
      b.min = [x - w / 2, y, z - d / 2]; b.max = [x + w / 2, y + h, z + d / 2];
    } else if (s.t === 'ramp') {
      const r = f.ramps[s.i];
      let x = (r.min[0] + r.max[0]) / 2, z = (r.min[1] + r.max[1]) / 2, w = r.max[0] - r.min[0], d = r.max[1] - r.min[1];
      const up = r.y1 > r.y0; let rise = Math.abs(r.y1 - r.y0), base = r.baseY;
      if (p === 'rx') x = v; else if (p === 'rz') z = v; else if (p === 'rb') base = v;
      else if (p === 'rw') w = pos; else if (p === 'rd') d = pos; else if (p === 'rh') rise = pos;
      else if (p === 'color') r.color = input.value;
      const low = base + (Math.min(r.y0, r.y1) - r.baseY);
      r.min = [x - w / 2, z - d / 2]; r.max = [x + w / 2, z + d / 2]; r.baseY = base;
      r.y0 = up ? low : low + rise; r.y1 = up ? low + rise : low;
      if (r.stairs) r.stairs = Math.max(2, Math.round(rise / 0.3));
    } else if (s.t === 'site') {
      const z0 = f.sites[s.i];
      let x = (z0.min[0] + z0.max[0]) / 2, z = (z0.min[1] + z0.max[1]) / 2, w = z0.max[0] - z0.min[0], d = z0.max[1] - z0.min[1];
      if (p === 'sx') x = v; else if (p === 'sz') z = v; else if (p === 'sy') z0.y = v; else if (p === 'sw') w = pos; else if (p === 'sd') d = pos;
      z0.min = [x - w / 2, z - d / 2]; z0.max = [x + w / 2, z + d / 2];
    } else {
      const pt = points(f, s.t)[s.i];
      if (p === 'px') pt[0] = v; else if (p === 'py') pt[1] = v; else if (p === 'pz') pt[2] = v;
    }
    this.changed();
  };

  private onClick = (e: MouseEvent): void => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-tool],[data-act],[data-issue],[data-open],[data-copy],[data-del],[data-community]');
    if (!t) return;
    if (t.dataset.tool) { this.setTool(t.dataset.tool as Tool); return; }
    if (t.dataset.issue) { const is = this.issues[Number(t.dataset.issue)]; if (is?.at) this.focus(is.at); return; }
    if (t.dataset.open) { const m = this.store.get(t.dataset.open); if (m) { this.open(m.file, m.id); this.toast(`Opened "${m.file.name}"`); } return; }
    if (t.dataset.copy) { this.openCopy(t.dataset.copy); return; }
    if (t.dataset.community) { void this.download(t.dataset.community); return; }
    if (t.dataset.del) { this.store.remove(t.dataset.del); if (this.savedId === t.dataset.del) this.savedId = null; this.host.mapsChanged(); this.showOpen(); return; }
    const a = t.dataset.act;
    if (a !== 'exit') this.exitArmed = false;
    switch (a) {
      case 'new': this.open(newMapFile('My Map'), null); this.dirty = true; break;
      case 'open': this.showOpen(); break;
      case 'close-open': this.el.querySelector('.ed-open')?.classList.add('hidden'); break;
      case 'save': this.save(); break;
      case 'publish': void this.publish(); break;
      case 'import': this.importInput.click(); break;
      case 'export': this.exportFile(); break;
      case 'undo': this.undo(); break;
      case 'redo': this.redo(); break;
      case 'validate': { this.validate(); const e2 = this.issues.filter(i => i.level === 'error').length; this.toast(e2 ? `${e2} problem(s) to fix` : 'Map is good to play', e2 > 0); break; }
      case 'walk': this.walk(); break;
      case 'bots': this.bots(); break;
      case 'del': case 'dup': case 'rot': this.act(a); break;
      case 'exit':
        if (this.dirty && !this.exitArmed) { this.exitArmed = true; this.toast('Unsaved changes: press Exit again to leave without saving', true); break; }
        this.dirty = false;
        this.close();
        this.host.exit();
        break;
      default: break;
    }
  };

  private walk(): void {
    let def: MapDef;
    try { def = compileMap(this.file); } catch (e) { this.toast(`Cannot build map: ${(e as Error).message}`, true); return; }
    if (!def.spawns.attackers.length) { this.toast('Add a spawn point first', true); return; }
    this.close();
    this.host.walkTest(def);
  }

  private bots(): void {
    this.validate();
    const errs = this.issues.filter(i => i.level === 'error');
    if (errs.length) { this.toast(`Fix ${errs.length} problem(s) first (see Check)`, true); return; }
    const id = this.save();
    this.close();
    this.host.playBots(id, 'ffa');
  }

  private showOpen(): void {
    const box = this.el.querySelector<HTMLElement>('.ed-open');
    if (!box) return;
    const saved = this.store.list();
    const builtins = [{ id: 'arena', name: ARENA.name }, ...[...SMALL_MAPS, ...MATCH_MAPS].map(m => ({ id: m.id, name: m.def.name }))];
    box.innerHTML = `<div class="ed-open-in"><h3>Your maps</h3>
      <ul>${saved.length ? saved.map(m => `<li><button data-open="${esc(m.id)}">${esc(m.file.name)}</button><button class="bad" data-del="${esc(m.id)}" title="Delete">✖</button></li>`).join('') : '<li class="ed-hint">No saved maps yet.</li>'}</ul>
      <h3>Start from a built-in map (copy)</h3>
      <ul>${builtins.map(b => `<li><button data-copy="${esc(b.id)}">${esc(b.name)}</button></li>`).join('')}</ul>
      ${this.host.community ? '<h3>Community maps</h3><ul class="ed-community"><li class="ed-hint">Loading…</li></ul>' : ''}
      <button data-act="close-open">Close</button></div>`;
    box.classList.remove('hidden');
    const list = box.querySelector<HTMLElement>('.ed-community');
    if (list && this.host.community) {
      this.host.community.list().then((maps) => {
        list.innerHTML = maps.length
          ? maps.map(m => `<li><button data-community="${esc(m.id)}">${esc(m.name)} <span class="ed-by">by ${esc(m.author)} · ${m.downloads} ↓</span></button></li>`).join('')
          : '<li class="ed-hint">No published maps yet.</li>';
      }, (e: Error) => { list.innerHTML = `<li class="ed-hint">${esc(e.message)}</li>`; });
    }
  }

  /** Saves, checks and publishes the open map to the account server. */
  private async publish(): Promise<void> {
    const c = this.host.community;
    if (!c) return;
    if (!c.signedIn) { this.toast('Log in (main menu → Profile) to publish maps', true); return; }
    this.validate();
    const errs = this.issues.filter(i => i.level === 'error').length;
    if (errs) { this.toast(`Fix ${errs} problem(s) first (see Check)`, true); return; }
    const id = this.save();
    try {
      await c.publish(id, this.file.name, serializeMapFile(this.file));
      this.toast(`Published "${this.file.name}": anyone can open it from Community maps`);
    } catch (e) { this.toast(`Publish failed: ${(e as Error).message}`, true); }
  }

  /** Opens a published map as a new, unsaved map. */
  private async download(id: string): Promise<void> {
    try {
      const text = await this.host.community!.get(id);
      this.el.querySelector('.ed-open')?.classList.add('hidden');
      this.loadJson(text);
    } catch (e) { this.toast(`Download failed: ${(e as Error).message}`, true); }
  }

  private openCopy(id: string): void {
    const def = id === 'arena' ? ARENA : [...SMALL_MAPS, ...MATCH_MAPS].find(m => m.id === id)?.def;
    if (!def) return;
    this.open(fromMapDef(def, `${def.name} (copy)`), null);
    this.dirty = true;
    this.toast(`Copied ${def.name}: save to keep it`);
  }

  private exportFile(): void {
    const blob = new Blob([serializeMapFile(this.file)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${this.file.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'map'}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  private async importFile(): Promise<void> {
    const file = this.importInput.files?.[0];
    this.importInput.value = '';
    if (!file) return;
    if (file.size > 8_000_000) { this.toast('File too large', true); return; }
    this.loadJson(await file.text());
  }
}
