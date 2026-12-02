import { describe, expect, it } from 'vitest';
import { hourProgress, timeOfDayAt } from './dayNight';
import { SKY_INTERVAL_MS, SKY_TEXTURES } from './skyCycle';

describe('day and night tint', () => {
  it('names every hour of the existing sky rotation and darkens the night ones', () => {
    for (let index = 0; index < SKY_TEXTURES.length; index++) {
      const hour = timeOfDayAt(index * SKY_INTERVAL_MS + SKY_INTERVAL_MS / 2);
      expect(hour.id).toBe(SKY_TEXTURES[index].id);
      expect(hour.label.vi.length).toBeGreaterThan(0);
      expect(hour.alpha).toBeGreaterThanOrEqual(0);
      expect(hour.alpha).toBeLessThanOrEqual(.4);
      if (hour.night) expect(hour.alpha).toBeGreaterThan(.25);
    }
  });
  it('blends between hours and holds still with reduced motion', () => {
    const start = SKY_INTERVAL_MS * 2;
    const mid = timeOfDayAt(start + 900), still = timeOfDayAt(start + 900, true);
    expect(mid.alpha).not.toBe(timeOfDayAt(start - 1).alpha);
    expect(still).toEqual(timeOfDayAt(start + SKY_INTERVAL_MS / 2, true));
    expect(hourProgress(start + SKY_INTERVAL_MS / 4)).toBeCloseTo(.25);
  });
});
