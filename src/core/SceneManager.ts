/**
 * Owns the WebGL renderer, the world scene + camera and a second "viewmodel"
 * scene drawn on top (so the first-person weapon never clips into walls).
 */
import * as THREE from 'three';
import { TOUCH } from '../data/touch';
import { GAME } from '../data/game';

export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  /** Scene + camera for the first-person weapon, rendered after the world with a cleared depth buffer. */
  readonly viewScene = new THREE.Scene();
  readonly viewCamera: THREE.PerspectiveCamera;
  readonly sun: THREE.DirectionalLight;
  private baseFov: number = GAME.fov;

  /** `lowPower`: touch devices — capped pixel ratio and a smaller shadow map. */
  constructor(readonly canvas: HTMLCanvasElement, lowPower = false) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, lowPower ? TOUCH.maxPixelRatio : 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.camera = new THREE.PerspectiveCamera(GAME.fov, 16 / 9, 0.05, 400);
    this.camera.rotation.order = 'YXZ';
    this.viewCamera = new THREE.PerspectiveCamera(60, 16 / 9, 0.01, 10);

    // Lighting: sky/ground hemisphere + one shadow-casting sun covering the whole map.
    this.scene.add(new THREE.HemisphereLight('#dfefff', '#5a5048', 1.6));
    this.sun = new THREE.DirectionalLight('#fff4e0', 2.4);
    this.sun.position.set(40, 80, 25);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -80; sc.right = 80; sc.top = 80; sc.bottom = -80; sc.near = 1; sc.far = 220;
    const shadowSize = lowPower ? TOUCH.shadowMapSize : 4096;
    this.sun.shadow.mapSize.set(shadowSize, shadowSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);

    this.viewScene.add(new THREE.HemisphereLight('#ffffff', '#666666', 2.0));
    const vSun = new THREE.DirectionalLight('#ffffff', 1.5);
    vSun.position.set(0.5, 1, 0.3);
    this.viewScene.add(vSun);

    addEventListener('resize', this.resize);
    this.resize();
  }

  /** Sets sky + fog colours for the current map. */
  setAtmosphere(sky: string, fog: string): void {
    this.scene.background = new THREE.Color(sky);
    this.scene.fog = new THREE.Fog(fog, 70, 260);
  }

  /** Field of view from settings (degrees). */
  setBaseFov(fov: number): void { this.baseFov = fov; }

  /** Applies a zoom factor (ADS) on top of the base FOV. */
  setZoom(scale: number): void {
    const f = this.baseFov * scale;
    if (Math.abs(this.camera.fov - f) > 0.01) { this.camera.fov = f; this.camera.updateProjectionMatrix(); }
  }

  render(drawViewmodel: boolean): void {
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (drawViewmodel) {
      this.renderer.clearDepth();
      this.renderer.render(this.viewScene, this.viewCamera);
    }
  }

  readonly resize = (): void => {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.viewCamera.aspect = w / h; this.viewCamera.updateProjectionMatrix();
  };

  dispose(): void {
    removeEventListener('resize', this.resize);
    this.renderer.dispose();
  }
}
