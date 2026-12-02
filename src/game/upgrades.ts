/** Run upgrades: every few completed words a player picks one of three. */
export type UpgradeId = 'pierce' | 'lifesteal' | 'clean-crit' | 'vitality' | 'focus' | 'swift' | 'frost' | 'shockwave' | 'scavenger';

export interface UpgradeDefinition {
  id: UpgradeId; max: number;
  name: { melee: string; ranged: string };
  description: { melee: string; ranged: string };
}

const same = (text: string) => ({ melee: text, ranged: text });

export const UPGRADES: Record<UpgradeId, UpgradeDefinition> = {
  pierce: { id: 'pierce', max: 2, name: { melee: 'Kiếm khí xuyên', ranged: 'Đạn xuyên' },
    description: same('Mỗi chữ trúng còn làm khựng thêm 1 zombie gần mục tiêu') },
  lifesteal: { id: 'lifesteal', max: 3, name: { melee: 'Kết liễu hút máu', ranged: 'Hút sinh lực' },
    description: same('Mỗi từ hoàn thành hồi 3 HP') },
  'clean-crit': { id: 'clean-crit', max: 1, name: same('Chí mạng sạch'),
    description: same('Từ gõ không sai gây gấp đôi sát thương, phá giáp ngay') },
  vitality: { id: 'vitality', max: 3, name: same('Da thép'),
    description: same('+20 HP tối đa và hồi 20 HP') },
  focus: { id: 'focus', max: 2, name: same('Tập trung'),
    description: same('Kỹ năng anh hùng cần ít hơn 1 chữ đúng') },
  swift: { id: 'swift', max: 2, name: same('Nhanh nhẹn'),
    description: { melee: 'Chạy và nhảy vào kết liễu nhanh hơn 15%', ranged: 'Chạy nhanh hơn 15%' } },
  frost: { id: 'frost', max: 1, name: same('Hàn khí'),
    description: same('Mỗi chữ trúng làm mục tiêu chậm 35% trong 1,5 giây') },
  shockwave: { id: 'shockwave', max: 2, name: { melee: 'Chém chấn động', ranged: 'Nổ chấn động' },
    description: same('Hoàn thành từ đẩy lùi zombie quanh mục tiêu') },
  scavenger: { id: 'scavenger', max: 2, name: same('Nhặt nhạnh'),
    description: same('Tăng cơ hội nhặt vật phẩm khi hạ zombie') },
};

export const UPGRADE_IDS = Object.keys(UPGRADES) as UpgradeId[];

/** Completed words needed for the next offer: 5, 11, 19, 29, 41 … */
export const upgradeMilestone = (picks: number): number => 5 + picks * 6 + picks * (picks - 1);

/** Three distinct upgrades that are not yet maxed, chosen with the engine's RNG. */
export function rollUpgradeOffer(owned: Partial<Record<UpgradeId, number>>, random: () => number): UpgradeId[] {
  const pool = UPGRADE_IDS.filter(id => (owned[id] ?? 0) < UPGRADES[id].max);
  const offer: UpgradeId[] = [];
  while (offer.length < 3 && pool.length) {
    const fraction = random();
    const index = Math.floor((Number.isFinite(fraction) ? Math.max(0, Math.min(.999999, fraction)) : 0) * pool.length);
    offer.push(pool.splice(index, 1)[0]);
  }
  return offer;
}
