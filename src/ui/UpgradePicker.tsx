import { memo } from 'react';
import type { Snapshot } from '../game/types';
import { useLanguage } from './LanguageContext';
import './upgrades.css';

/** Pick-one-of-three card row. Keys 1–3 choose while it is open; items wait until it closes. */
export const UpgradePicker = memo(function UpgradePicker({ upgrades, solo, onChoose }: { upgrades: Snapshot['upgrades']; solo: boolean; onChoose: (index: number) => void }) {
  const { t } = useLanguage();
  if (!upgrades?.offer.length) return null;
  return <div className="upgrade-picker" role="dialog" aria-label={t('Chọn nâng cấp')}>
    <p className="upgrade-title"><strong>{t('LÊN CẤP!')}</strong><span>{t(solo ? 'Trận tạm ngưng. Chọn 1 nâng cấp.' : 'Đồng đội vẫn chiến đấu. Chọn nhanh 1 nâng cấp.')}</span></p>
    <div className="upgrade-cards">
      {upgrades.offer.map((upgrade, index) => {
        const owned = upgrades.owned.find(entry => entry.id === upgrade.id)?.stacks ?? 0;
        return <button key={upgrade.id} className="upgrade-card" onClick={() => onChoose(index)}>
          <kbd>{index + 1}</kbd>
          <strong>{t(upgrade.name)}{owned ? ` · ${owned + 1}` : ''}</strong>
          <span>{t(upgrade.description)}</span>
        </button>;
      })}
    </div>
  </div>;
});

export const OwnedUpgrades = memo(function OwnedUpgrades({ upgrades }: { upgrades: Snapshot['upgrades'] }) {
  const { t } = useLanguage();
  if (!upgrades || (!upgrades.owned.length && upgrades.offer.length)) return null;
  return <div className="owned-upgrades" aria-label={t('Nâng cấp đã có')}>
    {upgrades.owned.map(entry => <span key={entry.id}>{t(entry.name)}{entry.stacks > 1 ? ` ×${entry.stacks}` : ''}</span>)}
    {!upgrades.offer.length && upgrades.nextAt > 0 && <small>{t('Lên cấp sau {0} từ', [upgrades.nextAt])}</small>}
  </div>;
});
