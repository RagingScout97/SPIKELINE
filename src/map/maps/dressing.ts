/**
 * Shared map dressing for the grid-built 5v5 maps (Foundry, Tidewater):
 * wall structure generated from the walkable grid, and the surroundings
 * (ground apron, tree ring, skyline) outside the boundary. Output is props
 * only (MapDef.props); collision is never changed here.
 */
import type { MapPropDef, PropKind } from '../MapTypes';
import type { SurfaceMat } from '../../data/surfaces';

/** Deterministic 0..1 hash for dressing variety. */
export const h01 = (a: number, b: number, salt = 0): number => {
  const v = Math.sin(a * 12.9898 + b * 78.233 + salt * 4.1) * 43758.5453;
  return v - Math.floor(v);
};

/** How one zone's walls are dressed. */
export interface WallStyle {
  /** Wall height (m). */
  height: number;
  /** Skirting-cap / cornice / pilaster colour. */
  dress: string;
  /** Window frame colour. */
  frame: string;
  /** Pilaster and cornice material (default cement). */
  dressMat?: SurfaceMat;
  /** Share of bays with a window (default 0.72); AC units take the next 0.18. */
  windowRate?: number;
}

/** A rectangle of cells [x0, z0, x1, z1) (max exclusive). */
export type CellRect = [number, number, number, number];

export interface WallDressing {
  minX: number; maxX: number; minZ: number; maxZ: number;
  /** Walkable cell. */
  isOpen(x: number, z: number): boolean;
  /** Solid building cell (cells outside the grid count as solid). */
  isSolid(x: number, z: number): boolean;
  /** Zone key + style of a solid cell (cell centre). Runs split where the key changes. */
  zoneAt(x: number, z: number): { key: string; style: WallStyle };
  /** Walkable cells under a low roof: walls there get service pipes instead of windows. */
  roofed: CellRect[];
  /** Roof height inside `roofed` (m). */
  roofY?: number;
}

/**
 * Every exposed wall face (solid cell next to walkable space) gets a concrete
 * skirting, a cornice under the top, pilasters every ~6 m and, between them,
 * fake windows or wall AC units; roofed walks get service pipes. Appends to `props`.
 */
export function dressWalls(g: WallDressing, props: MapPropDef[]): void {
  const roofed = (x: number, z: number) => g.roofed.some(([x0, z0, x1, z1]) => x >= x0 && x < x1 && z >= z0 && z < z1);
  // Outward normal of the face, and the yaw turning a prop's +Z front to it.
  const dirs: [number, number, number][] = [[0, -1, Math.PI], [0, 1, 0], [-1, 0, -Math.PI / 2], [1, 0, Math.PI / 2]];
  for (const [dx, dz, yaw] of dirs) {
    const alongX = dz !== 0;
    const outer = alongX ? [g.minZ, g.maxZ] : [g.minX, g.maxX], inner = alongX ? [g.minX, g.maxX] : [g.minZ, g.maxZ];
    for (let o = outer[0]; o < outer[1]; o++) {
      // Start of the current run, or null (coordinates can be negative, so no numeric sentinel).
      let start: number | null = null, runKey: string | null = null, runStyle: WallStyle | null = null, runRoof = false;
      for (let i = inner[0]; i <= inner[1]; i++) {
        const x = alongX ? i : o, z = alongX ? o : i;
        const face = i < inner[1] && g.isSolid(x, z) && g.isOpen(x + dx, z + dz);
        const zone = face ? g.zoneAt(x + 0.5, z + 0.5) : null, rf = face && roofed(x + dx, z + dz);
        if (start !== null && (!face || zone!.key !== runKey || rf !== runRoof)) {
          dressRun(alongX, o, start, i, dx, dz, yaw, runStyle!, runRoof);
          start = null;
        }
        if (face && start === null) { start = i; runKey = zone!.key; runStyle = zone!.style; runRoof = rf; }
      }
    }
  }

  /** Dresses the face of cells `a..b` (along X when `alongX`) in row/column `o`. */
  function dressRun(alongX: boolean, o: number, a: number, b: number, dx: number, dz: number, yaw: number, st: WallStyle, roof: boolean): void {
    // Face plane: the cell edge toward the open side.
    const plane = alongX ? (dz > 0 ? o + 1 : o) : (dx > 0 ? o + 1 : o);
    dressFace({ alongX, plane, normal: alongX ? dz : dx, a, b, style: st, roofY: roof ? (g.roofY ?? 3.4) : undefined, salt: o }, props);
  }
}

/** One flat wall face to dress (see dressFace). */
export interface WallFace {
  /** The face runs along X (normal ±Z) when true, along Z (normal ±X) otherwise. */
  alongX: boolean;
  /** Coordinate of the face plane on the normal axis. */
  plane: number;
  /** Which way the face looks along the normal axis: +1 or -1. */
  normal: number;
  /** Extent along the face. */
  a: number; b: number;
  style: WallStyle;
  /** Under a low roof at this height: service pipes instead of cornice and windows. */
  roofY?: number;
  /** Hash salt (varies windows / AC / downpipes between faces). */
  salt?: number;
  /** Lowest y of the face (default 0). */
  base?: number;
}

/**
 * Dresses one wall face: concrete skirting, a cornice under the top, pilasters
 * every ~6 m and, between them, framed windows or wall AC units (or, under a
 * roof, service pipes). Appends visual-only props to `props`.
 */
export function dressFace(f: WallFace, props: MapPropDef[]): void {
  const { alongX, plane, normal: n, a, b, style: st } = f;
  const roof = f.roofY !== undefined, y0 = f.base ?? 0, o = f.salt ?? plane;
  const L = b - a, H = roof ? f.roofY! : st.height, dm = st.dressMat ?? 'cement';
  const yaw = alongX ? (n > 0 ? 0 : Math.PI) : (n > 0 ? Math.PI / 2 : -Math.PI / 2);
  /** A box hugging the face: `u0..u1` along it, `depth` out from it, `y..y+h`. */
  const strip = (u0: number, u1: number, y: number, h: number, depth: number, mat: SurfaceMat, color: string) => {
    const c = plane + n * depth / 2, mid = (u0 + u1) / 2, len = u1 - u0;
    props.push({ kind: 'deco', pos: alongX ? [mid, y, c] : [c, y, mid], size: alongX ? [len, h, depth] : [depth, h, len], mat, color });
  };
  const onFace = (u: number, y: number, out = 0): [number, number, number] =>
    alongX ? [u, y, plane + n * out] : [plane + n * out, y, u];
  strip(a, b, y0, 0.45, 0.1, 'cement', '#78736d');
  if (!roof) strip(a - 0.12, b + 0.12, H - 0.32, 0.32, 0.2, dm, st.dress);
  const bays = L >= 7 ? Math.round(L / 6) : 1;
  for (let k = 1; k < bays; k++) {
    const u = a + (k * L) / bays;
    strip(u - 0.3, u + 0.3, y0, H - y0 - (roof ? 0 : 0.32), 0.16, dm, st.dress);
    if (!roof && h01(u, o, 3) > 0.7) strip(u + 0.45, u + 0.6, y0 + 0.3, H - y0 - 0.5, 0.14, 'sheet', '#8c9196'); // downpipe
  }
  if (roof) {
    const u = (a + b) / 2;
    props.push({ kind: 'pipe', pos: onFace(u, H - 0.5, 0.28), yaw: alongX ? 0 : Math.PI / 2, size: [L, 0.24, 0], color: '#7d858c' });
    props.push({ kind: 'pipe', pos: onFace(u, H - 0.2, 0.2), yaw: alongX ? 0 : Math.PI / 2, size: [L, 0.14, 0], color: '#a2683c' });
    return;
  }
  const bay = L / bays, wr = st.windowRate ?? 0.72;
  if (bay < 3 || H - y0 < 4.9) return;
  for (let k = 0; k < bays; k++) {
    const u = a + (k + 0.5) * bay, r = h01(u, o, 7);
    if (r < 0.18) props.push({ kind: 'ac', pos: onFace(u, y0 + 2.5), yaw });
    else if (r < 0.18 + wr) props.push({ kind: 'window', pos: onFace(u, y0 + 2.6), yaw, size: [Math.min(2.2, bay - 1.4), 1.5, 0], color: st.frame });
  }
}

export interface Surroundings {
  /** Playable bounds; the boundary wall stands 1 m outside them. */
  minX: number; maxX: number; minZ: number; maxZ: number;
  /** Ground apron colour / material under everything outside. */
  ground: string; groundMat?: SurfaceMat;
  /** Tree kinds for the ring, picked by hash. */
  trees: PropKind[];
  /** Backdrop building looks, picked by hash. */
  palette: [SurfaceMat, string][];
  /** Sides left empty (0 = -Z, 1 = +X, 2 = +Z, 3 = -X), e.g. for a sea view. */
  skipSides?: number[];
  /**
   * Rooftop maps: height of the play area above the street. The street, the
   * apron and the skyline start this far below y = 0, the host building fills
   * the gap under the roof, and the tree ring is left out.
   */
  elevated?: number;
  /** With `elevated`: false leaves out the host building (e.g. a course of separate towers). Default true. */
  host?: boolean;
  /** With `elevated`: backdrop heights as [min, max] multiples of `elevated` (default [0.55, 1.85]). */
  skyline?: [number, number];
}

/** A ground apron, a ring of trees just outside the boundary (crowns show over it) and a skyline beyond. */
export function surroundings(s: Surroundings, props: MapPropDef[]): void {
  // Apron: 155 m out on every side except skipped ones (a sea side keeps it to the boundary).
  const ext = (side: number) => (s.skipSides?.includes(side) ? 1 : 155);
  const gx0 = s.minX - ext(3), gx1 = s.maxX + ext(1), gz0 = s.minZ - ext(0), gz1 = s.maxZ + ext(2);
  const lift = s.elevated ?? 0, base = -lift;
  props.push({ kind: 'deco', pos: [(gx0 + gx1) / 2, base - 1.4, (gz0 + gz1) / 2], size: [gx1 - gx0, 1.38, gz1 - gz0], mat: s.groundMat ?? 'slab', color: s.ground });
  if (lift > 0 && s.host !== false) {
    // The host building under the roof, a little wider than the parapet.
    props.push({ kind: 'deco', pos: [(s.minX + s.maxX) / 2, base, (s.minZ + s.maxZ) / 2],
      size: [s.maxX - s.minX + 2.4, lift - 0.5, s.maxZ - s.minZ + 2.4], mat: s.palette[0][0], color: s.palette[0][1] });
  }
  const ring = (fn: (u: number, side: number) => void, step: number) => {
    for (let side = 0; side < 4; side++) {
      if (s.skipSides?.includes(side)) continue;
      const half = side % 2 ? (s.maxZ + 30) : (s.maxX + 30);
      for (let u = -half; u <= half; u += step) fn(u, side);
    }
  };
  /** Point at `u` along a side, `off` metres out from the boundary. */
  const out = (u: number, side: number, off: number): [number, number] =>
    side === 0 ? [u, s.minZ - 1 - off] : side === 1 ? [s.maxX + 1 + off, u] : side === 2 ? [u, s.maxZ + 1 + off] : [s.minX - 1 - off, u];
  if (lift === 0) ring((u, side) => {
    const r = h01(u, side, 1), [x, z] = out(u + (r - 0.5) * 3, side, 3 + r * 4);
    props.push({ kind: s.trees[Math.floor(h01(u, side, 11) * s.trees.length)], pos: [x, -0.02, z], scale: 1.7 + r * 0.9 });
  }, 7);
  ring((u, side) => {
    const r = h01(u, side, 2), w = 12 + r * 10, d = 10 + h01(u, side, 4) * 10;
    // Rooftops: a mix of lower roofs to look down on and towers above the deck.
    const [lo, hi] = s.skyline ?? [0.55, 1.85];
    const h = lift > 0 ? lift * (lo + h01(u, side, 5) * (hi - lo)) : 12 + h01(u, side, 5) * 20;
    const [x, z] = out(u, side, (lift > 0 ? 12 : 16) + d / 2 + h01(u, side, 6) * 10);
    const [mat, color] = s.palette[Math.floor(h01(u, side, 8) * s.palette.length)];
    props.push({ kind: 'building', pos: [x, base - 0.02, z], size: side % 2 ? [d, h, w] : [w, h, d], mat, color });
  }, 21);
}
