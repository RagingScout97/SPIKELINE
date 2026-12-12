/**
 * Renders an agent's character model to a transparent PNG (a bust portrait,
 * holding a rifle). Used by tests/integration/portraits.spec.ts (PORTRAITS=1)
 * to make assets/agents/<id>.png for agent select and profile pictures.
 */
import * as THREE from 'three';
import { CharacterModel } from './CharacterModel';
import { kitForSkin, resolveSkin } from '../data/agentSkins';
import { agentById } from '../data/agents';
import { SKIN_TONES } from '../data/teams';

/** Skin tone per agent, so the six portraits are not all one tone. */
const SKIN: Record<string, string> = {
  phantom: SKIN_TONES[0], vortex: SKIN_TONES[2], echo: SKIN_TONES[4], rift: SKIN_TONES[3], mist: SKIN_TONES[1], aegis: SKIN_TONES[2],
};

export interface PortraitOptions {
  /** Skin to wear (default: the agent's default skin). */
  skinId?: string;
  /** Head-and-shoulders framing (face checks) instead of the bust. */
  closeup?: boolean;
}

/** Returns a PNG data URL of `agentId`'s model, `w`×`h` pixels, on a transparent background. */
export function renderPortrait(agentId: string, w = 512, h = 640, opts: PortraitOptions = {}): string {
  const agent = agentById(agentId);
  if (!agent) throw new Error(`no agent ${agentId}`);
  const skin = resolveSkin(agentId, opts.skinId)!;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(w, h, false);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#dfe8ff', '#3a3430', 1.6));
  const key = new THREE.DirectionalLight('#fff2e0', 2.6);
  key.position.set(-2, 3, -3);
  scene.add(key);
  const rim = new THREE.DirectionalLight(skin.glow, 3.2);
  rim.position.set(2.5, 2, 2.5);
  scene.add(rim);

  // Skin colours (default skin: body in a dark tint of the agent colour, glow in the full colour).
  const model = new CharacterModel({ primary: skin.primary, secondary: skin.secondary, accent: skin.accent, skin: SKIN[agentId] ?? SKIN_TONES[0] });
  model.setKit(kitForSkin(agentId, skin.id));
  model.setWeapon('rifle');
  model.update(0.016, { speed: 0, crouch: 0, pitch: 0.05, grounded: true, aiming: false, dead: 0 });
  model.root.rotation.y = 0.5; // three-quarter view, rifle across the body
  scene.add(model.root);

  const cam = new THREE.PerspectiveCamera(26, w / h, 0.1, 20);
  if (opts.closeup) { cam.position.set(-0.28, 1.7, -1.45); cam.lookAt(-0.05, 1.6, 0); }
  else { cam.position.set(-0.35, 1.5, -3.6); cam.lookAt(-0.1, 1.12, 0); }
  renderer.render(scene, cam);
  const url = renderer.domElement.toDataURL('image/png');
  renderer.dispose();
  renderer.forceContextLoss();
  return url;
}
