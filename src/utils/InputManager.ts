/**
 * Keyboard + mouse input with pointer lock. Exposes action state through the
 * binding table (data/controls.ts), plus accumulated mouse deltas per frame.
 */
import { DEFAULT_BINDINGS, type Action, type Bindings } from '../data/controls';
import { WheelGate } from '../player/WheelSwitch';

/** A single mousemove bigger than this (px) may be a browser glitch... */
const SPIKE_MIN_PX = 200;
/** ...and is dropped if it is this many times bigger than the previous event (+ slack). */
const SPIKE_RATIO = 6;
const SPIKE_SLACK_PX = 60;
/** Keys held by Keyboard Lock in fullscreen: Ctrl+W (close tab) and Ctrl+R (reload) during crouch. */
const LOCKED_KEYS = ['KeyW', 'KeyR'];

export class InputManager {
  private down = new Set<string>();
  private pressedThisFrame = new Set<string>();
  private releasedThisFrame = new Set<string>();
  /**
   * False in automated test runs (?manual=1): never request pointer lock, so a
   * test browser cannot capture the real mouse (a locked page also feeds the
   * user's real mouse moves into the test). Tests look with addMouse instead.
   */
  pointerLock = true;
  private mouseDX = 0;
  private mouseDY = 0;
  /** Size of the previous mousemove event (for spike rejection). */
  private lastMoveMag = 0;
  /** Mousemove events to ignore right after pointer lock is gained. */
  private skipMoves = 0;
  /** Mouse buttons currently held (0 = left, 2 = right). */
  private buttons = new Set<number>();
  private buttonsPressed = new Set<number>();
  /** Wheel steps since the last consumeWheel (+ = wheel down), one per notch. */
  private wheelSteps = 0;
  private readonly wheelGate = new WheelGate();
  bindings: Bindings = { ...DEFAULT_BINDINGS };
  /** True while the canvas has pointer lock. */
  locked = false;
  /**
   * Touch mode (phones/tablets): there is no pointer lock. `lock()` / `unlock()`
   * just mark input as captured, and the on-screen controls feed setKey /
   * setButton / addMouse.
   */
  touchMode = false;
  /** Go fullscreen (with Keyboard Lock for browser shortcuts) whenever the pointer is captured. */
  fullscreen = false;
  /** Called when pointer lock is lost (e.g. Esc) so the game can pause. */
  onUnlock: (() => void) | null = null;

  constructor(private readonly element: HTMLElement) {
    addEventListener('keydown', this.onKeyDown);
    addEventListener('keyup', this.onKeyUp);
    addEventListener('mousemove', this.onMouseMove);
    addEventListener('mousedown', this.onMouseDown);
    addEventListener('mouseup', this.onMouseUp);
    addEventListener('blur', this.onBlur);
    addEventListener('contextmenu', this.onContext);
    addEventListener('wheel', this.onWheel, { passive: false });
    document.addEventListener('pointerlockchange', this.onLockChange);
    document.addEventListener('fullscreenchange', this.onFullscreenChange);
  }

  /**
   * Requests pointer lock on the game canvas (must be called from a user gesture).
   * Asks for raw (unaccelerated) mouse input first — it bypasses OS mouse
   * acceleration and the Chromium bug that injects huge movementX spikes —
   * and falls back to a normal lock where that option is unsupported.
   */
  lock(): void {
    if (!this.pointerLock) return;
    this.enterFullscreen();
    if (this.touchMode) {
      if (!this.locked) { this.locked = true; this.mouseDX = 0; this.mouseDY = 0; }
      return;
    }
    const el = this.element as HTMLElement & { requestPointerLock(opts?: { unadjustedMovement?: boolean }): Promise<void> | void };
    if (!el.requestPointerLock) return;
    const plain = (): void => {
      try { (el.requestPointerLock() as Promise<void> | undefined)?.catch?.(() => { /* denied: stay unlocked */ }); }
      catch { /* ignore */ }
    };
    try {
      const p = el.requestPointerLock({ unadjustedMovement: true }) as Promise<void> | undefined;
      if (p?.catch) p.catch(plain); // NotSupportedError → plain lock
    } catch { plain(); }
  }

  unlock(): void {
    if (this.touchMode) {
      if (!this.locked) return;
      this.locked = false;
      this.down.clear(); this.buttons.clear();
      this.onUnlock?.();
      return;
    }
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /**
   * Fullscreen (when enabled) so Keyboard Lock can hold W and R: browsers never let
   * a normal window block Ctrl+W, but in fullscreen Chrome/Edge deliver it to the
   * page. Esc is not locked, so it still releases the mouse and pauses.
   * Must run inside a user gesture; failures (no gesture, unsupported) are ignored.
   */
  private enterFullscreen(): void {
    if (!this.fullscreen || document.fullscreenElement || !document.documentElement.requestFullscreen) return;
    try {
      document.documentElement.requestFullscreen({ navigationUI: 'hide' })
        .then(() => {
          // Phones: hold landscape while playing (Android Chrome; iOS ignores it).
          const o = screen.orientation as ScreenOrientation & { lock?(o: string): Promise<void> };
          if (this.touchMode) o?.lock?.('landscape').catch(() => { /* unsupported */ });
        })
        .catch(() => { /* needs a gesture */ });
    }
    catch { /* unsupported */ }
  }

  private onFullscreenChange = (): void => {
    const kb = (navigator as Navigator & { keyboard?: { lock?(codes: string[]): Promise<void>; unlock?(): void } }).keyboard;
    if (!kb?.lock) return;
    if (document.fullscreenElement) kb.lock(LOCKED_KEYS).catch(() => { /* not allowed */ });
    else kb.unlock?.();
  };

  /** True while any key bound to `action` is held. */
  isDown(action: Action): boolean {
    for (const c of this.bindings[action]) if (this.down.has(c)) return true;
    return false;
  }

  /** True on the frame any key bound to `action` went down. */
  pressed(action: Action): boolean {
    for (const c of this.bindings[action]) if (this.pressedThisFrame.has(c)) return true;
    return false;
  }

  released(action: Action): boolean {
    for (const c of this.bindings[action]) if (this.releasedThisFrame.has(c)) return true;
    return false;
  }

  mouseDown(button: number): boolean { return this.buttons.has(button); }
  mousePressed(button: number): boolean { return this.buttonsPressed.has(button); }

  /** Returns and clears the accumulated mouse movement. */
  consumeMouse(): { dx: number; dy: number } {
    const r = { dx: this.mouseDX, dy: this.mouseDY };
    this.mouseDX = 0; this.mouseDY = 0;
    return r;
  }

  /** Returns and clears the wheel steps (+1 per notch down, -1 per notch up). */
  consumeWheel(): number {
    const w = this.wheelSteps;
    this.wheelSteps = 0;
    return w;
  }

  /** Simulates a wheel event (used by the automated test hook); goes through the same cooldown gate. */
  addWheel(deltaY: number, nowMs = performance.now()): void { this.wheelSteps += this.wheelGate.feed(deltaY, nowMs); }

  /** Simulates a key (used by the automated test hook). */
  setKey(code: string, on: boolean): void {
    if (on) { if (!this.down.has(code)) this.pressedThisFrame.add(code); this.down.add(code); }
    else { if (this.down.has(code)) this.releasedThisFrame.add(code); this.down.delete(code); }
  }

  /** Simulates a mouse button (used by the automated test hook). */
  setButton(button: number, on: boolean): void {
    if (on) { if (!this.buttons.has(button)) this.buttonsPressed.add(button); this.buttons.add(button); }
    else this.buttons.delete(button);
  }

  /** Simulates mouse motion (used by the automated test hook). */
  addMouse(dx: number, dy: number): void { this.mouseDX += dx; this.mouseDY += dy; }

  /** Clears one-frame edges; call at the end of every frame. */
  endFrame(): void {
    this.pressedThisFrame.clear();
    this.releasedThisFrame.clear();
    this.buttonsPressed.clear();
  }

  dispose(): void {
    removeEventListener('keydown', this.onKeyDown);
    removeEventListener('keyup', this.onKeyUp);
    removeEventListener('mousemove', this.onMouseMove);
    removeEventListener('mousedown', this.onMouseDown);
    removeEventListener('mouseup', this.onMouseUp);
    removeEventListener('blur', this.onBlur);
    removeEventListener('contextmenu', this.onContext);
    removeEventListener('wheel', this.onWheel);
    document.removeEventListener('pointerlockchange', this.onLockChange);
    document.removeEventListener('fullscreenchange', this.onFullscreenChange);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.locked && (e.code === 'Tab' || e.code === 'Space' || e.ctrlKey || e.code.startsWith('Control'))) e.preventDefault();
    if (e.repeat) return;
    this.setKey(e.code, true);
  };
  private onKeyUp = (e: KeyboardEvent): void => { this.setKey(e.code, false); };
  private onMouseMove = (e: MouseEvent): void => {
    if (!this.locked || this.touchMode) return;
    if (this.skipMoves > 0) { this.skipMoves--; return; }
    const mag = Math.abs(e.movementX) + Math.abs(e.movementY);
    // Reject single-event spikes: a real flick ramps up over several events,
    // the browser glitch jumps from small/zero straight to hundreds of pixels.
    if (mag > SPIKE_MIN_PX && mag > this.lastMoveMag * SPIKE_RATIO + SPIKE_SLACK_PX) {
      this.lastMoveMag = 0;
      return;
    }
    this.lastMoveMag = mag;
    this.mouseDX += e.movementX; this.mouseDY += e.movementY;
  };
  // Touch mode: taps also produce emulated mouse events; only the on-screen controls count.
  private onMouseDown = (e: MouseEvent): void => { if (this.locked && !this.touchMode) this.setButton(e.button, true); };
  private onMouseUp = (e: MouseEvent): void => { if (!this.touchMode) this.setButton(e.button, false); };
  private onBlur = (): void => { this.down.clear(); this.buttons.clear(); };
  private onContext = (e: Event): void => { if (this.locked) e.preventDefault(); };
  /** While playing the wheel only switches weapons: never scrolls or zooms the page (Ctrl+wheel while crouching). */
  private onWheel = (e: WheelEvent): void => {
    if (!this.locked || this.touchMode) return;
    e.preventDefault();
    this.addWheel(e.deltaY, e.timeStamp || performance.now());
  };
  private onLockChange = (): void => {
    if (this.touchMode) return;
    const was = this.locked;
    this.locked = document.pointerLockElement === this.element;
    if (this.locked && !was) { this.skipMoves = 2; this.lastMoveMag = 0; this.mouseDX = 0; this.mouseDY = 0; }
    if (!this.locked) { this.buttons.clear(); this.onUnlock?.(); }
  };
}
