/**
 * Weapon skins: colourways and procedural patterns that unlock with player
 * level (Progression.level). The choice per weapon is stored by
 * src/gameplay/WeaponSkinChoice.ts; models are painted by
 * src/weapons/WeaponModels.ts (buildWeaponModel(kind, { skin })).
 *
 * A skin repaints the model's material roles:
 *  - body   receiver / slide / main metal (the pattern is drawn here)
 *  - frame  polymer furniture: grips, stocks, handguards
 *  - accent painted trim (each weapon's own colour when not overridden)
 *  - glow   emissive strips and sight emitters
 * Steel, rubber, brass and lenses never change.
 */

/**
 * Procedural pattern drawn on the body (computed in the shader from the
 * model-space position, so it needs no UVs):
 *  - solid     plain colour
 *  - carbon    woven carbon-fibre checker
 *  - camo      blocky digital camouflage (body / patternColor)
 *  - stripes   wavy tiger stripes
 *  - grid      glowing circuit grid lines (patternColor, emissive)
 *  - fade      gradient from body (rear) to patternColor (muzzle)
 */
export type SkinPattern = 'solid' | 'carbon' | 'camo' | 'stripes' | 'grid' | 'fade';

export interface WeaponSkinDef {
  id: string;
  name: string;
  /** Player level at which the skin unlocks (1 = from the start). */
  level: number;
  /** One-line flavour text for the picker. */
  blurb: string;
  pattern: SkinPattern;
  /** Body colour, or null to keep the weapon's factory finish. */
  body: string | null;
  /** Second pattern colour (camo blots, stripes, grid lines, fade end). */
  patternColor: string;
  /** Pattern cells per metre (bigger = finer). */
  patternScale: number;
  /** Furniture colour, or null for the factory polymer. */
  frame: string | null;
  /** Trim colour, or null for the weapon's own accent. */
  accent: string | null;
  /** Emissive accent colour, or null for the weapon's own accent. */
  glow: string | null;
  /** Body shininess (Phong); higher reads as polished metal. */
  shine: number;
}

/** The skin every weapon starts with. */
export const DEFAULT_SKIN = 'factory';

/** Every skin, in unlock order. */
export const WEAPON_SKINS: readonly WeaponSkinDef[] = [
  {
    id: 'factory', name: 'Factory', level: 1, blurb: 'Standard-issue gunmetal with each weapon\'s own trim.',
    pattern: 'solid', body: null, patternColor: '#000000', patternScale: 1, frame: null, accent: null, glow: null, shine: 50,
  },
  {
    id: 'carbon', name: 'Carbon', level: 2, blurb: 'Woven carbon-fibre shell, silver trim.',
    pattern: 'carbon', body: '#1d2026', patternColor: '#3a3f49', patternScale: 90, frame: '#15171b', accent: '#aab4bf', glow: '#d6e4f2', shine: 70,
  },
  {
    id: 'arctic', name: 'Arctic', level: 4, blurb: 'Digital snow camouflage for cold sites.',
    pattern: 'camo', body: '#dfe7ee', patternColor: '#8fa3b6', patternScale: 34, frame: '#c3cdd6', accent: '#4b6378', glow: '#5cc8ff', shine: 30,
  },
  {
    id: 'crimson', name: 'Crimson', level: 6, blurb: 'Lacquered red fading to black at the muzzle.',
    pattern: 'fade', body: '#a0182a', patternColor: '#1a0609', patternScale: 1.6, frame: '#2a0d12', accent: '#ff4458', glow: '#ff2d4a', shine: 80,
  },
  {
    id: 'tiger', name: 'Tiger', level: 8, blurb: 'Burnt-orange body with hand-painted stripes.',
    pattern: 'stripes', body: '#e0861e', patternColor: '#17110a', patternScale: 22, frame: '#241a10', accent: '#17110a', glow: '#ffb347', shine: 40,
  },
  {
    id: 'viper', name: 'Viper', level: 11, blurb: 'Jungle-green digital camo with venom trim.',
    pattern: 'camo', body: '#3e6a2c', patternColor: '#1b2c14', patternScale: 28, frame: '#1f2a1a', accent: '#c6ff3d', glow: '#9dff2e', shine: 28,
  },
  {
    id: 'neon', name: 'Neon', level: 14, blurb: 'Matte black with a live cyan circuit grid.',
    pattern: 'grid', body: '#121318', patternColor: '#00e5ff', patternScale: 26, frame: '#0b0c10', accent: '#ff2bd6', glow: '#00e5ff', shine: 45,
  },
  {
    id: 'gold', name: 'Gold', level: 20, blurb: 'Polished gold plating. Hard to miss.',
    pattern: 'solid', body: '#d6a63a', patternColor: '#000000', patternScale: 1, frame: '#2b2116', accent: '#fff3c4', glow: '#ffe08a', shine: 110,
  },
  {
    id: 'void', name: 'Void', level: 30, blurb: 'Deep violet alloy threaded with ultraviolet light.',
    pattern: 'grid', body: '#1e1033', patternColor: '#b06bff', patternScale: 40, frame: '#110a1c', accent: '#e2c6ff', glow: '#b06bff', shine: 90,
  },
];

/** Weapons that can wear skins (the spike cannot). */
/**
 * Cleans a weapon-skin map from the network: known weapons and skins only
 * (unknown entries dropped), or null when nothing valid is left.
 */
export function sanitizeWeaponSkins(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object') return null;
  const out: Record<string, string> = {};
  for (const w of SKINNABLE_WEAPONS) {
    const v = (raw as Record<string, unknown>)[w];
    if (typeof v === 'string' && WEAPON_SKINS.some(s => s.id === v)) out[w] = v;
  }
  return Object.keys(out).length ? out : null;
}

export const SKINNABLE_WEAPONS: readonly string[] = ['rifle', 'burst', 'marksman', 'lmg', 'autoshotgun', 'machinepistol', 'smg', 'sniper', 'shotgun', 'pistol', 'revolver', 'knife'];

/** Skin by id (undefined for unknown ids). */
export function skinById(id: string): WeaponSkinDef | undefined {
  return WEAPON_SKINS.find(s => s.id === id);
}

/** Whether a skin is unlocked at `level`. */
export function skinUnlocked(skin: WeaponSkinDef, level: number): boolean { return level >= skin.level; }
