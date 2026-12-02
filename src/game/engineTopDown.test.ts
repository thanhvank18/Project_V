import { describe, expect, it } from 'vitest';
import { canTargetEnemy, GameEngine, PLAYER_DEPTH_BOUNDS, PLAYER_SPEED, PLAYER_X, PLAYER_Y, shieldsFrom } from './engine';
import { distance2D, distanceToSegment } from './worldLayout';
import type { Enemy } from './types';

function playing() {
  const engine = new GameEngine(() => .13);
  engine.start();
  engine.drainEvents();
  return engine;
}
function freeze(engine: GameEngine) { for (const enemy of engine.enemies) enemy.speed = 0; }

describe('top-down movement on the ground plane', () => {
  it('moves in depth with the vertical axis and normalizes diagonals', () => {
    const engine = playing(); freeze(engine);
    engine.setMovement(0, 1);
    engine.step(1000);
    expect(engine.playerX).toBe(PLAYER_X);
    expect(engine.playerY).toBeCloseTo(PLAYER_Y + PLAYER_SPEED, 5);
    engine.setMovement(1, -1);
    const before = { x: engine.playerX, y: engine.playerY };
    engine.step(500);
    // A diagonal covers the same ground as a straight line in the same time.
    expect(distance2D(engine.playerX, engine.playerY, before.x, before.y)).toBeCloseTo(PLAYER_SPEED / 2, 5);
    expect(engine.playerX - before.x).toBeCloseTo(before.y - engine.playerY, 5);
    expect(engine.snapshot().playerY).toBe(engine.playerY);
  });

  it('keeps the player inside the depth bounds', () => {
    const engine = playing(); freeze(engine);
    engine.setMovement(0, -1);
    engine.step(20_000);
    expect(engine.playerY).toBe(PLAYER_DEPTH_BOUNDS.min);
    engine.setMovement(0, 1);
    engine.step(40_000);
    expect(engine.playerY).toBe(PLAYER_DEPTH_BOUNDS.max);
  });

  it('stops all movement on pause and when returning to the menu', () => {
    const engine = playing(); freeze(engine);
    engine.setMovement(1, 1);
    engine.pause(); engine.resume(); engine.step(2500);
    const at = { x: engine.playerX, y: engine.playerY };
    engine.step(500);
    expect({ x: engine.playerX, y: engine.playerY }).toEqual(at);
  });
});

describe('enemies approach in two dimensions', () => {
  it('walks straight toward the player and attacks from the contact ring at any angle', () => {
    const engine = playing();
    const enemy = engine.enemies[0];
    engine.enemies = [enemy];
    enemy.x = PLAYER_X + 300; enemy.y = PLAYER_Y + 400; enemy.speed = 200;
    engine.step(2300); // arrives after ~2.04 s; the strike lands only after a 500 ms warning
    expect(distance2D(enemy.x, enemy.y, PLAYER_X, PLAYER_Y)).toBeCloseTo(92, 3);
    // Still on the original bearing.
    expect((enemy.y - PLAYER_Y) / (enemy.x - PLAYER_X)).toBeCloseTo(400 / 300, 3);
    expect(engine.drainEvents().some(event => event.type === 'attack' && event.y !== undefined)).toBe(true);
  });

  it('spawns waves at varied depths around the player', () => {
    const engine = playing();
    engine.enemies = [];
    engine.step(60_000);
    const depths = new Set(engine.enemies.map(enemy => Math.round(enemy.y)));
    expect(engine.enemies.length).toBeGreaterThan(1);
    expect(depths.size).toBeGreaterThan(1);
  });

  it('lets the player walk through normal enemies but slides around the Boss body', () => {
    const engine = playing();
    const enemy = engine.enemies[0];
    engine.enemies = [enemy];
    enemy.speed = 0; enemy.x = PLAYER_X + 40; enemy.y = PLAYER_Y;
    engine.setMovement(1, 0);
    engine.step(1000);
    expect(engine.playerX).toBeGreaterThan(enemy.x);
    enemy.kind = 'tank'; enemy.hp = 9; enemy.x = engine.playerX + 300; enemy.y = engine.playerY; enemy.nextAttackAt = Infinity;
    engine.step(3000);
    expect(distance2D(engine.playerX, engine.playerY, enemy.x, enemy.y)).toBeGreaterThanOrEqual(180 - .01);
  });
});

describe('shield cone', () => {
  const at = (x: number, y: number, kind: Enemy['kind'] = 'normal'): Enemy => ({ id: Math.round(x * 10 + y), kind, x, y, side: 1, speed: 0, hp: kind === 'tank' ? 9 : 1, maxHp: 1,
    challenge: { id: 1, word: { id: 'a', answer: 'apple', meaning: '', category: '', partOfSpeech: 'noun', difficulty: 1 }, kind: 'scramble', prompt: '', hint: '', credited: new Set(), mistakes: 0, assisted: false },
    state: 'alive', stunUntil: 0, immuneUntil: 0, attackUntil: 0, nextAttackAt: 0, bossPhase: 1, rage: 0 });

  it('covers bodies behind the Tank within the cone only', () => {
    const tank = at(PLAYER_X + 300, PLAYER_Y, 'tank');
    const behind = at(PLAYER_X + 600, PLAYER_Y + 100);
    const flank = at(PLAYER_X + 300, PLAYER_Y + 500);
    const nearer = at(PLAYER_X + 150, PLAYER_Y);
    const enemies = [tank, behind, flank, nearer];
    expect(canTargetEnemy(enemies, behind, PLAYER_X, PLAYER_Y)).toBe(false);
    expect(canTargetEnemy(enemies, flank, PLAYER_X, PLAYER_Y)).toBe(true);
    expect(canTargetEnemy(enemies, nearer, PLAYER_X, PLAYER_Y)).toBe(true);
    expect(shieldsFrom(tank, behind, PLAYER_X, PLAYER_Y)).toBe(true);
    // Moving around the Tank opens a line to the follower.
    expect(canTargetEnemy(enemies, behind, PLAYER_X + 600, PLAYER_Y + 700)).toBe(true);
  });
});

describe('ground geometry helpers', () => {
  it('measures distance to a charge lane segment', () => {
    expect(distanceToSegment(5, 10, 0, 0, 10, 0)).toBe(10);
    expect(distanceToSegment(-3, 4, 0, 0, 10, 0)).toBe(5);
    expect(distanceToSegment(4, 0, 2, 0, 2, 0)).toBe(2);
  });
});
