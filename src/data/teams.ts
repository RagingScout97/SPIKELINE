/** Team identities and colours (attackers warm, defenders cool). */
export type TeamId = 'attackers' | 'defenders';

export const TEAMS: Record<TeamId, { name: string; primary: string; secondary: string; accent: string; ui: string }> = {
  attackers: { name: 'Attackers', primary: '#e8552d', secondary: '#7a2a1a', accent: '#ffb347', ui: '#ff6a3d' },
  defenders: { name: 'Defenders', primary: '#2d9ee8', secondary: '#173f66', accent: '#7ff0ff', ui: '#3dc8ff' },
};

/** Free for All: one distinct body colour per combatant (by creation order). */
export const FFA_COLORS: readonly { primary: string; secondary: string; accent: string }[] = [
  { primary: '#e8552d', secondary: '#7a2a1a', accent: '#ffb347' },
  { primary: '#2d9ee8', secondary: '#173f66', accent: '#7ff0ff' },
  { primary: '#4fbf4a', secondary: '#1f5a1d', accent: '#c4ff8a' },
  { primary: '#d6c12b', secondary: '#6b5f10', accent: '#fff59a' },
  { primary: '#a24fd8', secondary: '#4a1f66', accent: '#e3b0ff' },
  { primary: '#e04c8e', secondary: '#6b1f40', accent: '#ffb0d4' },
  { primary: '#2bc9b4', secondary: '#125e54', accent: '#a0fff0' },
  { primary: '#e8e8e8', secondary: '#5a5a5a', accent: '#ffffff' },
  { primary: '#8a6a3a', secondary: '#3d2e18', accent: '#e0c08a' },
  { primary: '#3a3a3a', secondary: '#151515', accent: '#ff5050' },
];

export const SKIN_TONES = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac'] as const;
