// Throwaway preview of CharacterModel + WeaponModels.
import * as THREE from 'three';
import { CharacterModel } from '../../src/entities/CharacterModel';
import { buildWeaponModel } from '../../src/weapons/WeaponModels';
import type { CharacterAnimState, WeaponModelKind } from '../../src/entities/ModelTypes';

const params = new URLSearchParams(location.search);
const view = params.get('view') ?? 'front';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#87a9c9');
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.05, 100);
if (view === 'side') { camera.position.set(7, 1.4, 0.5); camera.lookAt(0, 0.9, 0.5); }
else if (view === 'cside') { camera.position.set(-4.0, 1.0, 0.0); camera.lookAt(-0.6, 0.7, 0); }
else if (view === 'weapons') { camera.position.set(0, 1.9, -5.6); camera.lookAt(0, 1.0, -8); }
else { camera.position.set(2.6, 2.0, -5.2); camera.lookAt(0, 0.9, 0); }

scene.add(new THREE.HemisphereLight('#dfefff', '#5a5040', 1.4));
const sun = new THREE.DirectionalLight('#ffffff', 2.0);
sun.position.set(4, 8, -5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6 });
scene.add(sun);

const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshLambertMaterial({ color: '#8a8d91' }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const orange = { primary: '#e8552d', secondary: '#7a2a1a', accent: '#ffb347', skin: '#e0ac69' };
const blue = { primary: '#2d9ee8', secondary: '#173f66', accent: '#7ff0ff', skin: '#e0ac69' };

function hitboxes(x: number, scale: number): void {
  const zones = [[0, 0.92, 0.22], [0.92, 1.45, 0.27], [1.45, 1.8, 0.17]];
  for (const [a, b, h] of zones) {
    const g = new THREE.BoxGeometry(h * 2, (b - a) * scale, h * 2);
    const l = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: '#ffffff' }));
    l.position.set(x, ((a + b) / 2) * scale, 0);
    scene.add(l);
  }
}

interface Actor { m: CharacterModel; s: CharacterAnimState; }
const actors: Actor[] = [];
const solo = params.get('solo');
let actorIdx = 0;
function actor(x: number, pal: typeof orange, w: WeaponModelKind | null, s: Partial<CharacterAnimState>, z = 0): Actor {
  const m = new CharacterModel(pal);
  m.root.position.set(x, 0, z);
  if (solo !== null && Number(solo) !== actorIdx) m.setVisible(false);
  actorIdx++;
  m.setWeapon(w);
  scene.add(m.root);
  const a = { m, s: { speed: 0, crouch: 0, pitch: 0, grounded: true, aiming: false, dead: 0, ...s } };
  actors.push(a);
  return a;
}

const showHb = params.get('hb') !== '0';
actor(1.8, orange, 'rifle', {});
if (showHb) hitboxes(1.8, 1);
actor(0.6, orange, 'rifle', { speed: 5 });
actor(-0.6, blue, 'rifle', { crouch: 1 });
if (showHb) hitboxes(-0.6, 1.2 / 1.8);
actor(-1.8, blue, 'knife', { speed: 2 });
actor(0, blue, 'sniper', { dead: 1 }, 2.2);

const kinds: WeaponModelKind[] = ['rifle', 'smg', 'sniper', 'shotgun', 'pistol', 'knife', 'spike'];
kinds.forEach((k, i) => {
  const g = buildWeaponModel(k);
  if (view === 'weapons') {
    g.position.set(-0.9 + (i % 4) * 0.6, 1.15 - Math.floor(i / 4) * 0.4, -8);
    g.rotation.y = Math.PI / 2 - 0.35;
  } else {
    g.position.set(-2.7 + i * 0.85, 0.4, -1.7);
    g.rotation.y = -0.6;
    g.scale.setScalar(1.5);
  }
  scene.add(g);
});

const clock = new THREE.Clock();
const simT = Number(params.get('t') ?? '0.37');
// advance a deterministic amount of time for the screenshot
for (let i = 0; i < Math.round(simT * 60); i++) for (const a of actors) a.m.update(1 / 60, a.s);
function frame(): void {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (params.get('anim') === '1') for (const a of actors) a.m.update(dt, a.s);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
frame();
