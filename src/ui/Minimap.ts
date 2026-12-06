/**
 * Top-down minimap (Stage 3 team indicators, Stage 4 polish). Everything static
 * is derived from the MapDef alone, so it works for any map: the footprint is
 * rasterised onto a 0.5 m grid (walls / low cover / raised floor / open floor),
 * painted once to an offscreen canvas with crisp wall outlines, plant-site
 * zones and nothing else. Each frame only blits that layer and draws markers,
 * without allocating.
 *
 * Orientation: fixed (it never spins with the player's view), with the side's
 * attack direction up — defenders see −Z up, attackers +Z up. When the side
 * changes at half time the map turns 180° smoothly instead of snapping.
 * Scale: the whole map is fitted once (uniform metres → pixels for both axes);
 * a scale bar in the corner shows it.
 */
import type { MapDef } from '../map/MapTypes';

/** One marker on the minimap. */
export interface MinimapMarker {
  x: number; z: number;
  kind: 'self' | 'ally' | 'enemy' | 'spike' | 'carrier';
  color: string;
  /** Facing (yaw) for 'self'. */
  yaw?: number;
}

/** Drawing units (CSS px at the default size; CSS may scale the element). */
const SIZE = 200;
const PAD = 10;
/** Raster cell size in metres. */
const CELL = 0.5;
/** Static layer supersampling (keeps outlines sharp when the map turns). */
const BG_RES = 3;
/** View cone: half angle and length in px. */
const CONE_HALF = (42 * Math.PI) / 180;
const CONE_LEN = 30;

/** Raster cell kinds, in priority order (a higher kind wins where blocks overlap). */
const Cell = { Open: 0, Raised: 1, Cover: 2, Wall: 3, Void: 4 } as const;
type Cell = typeof Cell[keyof typeof Cell];

/** Fill colours per cell kind (RGBA); walls and void stay transparent so the panel shows through. */
const FILL: Record<Cell, readonly [number, number, number, number]> = {
  [Cell.Open]: [150, 165, 190, 80],
  [Cell.Raised]: [190, 204, 228, 125],
  [Cell.Cover]: [214, 222, 236, 200],
  [Cell.Wall]: [0, 0, 0, 0],
  [Cell.Void]: [0, 0, 0, 0],
};

export class Minimap {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private bg: HTMLCanvasElement;
  private cone: HTMLCanvasElement;
  private scale: number;
  private cx: number;
  private cz: number;
  private time = 0;
  /** Current view rotation (0 = defender orientation, π = attacker) and whether it has been set. */
  private rot = 0;
  private rotSet = false;
  /** Plant sites: label and footprint corners (map x/z). */
  private sites: { id: string; corners: [number, number][] }[];
  /** Scale bar: metres and pixel length. */
  private barM: number;
  private barPx: number;

  constructor(root: HTMLElement, map: MapDef) {
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'minimap';
    this.canvas.width = this.canvas.height = Math.round(SIZE * dpr);
    root.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.scale(dpr, dpr);

    const [minX, minZ] = map.bounds.min, [maxX, maxZ] = map.bounds.max;
    const w = maxX - minX, d = maxZ - minZ;
    this.scale = (SIZE - PAD * 2) / Math.max(w, d);
    this.cx = (minX + maxX) / 2;
    this.cz = (minZ + maxZ) / 2;
    this.sites = map.sites.map(s => ({ id: s.id, corners: [[s.min[0], s.min[1]], [s.max[0], s.min[1]], [s.min[0], s.max[1]], [s.max[0], s.max[1]]] }));
    // Largest "nice" length that fits in ~45 px.
    this.barM = [5, 10, 20, 25, 50, 100].filter(m => m * this.scale <= 45).pop() ?? 5;
    this.barPx = this.barM * this.scale;

    this.bg = this.renderStatic(map);
    this.cone = this.renderCone();
  }

  /** Map x/z → drawing units in the unrotated (defender) orientation: +X right, +Z down. */
  private sx(x: number): number { return SIZE / 2 + (x - this.cx) * this.scale; }
  private sy(z: number): number { return SIZE / 2 + (z - this.cz) * this.scale; }

  /** Rasterises the map footprint and paints the static layer. */
  private renderStatic(map: MapDef): HTMLCanvasElement {
    const [minX, minZ] = map.bounds.min, [maxX, maxZ] = map.bounds.max;
    const nx = Math.ceil((maxX - minX) / CELL), nz = Math.ceil((maxZ - minZ) / CELL);
    const grid = new Uint8Array(nx * nz); // Cell.Open
    const mark = (x0: number, z0: number, x1: number, z1: number, kind: Cell) => {
      // Cells whose centre lies inside the footprint.
      const i0 = Math.max(0, Math.ceil((x0 - minX) / CELL - 0.5)), i1 = Math.min(nx - 1, Math.floor((x1 - minX) / CELL - 0.5));
      const j0 = Math.max(0, Math.ceil((z0 - minZ) / CELL - 0.5)), j1 = Math.min(nz - 1, Math.floor((z1 - minZ) / CELL - 0.5));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * nx + i;
        if (grid[k] < kind) grid[k] = kind;
      }
    };
    for (const r of map.ramps) mark(r.min[0], r.min[1], r.max[0], r.max[1], Cell.Raised);
    for (const b of map.blocks) {
      if (b.max[1] <= 0.05) continue;          // ground floor slabs
      if (b.min[1] >= 2) continue;             // overhead: lintels, ceilings, window headers
      if (b.kind === 'ceiling') continue;
      const kind = b.kind === 'floor' ? Cell.Raised
        : b.max[1] - Math.max(0, b.min[1]) >= 2.2 ? Cell.Wall : Cell.Cover;
      mark(b.min[0], b.min[2], b.max[0], b.max[2], kind);
    }

    // Fill: one pixel per cell, scaled up without smoothing (no seams between cells).
    const px = document.createElement('canvas');
    px.width = nx; px.height = nz;
    const pg = px.getContext('2d')!;
    const img = pg.createImageData(nx, nz);
    for (let k = 0; k < grid.length; k++) img.data.set(FILL[grid[k] as Cell], k * 4);
    pg.putImageData(img, 0, 0);

    const bg = document.createElement('canvas');
    bg.width = bg.height = SIZE * BG_RES;
    const g = bg.getContext('2d')!;
    g.scale(BG_RES, BG_RES);
    g.imageSmoothingEnabled = false;
    const ox = this.sx(minX), oy = this.sy(minZ);
    g.drawImage(px, ox, oy, nx * CELL * this.scale, nz * CELL * this.scale);

    // Plant sites: tinted zone with a dashed rim (labels are drawn upright per frame).
    for (const s of map.sites) {
      const x0 = this.sx(s.min[0]), y0 = this.sy(s.min[1]), x1 = this.sx(s.max[0]), y1 = this.sy(s.max[1]);
      g.fillStyle = 'rgba(255, 92, 104, 0.24)';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.setLineDash([2.5, 2]);
      g.strokeStyle = 'rgba(255, 128, 138, 0.85)';
      g.lineWidth = 0.9;
      g.strokeRect(x0, y0, x1 - x0, y1 - y0);
      g.setLineDash([]);
    }

    // Outlines on every edge between a solid wall (or the map edge) and anything walkable,
    // and lighter ones around low cover. Edges are merged into runs before stroking.
    const at = (i: number, j: number): Cell => (i < 0 || j < 0 || i >= nx || j >= nz ? Cell.Void : grid[j * nx + i] as Cell);
    const solid = (c: Cell) => c === Cell.Wall || c === Cell.Void;
    const isCover = (c: Cell) => c === Cell.Cover;
    const edges = (test: (a: Cell, b: Cell) => boolean, style: string, width: number) => {
      g.beginPath();
      // Vertical edges: between column i-1 and i.
      for (let i = 0; i <= nx; i++) {
        let run = -1;
        for (let j = 0; j <= nz; j++) {
          const on = j < nz && test(at(i - 1, j), at(i, j));
          if (on && run < 0) run = j;
          else if (!on && run >= 0) {
            const x = ox + i * CELL * this.scale;
            g.moveTo(x, oy + run * CELL * this.scale); g.lineTo(x, oy + j * CELL * this.scale);
            run = -1;
          }
        }
      }
      // Horizontal edges: between row j-1 and j.
      for (let j = 0; j <= nz; j++) {
        let run = -1;
        for (let i = 0; i <= nx; i++) {
          const on = i < nx && test(at(i, j - 1), at(i, j));
          if (on && run < 0) run = i;
          else if (!on && run >= 0) {
            const y = oy + j * CELL * this.scale;
            g.moveTo(ox + run * CELL * this.scale, y); g.lineTo(ox + i * CELL * this.scale, y);
            run = -1;
          }
        }
      }
      g.strokeStyle = style;
      g.lineWidth = width;
      g.lineCap = 'square';
      g.stroke();
    };
    edges((a, b) => isCover(a) !== isCover(b) && !solid(a) && !solid(b), 'rgba(235, 240, 250, 0.55)', 0.6);
    edges((a, b) => solid(a) !== solid(b), 'rgba(238, 243, 252, 0.95)', 1.1);
    return bg;
  }

  /** The player's view cone sprite, pointing up, apex at the sprite centre. */
  private renderCone(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = CONE_LEN * 2 * BG_RES;
    const g = c.getContext('2d')!;
    g.scale(BG_RES, BG_RES);
    const grad = g.createRadialGradient(CONE_LEN, CONE_LEN, 0, CONE_LEN, CONE_LEN, CONE_LEN);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.62)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(CONE_LEN, CONE_LEN);
    g.arc(CONE_LEN, CONE_LEN, CONE_LEN, -Math.PI / 2 - CONE_HALF, -Math.PI / 2 + CONE_HALF);
    g.closePath();
    g.fill();
    return c;
  }

  setVisible(v: boolean): void { this.canvas.style.display = v ? '' : 'none'; }

  /**
   * Redraws markers. `flip` turns the map 180° (attackers, so +Z is up).
   * Markers are read from `markers[0..count)` so the caller can reuse the array.
   */
  draw(dt: number, flip: boolean, markers: readonly MinimapMarker[], count: number): void {
    this.time += dt;
    const target = flip ? Math.PI : 0;
    if (!this.rotSet) { this.rot = target; this.rotSet = true; }
    else if (this.rot !== target) {
      const k = Math.min(1, dt * 5);
      this.rot += (target - this.rot) * k;
      if (Math.abs(target - this.rot) < 0.002) this.rot = target;
    }
    const c = this.ctx, h = SIZE / 2;
    c.clearRect(0, 0, SIZE, SIZE);
    c.save();
    c.translate(h, h); c.rotate(this.rot); c.translate(-h, -h);
    c.drawImage(this.bg, 0, 0, SIZE, SIZE);

    // Site badges: upright, on the zone's top-left corner as seen on screen, so
    // a planted spike or players inside the zone are never covered.
    c.font = '800 11px Segoe UI, Arial, sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const cos = Math.cos(this.rot), sin = Math.sin(this.rot);
    for (const s of this.sites) {
      let bx = 0, by = 0, best = Infinity;
      for (const [x, z] of s.corners) {
        const dx = this.sx(x) - h, dy = this.sy(z) - h;
        const score = dx * cos - dy * sin + (dx * sin + dy * cos);
        if (score < best) { best = score; bx = this.sx(x); by = this.sy(z); }
      }
      c.save();
      c.translate(bx, by); c.rotate(-this.rot);
      c.fillStyle = 'rgba(14, 18, 26, 0.85)';
      c.beginPath(); c.arc(0, 0, 7.5, 0, Math.PI * 2); c.fill();
      c.strokeStyle = 'rgba(255, 128, 138, 0.95)'; c.lineWidth = 1.2; c.stroke();
      c.fillStyle = '#ffd0d4';
      c.fillText(s.id, 0, 0.5);
      c.restore();
    }

    for (let i = 0; i < count; i++) {
      const m = markers[i];
      const x = this.sx(m.x), y = this.sy(m.z);
      c.lineJoin = 'round';
      if (m.kind === 'self') {
        // Facing: forward = (−sin yaw, −cos yaw) in x/z; the up-pointing sprites turn by −yaw.
        c.save();
        c.translate(x, y); c.rotate(-(m.yaw ?? 0));
        c.drawImage(this.cone, -CONE_LEN, -CONE_LEN, CONE_LEN * 2, CONE_LEN * 2);
        c.beginPath();
        c.moveTo(0, -7.5); c.lineTo(5.5, 5.5); c.lineTo(0, 2.8); c.lineTo(-5.5, 5.5);
        c.closePath();
        c.fillStyle = m.color; c.fill();
        c.strokeStyle = 'rgba(0, 0, 0, 0.85)'; c.lineWidth = 1.3; c.stroke();
        c.restore();
      } else if (m.kind === 'spike') {
        const pulse = (this.time * 1.5) % 1;
        c.strokeStyle = m.color; c.globalAlpha = 1 - pulse; c.lineWidth = 1.5;
        c.beginPath(); c.arc(x, y, 5 + pulse * 9, 0, Math.PI * 2); c.stroke();
        c.globalAlpha = 1;
        this.diamond(x, y, 5.5, m.color, '#ffffff', 1.4);
        c.fillStyle = '#ffffff';
        c.fillRect(x - 1, y - 1, 2, 2);
      } else if (m.kind === 'enemy') {
        this.diamond(x, y, 4.8, m.color, 'rgba(0, 0, 0, 0.9)', 1.2);
      } else {
        c.beginPath(); c.arc(x, y, 3.8, 0, Math.PI * 2);
        c.fillStyle = m.color; c.fill();
        c.strokeStyle = 'rgba(0, 0, 0, 0.85)'; c.lineWidth = 1.2; c.stroke();
        if (m.kind === 'carrier') {
          // Spike carrier: gold ring plus a small spike diamond.
          c.strokeStyle = '#ffd166'; c.lineWidth = 1.5;
          c.beginPath(); c.arc(x, y, 6.5, 0, Math.PI * 2); c.stroke();
          this.diamond(x + 6, y - 6, 2.8, '#ffd166', 'rgba(0, 0, 0, 0.9)', 0.9);
        }
      }
    }
    c.restore();

    // Scale bar (screen space, bottom-right).
    const bx = SIZE - 8 - this.barPx, by = SIZE - 8;
    c.strokeStyle = 'rgba(235, 240, 250, 0.7)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(bx, by - 3); c.lineTo(bx, by); c.lineTo(bx + this.barPx, by); c.lineTo(bx + this.barPx, by - 3); c.stroke();
    c.font = '600 9px Segoe UI, Arial, sans-serif';
    c.textAlign = 'right'; c.textBaseline = 'alphabetic';
    c.fillStyle = 'rgba(235, 240, 250, 0.75)';
    c.fillText(`${this.barM} m`, SIZE - 8, by - 4);
  }

  private diamond(x: number, y: number, r: number, fill: string, stroke: string, width: number): void {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y);
    c.closePath();
    c.fillStyle = fill; c.fill();
    c.strokeStyle = stroke; c.lineWidth = width; c.stroke();
  }

  dispose(): void { this.canvas.remove(); }
}
