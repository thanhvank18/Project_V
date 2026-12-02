export interface EnemyLabelRequest {
  id: number;
  width: number;
  desiredX: number;
  /** Screen row just above the enemy's head; when every request has one, labels float over their owners. */
  desiredY?: number;
  boss: boolean;
  selected: boolean;
}
export interface EnemyLabelPlacement { id: number; x: number; y: number }

/** Keep the blank visible in an above-head preview; the dock provides the full authored sentence. */
export function compactFillPrompt(sentence: string, limit = 42): string {
  const line = sentence.replace(/\s+/g, ' ').trim();
  if (line.length <= limit) return line;
  const blank = line.indexOf('___');
  const start = Math.max(0, Math.min(line.length - (limit - 2), blank - Math.floor((limit - 5) / 2)));
  const end = Math.min(line.length, start + limit - 2);
  return `${start > 0 ? '…' : ''}${line.slice(start, end).trim()}${end < line.length ? '…' : ''}`;
}

const EDGE = 18;
const GAP = 12;
const WIDTH = 1280;
const totalWidth = (items: readonly EnemyLabelRequest[]) => items.reduce((sum, item) => sum + item.width, 0) + Math.max(0, items.length - 1) * GAP;

/** Two existing label rails; the active encounter has at most six enemies and one Boss. */
export interface ScreenBox { x: number; y: number; width: number; height: number }
export function layoutEnemyLabels(requests: readonly EnemyLabelRequest[], bossHud: boolean, avoid: readonly ScreenBox[] = []): EnemyLabelPlacement[] {
  if (requests.length && requests.every(request => request.desiredY !== undefined)) return floatingLabels(requests, bossHud, avoid);
  const lower: EnemyLabelRequest[] = [], upper: EnemyLabelRequest[] = [];
  // Skill HUD occupies x38..320/y108..~200; Boss HUD occupies x420..860 on the upper rail.
  const upperLeft = bossHud ? 860 + GAP : 340 + GAP;
  const right = WIDTH - EDGE;
  const ordered = [...requests].sort((a, b) => Number(b.boss) - Number(a.boss) || Number(b.selected) - Number(a.selected));
  for (const request of ordered) {
    if (request.boss && totalWidth([...upper, request]) <= right - upperLeft) upper.push(request);
    else if (totalWidth([...lower, request]) <= right - EDGE) lower.push(request);
    else upper.push(request);
  }
  const pack = (items: readonly EnemyLabelRequest[], left: number, y: number): EnemyLabelPlacement[] => {
    const sorted = [...items].sort((a, b) => a.desiredX - b.desiredX || a.id - b.id);
    const positions = sorted.map(item => Math.max(left + item.width / 2, Math.min(right - item.width / 2, item.desiredX)));
    // Push neighbours apart, then recover any room to the left. The source enemy positions never move.
    for (let index = 1; index < sorted.length; index++) positions[index] = Math.max(positions[index], positions[index - 1] + (sorted[index - 1].width + sorted[index].width) / 2 + GAP);
    for (let index = sorted.length - 1; index >= 0; index--) {
      const limit = index === sorted.length - 1 ? right - sorted[index].width / 2
        : positions[index + 1] - (sorted[index + 1].width + sorted[index].width) / 2 - GAP;
      positions[index] = Math.min(positions[index], limit);
    }
    return sorted.map((item, index) => ({ id: item.id, x: positions[index], y }));
  };
  return [...pack(lower, EDGE, 292), ...pack(upper, upperLeft, 178)];
}

const LABEL_HEIGHT = 112;
const TOP = 112;
// Keeps the whole 106px panel above the typing dock.
const BOTTOM = 460;
/**
 * The 3/4 camera spreads enemies over depth, so a fixed rail would point far away from them.
 * Labels start over their owner and step upward only when they would overlap one already placed.
 * Bosses and the selected enemy are placed first so they keep the spot nearest their owner.
 */
function floatingLabels(requests: readonly EnemyLabelRequest[], bossHud: boolean, avoid: readonly ScreenBox[]): EnemyLabelPlacement[] {
  const placed: { id: number; x: number; y: number; width: number }[] = [];
  const top = bossHud ? 230 : TOP;
  const ordered = [...requests].sort((a, b) => Number(b.boss) - Number(a.boss) || Number(b.selected) - Number(a.selected) || (b.desiredY ?? 0) - (a.desiredY ?? 0) || a.id - b.id);
  // `avoid` boxes (the hero) are centred; a label is LABEL_HEIGHT tall around its own centre.
  const overlaps = (x: number, y: number, width: number) => placed.some(other =>
    Math.abs(other.x - x) < (other.width + width) / 2 + GAP / 2 && Math.abs(other.y - y) < LABEL_HEIGHT)
    || avoid.some(box => Math.abs(box.x - x) < (box.width + width) / 2 && Math.abs(box.y - y) < (box.height + LABEL_HEIGHT) / 2);
  for (const request of ordered) {
    const x = Math.max(EDGE + request.width / 2, Math.min(WIDTH - EDGE - request.width / 2, request.desiredX));
    let y = Math.max(top, Math.min(BOTTOM, request.desiredY ?? BOTTOM));
    // Try upward first (labels belong above heads), then downward, a bounded number of steps.
    let chosen = y;
    for (let step = 0; step <= 16 && overlaps(x, chosen, request.width); step++) {
      const up = y - (step + 1) * LABEL_HEIGHT * .5, down = y + (step + 1) * LABEL_HEIGHT * .5;
      if (up >= top && !overlaps(x, up, request.width)) { chosen = up; break; }
      if (down <= BOTTOM && !overlaps(x, down, request.width)) { chosen = down; break; }
      chosen = up >= top ? up : down;
    }
    y = chosen;
    placed.push({ id: request.id, x, y, width: request.width });
  }
  return placed.map(({ id, x, y }) => ({ id, x, y }));
}
