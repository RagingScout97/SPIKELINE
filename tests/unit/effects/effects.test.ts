/**
 * Combat effects pool (Stage 6 CP3): tracers travel and expire, bullet holes stay
 * then fade, muzzle flashes are brief. Pure three.js objects, no renderer needed.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Effects } from '../../../src/effects/Effects';
import { FEEDBACK } from '../../../src/data/feedback';

const DT = 1 / 60;

describe('Effects', () => {
  it('a tracer streak travels from muzzle to impact and then disappears', () => {
    const fx = new Effects(new THREE.Scene());
    fx.tracer({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: -40 });
    expect(fx.activeTracers).toBe(1);
    const travel = 40 / FEEDBACK.tracer.speed + FEEDBACK.tracer.fade;
    let t = 0;
    while (fx.activeTracers && t < 2) { fx.update(DT); t += DT; }
    expect(fx.activeTracers).toBe(0);
    // Visible about as long as the bullet takes to arrive (not one 60 ms flicker).
    expect(t).toBeGreaterThan(travel * 0.7);
    expect(t).toBeLessThan(travel + 0.1);
  });

  it('a point-blank tracer is still visible for a moment', () => {
    const fx = new Effects(new THREE.Scene());
    fx.tracer({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: -1 });
    fx.update(DT);
    expect(fx.activeTracers).toBe(1);
  });

  it('bullet holes stay for their lifetime, then fade out; clearDecals removes them', () => {
    const fx = new Effects(new THREE.Scene());
    for (let i = 0; i < 3; i++) fx.decal({ x: i, y: 1, z: -5 }, { x: 0, y: 0, z: 1 });
    expect(fx.activeDecals).toBe(3);
    for (let t = 0; t < FEEDBACK.decal.life - 0.5; t += 0.25) fx.update(0.25);
    expect(fx.activeDecals).toBe(3);
    for (let t = 0; t < 1; t += 0.25) fx.update(0.25);
    expect(fx.activeDecals).toBe(0);
    fx.decal({ x: 0, y: 1, z: -5 }, { x: 0, y: 0, z: 1 });
    fx.clearDecals();
    expect(fx.activeDecals).toBe(0);
  });

  it('the decal pool recycles instead of growing', () => {
    const fx = new Effects(new THREE.Scene());
    for (let i = 0; i < FEEDBACK.decal.pool * 2; i++) fx.decal({ x: i * 0.1, y: 1, z: -5 }, { x: 0, y: 0, z: 1 });
    expect(fx.activeDecals).toBe(FEEDBACK.decal.pool);
  });
});
