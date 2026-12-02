import { Award, Lock, Star } from 'lucide-react';
import { useLanguage } from './LanguageContext';
import { ACHIEVEMENTS, levelForXp, titleForLevel, type RewardState } from '../game/learnerRewards';
import type { Progress } from '../game/types';

/** Header chip: learner level and title, earned only by learning words. */
export function LevelBadge({ rewards, onOpen }: { rewards?: RewardState; onOpen: () => void }) {
  const { t } = useLanguage();
  const { level, current, next } = levelForXp(rewards?.xp ?? 0);
  return <button className="level-badge" onClick={onOpen} aria-haspopup="dialog" title={t('Thành tựu')}>
    <span className="level-number"><span>{level}</span></span>
    <span className="level-copy"><small>{t(titleForLevel(level))}</small><i><b style={{ width: `${current / next * 100}%` }} /></i></span>
  </button>;
}

export function AchievementsPanel({ progress }: { progress: Progress }) {
  const { t } = useLanguage();
  const rewards = progress.rewards, xp = rewards?.xp ?? 0;
  const { level, current, next } = levelForXp(xp);
  return <div className="achievements">
    <div className="achievement-level">
      <span className="level-number large"><span>{level}</span></span>
      <div><strong>{t(titleForLevel(level))}</strong><p>{t('{0} XP · còn {1} XP để lên cấp {2}', [xp, next - current, level + 1])}</p><i className="xp-track"><b style={{ width: `${current / next * 100}%` }} /></i></div>
    </div>
    <p className="achievement-rule">{t('XP chỉ đến từ việc học: từ mới, ôn đúng hẹn, gõ không sai và hạ Boss bằng từ dài. Cấp độ không tăng sức mạnh chiến đấu.')}</p>
    <ul className="achievement-list">
      {ACHIEVEMENTS.map(achievement => {
        const unlockedAt = rewards?.achievements[achievement.id];
        const value = Math.min(achievement.goal, achievement.value({ progress }));
        return <li key={achievement.id} className={unlockedAt ? 'unlocked' : ''}>
          {unlockedAt ? <Award size={20} /> : <Lock size={18} />}
          <div><strong>{t(achievement.name)}</strong><span>{t(achievement.description)}</span></div>
          <small>{unlockedAt ? '✓' : `${value}/${achievement.goal}`}</small>
        </li>;
      })}
    </ul>
  </div>;
}

/** End-of-run card: where the XP came from, any level-up and new achievements. */
export function RunRewardCard({ progress, runId }: { progress: Progress; runId: string }) {
  const { t } = useLanguage();
  const reward = progress.rewards?.lastRun;
  if (!reward || reward.id !== runId) return null;
  const parts = [
    [reward.xp.newWords, 'từ mới'], [reward.xp.reviews, 'ôn đúng hẹn'], [reward.xp.repeats, 'gặp lại'], [reward.xp.clean, 'gõ không sai'], [reward.xp.boss, 'hạ Boss'],
  ].filter(([value]) => Number(value) > 0) as [number, string][];
  return <div className="run-reward" role="status">
    <div className="run-reward-head"><Star size={18} /><strong>+{reward.xp.total} XP</strong>{reward.levelAfter > reward.levelBefore && <span className="level-up">{t('Lên cấp {0}!', [reward.levelAfter])}</span>}</div>
    {parts.length ? <p>{parts.map(([value, label]) => `${value} ${t(label)}`).join(' · ')}</p> : <p>{t('Gõ đúng từ để nhận XP. Điểm số và số quái hạ không tính XP.')}</p>}
    {reward.unlocked.length > 0 && <ul>{reward.unlocked.map(id => {
      const achievement = ACHIEVEMENTS.find(item => item.id === id);
      return achievement && <li key={id}><Award size={15} />{t('Mở khóa: {0}', [t(achievement.name)])}</li>;
    })}</ul>}
  </div>;
}
