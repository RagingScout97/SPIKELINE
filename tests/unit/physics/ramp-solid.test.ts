// Ramps are solid wedges: bullets and sight lines cannot pass through their
// sides or high end, and the mesh's faces all point outward (visible from
// outside, not from underneath).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CollisionWorld, MASK } from '../../../src/physics/CollisionWorld';
import { rampGeometry } from '../../../src/map/MapBuilder';
import type { MapRampDef } from '../../../src/map/MapTypes';

// Rises along +x from 0 m (x=0) to 2 m (x=4); 3 m wide in z.
const DEF: MapRampDef = { min: [0, 0], max: [4, 3], axis: 'x', y0: 0, y1: 2, baseY: 0 };
const world = () => {
  const w = new CollisionWorld();
  w.addRamp({ minX: 0, minZ: 0, maxX: 4, maxZ: 3, axis: 'x', y0: 0, y1: 2, baseY: 0 });
  return w;
};

describe('ramp as a solid wedge', () => {
  it('stops a bullet fired through its side, under the slope', () => {
    const hit = world().raycast({ x: 3, y: 1, z: -5 }, { x: 0, y: 0, z: 1 }, 20, MASK.BULLET);
    expect(hit?.point.z).toBeCloseTo(0, 3);
    expect(hit?.normal.z).toBe(-1);
  });

  it('stops a bullet fired into its high end', () => {
    const hit = world().raycast({ x: 9, y: 1, z: 1.5 }, { x: -1, y: 0, z: 0 }, 20, MASK.BULLET);
    expect(hit?.point.x).toBeCloseTo(4, 3);
  });

  it('blocks sight lines through it', () => {
    expect(world().lineClear({ x: 3, y: 1, z: -5 }, { x: 3, y: 1, z: 8 })).toBe(false);
  });

  it('still lets a shot pass over the slope', () => {
    expect(world().raycast({ x: 1, y: 1.5, z: -5 }, { x: 0, y: 0, z: 1 }, 20, MASK.BULLET)).toBeNull();
  });

  it('still hits the sloped top from above', () => {
    const hit = world().raycast({ x: 2, y: 5, z: 1.5 }, { x: 0, y: -1, z: 0 }, 20, MASK.BULLET);
    expect(hit?.point.y).toBeCloseTo(1, 3);
  });
});

describe('ramp mesh', () => {
  it('every face points away from the wedge centre', () => {
    const g = rampGeometry(DEF);
    const pos = g.getAttribute('position');
    const centre = new THREE.Vector3(2.6, 0.6, 1.5); // inside the wedge
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
      const n = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a));
      if (n.lengthSq() < 1e-9) continue; // degenerate sliver at the low end
      const mid = a.clone().add(b).add(c).divideScalar(3);
      expect(n.dot(mid.sub(centre))).toBeGreaterThan(0);
    }
  });
});
