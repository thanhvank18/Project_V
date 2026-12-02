import { describe, expect, it } from 'vitest';
import { GameEngine, PLAYER_X } from './engine';
import { attackReach, getHeroCombat, MELEE_LETTER_INTERVAL } from './heroCombat';
import { HERO_CHARACTERS } from './characterCatalog';
import { getHeroSkill } from './heroSkills';
import type { Enemy, Word } from './types';

const bank: Word[] = Array.from({ length: 120 }, (_, index) => ({ id: `melee-${index}`,
  answer: `training${String.fromCharCode(97 + Math.floor(index / 26))}${String.fromCharCode(97 + index % 26)}`,
  meaning: 'Từ thử', category: 'test', partOfSpeech: 'noun', difficulty: 1, learningLevel: 1 }));
type Control = { hp: number; words: number; nextSpawn: number; nextBoss: number; hurt(amount: number, enemy: Enemy): number; kill(enemy: Enemy): void };
const control = (engine: GameEngine) => engine as unknown as Control;
function prepare(hero = 'knight', boss = false) {
  const engine = new GameEngine(() => .13, undefined, undefined, bank);
  engine.setHero(hero); engine.start(boss ? 'boss' : 'survival');
  control(engine).nextSpawn = control(engine).nextBoss = 1e9;
  const target = engine.enemies[0]; engine.enemies = [target]; engine.targetId = target.id;
  target.x = 1000; target.speed = 0; target.nextAttackAt = 1e9;
  target.challenge.word = { ...bank[0], answer: 'planet' };
  engine.drainEvents();
  return { engine, target };
}
function type(engine: GameEngine, word: string) { for (const letter of word) engine.typeKey(letter); }
function shots(engine: GameEngine) { return engine.drainEvents().filter(event => event.type === 'shot'); }

describe('melee range, buffered letters and automatic approach', () => {
  it('assigns five melee heroes more health and appropriate sword/spear reach', () => {
    const melee = HERO_CHARACTERS.filter(hero => getHeroCombat(hero.id).class === 'melee');
    expect(melee.map(hero => hero.id).sort()).toEqual(['armored-axeman', 'knight', 'knight-templar', 'lancer', 'swordsman']);
    for (const hero of HERO_CHARACTERS) {
      const engine = prepare(hero.id).engine;
      expect(engine.snapshot().hp).toBe(getHeroCombat(hero.id).maxHp);
      expect(engine.snapshot().maxHp).toBe(getHeroCombat(hero.id).maxHp);
    }
    expect(attackReach('knight', 'normal')).toBe(120);
    expect(attackReach('lancer', 'normal')).toBe(160);
    expect(attackReach('knight', 'tank')).toBeGreaterThan(180);
  });

  it('throws a sword wave for every letter but the last, then leaps in for the finisher', () => {
    const { engine } = prepare(); type(engine, 'plane');
    const waves = shots(engine);
    expect(waves.map(event => event.glyph).join('')).toBe('plane');
    for (const wave of waves) { expect(Math.abs(wave.x! - wave.sourceX!)).toBeGreaterThan(120); expect(wave.finisher).toBeUndefined(); }
    expect(engine.snapshot()).toMatchObject({ words: 0, input: 'plane', combat: { queued: 0, approaching: false } });
    expect(engine.playerX).toBe(PLAYER_X);
    engine.typeKey('t');
    expect(engine.snapshot()).toMatchObject({ words: 0, input: 'planet', combat: { queued: 1, approaching: true, leaping: true } });
    expect(shots(engine)).toHaveLength(0);
    // 240px to close at four times walking speed: well under half a second.
    engine.step(400);
    const finisher = shots(engine);
    expect(finisher).toMatchObject([{ glyph: 't', finisher: true }]);
    expect(Math.abs(finisher[0].x! - finisher[0].sourceX!)).toBeLessThanOrEqual(120.001);
    expect(engine.snapshot()).toMatchObject({ words: 1, input: '', combat: { queued: 0, approaching: false, leaping: false } });
    engine.step(300); expect(engine.snapshot().kills).toBe(1);
  });

  it('retains ranged immediate firing from a distance', () => {
    const { engine } = prepare('soldier'); type(engine, 'planet');
    expect(shots(engine)).toHaveLength(6);
    expect(engine.snapshot()).toMatchObject({ words: 1, maxHp: 100, combat: { class: 'ranged', queued: 0 } });
    expect(engine.playerX).toBe(PLAYER_X);
  });

  it.each(['armored-axeman', 'knight', 'knight-templar', 'lancer', 'swordsman'])('%s charges its skill from sword waves thrown at range', hero => {
    const { engine, target } = prepare(hero);
    target.challenge.word = { ...bank[0], answer: 'abcdefghijklmnopqrstuvwx' };
    const threshold = getHeroSkill(hero).threshold;
    type(engine, target.challenge.word.answer.slice(0, threshold));
    const events = engine.drainEvents();
    expect(events.filter(event => event.type === 'shot')).toHaveLength(threshold);
    expect(events.filter(event => event.type === 'hero-skill')).toMatchObject([{ heroId: hero, skillPhase: 'activate' }]);
    expect(engine.snapshot()).toMatchObject({ words: 0, hero: { charge: 0 }, combat: { queued: 0 } });
  });

  it('manual movement cancels the leap, preserves input, wins over typing, and typing again resumes it', () => {
    const { engine } = prepare(); type(engine, 'planet'); shots(engine); engine.step(50);
    const x = engine.playerX;
    expect(x).toBeGreaterThan(PLAYER_X);
    engine.setMovement(-1); engine.step(100);
    expect(engine.playerX).toBeCloseTo(x - 16);
    expect(engine.snapshot()).toMatchObject({ input: 'planet', combat: { approaching: false, queued: 1 } });
    engine.setMovement(0); engine.step(100);
    expect(engine.playerX).toBeCloseTo(x - 16); expect(shots(engine)).toHaveLength(0);
    engine.typeKey('x');
    expect(engine.snapshot()).toMatchObject({ input: 'planet', jamRemaining: 0, combat: { approaching: true, queued: 1 } });
    engine.step(100); expect(engine.playerX).toBeGreaterThan(x);
  });

  it('walking into reach by hand releases the saved finisher', () => {
    const { engine } = prepare(); type(engine, 'planet'); shots(engine); engine.setMovement(1);
    engine.step(1600);
    expect(shots(engine)).toMatchObject([{ finisher: true }]);
    expect(engine.snapshot().combat).toMatchObject({ approaching: false, queued: 0 });
  });

  it('Backspace cancels the unsent finisher and retyped letters cannot farm skill charge', () => {
    const { engine, target } = prepare(); type(engine, 'planet');
    const charge = engine.snapshot().hero.charge;
    engine.typeKey('Backspace');
    expect(engine.snapshot()).toMatchObject({ input: 'plane', combat: { queued: 0, approaching: false } });
    engine.typeKey('Backspace'); engine.typeKey('Backspace'); type(engine, 'ne');
    expect(engine.snapshot().hero.charge).toBe(charge);
    expect(target.challenge.credited.size).toBe(5);
    expect(engine.snapshot().words).toBe(0);
  });

  it('keeps wrong-key jam and blocks the finisher until jam expires', () => {
    const { engine } = prepare(); type(engine, 'plane'); engine.typeKey('z'); engine.playerX = 880; shots(engine);
    engine.step(299); engine.typeKey('t');
    expect(engine.snapshot()).toMatchObject({ input: 'plane', jamRemaining: 1 });
    engine.step(1); engine.typeKey('t'); expect(shots(engine)).toMatchObject([{ finisher: true }]);
  });

  it.each(['shield', 'missing', 'challenge'] as const)('invalidates a saved finisher safely: %s', reason => {
    const { engine, target } = prepare(); type(engine, 'planet'); shots(engine);
    if (reason === 'shield') engine.enemies.push({ ...target, id: 900, x: 820, kind: 'tank', hp: 9, maxHp: 9, challenge: { ...target.challenge, id: 900 } });
    if (reason === 'missing') engine.enemies = [];
    if (reason === 'challenge') target.challenge = { ...target.challenge, id: 900, credited: new Set() };
    engine.step(10);
    expect(engine.snapshot()).toMatchObject({ input: '', words: 0, combat: { approaching: false, queued: 0 } });
    expect(engine.playerX).toBe(PLAYER_X); expect(shots(engine)).toHaveLength(0);
  });

  it('pause suspends the leap until a new typing action, and menu/restart clears it', () => {
    const { engine } = prepare(); type(engine, 'planet'); shots(engine); engine.pause(); engine.step(2000);
    engine.resume(); engine.step(3000);
    expect(engine.playerX).toBe(PLAYER_X); expect(shots(engine)).toHaveLength(0);
    engine.typeKey('x'); engine.step(100); expect(engine.playerX).toBeGreaterThan(PLAYER_X);
    engine.toMenu(); expect(engine.snapshot().combat?.queued).toBe(0);
    engine.start(); expect(engine.snapshot()).toMatchObject({ hp: 150, input: '', combat: { queued: 0, approaching: false } });
  });

  it('melee breaks barrels with sword waves but finishes them only after reaching them', () => {
    const { engine } = prepare(); engine.enemies = []; control(engine).words = 6;
    engine.playerX = 800; engine.step(10);
    const barrel = engine.worldObjects.find(object => object.kind === 'barrel' && object.state === 'active')!;
    expect(barrel.challenge).toBeDefined(); engine.targetId = -barrel.id;
    const answer = barrel.challenge!.word.answer;
    type(engine, answer);
    expect(shots(engine)).toHaveLength(answer.length - 1); expect(barrel.resolving).toBeFalsy();
    engine.step(2200);
    expect(barrel.state).toBe('used'); expect(engine.snapshot().words).toBe(7);
  });

  it('leaps to a Boss outside its solid body and cannot cross it in either direction', () => {
    const { engine, target } = prepare('knight', true); type(engine, 'planet'); shots(engine); engine.step(400);
    expect(shots(engine)).toMatchObject([{ finisher: true }]); expect(engine.playerX).toBeCloseTo(780);
    engine.setMovement(1); engine.step(4000);
    expect(engine.playerX).toBeCloseTo(820);
    engine.playerX = 1300; engine.setMovement(-1); engine.step(4000);
    expect(engine.playerX).toBeCloseTo(target.x + 180);
  });

  it('caps medical kits, healing zones and Boss rewards at the selected hero maximum', () => {
    const { engine, target } = prepare(); control(engine).hp = 140; engine.useItem('health');
    expect(engine.snapshot().hp).toBe(150);
    const zone = engine.worldObjects.find(object => object.kind === 'healing-zone')!;
    engine.playerX = zone.x; control(engine).hp = 145; engine.step(2000);
    expect(engine.snapshot().hp).toBe(150);
    control(engine).hp = 148; target.kind = 'tank'; target.hp = 0; control(engine).kill(target);
    expect(engine.snapshot().hp).toBe(150);
  });

  it('resets healing-zone standing time when autoapproach moves, even with no movement key held', () => {
    const { engine, target } = prepare();
    const zone = engine.worldObjects.find(object => object.kind === 'healing-zone')!;
    engine.playerX = zone.x; target.x = zone.x + 400; control(engine).hp = 140;
    engine.step(1990); expect(zone.progress).toBeCloseTo(.995);
    type(engine, 'planet'); engine.step(10);
    expect(engine.playerX).toBeGreaterThan(zone.x);
    expect(engine.snapshot().hp).toBe(140); expect(zone.progress).toBe(0);
  });

  it('isolates melee queues/health from a ranged teammate and discards unfired attacks on disconnect/death', () => {
    const engine = new GameEngine(() => .13, undefined, undefined, bank);
    engine.configureParty([{ id: 'melee', heroId: 'knight' }, { id: 'ranged', heroId: 'soldier' }]); engine.start();
    control(engine).nextSpawn = control(engine).nextBoss = 1e9;
    for (const enemy of engine.enemies) { enemy.speed = 0; enemy.nextAttackAt = 1e9; }
    const targets = ['melee', 'ranged'].map(id => engine.enemies.find(enemy => enemy.id === engine.snapshotFor(id).target?.id)!);
    const meleeWord = targets[0].challenge.word.answer;
    engine.commandAs('melee', () => type(engine, meleeWord));
    engine.commandAs('ranged', () => type(engine, targets[1].challenge.word.answer.slice(0, 3)));
    expect(engine.snapshotFor('melee')).toMatchObject({ hp: 150, maxHp: 150, combat: { queued: 1 } });
    expect(engine.snapshotFor('ranged')).toMatchObject({ hp: 100, maxHp: 100, hero: { charge: 3 }, combat: { queued: 0 } });
    expect(shots(engine).map(event => event.playerId)).toEqual([...Array(meleeWord.length - 1).fill('melee'), 'ranged', 'ranged', 'ranged']);
    engine.setPartyConnected('melee', false); engine.step(4000);
    expect(engine.snapshotFor('melee')).toMatchObject({ input: '', combat: { queued: 0, approaching: false } });
    expect(shots(engine).filter(event => event.playerId === 'melee')).toHaveLength(0);
    engine.setPartyConnected('melee', true); engine.step(10);
    engine.commandAs('melee', () => { type(engine, meleeWord); control(engine).hurt(200, targets[0]); });
    expect(engine.snapshotFor('melee')).toMatchObject({ hp: 0, combat: { queued: 0, approaching: false } });
    expect(engine.snapshotFor('ranged').phase).toBe('playing');
  });
});
