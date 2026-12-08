/**
 * In-game HUD (DOM overlay). Display only: it reads a per-frame snapshot via
 * `update()` and reacts to bus events; it never mutates game state.
 * DOM writes only happen when a displayed value changes.
 */
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';
import type { TeamId } from '../data/teams';
import { FEEDBACK } from '../data/feedback';

/** What the HUD needs each frame. */
export interface HudSnapshot {
  hp: number;
  maxHp: number;
  armor: number;
  weaponName: string;
  ammo: number;
  reserve: number;
  magSize: number;
  /** 0..1 reload progress, or -1. */
  reload: number;
  /** Spread in radians, drives the crosshair gap. */
  spread: number;
  fovDeg: number;
  scoped: boolean;
  alive: boolean;
  respawnIn: number;
  activeSlot: string;
  slots: { key: string; label: string; filled: boolean; slot: string }[];
  /** Yaw of the local player, for damage direction indicators. */
  yaw: number;
  x: number;
  z: number;
  hint: string | null;
}

/** Name/team lookup so kill-feed entries can be coloured. */
export type NameLookup = (id: number) => { name: string; team: TeamId } | null;

export class GameHUD {
  readonly el: HTMLElement;
  private q = <T extends HTMLElement>(sel: string): T => this.el.querySelector(sel) as T;
  private last = new Map<string, string>();
  private hitTimer = 0;
  private dmgTimer = 0;
  /** Peak vignette opacity of the current damage flash (scales with damage). */
  private dmgPeak = 0;
  private armorTimer = 0;
  private hitMax = 0.15;
  /** Pooled floating damage numbers. */
  private nums: { el: HTMLElement; t: number; x: number; y: number }[] = [];
  private numIdx = 0;
  private killNoticeTimer = 0;
  /** Seconds until the announcement hides (0 = stays until replaced). */
  private announceTimer = 0;
  /** Last parsed top-bar clock in seconds (-1 = not a clock), to tell countdowns from count-ups. */
  private timerSecs = -1;
  private fpsAcc = 0; private fpsFrames = 0;
  private dirs: { el: HTMLElement; x: number; z: number; t: number; id: number }[] = [];
  private unsub: (() => void)[] = [];

  constructor(root: HTMLElement, private bus: EventBus<GameEvents>, private localId: () => number, private lookup: NameLookup) {
    this.el = document.createElement('div');
    this.el.id = 'hud';
    this.el.innerHTML = `
      <div id="lowhp-vignette"></div>
      <div id="damage-vignette"></div>
      <div id="scope" class="hidden"></div>
      <div id="crosshair" class="xhair">
        <div class="ch dot"></div>
        <div class="ch h l"></div><div class="ch h r"></div>
        <div class="ch v t"></div><div class="ch v b"></div>
      </div>
      <div id="hitmarker"></div>
      <div id="damage-dirs"></div>
      <div id="damage-nums"></div>
      <div id="armor-break"></div>
      <div id="topbar" class="hud-panel">
        <div class="score atk" id="score-atk">0</div>
        <div class="timer" id="round-timer">--:--</div>
        <div class="score def" id="score-def">0</div>
      </div>
      <div id="mode-label">Training</div>
      <div id="killfeed"></div>
      <div id="announce" class="hidden"><div class="big"></div><div class="small"></div></div>
      <div id="killnotice"></div>
      <div id="hint" class="hidden"></div>
      <div id="vitals" class="hud-panel">
        <div class="vital" id="hp-box"><div class="label">Health</div><div class="value" id="hp">100</div><div class="bar"><div id="hp-bar"></div></div></div>
        <div class="vital" id="armor-box"><div class="label">Armor</div><div class="value" id="armor">0</div><div class="bar"><div id="armor-bar"></div></div></div>
      </div>
      <div id="weapon-box" class="hud-panel">
        <div id="weapon-name"></div>
        <div id="ammo"><span class="mag"></span> <span class="reserve"></span></div>
        <div id="reload"><div></div></div>
        <div id="reload-hint"></div>
        <div id="slots"></div>
      </div>
      <div id="death" class="hidden"><div class="big">ELIMINATED</div><div class="small"></div></div>
      <div id="fps"></div>`;
    root.appendChild(this.el);

    this.unsub.push(bus.on('hit', (e) => {
      if (e.attackerId === this.localId() && e.victimId !== this.localId()) this.showHitmarker(e.zone === 'head', e.killed);
      if (e.victimId === this.localId()) this.showDamage(e.attackerId, e.damage);
    }));
    this.unsub.push(bus.on('kill', (e) => {
      this.addKillFeed(e.killerId, e.victimId, e.weaponId, e.headshot);
      if (e.killerId === this.localId() && e.victimId !== this.localId()) this.showKillNotice(e.headshot);
    }));
  }

  private set(key: string, el: HTMLElement, value: string, prop: 'text' | 'width' | 'html' = 'text'): void {
    if (this.last.get(key) === value) return;
    this.last.set(key, value);
    if (prop === 'text') el.textContent = value;
    else if (prop === 'html') el.innerHTML = value;
    else el.style.width = value;
  }

  private toggle(key: string, el: HTMLElement, cls: string, on: boolean): void {
    const v = on ? '1' : '0';
    if (this.last.get(key) === v) return;
    this.last.set(key, v);
    el.classList.toggle(cls, on);
  }

  /** Sets the top-bar values (Stage 2 round manager drives this; training shows a clock). */
  setTopBar(left: number, right: number, timer: string, label: string, leftColor = '#ff6a3d', rightColor = '#3dc8ff'): void {
    this.set('sa', this.q('#score-atk'), String(left));
    this.set('sd', this.q('#score-def'), String(right));
    if (this.last.get('lc') !== leftColor) { this.last.set('lc', leftColor); this.q('#score-atk').style.color = leftColor; }
    if (this.last.get('rc') !== rightColor) { this.last.set('rc', rightColor); this.q('#score-def').style.color = rightColor; }
    this.set('rt', this.q('#round-timer'), timer);
    // The last ten seconds of a countdown ("m:ss" going down) turn the timer red.
    if (this.last.get('rtp') !== timer) {
      const mm = /^(\d+):(\d\d)$/.exec(timer), secs = mm ? +mm[1] * 60 + +mm[2] : -1;
      const prev = this.timerSecs;
      this.timerSecs = secs;
      this.last.set('rtp', timer);
      this.toggle('urgent', this.q('#round-timer'), 'urgent', secs >= 0 && secs <= 10 && prev >= 0 && secs < prev);
    }
    this.set('ml', this.q('#mode-label'), label);
  }

  /** Big centre message (round start, etc.). Pass null to hide. */
  announce(big: string | null, small = '', color = '#f2f4f8', duration = 0): void {
    this.announceTimer = duration;
    const a = this.q('#announce');
    a.classList.toggle('hidden', big === null);
    if (big !== null) {
      (a.querySelector('.big') as HTMLElement).textContent = big;
      (a.querySelector('.big') as HTMLElement).style.color = color;
      (a.querySelector('.small') as HTMLElement).textContent = small;
    }
  }

  update(dt: number, s: HudSnapshot): void {
    // Vitals
    this.set('hp', this.q('#hp'), String(Math.ceil(s.hp)));
    this.set('hpb', this.q('#hp-bar'), `${(100 * s.hp) / s.maxHp}%`, 'width');
    const lowHp = s.alive && s.hp <= 30;
    this.toggle('hplow', this.q('#hp-box'), 'low', lowHp);
    this.toggle('hudlow', this.el, 'low-hp', lowHp);
    this.toggle('noarmor', this.q('#armor-box'), 'none', s.armor <= 0);
    this.set('ar', this.q('#armor'), String(Math.ceil(s.armor)));
    this.set('arb', this.q('#armor-bar'), `${(100 * s.armor) / 50}%`, 'width');

    // Weapon
    this.set('wn', this.q('#weapon-name'), s.weaponName);
    const inf = !Number.isFinite(s.ammo);
    this.set('am', this.q('#ammo .mag'), inf ? '—' : String(s.ammo));
    this.set('rs', this.q('#ammo .reserve'), inf ? '' : `/ ${s.reserve}`);
    const lowAmmo = !inf && s.ammo > 0 && s.ammo <= Math.ceil(s.magSize * 0.2);
    const noMag = !inf && s.ammo === 0;
    this.toggle('lowam', this.q('#weapon-box'), 'low', lowAmmo);
    this.toggle('empty', this.q('#weapon-box'), 'empty', noMag);
    this.set('rl', this.q('#reload > div'), s.reload >= 0 ? `${s.reload * 100}%` : '0%', 'width');
    this.toggle('rlg', this.q('#weapon-box'), 'reloading', s.reload >= 0);
    const hintText = s.reload >= 0 ? 'RELOADING' : noMag && s.reserve === 0 ? 'NO AMMO' : noMag ? 'RELOAD' : lowAmmo ? 'LOW AMMO' : '';
    this.set('rh', this.q('#reload-hint'), hintText);
    const slotsHtml = s.slots.map(sl => `<div class="slot${sl.slot === s.activeSlot ? ' active' : ''}${sl.filled ? '' : ' empty'}"><b>${sl.key}</b>${sl.label}</div>`).join('');
    this.set('slots', this.q('#slots'), slotsHtml, 'html');

    // Crosshair gap from spread → pixels at the current FOV.
    const pxPerRad = innerHeight / 2 / Math.tan((s.fovDeg * Math.PI) / 360);
    const gap = Math.round(Math.min(80, 3 + Math.tan(s.spread) * pxPerRad));
    const gk = String(gap);
    if (this.last.get('gap') !== gk) {
      this.last.set('gap', gk);
      this.q('#crosshair').style.setProperty('--gap', `${gap}px`);
    }
    this.toggle('scope', this.q('#scope'), 'hidden', !s.scoped);
    this.toggle('ch', this.q('#crosshair'), 'hidden', s.scoped || !s.alive);

    // Death screen
    this.toggle('death', this.q('#death'), 'hidden', s.alive);
    if (!s.alive) this.set('rsp', this.q('#death .small'), s.respawnIn > 0 ? `Respawning in ${Math.ceil(s.respawnIn)}` : '');

    // Hint
    this.toggle('hintv', this.q('#hint'), 'hidden', !s.hint);
    if (s.hint) this.set('hint', this.q('#hint'), s.hint);

    // Timers for transient feedback
    if (this.announceTimer > 0) { this.announceTimer -= dt; if (this.announceTimer <= 0) this.announce(null); }
    if (this.hitTimer > 0) {
      this.hitTimer -= dt;
      const h = this.q('#hitmarker'), k = Math.max(0, this.hitTimer / this.hitMax);
      h.style.opacity = String(Math.min(1, k * 1.6));
      // Pops in big, settles to normal size.
      const pop = this.hitPop, sc = 1 + (pop - 1) * Math.max(0, (k - 0.6) / 0.4);
      h.style.transform = `scale(${sc.toFixed(3)})`;
    }
    if (this.dmgTimer > 0) {
      this.dmgTimer -= dt;
      this.q('#damage-vignette').style.opacity = String(Math.max(0, this.dmgTimer / FEEDBACK.hurt.flashTime) * this.dmgPeak);
    }
    if (this.armorTimer > 0) {
      this.armorTimer -= dt;
      const a = this.q('#armor-break');
      a.style.opacity = String(Math.max(0, this.armorTimer / FEEDBACK.hurt.armorBreakTime));
      if (this.armorTimer <= 0) a.classList.remove('show');
    }
    for (const n of this.nums) {
      if (n.t <= 0) continue;
      n.t -= dt;
      const k = 1 - Math.max(0, n.t) / FEEDBACK.damageNumber.life;
      n.el.style.transform = `translate(${n.x.toFixed(1)}px, ${(n.y - k * FEEDBACK.damageNumber.rise).toFixed(1)}px) translate(-50%, -50%) scale(${(1 + 0.25 * (1 - Math.min(1, k * 5))).toFixed(3)})`;
      n.el.style.opacity = String(n.t <= 0 ? 0 : Math.min(1, (1 - k) * 3));
    }
    if (this.killNoticeTimer > 0) { this.killNoticeTimer -= dt; if (this.killNoticeTimer <= 0) this.q('#killnotice').classList.remove('show'); }
    for (let i = this.dirs.length - 1; i >= 0; i--) {
      const d = this.dirs[i];
      d.t -= dt;
      if (d.t <= 0) { d.el.remove(); this.dirs.splice(i, 1); continue; }
      // Angle of the attacker relative to where the player looks (0 = ahead/top of screen).
      const ang = Math.atan2(-(d.x - s.x), -(d.z - s.z)) - s.yaw;
      d.el.style.transform = `rotate(${-ang}rad) translateY(-${FEEDBACK.hurt.arcRadius}px)`;
      d.el.style.opacity = String(Math.min(1, d.t / 0.6));
    }

    // FPS
    this.fpsAcc += dt; this.fpsFrames++;
    if (this.fpsAcc >= 0.5) { this.set('fps', this.q('#fps'), `${Math.round(this.fpsFrames / this.fpsAcc)} FPS`); this.fpsAcc = 0; this.fpsFrames = 0; }
  }

  /** Position source for damage direction indicators. */
  positionOf: (id: number) => { x: number; z: number } | null = () => null;

  private hitPop = 1;

  private showHitmarker(head: boolean, kill: boolean): void {
    const h = this.q('#hitmarker'), H = FEEDBACK.hitmarker;
    h.style.color = kill ? '#ff3b4f' : head ? '#ffd166' : '#ffffff';
    h.classList.toggle('kill', kill);
    h.classList.toggle('head', head && !kill);
    this.hitMax = this.hitTimer = kill ? H.killTime : H.time;
    this.hitPop = kill ? H.popScale * 1.25 : head ? H.popScale : 1.25;
  }

  /** Floating damage number at screen (x, y). */
  damageNumber(x: number, y: number, dmg: number, head: boolean, kill: boolean): void {
    const D = FEEDBACK.damageNumber;
    if (this.nums.length < D.pool) {
      const el = document.createElement('div');
      el.className = 'dmg-num';
      this.q('#damage-nums').appendChild(el);
      this.nums.push({ el, t: 0, x: 0, y: 0 });
    }
    const n = this.nums[this.numIdx];
    this.numIdx = (this.numIdx + 1) % D.pool;
    n.el.textContent = String(dmg);
    n.el.className = `dmg-num${head ? ' head' : ''}${kill ? ' kill' : ''}`;
    n.x = x + (Math.random() - 0.5) * 24; n.y = y;
    n.t = D.life;
  }

  /** Armor just broke: a blue shatter flash over the armor panel and the screen edge. */
  armorBreak(): void {
    this.armorTimer = FEEDBACK.hurt.armorBreakTime;
    this.q('#armor-break').classList.add('show');
  }

  /** Damage-direction arcs currently shown (tests / debug). */
  get damageArcs(): number { return this.dirs.length; }

  private showDamage(attackerId: number, damage = 25): void {
    const H = FEEDBACK.hurt;
    this.dmgTimer = H.flashTime;
    this.dmgPeak = Math.min(1, H.flashBase + damage * H.flashPerDamage);
    const p = this.positionOf(attackerId);
    if (!p) return;
    // One arc per attacker: refresh it instead of stacking.
    const old = this.dirs.find(d => d.id === attackerId);
    if (old) { old.x = p.x; old.z = p.z; old.t = H.arcLife; old.el.classList.toggle('heavy', damage >= 40); return; }
    const el = document.createElement('div');
    el.className = `dmg-dir${damage >= 40 ? ' heavy' : ''}`;
    this.q('#damage-dirs').appendChild(el);
    this.dirs.push({ el, x: p.x, z: p.z, t: H.arcLife, id: attackerId });
  }

  private showKillNotice(headshot: boolean): void {
    const k = this.q('#killnotice');
    k.innerHTML = headshot ? 'ELIMINATED <span class="hs">◆ HEADSHOT</span>' : 'ELIMINATED';
    k.classList.add('show');
    this.killNoticeTimer = 1.6;
  }

  private addKillFeed(killerId: number, victimId: number, weaponId: string, headshot: boolean): void {
    const k = this.lookup(killerId), v = this.lookup(victimId);
    if (!v) return;
    const feed = this.q('#killfeed');
    const row = document.createElement('div');
    row.className = `kf ${k ? (k.team === 'attackers' ? 'k-atk' : 'k-def') : ''}` + (killerId === this.localId() || victimId === this.localId() ? ' me' : '');
    const cls = (t: TeamId) => (t === 'attackers' ? 'atk' : 'def');
    const esc = (s: string) => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));
    row.innerHTML = `${k ? `<span class="${cls(k.team)}">${esc(k.name)}</span>` : ''}<span class="wpn">${esc(weaponId.toUpperCase())}${headshot ? '<i class="hs">◆</i>' : ''}</span><span class="${cls(v.team)}">${esc(v.name)}</span>`;
    feed.prepend(row);
    while (feed.children.length > 6) feed.lastElementChild!.remove();
    setTimeout(() => row.remove(), 6000);
  }

  dispose(): void {
    for (const u of this.unsub) u();
    this.el.remove();
  }
}
