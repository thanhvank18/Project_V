import { describe, expect, it } from 'vitest';
import { FURNACE_RADIUS, GameEngine, hashRoll } from './engine';
import { answersFor } from './vocabulary';
import { rollUpgradeOffer, upgradeMilestone, UPGRADES } from './upgrades';
import { bossVariantFor } from './specialEnemies';
import type { Enemy } from './types';

function arcade() {
  const engine = new GameEngine(() => .13, undefined, undefined, undefined, { arcade: true });
  engine.start();
  engine.drainEvents();
  return engine;
}
const target = (engine: GameEngine): Enemy => engine.enemies.find(enemy => enemy.id === engine.targetId)!;
function solve(engine: GameEngine, enemy = target(engine)) {
  engine.targetId = enemy.id;
  for (const letter of answersFor(enemy.challenge.word)[0]) engine.typeKey(letter);
}
/** Finish words until the first upgrade is offered, letting projectiles land between words. */
function reachOffer(engine: GameEngine) {
  for (let guard = 0; guard < 40 && !engine.snapshot().upgrades?.offer.length; guard++) {
    if (!target(engine)) { engine.step(500); continue; }
    solve(engine);
    engine.step(700);
  }
}

describe('level-up upgrades', () => {
  it('offers milestones at 5, 11, 19, 29 words and three distinct, unmaxed choices', () => {
    expect([0, 1, 2, 3].map(upgradeMilestone)).toEqual([5, 11, 19, 29]);
    const offer = rollUpgradeOffer({ 'clean-crit': 1, frost: 1 }, () => .5);
    expect(new Set(offer).size).toBe(3);
    expect(offer).not.toContain('clean-crit');
    expect(offer).not.toContain('frost');
    expect(rollUpgradeOffer(Object.fromEntries(Object.values(UPGRADES).map(upgrade => [upgrade.id, upgrade.max])), Math.random)).toEqual([]);
  });

  it('freezes a solo run while choosing, blocks typing, then applies the pick', () => {
    const engine = arcade();
    reachOffer(engine);
    const before = engine.snapshot();
    expect(before.words).toBe(5);
    expect(before.upgrades!.offer).toHaveLength(3);
    const clock = engine.clock;
    engine.step(3000);
    expect(engine.clock).toBe(clock);
    const input = engine.snapshot().input;
    engine.typeKey('a');
    expect(engine.snapshot().input).toBe(input);
    const picked = before.upgrades!.offer[0].id;
    engine.chooseUpgrade(0);
    const after = engine.snapshot();
    expect(after.upgrades!.offer).toEqual([]);
    expect(after.upgrades!.owned).toEqual([expect.objectContaining({ id: picked, stacks: 1 })]);
    expect(after.upgrades!.nextAt).toBe(6);
    engine.step(100);
    expect(engine.clock).toBeGreaterThan(clock);
  });

  it('applies vitality to max HP and focus to the skill threshold', () => {
    const engine = arcade();
    const baseHp = engine.snapshot().maxHp!;
    const baseThreshold = engine.snapshot().hero.threshold;
    (engine as unknown as { upgrades: Record<string, number> }).upgrades = { vitality: 2, focus: 1 };
    expect(engine.snapshot().maxHp).toBe(baseHp + 40);
    expect(engine.snapshot().hero.threshold).toBe(Math.max(2, baseThreshold - 1));
  });

  it('keeps classic engines free of offers so existing rules are unchanged', () => {
    const engine = new GameEngine(() => .13);
    engine.start();
    reachOffer(engine);
    expect(engine.snapshot().upgrades!.offer).toEqual([]);
  });
});

describe('elites and district Bosses', () => {
  it('is a stable roll independent of gameplay RNG', () => {
    expect(hashRoll(1, 2, 3)).toBe(hashRoll(1, 2, 3));
    expect(hashRoll(1, 2, 3)).not.toBe(hashRoll(1, 2, 4));
    expect(hashRoll(5)).toBeGreaterThanOrEqual(0);
    expect(hashRoll(5)).toBeLessThan(1);
  });

  it('picks the Boss by district and escalates after each Boss kill', () => {
    expect(bossVariantFor(0, 0)).toBe('tank');
    expect(bossVariantFor(1, 0)).toBe('tank');
    expect(bossVariantFor(2, 0)).toBe('brood');
    expect(bossVariantFor(3, 0)).toBe('ravager');
    expect(bossVariantFor(4, 0)).toBe('furnace');
    expect(bossVariantFor(0, 1)).toBe('brood');
    expect(bossVariantFor(0, 9)).toBe('furnace');
  });

  it('lets letters stagger normal zombies but not a juggernaut until its closing letter', () => {
    const engine = arcade();
    const enemy = target(engine);
    enemy.elite = 'juggernaut';
    const answer = answersFor(enemy.challenge.word)[0];
    engine.typeKey(answer[0]);
    engine.step(600);
    expect(enemy.stunUntil).toBe(0);
  });

  it('splits a splitter into two runners on death', () => {
    const engine = arcade();
    const enemy = target(engine);
    enemy.elite = 'splitter';
    const others = engine.enemies.filter(other => other.id !== enemy.id).map(other => other.id);
    solve(engine, enemy);
    engine.step(900);
    const spawned = engine.enemies.filter(other => !others.includes(other.id) && other.id !== enemy.id);
    expect(engine.enemies.some(other => other.id === enemy.id)).toBe(false);
    expect(spawned.filter(other => other.kind === 'runner').length).toBeGreaterThanOrEqual(1);
  });

  it('makes the Furnace throw fire at the player position instead of slamming', () => {
    const engine = arcade();
    const boss = { ...target(engine), id: 999, kind: 'tank' as const, bossVariant: 'furnace' as const, hp: 9, maxHp: 9,
      x: engine.playerX + 400, nextAttackAt: 0, attackUntil: 0, attackSequence: 0 };
    engine.enemies = [boss];
    engine.step(20);
    expect(boss.attackKind).toBe('ranged');
    expect(boss.attackTargetX).toBeCloseTo(engine.playerX, 0);
    const telegraph = engine.drainEvents().find(event => event.type === 'attack');
    expect(telegraph?.radius).toBe(FURNACE_RADIUS);
  });
});
