import { SKY_INTERVAL_MS, SKY_TEXTURES, skyFrameAt } from './skyCycle';

/**
 * The overhead camera no longer shows the sky, so the existing sky rotation becomes a light tint
 * over the whole world. The same shared clock drives it, so co-op players see the same hour.
 */
export interface TimeOfDay { id: string; label: { vi: string; en: string }; tint: number; alpha: number; night: boolean }

const MOODS: Record<string, Omit<TimeOfDay, 'id'>> = {
  'ember-clouds': { label: { vi: 'Hoàng hôn', en: 'Sunset' }, tint: 0xff8a4c, alpha: .12, night: false },
  'violet-dusk': { label: { vi: 'Chạng vạng', en: 'Dusk' }, tint: 0x5a3c8c, alpha: .22, night: false },
  midnight: { label: { vi: 'Nửa đêm', en: 'Midnight' }, tint: 0x0a1430, alpha: .4, night: true },
  'moonlit-clouds': { label: { vi: 'Đêm trăng', en: 'Moonlit night' }, tint: 0x1a2c5a, alpha: .32, night: true },
  'soft-dawn': { label: { vi: 'Bình minh', en: 'Dawn' }, tint: 0xffb3a0, alpha: .1, night: false },
  'day-clouds': { label: { vi: 'Ban ngày', en: 'Day' }, tint: 0xffffff, alpha: 0, night: false },
  'blue-sky': { label: { vi: 'Trưa', en: 'Noon' }, tint: 0xfff4d0, alpha: .04, night: false },
  overcast: { label: { vi: 'Trời âm u', en: 'Overcast' }, tint: 0x5c6670, alpha: .14, night: false },
};
const FALLBACK = MOODS['day-clouds'];
const moodOf = (index: number): TimeOfDay => {
  const id = SKY_TEXTURES[index]?.id ?? 'day-clouds';
  return { id, ...(MOODS[id] ?? FALLBACK) };
};
const mix = (a: number, b: number, t: number): number => {
  const channel = (shift: number) => Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t) << shift;
  return channel(16) | channel(8) | channel(0);
};

/** Current hour, blended across the same cross-fade the sky used. */
export function timeOfDayAt(clock: number, reducedMotion = false): TimeOfDay {
  const frame = skyFrameAt(clock, reducedMotion);
  const from = moodOf(frame.baseIndex), to = moodOf(frame.overlayIndex), t = frame.overlayAlpha;
  if (t <= 0) return from;
  return { ...to, tint: mix(from.tint, to.tint, t), alpha: from.alpha + (to.alpha - from.alpha) * t, night: t < .5 ? from.night : to.night };
}

/** Fraction of the current hour that has passed, for a HUD clock hand. */
export const hourProgress = (clock: number): number => (Math.max(0, clock) % SKY_INTERVAL_MS) / SKY_INTERVAL_MS;
