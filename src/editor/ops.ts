/**
 * Pure editing operations on a MapFile: what a selection is, its bounding box,
 * moving / rotating / duplicating / deleting it, and placing new pieces.
 * Mutates the file in place (the editor snapshots for undo). Design: Stage 6 CP5.
 */
import { EDITOR } from '../data/editor';
import type { MapBlockDef, MapRampDef, Vec3T } from '../map/MapTypes';
import type { MapFile } from './mapFile';

/** Point-like things in a map. */
export type PointKind = 'dm' | 'att' | 'def' | 'orb';
/** What can be selected. */
export type ItemKind = 'block' | 'ramp' | 'site' | PointKind;
export interface Sel { t: ItemKind; i: number }

/** Editor tools that place something (besides 'select'). */
export type PlaceTool = 'cover' | 'wall' | 'platform' | 'ramp' | 'stairs' | 'siteA' | 'siteB' | PointKind;

/** The array a point kind lives in. */
export function points(f: MapFile, t: PointKind): Vec3T[] {
  return t === 'dm' ? f.dmSpawns : t === 'att' ? f.spawns.attackers : t === 'def' ? f.spawns.defenders : f.ultOrbs;
}

const isPoint = (t: ItemKind): t is PointKind => t === 'dm' || t === 'att' || t === 'def' || t === 'orb';

/** True when the selection still points at something. */
export function exists(f: MapFile, s: Sel | null): s is Sel {
  if (!s || s.i < 0) return false;
  if (s.t === 'block') return s.i < f.blocks.length;
  if (s.t === 'ramp') return s.i < f.ramps.length;
  if (s.t === 'site') return s.i < f.sites.length;
  return s.i < points(f, s.t).length;
}

/** Axis-aligned bounds of a selection (points get a player-sized box). */
export function boundsOf(f: MapFile, s: Sel): { min: Vec3T; max: Vec3T } {
  if (s.t === 'block') { const b = f.blocks[s.i]; return { min: [...b.min], max: [...b.max] }; }
  if (s.t === 'ramp') { const r = f.ramps[s.i]; return { min: [r.min[0], r.baseY, r.min[1]], max: [r.max[0], Math.max(r.y0, r.y1), r.max[1]] }; }
  if (s.t === 'site') { const z = f.sites[s.i]; return { min: [z.min[0], z.y, z.min[1]], max: [z.max[0], z.y + 0.1, z.max[1]] }; }
  const p = points(f, s.t)[s.i];
  return { min: [p[0] - 0.4, p[1], p[2] - 0.4], max: [p[0] + 0.4, p[1] + 1.8, p[2] + 0.4] };
}

/** Moves a selection by (dx, dy, dz). */
export function moveBy(f: MapFile, s: Sel, dx: number, dy: number, dz: number): void {
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  if (s.t === 'block') {
    const b = f.blocks[s.i];
    b.min = [r3(b.min[0] + dx), r3(b.min[1] + dy), r3(b.min[2] + dz)];
    b.max = [r3(b.max[0] + dx), r3(b.max[1] + dy), r3(b.max[2] + dz)];
  } else if (s.t === 'ramp') {
    const r = f.ramps[s.i];
    r.min = [r3(r.min[0] + dx), r3(r.min[1] + dz)]; r.max = [r3(r.max[0] + dx), r3(r.max[1] + dz)];
    r.y0 = r3(r.y0 + dy); r.y1 = r3(r.y1 + dy); r.baseY = r3(r.baseY + dy);
  } else if (s.t === 'site') {
    const z = f.sites[s.i];
    z.min = [r3(z.min[0] + dx), r3(z.min[1] + dz)]; z.max = [r3(z.max[0] + dx), r3(z.max[1] + dz)]; z.y = r3(z.y + dy);
  } else {
    const p = points(f, s.t)[s.i];
    p[0] = r3(p[0] + dx); p[1] = r3(p[1] + dy); p[2] = r3(p[2] + dz);
  }
}

/** Turns a piece 90° about its centre (ramps / stairs: the uphill direction turns too). */
export function rotate90(f: MapFile, s: Sel): void {
  if (s.t === 'block' || s.t === 'site') {
    const o = s.t === 'block' ? f.blocks[s.i] : null, z = s.t === 'site' ? f.sites[s.i] : null;
    const [x0, z0, x1, z1] = o ? [o.min[0], o.min[2], o.max[0], o.max[2]] : [z!.min[0], z!.min[1], z!.max[0], z!.max[1]];
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, hw = (x1 - x0) / 2, hd = (z1 - z0) / 2;
    if (o) { o.min = [cx - hd, o.min[1], cz - hw]; o.max = [cx + hd, o.max[1], cz + hw]; }
    else { z!.min = [cx - hd, cz - hw]; z!.max = [cx + hd, cz + hw]; }
    return;
  }
  if (s.t !== 'ramp') return;
  const r = f.ramps[s.i];
  const cx = (r.min[0] + r.max[0]) / 2, cz = (r.min[1] + r.max[1]) / 2, hw = (r.max[0] - r.min[0]) / 2, hd = (r.max[1] - r.min[1]) / 2;
  r.min = [cx - hd, cz - hw]; r.max = [cx + hd, cz + hw];
  // Uphill cycles +z → −x → −z → +x (turning a quarter each time).
  // z → x: +z becomes −x and −z becomes +x (high end flips sides); x → z keeps the sign.
  if (r.axis === 'z') { r.axis = 'x'; [r.y0, r.y1] = [r.y1, r.y0]; }
  else r.axis = 'z';
}

/** Deletes a selection. */
export function remove(f: MapFile, s: Sel): void {
  if (s.t === 'block') f.blocks.splice(s.i, 1);
  else if (s.t === 'ramp') f.ramps.splice(s.i, 1);
  else if (s.t === 'site') f.sites.splice(s.i, 1);
  else points(f, s.t).splice(s.i, 1);
}

/** Copies a selection, offset by `off` on x and z; returns the copy's selection (sites cannot be copied). */
export function duplicate(f: MapFile, s: Sel, off: number): Sel | null {
  const c = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  let out: Sel | null = null;
  if (s.t === 'block') { f.blocks.push(c(f.blocks[s.i])); out = { t: 'block', i: f.blocks.length - 1 }; }
  else if (s.t === 'ramp') { f.ramps.push(c(f.ramps[s.i])); out = { t: 'ramp', i: f.ramps.length - 1 }; }
  else if (isPoint(s.t)) { const a = points(f, s.t); a.push(c(a[s.i])); out = { t: s.t, i: a.length - 1 }; }
  if (out) moveBy(f, out, off, 0, off);
  return out;
}

const COLORS = { cover: '#b08850', wall: '#8a8f99', platform: '#7b828c', ramp: '#9aa1ab' } as const;

/**
 * Places a new piece with its footprint centred on (x, z), resting on height y.
 * Returns its selection. Sites replace an existing site with the same letter.
 */
export function place(f: MapFile, tool: PlaceTool, x: number, y: number, z: number): Sel {
  const box = (w: number, d: number, h: number, color: string, kind: MapBlockDef['kind']): Sel => {
    f.blocks.push({ min: [x - w / 2, y, z - d / 2], max: [x + w / 2, y + h, z + d / 2], color, kind });
    return { t: 'block', i: f.blocks.length - 1 };
  };
  switch (tool) {
    case 'cover': return box(EDITOR.newBox.w, EDITOR.newBox.d, EDITOR.newBox.h, COLORS.cover, 'cover');
    case 'wall': return box(EDITOR.newWall.w, EDITOR.newWall.d, EDITOR.newWall.h, COLORS.wall, 'wall');
    case 'platform': return box(EDITOR.newPlatform.w, EDITOR.newPlatform.d, EDITOR.newPlatform.h, COLORS.platform, 'floor');
    case 'ramp': case 'stairs': {
      const { w, len, rise } = EDITOR.newRamp;
      const r: MapRampDef = { min: [x - w / 2, z - len / 2], max: [x + w / 2, z + len / 2], axis: 'z', y0: y, y1: y + rise, baseY: y, color: COLORS.ramp };
      if (tool === 'stairs') r.stairs = Math.max(2, Math.round(rise / 0.3));
      f.ramps.push(r);
      return { t: 'ramp', i: f.ramps.length - 1 };
    }
    case 'siteA': case 'siteB': {
      const id = tool === 'siteA' ? 'A' : 'B', h = 4;
      const site = { id, min: [x - h, z - h], max: [x + h, z + h], y } as MapFile['sites'][number];
      const i = f.sites.findIndex(s => s.id === id);
      if (i >= 0) { f.sites[i] = site; return { t: 'site', i }; }
      f.sites.push(site);
      return { t: 'site', i: f.sites.length - 1 };
    }
    default: {
      const a = points(f, tool);
      a.push([x, y, z]);
      return { t: tool, i: a.length - 1 };
    }
  }
}
