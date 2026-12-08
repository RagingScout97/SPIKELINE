/**
 * Owns the WebGL renderer, the world scene + camera and a second "viewmodel"
 * scene drawn on top (so the first-person weapon never clips into walls).
 */
import * as THREE from 'three';
import { TOUCH } from '../data/touch';
import { GAME } from '../data/game';
import type { GraphicsPreset } from '../data/graphics';
import { LIGHTING } from '../data/lighting';
import { SKY } from '../data/surfaces';
import { setSurfaceAnisotropy } from '../map/surfaces';

export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  /** Scene + camera for the first-person weapon, rendered after the world with a cleared depth buffer. */
  readonly viewScene = new THREE.Scene();
  readonly viewCamera: THREE.PerspectiveCamera;
  readonly sun: THREE.DirectionalLight;
  private baseFov: number = GAME.fov;
  /** Gradient sky dome (follows the camera; drawn behind everything). */
  private sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  /** Shadow map size currently in use (0 = shadows off). */
  shadowSize = 0;

  /** `lowPower`: touch devices — capped pixel ratio and a smaller shadow map. */
  constructor(readonly canvas: HTMLCanvasElement, private readonly lowPower = false) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, lowPower ? TOUCH.maxPixelRatio : 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = LIGHTING.exposure;
    setSurfaceAnisotropy(Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));

    this.camera = new THREE.PerspectiveCamera(GAME.fov, 16 / 9, 0.05, 400);
    this.camera.rotation.order = 'YXZ';
    this.viewCamera = new THREE.PerspectiveCamera(60, 16 / 9, 0.01, 10);

    // Lighting: sky/ground hemisphere + one shadow-casting sun covering the whole map.
    const L = LIGHTING;
    this.scene.add(new THREE.HemisphereLight(L.hemi.sky, L.hemi.ground, L.hemi.intensity));
    this.sun = new THREE.DirectionalLight(L.sun.color, L.sun.intensity);
    this.sun.position.set(...L.sun.position);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -80; sc.right = 80; sc.top = 80; sc.bottom = -80; sc.near = 1; sc.far = 220;
    this.shadowSize = lowPower ? TOUCH.shadowMapSize : 4096;
    this.sun.shadow.mapSize.set(this.shadowSize, this.shadowSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);

    this.sky = this.makeSky();
    this.scene.add(this.sky);

    this.viewScene.add(new THREE.HemisphereLight('#ffffff', '#666666', LIGHTING.view.hemi));
    const vSun = new THREE.DirectionalLight('#ffffff', LIGHTING.view.sun);
    vSun.position.set(0.5, 1, 0.3);
    this.viewScene.add(vSun);
    const vFill = new THREE.DirectionalLight('#dfe8ff', LIGHTING.view.fill);
    vFill.position.set(-0.5, 0.7, 1);
    this.viewScene.add(vFill);

    addEventListener('resize', this.resize);
    this.resize();
  }

  /**
   * Applies a graphics preset live: pixel-ratio cap and sun shadow resolution
   * (0 = no shadows). Touch devices never exceed their own mobile budget.
   */
  setQuality(p: GraphicsPreset): void {
    const ratioCap = this.lowPower ? Math.min(p.maxPixelRatio, TOUCH.maxPixelRatio) : p.maxPixelRatio;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, ratioCap));
    const size = this.lowPower ? Math.min(p.shadowMapSize, TOUCH.shadowMapSize) : p.shadowMapSize;
    this.sun.castShadow = size > 0;
    if (size > 0 && size !== this.shadowSize) {
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null; // re-created at the new size on the next render
      this.sun.shadow.mapSize.set(size, size);
    }
    this.shadowSize = size;
    this.resize();
  }

  /** Sets sky + fog colours for the current map. */
  setAtmosphere(sky: string, fog: string): void {
    this.scene.background = new THREE.Color(sky);
    const u = this.sky.material.uniforms;
    (u.uZenith.value as THREE.Color).set(sky).multiplyScalar(SKY.zenith);
    (u.uHorizon.value as THREE.Color).set(sky).lerp(new THREE.Color(fog), SKY.horizonFog);
    (u.uSunDir.value as THREE.Vector3).copy(this.sun.position).normalize();
    this.scene.fog = new THREE.Fog(fog, LIGHTING.fog.near, LIGHTING.fog.far);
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

  /** A camera-centred sphere with a horizon→zenith gradient and a soft sun glow. */
  private makeSky(): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
      uniforms: {
        uZenith: { value: new THREE.Color('#6f9fd8') },
        uHorizon: { value: new THREE.Color('#cfe0f0') },
        uSunDir: { value: new THREE.Vector3(...LIGHTING.sun.position).normalize() },
        uSun: { value: new THREE.Color(LIGHTING.sun.color) },
      },
      vertexShader: `varying vec3 vDir;
        void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w; }`,
      fragmentShader: `uniform vec3 uZenith, uHorizon, uSunDir, uSun;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float t = smoothstep(-0.05, ${SKY.band.toFixed(3)}, d.y);
          vec3 c = mix(uHorizon, uZenith, t);
          if (d.y < -0.05) c = uHorizon * mix(1.0, 0.82, clamp(-d.y * 3.0, 0.0, 1.0));
          float s = max(dot(d, normalize(uSunDir)), 0.0);
          c += uSun * (pow(s, ${SKY.glowPower.toFixed(1)}) * ${SKY.glow.toFixed(3)} + smoothstep(${SKY.disc.toFixed(5)}, 1.0, s) * ${SKY.discStrength.toFixed(2)});
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), mat);
    mesh.renderOrder = -1000;
    mesh.frustumCulled = false;
    mesh.name = 'sky';
    // Always centred on the camera, so it never gets closer.
    mesh.onBeforeRender = (_r, _s, cam) => { mesh.position.copy(cam.position); mesh.updateMatrixWorld(); };
    return mesh;
  }
}
