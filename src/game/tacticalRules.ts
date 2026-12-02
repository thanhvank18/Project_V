import type { Enemy, WorldObject } from './types';
import { distance2D, WORLD_DEPTH } from './worldLayout';
export const MAX_ENEMIES = 6;
export const CHARGE_RADIUS = 70;
export const RANGED_RADIUS = 62;
export const BARREL_RADIUS = 220;
export const HEAL_DWELL_MS = 2000;
export const MOMENTUM_LIFETIME = 15_000;

export function createWorldObjects(): WorldObject[] {
  return [
    ...([[1050, 520], [2330, 900], [3610, 560], [4890, 860], [5900, 640], [7250, 520]] as const).map(([x, y], index): WorldObject => ({ id: index + 1, kind: 'barrel', x, y, radius: BARREL_RADIUS, state: 'idle', charges: 1, progress: 0 })),
    // Gates are fences across the full depth of the road at their x.
    ...[1550, 3450, 5350, 6560].map((x, index): WorldObject => ({ id: index + 11, kind: 'gate', x, y: WORLD_DEPTH / 2, radius: 100, state: 'open', charges: 0, progress: 0 })),
    ...([[2050, 760], [4200, 640], [6950, 980]] as const).map(([x, y], index): WorldObject => ({ id: index + 21, kind: 'healing-zone', x, y, radius: 90, state: 'active', charges: 3, progress: 0 })),
  ];
}

export const insideLane = (x: number, from: number, to: number, radius: number): boolean =>
  x >= Math.min(from, to) - radius && x <= Math.max(from, to) + radius;

/** Closed gates obstruct enemies in either direction; the player can still toggle/pass through them. */
export function clipAtGate(from: number, to: number, objects: readonly WorldObject[]): number {
  let result = to;
  for (const object of objects) {
    if (object.kind !== 'gate' || object.state !== 'closed' || from === object.x) continue;
    if (from < object.x && result >= object.x) result = object.x - 4;
    if (from > object.x && result <= object.x) result = object.x + 4;
  }
  return result;
}

export function shieldsFollowers(enemy: Enemy): boolean {
  return enemy.kind === 'tank' || enemy.role === 'shield' && enemy.hp > 1;
}

/** Distance to an object on the ground plane; gates are full-depth fences, so only x counts. */
export const objectDistance = (object: WorldObject, x: number, y: number): number =>
  object.kind === 'gate' ? Math.abs(object.x - x) : distance2D(object.x, object.y, x, y);
