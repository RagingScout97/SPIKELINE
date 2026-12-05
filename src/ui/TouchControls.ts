/**
 * On-screen controls for phones and tablets. They drive the same InputManager
 * the keyboard and mouse use (setKey / setButton / addMouse), so every mode —
 * 5v5, training, online duel — works unchanged.
 *
 * Layout (landscape): left half = floating move stick (push far to run, a
 * little to walk); right half = drag to look. FIRE buttons on both sides can
 * be dragged to aim while shooting. AIM and CROUCH toggle; JUMP, USE and
 * SCORE are held; RELOAD, SWAP, abilities and BUY are taps.
 *
 * Usage:
 *   const touch = new TouchControls(document.body, input, { onPause, nextSlotCode });
 *   touch.setVisible(playing);                  // every frame
 *   touch.setContext({ interact, buy, buyLabel, abilities });
 */
import type { InputManager } from '../utils/InputManager';
import { TOUCH } from '../data/touch';

/** Which optional buttons the current mode shows. */
export interface TouchContext {
  /** USE (plant / defuse, F). */
  interact: boolean;
  /** BUY / weapon change (B). */
  buy: boolean;
  buyLabel: string;
  /** Ability buttons (Z Q E X). */
  abilities: boolean;
}

export interface TouchCallbacks {
  /** Pause button. */
  onPause(): void;
  /** Key code of the next weapon slot to switch to (Digit1..3), or null. */
  nextSlotCode(): string | null;
}

type Track =
  | { kind: 'look'; lx: number; ly: number }
  | { kind: 'stick'; ox: number; oy: number }
  | { kind: 'hold'; code: string; el: HTMLElement; look: boolean; lx: number; ly: number };

const STICK_KEYS = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft'] as const;
/** sin(22.5°): splits the stick into 8 directions. */
const DIAGONAL = 0.38;

export class TouchControls {
  readonly el: HTMLElement;
  private tracks = new Map<number, Track>();
  private toggles = new Map<string, boolean>();
  private stick: HTMLElement;
  private knob: HTMLElement;
  private shown = false;
  private ctxKey = '';

  constructor(root: HTMLElement, private input: InputManager, private cb: TouchCallbacks) {
    this.el = document.createElement('div');
    this.el.id = 'touch';
    this.el.className = 'hidden';
    this.el.innerHTML = `
      <div class="tc-move"></div>
      <div class="tc-look"></div>
      <div class="tc-stick hidden"><div class="tc-knob"></div></div>
      <div class="tc-top">
        <button class="tc-pill" data-hold="Tab">SCORE</button>
        <button class="tc-pill" data-act="pause" aria-label="Pause">❚❚</button>
      </div>
      <button class="tc-btn tc-fire tc-fire-l" data-hold="Mouse0" data-look>FIRE</button>
      <button class="tc-btn tc-fire tc-fire-r" data-hold="Mouse0" data-look>FIRE</button>
      <button class="tc-btn tc-ads" data-toggle="Mouse2">AIM</button>
      <button class="tc-btn tc-jump" data-hold="Space">JUMP</button>
      <button class="tc-btn tc-crouch" data-toggle="KeyC">CROUCH</button>
      <button class="tc-btn tc-small tc-reload" data-tap="KeyR">RELOAD</button>
      <button class="tc-btn tc-small tc-swap" data-act="swap">SWAP</button>
      <button class="tc-btn tc-small tc-use" data-hold="KeyF" data-ctx="interact">USE</button>
      <button class="tc-pill tc-buy" data-tap="KeyB" data-ctx="buy">BUY</button>
      <div class="tc-abil" data-ctx="abilities">
        <button data-tap="KeyZ">Z</button><button data-tap="KeyQ">Q</button><button data-tap="KeyE">E</button><button data-tap="KeyX">X</button>
      </div>`;
    root.appendChild(this.el);
    this.stick = this.el.querySelector('.tc-stick') as HTMLElement;
    this.knob = this.el.querySelector('.tc-knob') as HTMLElement;
    this.el.addEventListener('pointerdown', this.onDown);
    this.el.addEventListener('pointermove', this.onMove);
    this.el.addEventListener('pointerup', this.onUp);
    this.el.addEventListener('pointercancel', this.onUp);
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get visible(): boolean { return this.shown; }

  /** Shows/hides the controls; hiding lets go of everything that is held. */
  setVisible(on: boolean): void {
    if (on === this.shown) return;
    this.shown = on;
    this.el.classList.toggle('hidden', !on);
    if (!on) this.releaseAll();
  }

  setContext(c: TouchContext): void {
    const key = `${c.interact}|${c.buy}|${c.buyLabel}|${c.abilities}`;
    if (key === this.ctxKey) return;
    this.ctxKey = key;
    for (const e of this.el.querySelectorAll<HTMLElement>('[data-ctx]')) {
      const k = e.dataset.ctx as 'interact' | 'buy' | 'abilities';
      e.classList.toggle('hidden', !c[k]);
    }
    (this.el.querySelector('.tc-buy') as HTMLElement).textContent = c.buyLabel;
  }

  dispose(): void { this.releaseAll(); this.el.remove(); }

  // ------------------------------------------------------------ input plumbing
  private press(code: string, on: boolean): void {
    const m = /^Mouse(\d)$/.exec(code);
    if (m) this.input.setButton(Number(m[1]), on);
    else this.input.setKey(code, on);
  }

  /** One-frame press: the pressed edge is kept until the next frame reads it. */
  private tap(code: string): void {
    this.press(code, true);
    queueMicrotask(() => this.press(code, false));
  }

  private releaseAll(): void {
    for (const t of this.tracks.values()) this.endTrack(t);
    this.tracks.clear();
    for (const [code, on] of this.toggles) if (on) this.press(code, false);
    this.toggles.clear();
    for (const e of this.el.querySelectorAll('.on')) e.classList.remove('on');
  }

  private endTrack(t: Track): void {
    if (t.kind === 'stick') {
      for (const k of STICK_KEYS) this.input.setKey(k, false);
      this.stick.classList.add('hidden');
    } else if (t.kind === 'hold') {
      this.press(t.code, false);
      t.el.classList.remove('on');
    }
  }

  private onDown = (e: PointerEvent): void => {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-hold],[data-tap],[data-toggle],[data-act],.tc-look,.tc-move');
    if (!target) return;
    e.preventDefault();
    try { target.setPointerCapture(e.pointerId); } catch { /* synthetic event */ }
    const d = target.dataset;
    if (target.classList.contains('tc-look')) {
      this.tracks.set(e.pointerId, { kind: 'look', lx: e.clientX, ly: e.clientY });
    } else if (target.classList.contains('tc-move')) {
      this.tracks.set(e.pointerId, { kind: 'stick', ox: e.clientX, oy: e.clientY });
      this.stick.style.left = `${e.clientX}px`;
      this.stick.style.top = `${e.clientY}px`;
      this.knob.style.transform = '';
      this.stick.classList.remove('hidden');
    } else if (d.hold) {
      this.press(d.hold, true);
      target.classList.add('on');
      this.tracks.set(e.pointerId, { kind: 'hold', code: d.hold, el: target, look: 'look' in d, lx: e.clientX, ly: e.clientY });
    } else if (d.toggle) {
      const on = !this.toggles.get(d.toggle);
      this.toggles.set(d.toggle, on);
      this.press(d.toggle, on);
      target.classList.toggle('on', on);
    } else if (d.tap) {
      this.tap(d.tap);
    } else if (d.act === 'pause') {
      this.cb.onPause();
    } else if (d.act === 'swap') {
      const code = this.cb.nextSlotCode();
      if (code) this.tap(code);
    }
  };

  private onMove = (e: PointerEvent): void => {
    const t = this.tracks.get(e.pointerId);
    if (!t) return;
    e.preventDefault();
    if (t.kind === 'look' || (t.kind === 'hold' && t.look)) {
      this.input.addMouse((e.clientX - t.lx) * TOUCH.lookScale, (e.clientY - t.ly) * TOUCH.lookScale);
      t.lx = e.clientX; t.ly = e.clientY;
    } else if (t.kind === 'stick') {
      this.updateStick(e.clientX - t.ox, e.clientY - t.oy);
    }
  };

  private onUp = (e: PointerEvent): void => {
    const t = this.tracks.get(e.pointerId);
    if (!t) return;
    this.tracks.delete(e.pointerId);
    this.endTrack(t);
  };

  /** Stick offset (px) → movement keys: 8 directions, walk when pushed only a little. */
  private updateStick(dx: number, dy: number): void {
    const R = TOUCH.stickRadius;
    const len = Math.hypot(dx, dy);
    const k = len > R ? R / len : 1;
    this.knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    const n = Math.min(1, len / R);
    const moving = n > TOUCH.stickDeadZone;
    const nx = len > 0 ? dx / len : 0, ny = len > 0 ? dy / len : 0;
    this.input.setKey('KeyW', moving && ny < -DIAGONAL);
    this.input.setKey('KeyS', moving && ny > DIAGONAL);
    this.input.setKey('KeyA', moving && nx < -DIAGONAL);
    this.input.setKey('KeyD', moving && nx > DIAGONAL);
    this.input.setKey('ShiftLeft', moving && n < TOUCH.stickWalkBelow);
  }
}
