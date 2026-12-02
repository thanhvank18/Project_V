import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS, applyRunRewards, levelForXp, newlyUnlocked, runXp, sanitizeRewards, titleForLevel, XP_RULES, xpForLevel } from './learnerRewards';
import type { Progress, RunSummary, WordResult } from './types';

const result = (word: string, extra: Partial<WordResult> = {}): WordResult => ({ word, meaning: '', encounters: 1, completed: 1, mistakes: 0, assisted: 0, totalResponseMs: 900, ...extra });
const summary = (results: WordResult[], extra: Partial<RunSummary> = {}): RunSummary => ({ id: 'run', endedAt: 10_000_000, score: 999_999, kills: 500, words: results.length,
  bestCombo: 99, durationMs: 3_600_000, accuracy: 1, wpm: 80, bossKills: 0, results, ...extra });
const known = (word: string, nextReview: number, completed = 1) => ({ ...result(word, { completed }), lastSeen: 0, nextReview });
const progressWith = (words: Progress['words']): Progress => ({ highScore: 0, runs: 0, totalWords: 0, words });

describe('learner XP comes only from learning', () => {
  it('pays for new words, due reviews and clean answers, not for score, kills or time', () => {
    const before = { words: { due: known('due', 5), early: known('early', 99_000_000) } };
    const xp = runXp(summary([result('fresh'), result('due'), result('early', { mistakes: 2 })]), before);
    expect(xp.newWords).toBe(XP_RULES.newWord);
    expect(xp.reviews).toBe(XP_RULES.dueReview);
    expect(xp.repeats).toBe(XP_RULES.repeat);
    expect(xp.clean).toBe(2 * XP_RULES.cleanBonus);
    const empty = runXp(summary([], { score: 10 ** 9, kills: 10 ** 6 }), before);
    expect(empty.total).toBe(0);
  });
  it('halves words finished with hints and ignores words that were not finished', () => {
    const xp = runXp(summary([result('hinted', { assisted: 1 }), result('missed', { completed: 0 })]), { words: {} });
    expect(xp.total).toBe(XP_RULES.newWord / 2);
  });
  it('rewards the long-word Boss', () => {
    expect(runXp(summary([], { bossKills: 1 }), { words: {} }).boss).toBe(XP_RULES.bossKill);
  });
});

describe('levels and titles', () => {
  it('uses a gently rising curve', () => {
    expect([1, 2, 3, 4, 5].map(xpForLevel)).toEqual([0, 100, 300, 600, 1000]);
    expect(levelForXp(0)).toEqual({ level: 1, current: 0, next: 100 });
    expect(levelForXp(350)).toEqual({ level: 3, current: 50, next: 300 });
    expect(titleForLevel(1)).toBe('Người mới học');
    expect(titleForLevel(99)).toBe('Đại sư từ vựng');
  });
});

describe('achievements', () => {
  it('unlocks once, with the run that earned it, and never re-announces', () => {
    const run = summary(Array.from({ length: 12 }, (_, index) => result(`w${'abcdefghijkl'[index]}`)));
    const after = progressWith(Object.fromEntries(run.results.map(entry => [entry.word, { ...entry, lastSeen: 1, nextReview: 2 }])));
    const first = applyRunRewards(undefined, run, { words: {} }, after);
    expect(first.lastRun?.unlocked).toEqual(expect.arrayContaining(['first-word', 'clean-10']));
    expect(first.lastRun?.unlocked).not.toContain('learn-25');
    expect(first.xp).toBe(12 * (XP_RULES.newWord + XP_RULES.cleanBonus));
    expect(first.lastRun?.levelAfter).toBe(2);
    const second = applyRunRewards(first, { ...run, id: 'again' }, after.words ? { words: after.words } : { words: {} }, after);
    expect(second.lastRun?.unlocked).not.toContain('first-word');
    expect(newlyUnlocked({ progress: after }, second.achievements)).toEqual([]);
  });
  it('has unique ids and reachable goals', () => {
    expect(new Set(ACHIEVEMENTS.map(item => item.id)).size).toBe(ACHIEVEMENTS.length);
    for (const item of ACHIEVEMENTS) expect(item.goal).toBeGreaterThan(0);
  });
  it('drops malformed or unknown stored rewards', () => {
    expect(sanitizeRewards({ xp: -5, achievements: { 'first-word': 3, bogus: 1, boss: 'x' } })).toEqual({ xp: 0, achievements: { 'first-word': 3 } });
    expect(sanitizeRewards('nope')).toBeUndefined();
  });
});
