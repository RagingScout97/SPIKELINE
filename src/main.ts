/**
 * Entry point: creates the Game, runs the render loop and installs the
 * automated-check hook (window.game, see hook.ts).
 */
import './ui/ui.css';
import { Game } from './core/Game';
import { install, manual, params, seedFrom } from './hook';
import { MODE_INFO, type TeamChoice } from './core/matchConfig';
import { mapForMode } from './map/maps';
import { botDifficulty } from './data/bots';
import { AUDIO } from './data/audio';
import { place, type Listener } from './audio/spatial';
import { Synth } from './audio/Synth';
import type { SoundId } from './audio/GameAudio';
import type { V3 } from './utils/math';
import type { GameMode as MatchMode, MatchConfig } from './core/matchConfig';

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const ui = document.createElement('div');
ui.id = 'ui';
document.body.appendChild(ui);

const game = new Game(canvas, ui, seedFrom(1));
game.manual = manual;
if (manual) game.input.fullscreen = false;
canvas.addEventListener('click', () => game.handleCanvasClick());

const STEP = 1 / 60;
install({
  get scene() { return game.state; },
  get state() { return game.debugState(); },
  press(code: string) { game.input.setKey(code, true); queueMicrotask(() => game.input.setKey(code, false)); },
  hold(code: string, on: boolean) {
    if (code.startsWith('Mouse')) game.input.setButton(Number(code.slice(5)), on);
    else game.input.setKey(code, on);
  },
  step(n = 1, draw = true) { for (let i = 0; i < n; i++) game.frame(STEP, draw && i === n - 1); },
});
// Extra test helpers: start without a pointer-lock gesture, and turn the view.
Object.assign(window, {
  gameDebug: {
    play: (mode: 'match' | 'training' | 'tdm' | 'ffa' = 'match', agent?: string) => game.play(mode, agent),
    startMatch: (config: MatchConfig) => game.startMatch(config),
    look: (dx: number, dy: number) => game.input.addMouse(dx, dy),
    botDifficulty,
    /** Offline-renders a gunshot at `src` heard by a listener at the origin facing -Z (left/right/behind checks). */
    renderAt: (src: V3, occluded = false, id: SoundId = 'shot_rifle') => {
      const ears: Listener = { pos: { x: 0, y: 0, z: 0 }, right: { x: 1, y: 0, z: 0 }, forward: { x: 0, y: 0, z: -1 }, up: { x: 0, y: 1, z: 0 } };
      const p = place(ears, src, AUDIO.ranges.shot, 0, occluded);
      return Synth.render(id, { gain: p.gain, pan: p.pan, muffle: p.muffle, rate: 1, delay: 0, dir: p.dir });
    },
    game,
  },
});
// Online test entry: ?online=host|join|quick&mode=spike&map=foundry[&code=K7QPM&name=A&agent=phantom&team=auto&search=20&net=loopback&bots=0&any=1]
const online = params.get('online');
if (online === 'host' || online === 'join' || online === 'quick') {
  const mode = (params.get('mode') ?? 'spike') as MatchMode;
  const team = params.get('team') as TeamChoice | null;
  game.beginOnline({
    mode: mode in MODE_INFO ? mode : 'spike',
    mapId: mapForMode(mode in MODE_INFO ? mode : 'spike', params.get('map')).id,
    agentId: params.get('agent') ?? undefined,
    online: { role: online, code: params.get('code') ?? undefined, team: team ?? 'auto', searchSeconds: Number(params.get('search')) || undefined, bots: params.get('bots') !== '0', anyMode: online === 'join' && params.get('any') === '1' },
  }, params.get('name') ?? undefined);
}
const startScene = params.get('scene');
// ?mode=tdm|ffa|spike&map=<id> (tests): start that mode straight away.
const startMode = params.get('mode') as MatchMode | null;
if (startScene === 'training' || startScene === 'play') game.play('training');
else if (startScene === 'match') game.play('match', params.get('agent') ?? undefined);
else if (!online && (startMode === 'tdm' || startMode === 'ffa' || startMode === 'spike')) {
  game.startMatch({ mode: startMode, mapId: params.get('map') ?? '', agentId: params.get('agent') ?? undefined });
}

if (!manual) {
  let last = performance.now();
  game.sm.renderer.setAnimationLoop((now: number) => {
    const dt = (now - last) / 1000;
    last = now;
    game.frame(dt);
  });
}
