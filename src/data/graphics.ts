/** Graphics presets (Settings → Graphics quality). */
import type { GraphicsQuality } from '../ui/Settings';

export interface GraphicsPreset {
  /** Upper bound for devicePixelRatio. */
  maxPixelRatio: number;
  /** Sun shadow map size (px); 0 disables shadows. */
  shadowMapSize: number;
}

export const GRAPHICS: Record<GraphicsQuality, GraphicsPreset> = {
  low: { maxPixelRatio: 1, shadowMapSize: 0 },
  medium: { maxPixelRatio: 1.5, shadowMapSize: 2048 },
  high: { maxPixelRatio: 2, shadowMapSize: 4096 },
};
