import type { BossVariant, EliteKind } from './types';

/** Elites keep an ordinary body but follow one rule the player has to read. */
export const ELITES: Record<EliteKind, { label: string; notice: string; tint: number; scale: number }> = {
  juggernaut: { label: 'Tinh anh · Khổng lồ', notice: 'Tinh anh Khổng lồ! Chữ thường không làm nó khựng, chỉ chữ cuối mới đẩy lùi.', tint: 0xff8a7a, scale: 1.18 },
  splitter: { label: 'Tinh anh · Phân bào', notice: 'Tinh anh Phân bào! Hạ nó sẽ tách ra 2 zombie chạy nhanh.', tint: 0xb6f07a, scale: 1.08 },
  sprinter: { label: 'Tinh anh · Bóng ma', notice: 'Tinh anh Bóng ma! Lao rất nhanh, cắn xong rút lui xa.', tint: 0xa9c8ff, scale: .96 },
};
export const ELITE_KINDS = Object.keys(ELITES) as EliteKind[];
export const ELITE_FROM_WORDS = 12;

/** Later districts send a different Boss; defeating Bosses also escalates the next one. */
export const BOSSES: Record<BossVariant, { label: string; warning: string; defeat: string; tint: number }> = {
  tank: { label: 'Tank Bảo Hộ', warning: 'CẢNH BÁO: Tank Bảo Hộ! Boss không khựng khi trúng chữ.', defeat: 'Tank đã bị hạ! +20 HP · +1000 điểm. Sinh tồn tiếp tục!', tint: 0xffffff },
  brood: { label: 'Mẹ Bầy Ga Hoang', warning: 'CẢNH BÁO: Mẹ Bầy! Nó gọi thêm zombie, hạ nhanh trước khi bị vây.', defeat: 'Mẹ Bầy đã bị hạ! +20 HP · +1000 điểm. Sinh tồn tiếp tục!', tint: 0xc9f59a },
  ravager: { label: 'Kẻ Càn Quét Bờ Sông', warning: 'CẢNH BÁO: Kẻ Càn Quét! Nó lao liên tục, né khỏi vạch đỏ.', defeat: 'Kẻ Càn Quét đã bị hạ! +20 HP · +1000 điểm. Sinh tồn tiếp tục!', tint: 0x9fd2ff },
  furnace: { label: 'Lò Thiêu Nhà Máy', warning: 'CẢNH BÁO: Lò Thiêu! Nó phóng lửa vào chỗ bạn đứng, đừng đứng yên.', defeat: 'Lò Thiêu đã bị hạ! +20 HP · +1000 điểm. Sinh tồn tiếp tục!', tint: 0xffa86b },
};
export const BOSS_ORDER: BossVariant[] = ['tank', 'brood', 'ravager', 'furnace'];

/** District 0–1 → Tank, Ga bỏ hoang → Mẹ Bầy, Bờ sông → Càn Quét, Nhà máy → Lò Thiêu. */
export function bossVariantFor(districtIndex: number, bossKills: number): BossVariant {
  return BOSS_ORDER[Math.min(BOSS_ORDER.length - 1, Math.max(bossKills, districtIndex - 1, 0))];
}
