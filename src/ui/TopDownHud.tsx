import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpen, Keyboard, Pause, Sparkles, Trophy } from 'lucide-react';
import { useLanguage } from './LanguageContext';
import { timeOfDayAt, hourProgress } from '../game/dayNight';
import { DISTRICTS, getDistrictAt, WORLD_DEPTH, WORLD_WIDTH } from '../game/worldLayout';
import type { EnginePort, ItemKind, Snapshot } from '../game/types';

/**
 * Overhead-camera HUD, laid out like the reference: hearts top left, a round minimap with the hour
 * top right, zone and objective under it, a diamond of items around the hero skill bottom right,
 * and a menu bar bottom left. Letter keys stay reserved for typing, so hotkeys are F-keys and Esc.
 */

const MAP_SPAN = 2400;
const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`;
const PARTY_COLORS = ['#a9ead2', '#ffd48a', '#cbbaff', '#99dfff'];

/** Pure projection for the minimap, so it can be tested without a canvas. */
export function minimapPoint(x: number, y: number, centreX: number, size: number): { x: number; y: number } {
  const scale = size / MAP_SPAN;
  return { x: size / 2 + (x - centreX) * scale, y: size / 2 + (y - WORLD_DEPTH / 2) * scale };
}

export function Minimap({ engine, size = 148 }: { engine: EnginePort; size?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current, context = element?.getContext('2d');
    if (!element || !context) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    element.width = size * ratio; element.height = size * ratio;
    let frame = 0, last = 0;
    const draw = (time: number) => {
      frame = requestAnimationFrame(draw);
      if (time - last < 66) return; // ~15 fps is plenty for a map and keeps the main thread free.
      last = time;
      const centre = Math.max(MAP_SPAN / 2 - 200, Math.min(WORLD_WIDTH - MAP_SPAN / 2 + 200, engine.playerX));
      const point = (x: number, y: number) => minimapPoint(x, y, centre, size);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, size, size);
      context.fillStyle = '#1a140f'; context.fillRect(0, 0, size, size);
      // Ground band by district, then the far wall strip and the main route.
      const top = point(0, 0).y, bottom = point(0, WORLD_DEPTH).y;
      for (const [index, district] of DISTRICTS.entries()) {
        const left = point(district.start, 0).x, right = point(DISTRICTS[index + 1]?.start ?? WORLD_WIDTH, 0).x;
        context.fillStyle = hex(district.color); context.globalAlpha = .85;
        context.fillRect(left, top, right - left, bottom - top);
      }
      context.globalAlpha = 1;
      context.fillStyle = '#2b2018'; context.fillRect(0, top - 5, size, 5);
      context.strokeStyle = '#d9c69a55'; context.lineWidth = 2;
      context.beginPath(); context.moveTo(0, point(0, 700).y); context.lineTo(size, point(0, 700).y); context.stroke();
      for (const object of engine.worldObjects ?? []) {
        const p = point(object.x, object.y);
        if (object.kind === 'gate') {
          context.strokeStyle = object.state === 'closed' ? '#f1c27c' : '#84b39e'; context.lineWidth = 2;
          context.beginPath(); context.moveTo(p.x, top); context.lineTo(p.x, bottom); context.stroke();
        } else if (object.kind === 'healing-zone') {
          context.fillStyle = object.charges > 0 ? '#75d5ad' : '#536d64';
          context.beginPath(); context.arc(p.x, p.y, 4, 0, Math.PI * 2); context.fill();
        } else if (object.state !== 'used') {
          context.fillStyle = '#e7a35d'; context.fillRect(p.x - 2.5, p.y - 2.5, 5, 5);
        }
      }
      for (const enemy of engine.enemies) {
        if (enemy.state !== 'alive') continue;
        const p = point(enemy.x, enemy.y), boss = enemy.kind === 'tank';
        context.fillStyle = boss ? '#ff7b5c' : '#e04e4e';
        context.beginPath(); context.arc(p.x, p.y, boss ? 4.5 : 2.6, 0, Math.PI * 2); context.fill();
        if (enemy.id === engine.targetId) { context.strokeStyle = '#fff1c4'; context.lineWidth = 1.5; context.beginPath(); context.arc(p.x, p.y, 5.5, 0, Math.PI * 2); context.stroke(); }
      }
      for (const [index, player] of (engine.players ?? []).entries()) {
        if (Math.abs(player.x - engine.playerX) < .5 && Math.abs((player.y ?? 700) - (engine.playerY ?? 700)) < .5) continue;
        const p = point(player.x, player.y ?? 700);
        context.fillStyle = PARTY_COLORS[index % PARTY_COLORS.length];
        context.beginPath(); context.arc(p.x, p.y, 3, 0, Math.PI * 2); context.fill();
      }
      const self = point(engine.playerX, engine.playerY ?? 700);
      context.fillStyle = '#ffd36e'; context.strokeStyle = '#2a1a0e'; context.lineWidth = 1.5;
      context.beginPath(); context.moveTo(self.x, self.y - 6); context.lineTo(self.x + 4.5, self.y + 4); context.lineTo(self.x - 4.5, self.y + 4); context.closePath();
      context.fill(); context.stroke();
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [engine, size]);
  return <canvas ref={canvas} className="minimap-canvas" style={{ width: size, height: size }} aria-hidden="true" />;
}

/** Hour medallion: the sky rotation renamed as a time of day, with a hand that sweeps each hour. */
export function TimeOfDayBadge({ engine, elapsed, reducedMotion }: { engine: EnginePort; elapsed: number; reducedMotion: boolean }) {
  const { t, language } = useLanguage();
  const [hour, setHour] = useState(() => timeOfDayAt(engine.clock, reducedMotion));
  useEffect(() => { setHour(timeOfDayAt(engine.clock, reducedMotion)); }, [Math.floor(elapsed / 1000), engine, reducedMotion]);
  const angle = hourProgress(engine.clock) * 360;
  const minutes = Math.floor(elapsed / 60000), seconds = Math.floor(elapsed / 1000) % 60;
  return <div className={`time-of-day ${hour.night ? 'night' : ''}`}>
    <div className="time-dial" style={{ background: `conic-gradient(${hex(hour.night ? 0x2d3f73 : 0xe6b764)} ${angle}deg, #2a1d14 0)` }} aria-hidden="true"><span>{hour.night ? '☾' : '☀'}</span></div>
    <span className="time-text">{t('Ngày')} {Math.floor(engine.clock / 160000) + 1} · {minutes.toString().padStart(2, '0')}:{seconds.toString().padStart(2, '0')} · {language === 'en' ? hour.label.en : hour.label.vi}</span>
  </div>;
}

export function ZoneObjective({ snapshot }: { snapshot: Snapshot }) {
  const { t } = useLanguage();
  const district = getDistrictAt(snapshot.playerX);
  const next = DISTRICTS[DISTRICTS.indexOf(district) + 1];
  const boss = snapshot.boss;
  const learning = snapshot.learning;
  const maxed = learning.nextLevelAt === null;
  const segments = 5;
  const filled = boss ? Math.round((1 - boss.hp / boss.maxHp) * segments) : maxed ? segments : Math.floor(learning.progress / learning.step * segments);
  const title = boss ? t('Hạ gục {0}', [t(boss.label || 'Boss bảo hộ')]) : maxed ? t('Giữ vững phong độ') : t('Lên Bậc {0}', [learning.level + 1]);
  const detail = boss ? t('Gõ đúng từ dài để phá giáp Boss') : maxed ? t('Bạn đã đạt bậc từ vựng cao nhất') : t('Gõ đúng {0} từ nữa', [learning.step - learning.progress]);
  const count = boss ? `${boss.maxHp - boss.hp}/${boss.maxHp}` : maxed ? '✓' : `${learning.progress}/${learning.step}`;
  return <div className="zone-objective">
    <div className="zone-name">{t(district.name)}</div>
    <div className="objective-card" role="status" aria-label={`${title}. ${detail}. ${count}`}>
      <strong><Sparkles size={13} /> {title}</strong>
      <p>{detail}</p>
      <div className="objective-steps" aria-hidden="true">{Array.from({ length: segments }, (_, index) => <i key={index} className={index < filled ? 'done' : ''} />)}<span>{count}</span></div>
      {next && !boss && <small className="objective-explore">{t('Khám phá: {0} →', [t(next.name)])}</small>}
    </div>
  </div>;
}

export interface DiamondItem { key: ItemKind; name: string; number: number; help: string }
/** Items 1–4 sit on the points of a diamond around the hero skill, which charges as words land. */
export function ActionDiamond({ snapshot, items, disabled, onUse }: { snapshot: Snapshot; items: readonly DiamondItem[]; disabled: boolean; onUse: (key: ItemKind) => void }) {
  const { t } = useLanguage();
  const hero = snapshot.hero, active = hero.activeRemaining > 0;
  const charge = Math.min(1, hero.charge / Math.max(1, hero.threshold));
  const slots = ['top', 'left', 'right', 'bottom'] as const;
  return <div className="action-diamond" aria-label={t('Vật phẩm và kỹ năng')}>
    {items.map((item, index) => <button key={item.key} className={`diamond-slot ${slots[index]} ${snapshot.inventory[item.key] === 0 ? 'empty' : ''}`}
      title={t('{0}: {1} · Phím {2}', [t(item.name), t(item.help), item.number])} aria-label={t('{0}, còn {1}', [t(item.name), snapshot.inventory[item.key]])}
      disabled={disabled || snapshot.inventory[item.key] === 0} onClick={() => onUse(item.key)}>
      <span className="diamond-face"><img src={`/art/items/${item.key}.png`} alt="" /></span>
      <kbd>{item.number}</kbd><b>{snapshot.inventory[item.key]}</b>
    </button>)}
    <div className={`diamond-skill ${active ? 'active' : charge >= 1 ? 'ready' : ''}`} style={{ ['--charge' as string]: `${charge * 360}deg` }}
      role="progressbar" aria-label={t('Kỹ năng {0}: {1}/{2} chữ đúng', [t(hero.skillName), hero.charge, hero.threshold])} aria-valuemin={0} aria-valuemax={hero.threshold} aria-valuenow={hero.charge}>
      <span className="diamond-face"><Sparkles size={22} /><small>{active ? `${(hero.activeRemaining / 1000).toFixed(1)}s` : `${hero.charge}/${hero.threshold}`}</small></span>
    </div>
    <div className="diamond-caption">{t(hero.skillName)}<span>{active ? t('Đang hiệu lực') : t('Tự kích hoạt khi đủ chữ đúng')}</span></div>
    {(snapshot.freezeRemaining > 0 || snapshot.boostRemaining > 0) && <div className="active-effect">{snapshot.freezeRemaining > 0 ? t('Đóng băng {0}s', [(snapshot.freezeRemaining / 1000).toFixed(1)]) : t('Tăng lực {0}s', [(snapshot.boostRemaining / 1000).toFixed(1)])}</div>}
  </div>;
}

export type MenuAction = 'help' | 'collection' | 'achievements' | 'pause';
export const MENU_HOTKEYS: Record<string, MenuAction> = { F1: 'help', F2: 'collection', F3: 'achievements', Escape: 'pause' };
export function MenuBar({ onAction, showAchievements = true }: { onAction: (action: MenuAction) => void; showAchievements?: boolean }) {
  const { t } = useLanguage();
  const entries: { action: MenuAction; key: string; label: string; icon: ReactNode }[] = [
    { action: 'help', key: 'F1', label: t('Hướng dẫn'), icon: <Keyboard size={13} /> },
    { action: 'collection', key: 'F2', label: t('Từ đã gặp'), icon: <BookOpen size={13} /> },
    ...(showAchievements ? [{ action: 'achievements' as const, key: 'F3', label: t('Thành tựu'), icon: <Trophy size={13} /> }] : []),
    { action: 'pause', key: 'Esc', label: t('Tạm dừng'), icon: <Pause size={13} /> },
  ];
  return <nav className="menu-bar" aria-label={t('Menu trong trận')}>
    {entries.map(entry => <button key={entry.action} onClick={() => onAction(entry.action)}><kbd>{entry.key}</kbd>{entry.icon}<span>{entry.label}</span></button>)}
    <span className="menu-move"><kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd>{t('Di chuyển')}</span>
  </nav>;
}

export function RunStats({ snapshot, teamRun, locale }: { snapshot: Snapshot; teamRun: boolean; locale: string }) {
  const { t } = useLanguage();
  const time = `${Math.floor(snapshot.elapsed / 60000).toString().padStart(2, '0')}:${Math.floor(snapshot.elapsed / 1000 % 60).toString().padStart(2, '0')}`;
  return <div className="run-stats">
    <span>{t('SỐNG SÓT')} <b>{time}</b></span><i />
    <span>{teamRun ? t('ĐIỂM ĐỘI') : t('ĐIỂM SỐ')} <b>{snapshot.score.toLocaleString(locale)}</b></span><i />
    <span className={snapshot.combo >= 3 ? 'hot' : ''}>COMBO <b>{snapshot.combo}</b></span>
  </div>;
}
