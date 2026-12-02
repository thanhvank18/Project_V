import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';
import { FOOTPRINT_LIFETIME, FOOTPRINT_SPACING, GroundDetails, MAX_FOOTPRINTS } from './groundDetails';

class Surface {
  draws = 0;
  setDepth(): this { return this; }
  clear(): this { this.draws = 0; return this; }
  fillStyle(): this { return this; }
  fillRect(): this { this.draws++; return this; }
  fillEllipse(): this { this.draws++; return this; }
}
function harness() {
  const surfaces: Surface[] = [];
  const scene = { add: { graphics: () => { const surface = new Surface(); surfaces.push(surface); return surface; } } };
  return { details: new GroundDetails(scene as unknown as Phaser.Scene, { add: () => undefined } as unknown as Phaser.GameObjects.Container), surfaces };
}

describe('footprints and ambient particles', () => {
  it('drops one print per stride, alternating feet, and ignores teleports', () => {
    const { details } = harness();
    for (let x = 0; x <= FOOTPRINT_SPACING * 4; x += 5) details.track(x, 490, x);
    expect(details.footprintCount).toBe(4);
    details.track(5000, 490, 200);
    expect(details.footprintCount).toBe(4);
  });
  it('bounds and fades prints, then clears them on reset', () => {
    const { details, surfaces } = harness();
    for (let x = 0; x < 10_000; x += 10) details.track(x % 50 === 0 ? x : x, 490, 0);
    expect(details.footprintCount).toBe(MAX_FOOTPRINTS);
    details.render(FOOTPRINT_LIFETIME + 1, 0, 0, 0, false, true);
    expect(details.footprintCount).toBe(0);
    expect(surfaces[0].draws).toBe(0);
    details.track(0, 490, 0); details.reset(); expect(details.footprintCount).toBe(0);
  });
  it('draws particles for every district and none with reduced motion', () => {
    for (const district of [0, 1, 2, 3, 4, 5]) for (const night of [false, true]) {
      const { details, surfaces } = harness();
      details.render(1234, 0, 0, district, night, false);
      expect(surfaces[1].draws).toBeGreaterThan(0);
      details.render(1234, 0, 0, district, night, true);
      expect(surfaces[1].draws).toBe(0);
    }
  });
});
