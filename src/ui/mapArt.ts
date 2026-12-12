/**
 * Pictures of the built-in maps for menu cards, rendered from the card shots
 * in src/data/mapShots.ts by tests/integration/mapshots.spec.ts (MAPSHOTS=1).
 * Editor maps have none and keep the drawn placeholder.
 */
const ART: Record<string, string> = {
  foundry: new URL('../../assets/maps/foundry.jpg', import.meta.url).href,
  tidewater: new URL('../../assets/maps/tidewater.jpg', import.meta.url).href,
  lanternyard: new URL('../../assets/maps/lanternyard.jpg', import.meta.url).href,
  coralpoint: new URL('../../assets/maps/coralpoint.jpg', import.meta.url).href,
  skydeck: new URL('../../assets/maps/skydeck.jpg', import.meta.url).href,
  parkour: new URL('../../assets/maps/parkour.jpg', import.meta.url).href,
  arena: new URL('../../assets/maps/arena.jpg', import.meta.url).href,
};

/** URL of a map's picture, or '' if it has none. */
export function mapArt(id: string): string { return ART[id] ?? ''; }
