/**
 * Top-down minimap (Stage 3 team indicators). The static layout (walls, cover,
 * sites) is rendered once to an offscreen canvas; each frame only blits it and
 * draws markers, without allocating.
 *
 * Orientation: the map is rotated so the player's attack direction points up
 * (defenders see −Z up, attackers +Z up).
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

const SIZE = 190;
const PAD = 6;

export class Minimap {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private bg: HTMLCanvasElement;
  private scale: number;
  private cx: number;
  private cz: number;
  private time = 0;

  constructor(root: HTMLElement, map: MapDef) {
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'minimap';
    this.canvas.width = this.canvas.height = Math.round(SIZE * dpr);
    root.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.scale(dpr, dpr);

    const w = map.bounds.max[0] - map.bounds.min[0], d = map.bounds.max[1] - map.bounds.min[1];
    this.scale = (SIZE - PAD * 2) / Math.max(w, d);
    this.cx = (map.bounds.min[0] + map.bounds.max[0]) / 2;
    this.cz = (map.bounds.min[1] + map.bounds.max[1]) / 2;

    // Static layer (defender orientation: +X right, +Z down).
    this.bg = document.createElement('canvas');
    this.bg.width = this.bg.height = SIZE * 2;
    const g = this.bg.getContext('2d')!;
    g.scale(2, 2);
    for (const s of map.sites) {
      g.fillStyle = 'rgba(255, 77, 94, 0.22)';
      const [x0, y0] = this.toScreen(s.min[0], s.min[1]), [x1, y1] = this.toScreen(s.max[0], s.max[1]);
      g.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    }
    for (const b of map.blocks) {
      if (b.max[1] <= 0.05) continue; // floors
      const tall = b.max[1] - Math.max(0, b.min[1]) > 2.2;
      g.fillStyle = tall ? 'rgba(200, 210, 225, 0.55)' : 'rgba(200, 210, 225, 0.25)';
      const [x0, y0] = this.toScreen(b.min[0], b.min[2]), [x1, y1] = this.toScreen(b.max[0], b.max[2]);
      g.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.max(1, Math.abs(x1 - x0)), Math.max(1, Math.abs(y1 - y0)));
    }
    this.siteLabels = map.sites.map(s => ({ id: s.id, x: (s.min[0] + s.max[0]) / 2, z: (s.min[1] + s.max[1]) / 2 }));
  }

  private siteLabels: { id: string; x: number; z: number }[];

  private toScreen(x: number, z: number): [number, number] {
    return [SIZE / 2 + (x - this.cx) * this.scale, SIZE / 2 + (z - this.cz) * this.scale];
  }

  setVisible(v: boolean): void { this.canvas.style.display = v ? '' : 'none'; }

  /**
   * Redraws markers. `flip` rotates the map 180° (attackers, so +Z is up).
   * Markers are read from `markers[0..count)` so the caller can reuse the array.
   */
  draw(dt: number, flip: boolean, markers: readonly MinimapMarker[], count: number): void {
    this.time += dt;
    const c = this.ctx;
    c.save();
    c.clearRect(0, 0, SIZE, SIZE);
    if (flip) { c.translate(SIZE, SIZE); c.rotate(Math.PI); }
    c.drawImage(this.bg, 0, 0, SIZE, SIZE);
    for (let i = 0; i < count; i++) {
      const m = markers[i];
      const sx = SIZE / 2 + (m.x - this.cx) * this.scale, sy = SIZE / 2 + (m.z - this.cz) * this.scale;
      c.fillStyle = m.color;
      if (m.kind === 'self') {
        // Arrow along the facing direction: forward = (−sin yaw, −cos yaw) in x/z.
        const fx = -Math.sin(m.yaw ?? 0), fz = -Math.cos(m.yaw ?? 0);
        c.beginPath();
        c.moveTo(sx + fx * 7, sy + fz * 7);
        c.lineTo(sx - fx * 4 + fz * 4.5, sy - fz * 4 - fx * 4.5);
        c.lineTo(sx - fx * 4 - fz * 4.5, sy - fz * 4 + fx * 4.5);
        c.closePath();
        c.fill();
        c.strokeStyle = '#000'; c.lineWidth = 1; c.stroke();
      } else if (m.kind === 'spike') {
        const on = Math.sin(this.time * 10) > -0.3;
        c.fillStyle = on ? m.color : 'rgba(255,255,255,0.4)';
        c.fillRect(sx - 4, sy - 4, 8, 8);
      } else {
        c.beginPath(); c.arc(sx, sy, m.kind === 'enemy' ? 3.6 : 3.2, 0, Math.PI * 2); c.fill();
        if (m.kind === 'carrier') { c.strokeStyle = '#ff4d5e'; c.lineWidth = 1.5; c.beginPath(); c.arc(sx, sy, 6, 0, Math.PI * 2); c.stroke(); }
      }
    }
    // Site letters stay upright.
    c.font = 'bold 13px Segoe UI, sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = 'rgba(255, 140, 150, 0.9)';
    for (const s of this.siteLabels) {
      const sx = SIZE / 2 + (s.x - this.cx) * this.scale, sy = SIZE / 2 + (s.z - this.cz) * this.scale;
      c.save(); c.translate(sx, sy); if (flip) c.rotate(Math.PI); c.fillText(s.id, 0, 0); c.restore();
    }
    c.restore();
  }

  dispose(): void { this.canvas.remove(); }
}
