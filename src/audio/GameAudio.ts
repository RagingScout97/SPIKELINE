/**
 * Decides what the player hears: subscribes to the game's EventBus, places each
 * sound relative to the listener and hands it to a SoundOut (the Web Audio synth
 * in the browser, a recorder in tests). Holds no Web Audio itself.
 */
import type { EventBus } from '../core/EventBus';
import type { GameEvents } from '../core/events';
import { AUDIO, type AudioRange } from '../data/audio';
import { WEAPONS } from '../data/weapons';
import type { V3 } from '../utils/math';
import { place, pitchOf, spikeBeepInterval, type Listener } from './spatial';

/** Every sound the synth knows how to make. */
export type SoundId =
  | 'shot_rifle' | 'shot_smg' | 'shot_sniper' | 'shot_shotgun' | 'shot_pistol' | 'knife'
  | 'shot_burst' | 'shot_marksman' | 'shot_revolver' | 'shot_lmg' | 'shot_autoshotgun' | 'shot_machinepistol'
  | 'footstep' | 'jump' | 'land' | 'mag_out' | 'mag_in' | 'rack' | 'equip'
  | 'hitmarker' | 'headshot' | 'hurt' | 'kill' | 'impact' | 'armor_break'
  | 'beep' | 'plant_tick' | 'planted' | 'defused' | 'explode'
  | 'buy_start' | 'round_start' | 'round_win' | 'round_lose'
  | 'ability_cast' | 'flash_windup' | 'ability_pop' | 'ability_hit' | 'bounce' | 'ult_ready' | 'deny';

/** Playback parameters for one sound. */
export interface PlayOpts {
  /** Linear gain before the master volume. */
  gain: number;
  /** -1 left … 1 right. */
  pan: number;
  /** 0 clear … 1 distant/dull. */
  muffle: number;
  /** Pitch factor (1 = as designed). */
  rate: number;
  /** Seconds from now. */
  delay: number;
  /** Unit direction to the sound in listener space (+x right, +y up, -z ahead) for 3D panning; absent = centred. */
  dir?: V3;
  /** Volume group (settings sliders): world sounds, movement sounds or interface cues. Default 'sfx'. */
  bus?: SoundBus;
}

/** Separate volume groups. */
export type SoundBus = 'sfx' | 'steps' | 'ui';

/** Guns with their own shot sound (others use their category's). */
const WEAPON_SHOTS: ReadonlySet<SoundId> = new Set<SoundId>(['shot_burst', 'shot_marksman', 'shot_revolver', 'shot_lmg', 'shot_autoshotgun', 'shot_machinepistol']);

/** Sounds that belong to the movement ("Footsteps") volume group. */
const STEP_SOUNDS: ReadonlySet<SoundId> = new Set<SoundId>(['footstep', 'jump', 'land']);

/** Where sounds go. */
export interface SoundOut {
  play(id: SoundId, opts: PlayOpts): void;
}

/** What GameAudio reads from the game each frame. */
export interface AudioWorld {
  /** The local player's combatant id (-1 if none). */
  playerId(): number;
  /** The local player's team, for round win/lose stingers. */
  playerTeam(): 'attackers' | 'defenders';
  /** Position of a combatant, or null. */
  posOf(id: number): V3 | null;
  /** The spike, if a match is running. */
  spike(): { phase: string; timer: number; pos: V3 } | null;
  /** Full spike fuse in seconds. */
  spikeFuse: number;
  /** True when nothing solid lies between the two points (for wall muffling). Absent = always clear. */
  clear?(a: V3, b: V3): boolean;
}

const CENTER: Omit<PlayOpts, 'gain'> = { pan: 0, muffle: 0, rate: 1, delay: 0 };

export class GameAudio {
  /** Where the ears are; Game updates it from the camera every frame. */
  readonly listener: Listener = { pos: { x: 0, y: 0, z: 0 }, right: { x: 1, y: 0, z: 0 } };
  /** When false (menus) world sounds are not played. */
  active = false;
  private unsub: (() => void)[] = [];
  private time = 0;
  private lastImpact = -1;
  private nextBeep = 0;
  private wasPlanted = false;
  /** Small deterministic variation so repeated sounds are not identical. */
  private jitterSeed = 0;

  constructor(bus: EventBus<GameEvents>, private out: SoundOut, private world: AudioWorld) {
    const on = <K extends keyof GameEvents>(k: K, fn: (e: GameEvents[K]) => void): void => {
      this.unsub.push(bus.on(k, (e) => { if (this.active) fn(e); }));
    };
    on('shot', (e) => {
      const cat = WEAPONS[e.weaponId]?.category;
      if (!cat || cat === 'spike') return;
      const knife = cat === 'knife';
      const own = `shot_${e.weaponId}` as SoundId;
      this.at(knife ? 'knife' : WEAPON_SHOTS.has(own) ? own : (`shot_${cat}` as SoundId), e.origin, knife ? AUDIO.ranges.knife : AUDIO.ranges.shot, e.shooterId, 0.06);
    });
    on('footstep', (e) => {
      const mine = e.id === this.me();
      if (!e.loud && !mine) return; // walking is silent to others: that's the point of walking
      this.at('footstep', e.pos, AUDIO.ranges.footstep, e.id, 0.12, mine ? (e.loud ? AUDIO.ownStepScale : AUDIO.quietOwnStep) : 1);
    });
    on('jump', (e) => this.atId('jump', e.id, AUDIO.ranges.move));
    on('land', (e) => this.atId('land', e.id, AUDIO.ranges.move));
    on('reloadStart', (e) => {
      this.atId('mag_out', e.id, AUDIO.ranges.reload);
      this.atId('mag_in', e.id, AUDIO.ranges.reload, e.time * AUDIO.reloadMagIn);
      this.atId('rack', e.id, AUDIO.ranges.reload, e.time * AUDIO.reloadRack);
    });
    on('weaponSwitch', (e) => { if (e.id === this.me()) this.flat('equip', 0.5); });
    on('impact', (e) => {
      if (this.time - this.lastImpact < AUDIO.impactMinGap) return;
      this.lastImpact = this.time;
      this.at('impact', e.point, AUDIO.ranges.impact, -1, 0.2);
    });
    on('hit', (e) => {
      const me = this.me();
      if (e.attackerId === me && e.victimId !== me) this.flat(e.zone === 'head' ? 'headshot' : 'hitmarker', 0.55);
      if (e.victimId === me) this.flat('hurt', 0.7);
    });
    on('kill', (e) => { if (e.killerId === this.me() && e.victimId !== e.killerId) this.flat('kill', 0.6, 0.12); });
    on('spike', (e) => {
      switch (e.kind) {
        case 'plantStart': case 'defuseStart': this.at('plant_tick', e.pos, AUDIO.ranges.reload, e.id); break;
        case 'planted': this.at('planted', e.pos, AUDIO.ranges.spike, -1, 0, 1, AUDIO.spikeMinGain); break;
        case 'defused': this.at('defused', e.pos, AUDIO.ranges.spike, -1, 0, 1, AUDIO.spikeMinGain); break;
        case 'detonated': this.at('explode', e.pos, AUDIO.ranges.explosion, -1, 0, 1, 0.35); break;
        default: break;
      }
    });
    on('round', (e) => {
      if (e.kind === 'buyStart') this.flat('buy_start', 0.4);
      else if (e.kind === 'liveStart') this.flat('round_start', 0.5);
      else if (e.kind === 'roundEnd' && e.winner) this.flat(e.winner === this.world.playerTeam() ? 'round_win' : 'round_lose', 0.5, 0.4);
    });
    on('ability', (e) => {
      const rate = pitchOf(e.abilityId), mine = e.id === this.me();
      const pos = e.pos ?? this.world.posOf(e.id);
      switch (e.phase) {
        case 'cast': if (pos) this.at('ability_cast', pos, AUDIO.ranges.ability, e.id, 0, 1, 0, rate); break;
        // Flash about to pop: a sharp rising whine everyone nearby hears (time to turn away).
        case 'windup': if (pos) this.at('flash_windup', pos, AUDIO.ranges.ability, -1, 0, 1, 0.25); break;
        case 'activate': case 'impact': case 'trigger': case 'destroyed':
          if (pos) this.at('ability_pop', pos, AUDIO.ranges.ability, -1, 0, 1, 0, rate); break;
        case 'hit': if (pos) this.at('ability_hit', pos, AUDIO.ranges.ability, -1, 0, 0.8, 0, rate); break;
        case 'bounce': if (pos) this.at('bounce', pos, AUDIO.ranges.impact, -1, 0.1); break;
        case 'ultReady': if (mine) this.flat('ult_ready', 0.45); break;
        case 'deny': if (mine) this.flat('deny', 0.4); break;
        default: break;
      }
    });
  }

  /** Advances timers; plays the spike's countdown beeps. */
  update(dt: number): void {
    this.time += dt;
    const s = this.active ? this.world.spike() : null;
    const planted = !!s && s.phase === 'planted';
    if (planted && !this.wasPlanted) this.nextBeep = this.time + spikeBeepInterval(s.timer, this.world.spikeFuse);
    this.wasPlanted = planted;
    if (!planted) return;
    if (this.time >= this.nextBeep) {
      this.at('beep', s.pos, AUDIO.ranges.spike, -1, 0, 1, AUDIO.spikeMinGain);
      this.nextBeep = this.time + spikeBeepInterval(s.timer, this.world.spikeFuse);
    }
  }

  /** Unsubscribes from the bus. */
  dispose(): void { for (const u of this.unsub) u(); this.unsub = []; }

  private me(): number { return this.world.playerId(); }

  private jitter(amount: number): number {
    if (amount <= 0) return 1;
    this.jitterSeed = (this.jitterSeed * 1103515245 + 12345) >>> 0;
    return 1 + ((this.jitterSeed >>> 8) % 1000 / 1000 - 0.5) * 2 * amount;
  }

  /** Plays a non-positional UI-style sound. */
  /** A non-positional UI cue (e.g. armor break). */
  cue(id: SoundId, gain: number): void { this.flat(id, gain); }

  private flat(id: SoundId, gain: number, delay = 0): void {
    this.out.play(id, { ...CENTER, gain, delay, bus: 'ui' });
  }

  /** Plays at a combatant's position (centred and clear if it is the player). */
  private atId(id: SoundId, who: number, range: AudioRange, delay = 0): void {
    const pos = this.world.posOf(who);
    if (pos) this.at(id, pos, range, who, 0.05, 1, 0, 1, delay);
  }

  /** Plays a positioned sound; the player's own sounds are centred and unmuffled. */
  private at(id: SoundId, pos: V3, range: AudioRange, sourceId: number, jitter = 0, scale = 1, minGain = 0, rate = 1, delay = 0): void {
    const r = rate * this.jitter(jitter);
    if (sourceId >= 0 && sourceId === this.me()) {
      this.out.play(id, { gain: range.gain * scale, pan: 0, muffle: 0, rate: r, delay, bus: busOf(id) });
      return;
    }
    // Cheap range check first so far-off sounds skip the wall test.
    const l = this.listener.pos;
    if (minGain <= 0 && Math.hypot(pos.x - l.x, pos.y - l.y, pos.z - l.z) >= range.max) return;
    const occluded = this.world.clear ? !this.world.clear(l, lifted(pos)) : false;
    const p = place(this.listener, pos, range, minGain, occluded);
    const gain = p.gain * scale;
    if (gain < 0.005) return;
    this.out.play(id, { gain, pan: p.pan, muffle: p.muffle, rate: r, delay, dir: p.dir, bus: busOf(id) });
  }
}

function busOf(id: SoundId): SoundBus { return STEP_SOUNDS.has(id) ? 'steps' : 'sfx'; }

/** Footsteps and impacts sit on the floor; test the wall line from just above it so the floor itself does not block. */
function lifted(p: V3): V3 { return { x: p.x, y: p.y + 0.3, z: p.z }; }
