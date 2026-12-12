/**
 * Agent portraits for agent select and profile pictures, rendered from the
 * character models by tests/integration/portraits.spec.ts (PORTRAITS=1).
 */
const ART: Record<string, string> = {
  phantom: new URL('../../assets/agents/phantom.png', import.meta.url).href,
  vortex: new URL('../../assets/agents/vortex.png', import.meta.url).href,
  echo: new URL('../../assets/agents/echo.png', import.meta.url).href,
  rift: new URL('../../assets/agents/rift.png', import.meta.url).href,
  mist: new URL('../../assets/agents/mist.png', import.meta.url).href,
  aegis: new URL('../../assets/agents/aegis.png', import.meta.url).href,
};

/** URL of an agent's portrait, or '' if it has none. */
export function agentArt(id: string): string { return ART[id] ?? ''; }
