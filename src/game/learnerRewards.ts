import type { Progress, RunSummary } from './types';

/**
 * Learner XP, levels and achievements. XP comes only from learning: new words, spaced reviews that
 * were due, clean answers and the long-word Boss. Score, kills and survival time give none, and no
 * reward changes combat power, so rewards can never stand in for knowing the words.
 */

export const XP_RULES = { newWord: 12, dueReview: 8, repeat: 3, cleanBonus: 4, bossKill: 20 } as const;

export interface XpBreakdown { newWords: number; reviews: number; repeats: number; clean: number; boss: number; total: number }
export interface RunReward { id: string; xp: XpBreakdown; levelBefore: number; levelAfter: number; unlocked: string[] }
export interface RewardState { xp: number; achievements: Record<string, number>; lastRun?: RunReward }

/** XP for one finished run, judged against the progress saved before it. */
export function runXp(summary: RunSummary, before: Pick<Progress, 'words'>): XpBreakdown {
  const xp = { newWords: 0, reviews: 0, repeats: 0, clean: 0, boss: 0, total: 0 };
  for (const result of summary.results) {
    if (result.completed <= 0) continue;
    const previous = before.words[result.word];
    // Words finished only with hints still count, at half value: hints help, they do not replace recall.
    const weight = result.assisted > 0 ? .5 : 1;
    if (!previous || previous.completed <= 0) xp.newWords += Math.round(XP_RULES.newWord * weight);
    else if (previous.nextReview <= summary.endedAt) xp.reviews += Math.round(XP_RULES.dueReview * weight);
    else xp.repeats += Math.round(XP_RULES.repeat * weight);
    if (result.mistakes === 0 && result.assisted === 0) xp.clean += XP_RULES.cleanBonus;
  }
  xp.boss = Math.max(0, summary.bossKills) * XP_RULES.bossKill;
  xp.total = xp.newWords + xp.reviews + xp.repeats + xp.clean + xp.boss;
  return xp;
}

/** Level n needs 100·n(n−1)/2 XP: 0, 100, 300, 600, 1000 … each level a little longer than the last. */
export const xpForLevel = (level: number): number => 50 * level * (level - 1);
export function levelForXp(xp: number): { level: number; current: number; next: number } {
  let level = 1;
  while (xpForLevel(level + 1) <= Math.max(0, xp)) level++;
  return { level, current: Math.max(0, xp) - xpForLevel(level), next: xpForLevel(level + 1) - xpForLevel(level) };
}

const TITLES = ['Người mới học', 'Thợ săn chữ', 'Lính gác từ vựng', 'Học giả đường phố', 'Người giữ từ', 'Hiệp sĩ chữ cái', 'Pháp sư ngữ nghĩa', 'Đại sư từ vựng'];
export const titleForLevel = (level: number): string => TITLES[Math.min(TITLES.length - 1, Math.floor((level - 1) / 2))];

export interface AchievementContext { progress: Progress; summary?: RunSummary; before?: Pick<Progress, 'words'> }
export interface Achievement {
  id: string; name: string; description: string; goal: number;
  /** Current value toward the goal; run-based ones read the latest summary only. */
  value: (context: AchievementContext) => number;
}

const learned = (progress: Progress) => Object.values(progress.words).filter(word => word.completed > 0).length;
const mastered = (progress: Progress) => Object.values(progress.words).filter(word => word.completed >= 4 && word.mistakes <= word.completed).length;
const cleanInRun = (summary?: RunSummary) => summary?.results.filter(result => result.completed > 0 && result.mistakes === 0 && result.assisted === 0).length ?? 0;
const dueReviewsInRun = ({ summary, before }: AchievementContext) => !summary || !before ? 0
  : summary.results.filter(result => result.completed > 0 && before.words[result.word]?.completed > 0 && before.words[result.word].nextReview <= summary.endedAt).length;

export const ACHIEVEMENTS: readonly Achievement[] = [
  { id: 'first-word', name: 'Chữ đầu tiên', description: 'Gõ đúng từ đầu tiên của bạn', goal: 1, value: ({ progress }) => learned(progress) },
  { id: 'learn-25', name: 'Túi từ nhỏ', description: 'Học được 25 từ khác nhau', goal: 25, value: ({ progress }) => learned(progress) },
  { id: 'learn-100', name: 'Thư viện di động', description: 'Học được 100 từ khác nhau', goal: 100, value: ({ progress }) => learned(progress) },
  { id: 'learn-300', name: 'Từ điển sống', description: 'Học được 300 từ khác nhau', goal: 300, value: ({ progress }) => learned(progress) },
  { id: 'clean-10', name: 'Tay gõ sạch', description: 'Gõ đúng 10 từ không sai chữ nào trong một trận', goal: 10, value: ({ summary }) => cleanInRun(summary) },
  { id: 'no-hints', name: 'Không cần gợi ý', description: 'Hoàn thành 15 từ trong một trận mà không dùng gợi ý', goal: 15,
    value: ({ summary }) => summary && summary.results.every(result => result.assisted === 0) ? summary.results.filter(result => result.completed > 0).length : 0 },
  { id: 'review-5', name: 'Ôn đúng hẹn', description: 'Ôn lại 5 từ đúng lúc đến hạn trong một trận', goal: 5, value: dueReviewsInRun },
  { id: 'master-10', name: 'Nhớ lâu', description: 'Thuộc 10 từ: gõ đúng mỗi từ ít nhất 4 lần', goal: 10, value: ({ progress }) => mastered(progress) },
  { id: 'boss', name: 'Hạ Boss bằng chữ', description: 'Đánh bại một Boss bằng các từ dài', goal: 1, value: ({ summary }) => summary?.bossKills ?? 0 },
];

/** Achievements newly reached by this state; already unlocked ones are never re-announced. */
export function newlyUnlocked(context: AchievementContext, unlocked: Record<string, number>): string[] {
  return ACHIEVEMENTS.filter(achievement => !unlocked[achievement.id] && achievement.value(context) >= achievement.goal).map(achievement => achievement.id);
}

/** Folds one finished run into the reward state. Idempotency is the caller's job (saved run ids). */
export function applyRunRewards(state: RewardState | undefined, summary: RunSummary, before: Pick<Progress, 'words'>, after: Progress): RewardState {
  const previous = { xp: Math.max(0, state?.xp ?? 0), achievements: { ...(state?.achievements ?? {}) } };
  const xp = runXp(summary, before);
  const total = previous.xp + xp.total;
  const unlocked = newlyUnlocked({ progress: after, summary, before }, previous.achievements);
  for (const id of unlocked) previous.achievements[id] = summary.endedAt;
  return { xp: total, achievements: previous.achievements,
    lastRun: { id: summary.id, xp, levelBefore: levelForXp(previous.xp).level, levelAfter: levelForXp(total).level, unlocked } };
}

/** Accepts only well-formed stored rewards; anything else starts fresh rather than failing the load. */
export function sanitizeRewards(value: unknown): RewardState | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Partial<RewardState>;
  const xp = Number.isFinite(raw.xp) ? Math.max(0, Math.floor(raw.xp!)) : 0;
  const known = new Set(ACHIEVEMENTS.map(achievement => achievement.id));
  const achievements: Record<string, number> = {};
  if (raw.achievements && typeof raw.achievements === 'object') {
    for (const [id, at] of Object.entries(raw.achievements)) if (known.has(id) && Number.isFinite(at) && at >= 0) achievements[id] = at;
  }
  return { xp, achievements };
}
