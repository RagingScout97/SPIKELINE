/**
 * Procedural sound effects with the Web Audio API — no audio files.
 * Every sound is built from filtered noise bursts and swept oscillators.
 *
 * Browsers only allow audio after a user gesture, so the AudioContext is created
 * (or resumed) by `unlock()`, which Game calls on clicks and key presses.
 * Until then `play()` is a silent no-op.
 */
import { AUDIO } from '../data/audio';
import { masterGain } from './spatial';
import type { PlayOpts, SoundBus, SoundId, SoundOut } from './GameAudio';

type Wave = OscillatorType;
interface NoiseSpec { type: BiquadFilterType; f: number; f1?: number; q?: number; dur: number; peak: number; attack?: number; at?: number }
interface ToneSpec { wave: Wave; f: number; f1?: number; dur: number; peak: number; attack?: number; at?: number }
type Layer = ({ noise: NoiseSpec } | { tone: ToneSpec });

const n = (type: BiquadFilterType, f: number, dur: number, peak: number, extra: Partial<NoiseSpec> = {}): Layer => ({ noise: { type, f, dur, peak, ...extra } });
const t = (wave: Wave, f: number, dur: number, peak: number, extra: Partial<ToneSpec> = {}): Layer => ({ tone: { wave, f, dur, peak, ...extra } });

/** A gun: body (band noise), boom (low noise), thump (falling sine), crack (high noise). */
function gun(band: number, len: number, boom: number, thump: number, crack: number, weight: number): Layer[] {
  return [
    n('bandpass', band, len, 0.9 * weight, { q: 0.8 }),
    n('lowpass', boom, len * 1.4, 0.8 * weight),
    t('sine', thump, len * 0.7, 0.8 * weight, { f1: thump * 0.3 }),
    n('highpass', 3200, 0.04, crack * weight),
  ];
}

/** Delayed, darker, quieter copies of a shot: a cheap outdoor echo tail. */
function echoes(gap: number, count: number, peak: number, f: number): Layer[] {
  const out: Layer[] = [];
  for (let i = 1; i <= count; i++) out.push(n('lowpass', f / i, 0.22 + 0.08 * i, peak / (i * 1.6), { at: gap * i + 0.02 * i * i }));
  return out;
}

/** The sound recipes. Frequencies are scaled by the play rate. */
const RECIPES: Record<SoundId, Layer[]> = {
  shot_rifle: gun(1200, 0.17, 420, 140, 0.5, 1),
  shot_smg: gun(1800, 0.1, 650, 180, 0.4, 0.75),
  shot_pistol: gun(1500, 0.13, 520, 200, 0.45, 0.8),
  // Sniper: a sharp supersonic crack, a deep long boom, then a rolling echo off distant walls, then the bolt.
  shot_sniper: [...gun(780, 0.5, 220, 90, 1.0, 1.25),
    n('highpass', 4200, 0.025, 0.7), t('sine', 55, 0.9, 0.7, { f1: 28 }),
    ...echoes(0.16, 4, 0.55, 600),
    n('highpass', 2600, 0.03, 0.25, { at: 0.95 }), n('bandpass', 1400, 0.05, 0.3, { at: 1.1 })],
  shot_burst: [...gun(1350, 0.12, 480, 160, 0.55, 0.9), ...echoes(0.12, 1, 0.15, 900)],
  shot_marksman: [...gun(1000, 0.28, 330, 120, 0.8, 1.1), n('highpass', 3800, 0.02, 0.4), ...echoes(0.14, 2, 0.3, 700)],
  shot_revolver: [...gun(900, 0.26, 360, 105, 0.75, 1.1), t('sine', 70, 0.4, 0.5, { f1: 35 }), ...echoes(0.15, 2, 0.28, 650)],
  shot_lmg: [...gun(950, 0.16, 360, 115, 0.45, 1.05), n('lowpass', 260, 0.22, 0.45)],
  shot_autoshotgun: [...gun(620, 0.24, 260, 105, 0.45, 1.05), n('bandpass', 2300, 0.05, 0.25, { at: 0.08, q: 2 })],
  shot_machinepistol: gun(2100, 0.08, 760, 220, 0.35, 0.65),
  shot_shotgun: gun(700, 0.3, 300, 120, 0.5, 1.15),
  knife: [n('bandpass', 2800, 0.14, 0.4, { f1: 5200, q: 2, attack: 0.04 })],
  footstep: [n('lowpass', 750, 0.06, 0.4), t('sine', 90, 0.045, 0.2, { f1: 60 })],
  jump: [n('lowpass', 1300, 0.08, 0.25)],
  land: [n('lowpass', 500, 0.12, 0.6), t('sine', 80, 0.1, 0.5, { f1: 40 })],
  mag_out: [n('highpass', 2000, 0.025, 0.5), t('square', 900, 0.03, 0.06, { f1: 600 })],
  mag_in: [n('bandpass', 1200, 0.05, 0.6, { q: 1.5 }), t('triangle', 320, 0.05, 0.2, { f1: 200 })],
  rack: [n('bandpass', 2400, 0.08, 0.45, { f1: 1600, q: 2 }), n('highpass', 2500, 0.03, 0.4, { at: 0.09 })],
  equip: [n('bandpass', 2200, 0.07, 0.3, { q: 2 }), n('highpass', 3000, 0.02, 0.3, { at: 0.06 })],
  hitmarker: [t('triangle', 1450, 0.05, 0.4, { f1: 1300 })],
  headshot: [t('sine', 2200, 0.12, 0.45), t('sine', 3300, 0.08, 0.2)],
  hurt: [n('lowpass', 320, 0.16, 0.7), t('sine', 75, 0.15, 0.6, { f1: 40 })],
  kill: [t('triangle', 880, 0.08, 0.35), t('triangle', 1320, 0.16, 0.35, { at: 0.07 })],
  impact: [n('bandpass', 2600, 0.05, 0.35, { q: 1.5 })],
  armor_break: [n('highpass', 3200, 0.18, 0.5, { f1: 1800 }), t('triangle', 1900, 0.09, 0.3, { f1: 700 }), t('triangle', 1400, 0.12, 0.25, { f1: 500, at: 0.06 })],
  beep: [t('sine', 2400, 0.09, 0.45), t('square', 2400, 0.05, 0.05)],
  plant_tick: [t('square', 620, 0.05, 0.1)],
  planted: [t('sine', 1600, 0.12, 0.4), t('sine', 1600, 0.12, 0.4, { at: 0.16 }), t('sine', 2100, 0.25, 0.4, { at: 0.32 })],
  defused: [t('sine', 600, 0.4, 0.4, { f1: 1250 }), t('triangle', 1250, 0.3, 0.25, { at: 0.35 })],
  explode: [n('lowpass', 700, 2.4, 1.2, { f1: 120 }), t('sine', 62, 1.6, 1, { f1: 24 }), n('bandpass', 220, 2.8, 0.6), n('highpass', 2500, 0.15, 0.6)],
  buy_start: [t('sine', 880, 0.1, 0.25)],
  round_start: [t('triangle', 440, 0.12, 0.3), t('triangle', 660, 0.3, 0.3, { at: 0.13 })],
  round_win: [523, 659, 784, 1047].map((f, i) => t('triangle', f, 0.32, 0.25, { at: i * 0.11 })),
  round_lose: [392, 330, 262].map((f, i) => t('triangle', f, 0.4, 0.25, { at: i * 0.16 })),
  ability_cast: [n('bandpass', 400, 0.28, 0.35, { f1: 2400, q: 3 }), t('sine', 600, 0.22, 0.15, { f1: 1200 })],
  flash_windup: [t('sine', 700, 0.3, 0.32, { f1: 2900 }), t('triangle', 1400, 0.3, 0.14, { f1: 5200 }), n('bandpass', 1800, 0.28, 0.22, { f1: 6000, q: 4 })],
  ability_pop: [n('lowpass', 1500, 0.32, 0.5, { f1: 300 }), t('sine', 320, 0.26, 0.4, { f1: 150 })],
  ability_hit: [t('sawtooth', 800, 0.2, 0.12, { f1: 400 }), n('bandpass', 1800, 0.1, 0.2, { q: 2 })],
  bounce: [n('highpass', 1500, 0.03, 0.25)],
  ult_ready: [659, 988, 1319].map((f, i) => t('sine', f, 0.5, 0.2, { at: i * 0.09 })),
  deny: [t('square', 160, 0.12, 0.1)],
};

/** Length of a recipe in seconds (longest layer end). */
function lengthOf(layers: Layer[]): number {
  let end = 0;
  for (const l of layers) { const s = 'noise' in l ? l.noise : l.tone; end = Math.max(end, (s.at ?? 0) + s.dur); }
  return end;
}

/** Loudness summary of an offline render (for checks): RMS per channel and of the high band. */
export interface RenderStats { left: number; right: number; high: number }

/** One 1-second buffer of deterministic white noise. */
function makeNoise(ctx: BaseAudioContext): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * 1);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let seed = 1;
  for (let i = 0; i < len; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; d[i] = seed / 2147483648 - 1; }
  return buf;
}

/**
 * Builds one voice: layers → gain → muffle lowpass → panner (HRTF when a direction
 * is given, stereo otherwise) → `dest`. Returns the latest-ending source and a cleanup.
 */
function buildVoice(ctx: BaseAudioContext, dest: AudioNode, noiseBuf: AudioBuffer, id: SoundId, o: PlayOpts, start: number, rand: () => number): { last: AudioScheduledSourceNode | null; dispose: () => void } {
  const g = ctx.createGain();
  g.gain.value = o.gain;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 20000 * Math.pow(0.05, o.muffle);
  const bal = ctx.createStereoPanner();
  let hrtf: PannerNode | null = null;
  if (o.dir && AUDIO.hrtf) {
    hrtf = ctx.createPanner();
    hrtf.panningModel = 'HRTF';
    hrtf.distanceModel = 'linear';
    hrtf.rolloffFactor = 0; // distance gain is ours (spatial.place)
    hrtf.positionX.value = o.dir.x; hrtf.positionY.value = o.dir.y; hrtf.positionZ.value = o.dir.z;
    bal.pan.value = o.pan * AUDIO.hrtfExtraPan;
    g.connect(lp).connect(hrtf).connect(bal).connect(dest);
  } else {
    bal.pan.value = o.pan;
    g.connect(lp).connect(bal).connect(dest);
  }
  let last: AudioScheduledSourceNode | null = null, lastEnd = -1;
  for (const l of RECIPES[id]) {
    const { src, end } = 'noise' in l ? noise(ctx, g, noiseBuf, l.noise, start, o.rate, rand) : tone(ctx, g, l.tone, start, o.rate);
    if (end > lastEnd) { lastEnd = end; last = src; }
  }
  return { last, dispose: () => { g.disconnect(); lp.disconnect(); hrtf?.disconnect(); bal.disconnect(); } };
}

function envelope(ctx: BaseAudioContext, dest: AudioNode, t0: number, dur: number, peak: number, attack: number): GainNode {
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.linearRampToValueAtTime(peak, t0 + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  env.connect(dest);
  return env;
}

function noise(ctx: BaseAudioContext, dest: AudioNode, buf: AudioBuffer, s: NoiseSpec, start: number, rate: number, rand: () => number): { src: AudioScheduledSourceNode; end: number } {
  const t0 = start + (s.at ?? 0), end = t0 + s.dur;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate;
  const f = ctx.createBiquadFilter();
  f.type = s.type;
  f.Q.value = s.q ?? 0.7;
  f.frequency.setValueAtTime(s.f * rate, t0);
  if (s.f1) f.frequency.exponentialRampToValueAtTime(s.f1 * rate, end);
  src.connect(f).connect(envelope(ctx, dest, t0, s.dur, s.peak, s.attack ?? 0.002));
  src.start(t0, rand() * 0.5);
  src.stop(end + 0.02);
  return { src, end };
}

function tone(ctx: BaseAudioContext, dest: AudioNode, s: ToneSpec, start: number, rate: number): { src: AudioScheduledSourceNode; end: number } {
  const t0 = start + (s.at ?? 0), end = t0 + s.dur;
  const o = ctx.createOscillator();
  o.type = s.wave;
  o.frequency.setValueAtTime(s.f * rate, t0);
  if (s.f1) o.frequency.exponentialRampToValueAtTime(s.f1 * rate, end);
  o.connect(envelope(ctx, dest, t0, s.dur, s.peak, s.attack ?? 0.003));
  o.start(t0);
  o.stop(end + 0.02);
  return { src: o, end };
}

/** The browser's sound output (implements SoundOut). */
export class Synth implements SoundOut {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buses: Record<SoundBus, GainNode> | null = null;
  private busLevels: Record<SoundBus, number> = { sfx: 1, steps: 1, ui: 1 };
  private noiseBuf: AudioBuffer | null = null;
  private voices = 0;
  private volume = 0.6;
  private meter: AnalyserNode | null = null;
  private meterBuf: Float32Array<ArrayBuffer> | null = null;
  /** Sounds started since the page loaded (diagnostics / checks). */
  played = 0;

  constructor(private makeContext: () => AudioContext) {}

  /** True once audio can be heard. */
  get running(): boolean { return this.ctx?.state === 'running'; }

  /** Creates or resumes the AudioContext. Call from a user gesture (click / key press). */
  unlock(): void {
    try {
      if (!this.ctx) this.build(this.makeContext());
      if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
    } catch { /* no Web Audio: stay silent */ }
  }

  /** Master volume, 0..1 (the settings slider). */
  setVolume(v: number): void {
    this.volume = v;
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(masterGain(v) * AUDIO.outputTrim, this.ctx.currentTime, 0.02);
  }

  /** Volume of one group, 0..1 (Effects / Footsteps / Interface sliders), on top of the master volume. */
  setBusVolume(bus: SoundBus, v: number): void {
    this.busLevels[bus] = v;
    if (this.ctx && this.buses) this.buses[bus].gain.setTargetAtTime(masterGain(v), this.ctx.currentTime, 0.02);
  }

  play(id: SoundId, o: PlayOpts): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.buses || !this.noiseBuf || ctx.state !== 'running' || this.voices >= AUDIO.maxVoices) return;
    const start = ctx.currentTime + 0.005 + o.delay;
    const { last, dispose } = buildVoice(ctx, this.buses[o.bus ?? 'sfx'], this.noiseBuf, id, o, start, Math.random);
    this.voices++;
    this.played++;
    if (last) last.onended = () => { this.voices--; dispose(); };
  }

  /** Peak absolute sample level of the output right now (0 = silence). For checks. */
  level(): number {
    if (!this.meter || !this.meterBuf) return 0;
    this.meter.getFloatTimeDomainData(this.meterBuf);
    let peak = 0;
    for (const v of this.meterBuf) peak = Math.max(peak, Math.abs(v));
    return peak;
  }

  /** Seconds a sound lasts (for tests / tooling). */
  static lengthOf(id: SoundId): number { return lengthOf(RECIPES[id]); }

  /**
   * Renders one sound offline through the same voice chain and measures it:
   * RMS of the left and right channels and of the high band (first difference).
   * Deterministic (fixed noise offsets). For checks that 3D placement is audible.
   */
  static async render(id: SoundId, o: PlayOpts, sampleRate = 44100): Promise<RenderStats> {
    const len = Math.ceil((lengthOf(RECIPES[id]) / o.rate + 0.1) * sampleRate);
    const ctx = new OfflineAudioContext(2, len, sampleRate);
    buildVoice(ctx, ctx.destination, makeNoise(ctx), id, { ...o, delay: 0 }, 0.005, () => 0);
    const buf = await ctx.startRendering();
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    let l = 0, r = 0, h = 0;
    for (let i = 0; i < L.length; i++) {
      l += L[i] * L[i]; r += R[i] * R[i];
      if (i > 0) { const dl = L[i] - L[i - 1], dr = R[i] - R[i - 1]; h += dl * dl + dr * dr; }
    }
    const n = L.length;
    return { left: Math.sqrt(l / n), right: Math.sqrt(r / n), high: Math.sqrt(h / (2 * n)) };
  }

  private build(ctx: AudioContext): void {
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 4;
    comp.attack.value = 0.003; comp.release.value = 0.2;
    comp.connect(ctx.destination);
    this.meter = ctx.createAnalyser();
    this.meter.fftSize = 2048;
    this.meterBuf = new Float32Array(this.meter.fftSize);
    comp.connect(this.meter);
    this.master = ctx.createGain();
    this.master.gain.value = masterGain(this.volume) * AUDIO.outputTrim;
    this.master.connect(comp);
    const bus = (b: SoundBus): GainNode => {
      const g = ctx.createGain();
      g.gain.value = masterGain(this.busLevels[b]);
      g.connect(this.master!);
      return g;
    };
    this.buses = { sfx: bus('sfx'), steps: bus('steps'), ui: bus('ui') };
    this.noiseBuf = makeNoise(ctx);
  }
}
