import { WEAPONS } from '../../../src/data/weapons';
import { Synth } from '../../../src/audio/Synth';
import { describe, expect, it } from 'vitest';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { GameAudio, type AudioWorld, type PlayOpts, type SoundId } from '../../../src/audio/GameAudio';
import { masterGain, pitchOf, place, spikeBeepInterval, type Listener } from '../../../src/audio/spatial';
import { AUDIO } from '../../../src/data/audio';
import type { V3 } from '../../../src/utils/math';

const ME = 1, BOT = 2, FAR_BOT = 3;
const FUSE = 45;
/** Listener at the origin facing -Z, so +X is to the right. */
const EARS: Listener = { pos: { x: 0, y: 0, z: 0 }, right: { x: 1, y: 0, z: 0 } };

function rig(positions: Record<number, V3> = { [ME]: { x: 0, y: 0, z: 0 }, [BOT]: { x: 10, y: 0, z: 0 }, [FAR_BOT]: { x: 0, y: 0, z: -500 } }) {
  const bus = new EventBus<GameEvents>();
  const played: { id: SoundId; o: PlayOpts }[] = [];
  const spike = { phase: 'none', timer: 0, pos: { x: 0, y: 0, z: -20 } };
  const world: AudioWorld = {
    playerId: () => ME,
    playerTeam: () => 'attackers',
    posOf: (id) => positions[id] ?? null,
    spike: () => spike,
    spikeFuse: FUSE,
  };
  const audio = new GameAudio(bus, { play: (id, o) => played.push({ id, o }) }, world);
  audio.active = true;
  return { bus, played, spike, audio };
}

const shot = (shooterId: number, weaponId: string, origin: V3): GameEvents['shot'] =>
  ({ shooterId, weaponId, origin, dir: { x: 0, y: 0, z: -1 } });

describe('audio: placement', () => {
  it('is full volume and centred at the listener', () => {
    const p = place(EARS, { x: 0, y: 0, z: 0 }, AUDIO.ranges.shot);
    expect(p.gain).toBeCloseTo(AUDIO.ranges.shot.gain);
    expect(p.pan).toBe(0);
    expect(p.muffle).toBe(0);
  });
  it('gets quieter with distance and is silent past max range', () => {
    const r = AUDIO.ranges.footstep;
    const near = place(EARS, { x: 0, y: 0, z: -(r.ref + 2) }, r).gain;
    const mid = place(EARS, { x: 0, y: 0, z: -(r.ref + 10) }, r).gain;
    expect(near).toBeGreaterThan(mid);
    expect(place(EARS, { x: 0, y: 0, z: -(r.max + 1) }, r).gain).toBe(0);
  });
  it('pans right for sounds on the right, left for the left, centre for straight ahead', () => {
    expect(place(EARS, { x: 10, y: 0, z: 0 }, AUDIO.ranges.shot).pan).toBeCloseTo(AUDIO.panWidth);
    expect(place(EARS, { x: -10, y: 0, z: 0 }, AUDIO.ranges.shot).pan).toBeCloseTo(-AUDIO.panWidth);
    expect(place(EARS, { x: 0, y: 0, z: -10 }, AUDIO.ranges.shot).pan).toBeCloseTo(0);
  });
  it('muffles far sounds', () => {
    expect(place(EARS, { x: 0, y: 0, z: -(AUDIO.muffleFull + 5) }, AUDIO.ranges.shot).muffle).toBe(1);
  });
  it('honours a minimum gain (spike beeps carry across the map)', () => {
    expect(place(EARS, { x: 0, y: 0, z: -1000 }, AUDIO.ranges.spike, 0.1).gain).toBe(0.1);
  });
});

describe('audio: helpers', () => {
  it('spike beeps speed up as the fuse runs down', () => {
    expect(spikeBeepInterval(FUSE, FUSE)).toBeCloseTo(AUDIO.beepSlowest);
    expect(spikeBeepInterval(0, FUSE)).toBeCloseTo(AUDIO.beepFastest);
    expect(spikeBeepInterval(10, FUSE)).toBeLessThan(spikeBeepInterval(30, FUSE));
  });
  it('master gain is 0 at 0, 1 at 1 and monotonic', () => {
    expect(masterGain(0)).toBe(0);
    expect(masterGain(1)).toBe(1);
    expect(masterGain(0.3)).toBeLessThan(masterGain(0.6));
  });
  it('ability pitch is stable per id and within range', () => {
    expect(pitchOf('mist_smoke')).toBe(pitchOf('mist_smoke'));
    for (const id of ['a', 'mist_smoke', 'rift_ult', 'x'.repeat(40)]) {
      expect(pitchOf(id)).toBeGreaterThanOrEqual(0.75);
      expect(pitchOf(id)).toBeLessThan(1.35);
    }
  });
});

describe('audio: events → sounds', () => {
  it('plays the weapon-specific gunshot for the player, centred and loud', () => {
    const { bus, played } = rig();
    bus.emit('shot', shot(ME, 'sniper', { x: 0, y: 0, z: 0 }));
    expect(played).toHaveLength(1);
    expect(played[0].id).toBe('shot_sniper');
    expect(played[0].o.pan).toBe(0);
    expect(played[0].o.gain).toBeCloseTo(AUDIO.ranges.shot.gain);
  });
  it('every gun has its own shot sound, and the sniper rings out longest', () => {
    const { bus, played } = rig();
    const guns = Object.values(WEAPONS).filter((w) => w.category !== 'knife' && w.category !== 'spike');
    for (const w of guns) bus.emit('shot', shot(ME, w.id, { x: 0, y: 0, z: 0 }));
    const ids = played.map((p) => p.id);
    expect(new Set(ids).size).toBe(guns.length);
    const sniper = Synth.lengthOf('shot_sniper');
    for (const id of ids) if (id !== 'shot_sniper') expect(Synth.lengthOf(id)).toBeLessThan(sniper);
  });
  it("a bot's shot to the right is panned right and quieter; very far shots are dropped", () => {
    const { bus, played } = rig();
    bus.emit('shot', shot(BOT, 'rifle', { x: 10, y: 0, z: 0 }));
    bus.emit('shot', shot(FAR_BOT, 'rifle', { x: 0, y: 0, z: -500 }));
    expect(played).toHaveLength(1);
    expect(played[0].id).toBe('shot_rifle');
    expect(played[0].o.pan).toBeGreaterThan(0.5);
    expect(played[0].o.gain).toBeLessThan(AUDIO.ranges.shot.gain);
  });
  it('the knife swishes and the spike never "fires"', () => {
    const { bus, played } = rig();
    bus.emit('shot', shot(ME, 'knife', { x: 0, y: 0, z: 0 }));
    bus.emit('shot', shot(ME, 'spike', { x: 0, y: 0, z: 0 }));
    expect(played.map(p => p.id)).toEqual(['knife']);
  });
  it('walking is silent for others but faintly audible for yourself', () => {
    const { bus, played } = rig();
    bus.emit('footstep', { id: BOT, pos: { x: 3, y: 0, z: 0 }, loud: false });
    expect(played).toHaveLength(0);
    bus.emit('footstep', { id: BOT, pos: { x: 3, y: 0, z: 0 }, loud: true });
    bus.emit('footstep', { id: ME, pos: { x: 0, y: 0, z: 0 }, loud: false });
    expect(played.map(p => p.id)).toEqual(['footstep', 'footstep']);
    expect(played[1].o.gain).toBeCloseTo(AUDIO.ranges.footstep.gain * AUDIO.quietOwnStep);
  });
  it('a reload is mag-out now, mag-in and rack later', () => {
    const { bus, played } = rig();
    bus.emit('reloadStart', { id: ME, weaponId: 'rifle', time: 2 });
    expect(played.map(p => p.id)).toEqual(['mag_out', 'mag_in', 'rack']);
    expect(played[1].o.delay).toBeCloseTo(2 * AUDIO.reloadMagIn);
    expect(played[2].o.delay).toBeCloseTo(2 * AUDIO.reloadRack);
  });
  it('hit feedback: hitmarker / headshot for the attacker, hurt for the victim, kill confirm', () => {
    const { bus, played } = rig();
    const pt = { x: 0, y: 0, z: 0 };
    bus.emit('hit', { attackerId: ME, victimId: BOT, zone: 'body', damage: 30, point: pt, killed: false });
    bus.emit('hit', { attackerId: ME, victimId: BOT, zone: 'head', damage: 100, point: pt, killed: true });
    bus.emit('kill', { killerId: ME, victimId: BOT, weaponId: 'rifle', headshot: true, wallbang: false });
    bus.emit('hit', { attackerId: BOT, victimId: ME, zone: 'body', damage: 20, point: pt, killed: false });
    bus.emit('hit', { attackerId: BOT, victimId: FAR_BOT, zone: 'body', damage: 20, point: pt, killed: false });
    expect(played.map(p => p.id)).toEqual(['hitmarker', 'headshot', 'kill', 'hurt']);
  });
  it('round stingers follow the player\'s team', () => {
    const { bus, played } = rig();
    bus.emit('round', { kind: 'liveStart', round: 1 });
    bus.emit('round', { kind: 'roundEnd', round: 1, winner: 'attackers' });
    bus.emit('round', { kind: 'roundEnd', round: 2, winner: 'defenders' });
    expect(played.map(p => p.id)).toEqual(['round_start', 'round_win', 'round_lose']);
  });
  it('the planted spike beeps, faster near detonation, and stops when defused', () => {
    const { audio, played, spike } = rig();
    const step = 1 / 60;
    const beepsOver = (seconds: number): number => {
      const before = played.filter(p => p.id === 'beep').length;
      for (let t = 0; t < seconds; t += step) { audio.update(step); spike.timer = Math.max(0, spike.timer - step); }
      return played.filter(p => p.id === 'beep').length - before;
    };
    spike.phase = 'planted'; spike.timer = FUSE;
    const early = beepsOver(4);
    spike.timer = 6;
    const late = beepsOver(4);
    expect(early).toBeGreaterThanOrEqual(2);
    expect(late).toBeGreaterThan(early * 3);
    spike.phase = 'defused';
    expect(beepsOver(2)).toBe(0);
  });
  it('plays nothing while inactive (menus) and nothing after dispose', () => {
    const { bus, played, audio } = rig();
    audio.active = false;
    bus.emit('shot', shot(ME, 'rifle', { x: 0, y: 0, z: 0 }));
    audio.active = true;
    audio.dispose();
    bus.emit('shot', shot(ME, 'rifle', { x: 0, y: 0, z: 0 }));
    expect(played).toHaveLength(0);
  });
  it('ability cues: cast is positioned, ult-ready / deny only for the player', () => {
    const { bus, played } = rig();
    bus.emit('ability', { id: BOT, abilityId: 'mist_smoke', phase: 'cast', pos: { x: 10, y: 0, z: 0 } });
    bus.emit('ability', { id: BOT, abilityId: 'mist_smoke', phase: 'ultReady' });
    bus.emit('ability', { id: ME, abilityId: 'mist_smoke', phase: 'ultReady' });
    bus.emit('ability', { id: ME, abilityId: 'mist_smoke', phase: 'deny' });
    expect(played.map(p => p.id)).toEqual(['ability_cast', 'ult_ready', 'deny']);
    expect(played[0].o.rate).toBeCloseTo(pitchOf('mist_smoke'));
  });
});
