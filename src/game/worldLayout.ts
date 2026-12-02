export const WORLD_WIDTH = 6400;
export const VIEW_WIDTH = 1280;
/** Ground-plane depth. Larger y is nearer the camera in the 3/4 overhead view. */
export const WORLD_DEPTH = 1400;
/** Screen pixels per ground unit of depth: the tilted plane foreshortens y. */
export const DEPTH_SCALE = 0.6;
export const VIEW_HEIGHT = 720;
/** Ground units of depth visible at once. */
export const VIEW_DEPTH = VIEW_HEIGHT / DEPTH_SCALE;

export const DISTRICTS = [
  { name: 'Phố cũ', start: 0, color: 0x667c9b },
  { name: 'Công viên', start: 1280, color: 0x4f887b },
  { name: 'Ga bỏ hoang', start: 2560, color: 0x8c7668 },
  { name: 'Bờ sông', start: 3840, color: 0x557e97 },
  { name: 'Khu nhà máy', start: 5120, color: 0x82778d },
] as const;

export function getDistrictAt(x: number): typeof DISTRICTS[number] {
  return DISTRICTS[Math.max(0, Math.min(DISTRICTS.length - 1, Math.floor(x / VIEW_WIDTH)))];
}

/** Continuous follow target; only the ends of the road constrain the camera. */
export const cameraTarget = (playerX: number): number => Math.max(0, Math.min(WORLD_WIDTH - VIEW_WIDTH, playerX - VIEW_WIDTH / 2));

/** Vertical camera follow in ground units, clamped so the plane fills the view. */
export const cameraTargetY = (playerY: number): number => Math.max(0, Math.min(WORLD_DEPTH - VIEW_DEPTH, playerY - VIEW_DEPTH / 2));

export const distance2D = (ax: number, ay: number, bx: number, by: number): number => Math.hypot(ax - bx, ay - by);

/** Shortest distance from a point to a segment, for locked charge lanes. */
export function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, lengthSq = dx * dx + dy * dy;
  const t = lengthSq ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
