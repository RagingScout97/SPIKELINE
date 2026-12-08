import { describe, expect, it } from 'vitest';
import { EventBus } from '../../../src/core/EventBus';
import type { GameEvents } from '../../../src/core/events';
import { GameAudio, type AudioWorld, type PlayOpts, type SoundId } from '../../../src/audio/GameAudio';
import { place, type Listener } from '../../../src/audio/spatial';
import { AUDIO } from '../../../src/data/audio';
import type { V3 } from '../../../src/utils/math';

/** Listener at the origin facing -Z (+X right, +Y up). */
const EARS: Listener = { pos: { x: 0, y: 0, z: 0 }, right: { x: 1, y: 0, z: 0 }, forward: { x: 0, y: 0, z: -1 }, up: { x: 0, y: 1, z: 0 } };
const R = AUDIO.ranges.shot;
const ME = 1, BOT = 2;

function rig(clear: (a: V3, b: V3) => boolean = () => true) {
  const bus = new EventBus<GameEvents>();
  const played: { id: SoundId; o: PlayOpts }[] = [];
  const world: AudioWorld = {
    playerId: () => ME, playerTeam: () => 'attackers',
    posOf: () => null, spike: () => null, spikeFuse: 45, clear,
  };
  const audio = new GameAudio(bus, { play: (id, o) => played.push({ id, o }) }, world);
  audio.listener.forward = { x: 0, y: 0, z: -1 };
  audio.active = true;
  return { bus, played };
}

describe('audio: 3D placement', () => {
  it('gives a listener-space direction for left, right, ahead, behind and above', () => {
    const d = (x: number, y: number, z: number) => place(EARS, { x, y, z }, R).dir;
    expect(d(10, 0, 0).x).toBeCloseTo(1);
    expect(d(-10, 0, 0).x).toBeCloseTo(-1);
    expect(d(0, 0, -10).z).toBeCloseTo(-1);
    expect(d(0, 0, 10).z).toBeCloseTo(1);
    expect(d(0, 10, 0).y).toBeCloseTo(1);
  });

  it('follows the listener turning: a sound to the east is behind when facing west', () => {
    const facingWest: Listener = { pos: { x: 0, y: 0, z: 0 }, right: { x: 0, y: 0, z: -1 }, forward: { x: -1, y: 0, z: 0 } };
    const p = place(facingWest, { x: 10, y: 0, z: 0 }, R);
    expect(p.dir.z).toBeCloseTo(1);
    expect(p.rear).toBeCloseTo(1);
  });

  it('a sound behind is duller and a bit quieter than the same sound in front', () => {
    const front = place(EARS, { x: 0, y: 0, z: -10 }, R), back = place(EARS, { x: 0, y: 0, z: 10 }, R);
    expect(back.muffle).toBeGreaterThan(front.muffle + 0.2);
    expect(back.gain).toBeLessThan(front.gain);
    expect(back.gain).toBeGreaterThan(front.gain * 0.6);
  });

  it('a wall between muffles and quiets the sound', () => {
    const open = place(EARS, { x: 0, y: 0, z: -10 }, R), walled = place(EARS, { x: 0, y: 0, z: -10 }, R, 0, true);
    expect(walled.muffle).toBeGreaterThan(open.muffle + 0.4);
    expect(walled.gain).toBeCloseTo(open.gain * AUDIO.occludedGain);
  });

  it('a sound at your feet is centred (no direction jump)', () => {
    const p = place(EARS, { x: 0.01, y: 0, z: 0 }, R);
    expect(Math.abs(p.dir.x)).toBeLessThan(0.05);
    expect(p.dir.z).toBeLessThan(-0.9);
  });
});

describe('audio: events use 3D, walls and volume groups', () => {
  it('an enemy shot carries a direction and asks the world for line of sight', () => {
    const asked: V3[][] = [];
    const { bus, played } = rig((a, b) => { asked.push([a, b]); return false; });
    bus.emit('shot', { shooterId: BOT, weaponId: 'rifle', origin: { x: 10, y: 0, z: 0 }, dir: { x: 0, y: 0, z: -1 } });
    expect(asked.length).toBe(1);
    expect(played[0].o.dir?.x).toBeCloseTo(1);
    expect(played[0].o.muffle).toBeGreaterThanOrEqual(AUDIO.occludedMuffle);
    expect(played[0].o.bus ?? 'sfx').toBe('sfx');
  });

  it('footsteps go to the steps group, UI cues to the ui group', () => {
    const { bus, played } = rig();
    bus.emit('footstep', { id: BOT, pos: { x: 3, y: 0, z: 0 }, loud: true });
    bus.emit('hit', { attackerId: ME, victimId: BOT, zone: 'body', damage: 30, point: { x: 0, y: 0, z: 0 }, killed: false });
    expect(played.find(p => p.id === 'footstep')?.o.bus).toBe('steps');
    expect(played.find(p => p.id === 'hitmarker')?.o.bus).toBe('ui');
  });

  it('your own running steps are quiet, well under a gunshot and under an enemy step next to you', () => {
    const { bus, played } = rig();
    bus.emit('footstep', { id: ME, pos: { x: 0, y: 0, z: 0 }, loud: true });
    bus.emit('footstep', { id: BOT, pos: { x: 1.5, y: 0, z: 0 }, loud: true });
    const own = played[0].o.gain, enemy = played[1].o.gain;
    expect(own).toBeLessThanOrEqual(0.25);
    expect(own).toBeLessThan(enemy);
    expect(own).toBeLessThan(AUDIO.ranges.shot.gain * 0.3);
  });

  it('skips the wall test for sounds out of range', () => {
    let asked = 0;
    const { bus, played } = rig(() => { asked++; return true; });
    bus.emit('footstep', { id: BOT, pos: { x: 0, y: 0, z: -(AUDIO.ranges.footstep.max + 5) }, loud: true });
    expect(asked).toBe(0);
    expect(played.length).toBe(0);
  });
});
