/** Team identities and colours (attackers warm, defenders cool). */
export type TeamId = 'attackers' | 'defenders';

export const TEAMS: Record<TeamId, { name: string; primary: string; secondary: string; accent: string; ui: string }> = {
  attackers: { name: 'Attackers', primary: '#e8552d', secondary: '#7a2a1a', accent: '#ffb347', ui: '#ff6a3d' },
  defenders: { name: 'Defenders', primary: '#2d9ee8', secondary: '#173f66', accent: '#7ff0ff', ui: '#3dc8ff' },
};

export const SKIN_TONES = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac'] as const;
