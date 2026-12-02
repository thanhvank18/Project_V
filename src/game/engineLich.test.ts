import { describe, expect, it } from 'vitest';
import { GameEngine, LICH_BURST_RADIUS, LICH_RANGE, PLAYER_Y } from './engine';
import { getEnemyCharacter, LICH_ID } from './characterCatalog';
import { CEMETERY_START, distance2D, getDistrictAt } from './worldLayout';

function inCemetery() {
  const engine = new GameEngine(() => .13);
  engine.start();
  engine.drainEvents();
  engine.enemies = [];
  engine.playerX = CEMETERY_START + 200;
  return engine;
}

describe('the old cemetery and its Lich', () => {
  it('is a named district at the far end of the road', () => {
    expect(getDistrictAt(CEMETERY_START + 10).name).toBe('Nghĩa trang cổ');
    expect(getEnemyCharacter(LICH_ID, 'tank').label).toBe('Pháp sư gọi hồn cổ');
    expect(getEnemyCharacter(LICH_ID, 'tank').displayScale).toBeGreaterThan(getEnemyCharacter('necromancer').displayScale);
  });

  it('wakes once when the hero reaches the cemetery, holds range and marks bursts on the hero', () => {
    const engine = inCemetery();
    engine.step(50);
    const lich = engine.enemies.find(enemy => enemy.kind === 'tank');
    expect(lich?.bossVariant).toBe('lich');
    expect(lich?.appearanceId).toBe(LICH_ID);
    expect(engine.snapshot().boss?.label).toBe('Pháp sư gọi hồn cổ');
    engine.enemies = [lich!];
    lich!.nextAttackAt = Infinity;
    engine.step(15_000);
    expect(distance2D(lich!.x, lich!.y, engine.playerX, engine.playerY)).toBeGreaterThanOrEqual(LICH_RANGE - 1);
    lich!.nextAttackAt = engine.clock;
    engine.drainEvents();
    engine.step(16);
    const attack = engine.drainEvents().find(event => event.type === 'attack');
    expect(attack?.attackKind).toBe('ranged');
    expect(attack?.radius).toBe(LICH_BURST_RADIUS);
    expect(attack?.targets).toHaveLength(1);
    expect(attack?.targetX).toBeCloseTo(engine.playerX);
  });

  it('spreads more bursts in later phases and only hurts heroes inside a circle', () => {
    const engine = inCemetery();
    engine.step(50);
    const lich = engine.enemies.find(enemy => enemy.kind === 'tank')!;
    engine.enemies = [lich];
    lich.bossPhase = 3; lich.nextAttackAt = engine.clock; lich.speed = 0;
    engine.drainEvents(); engine.step(16);
    const centres = lich.attackTargets!;
    expect(centres).toHaveLength(3);
    // Step well clear of every circle before the bursts land.
    engine.playerY = PLAYER_Y; engine.playerX = Math.min(...centres.map(centre => centre.x)) - 400;
    const hp = engine.snapshot().hp;
    engine.step(1300);
    const impact = engine.drainEvents().find(event => event.type === 'attack-impact');
    expect(impact?.hit).toBe(false);
    expect(engine.snapshot().hp).toBe(hp);
  });

  it('does not wake again after its run and never replaces the practice Tank', () => {
    const engine = inCemetery();
    engine.step(50);
    engine.enemies = [];
    engine.step(30_000);
    expect(engine.enemies.some(enemy => enemy.bossVariant === 'lich')).toBe(false);
    const practice = new GameEngine(() => .13);
    practice.start('boss');
    expect(practice.enemies.find(enemy => enemy.kind === 'tank')?.bossVariant).toBeUndefined();
  });
});
