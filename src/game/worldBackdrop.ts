import type Phaser from 'phaser';
import { DISTRICTS, GROUND_TOP, groundRow, rowDepth, VIEW_WIDTH, WORLD_DEPTH, WORLD_PIXEL_HEIGHT, WORLD_WIDTH } from './worldLayout';
import { localizeText, type Language } from '../i18n';

/**
 * The 3/4 overhead world: a ground plane baked once into bounded textures, a far wall seen face-on
 * at the top, and upright props that are y-sorted with the characters (see createWorldProps).
 */

/** Deterministic per-tile noise; the world looks the same on every machine and in co-op. */
const hash = (x: number, y: number): number => {
  const value = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return value - Math.floor(value);
};
const FAR_WALL = GROUND_TOP + 40;
const NEAR_VERGE = groundRow(WORLD_DEPTH - 60);
const MAIN_ROW = groundRow(700);
const TILE = 12;

interface Palette { base: number[]; far: number; farTrim: number; window: number }
const PALETTES: Palette[] = [
  // Old street: paving slabs, shuttered shop fronts.
  { base: [0x4b5560, 0x535e69, 0x46505a], far: 0x2b3440, farTrim: 0x6d7378, window: 0xe2b26a },
  // Park: grass, hedge wall.
  { base: [0x355f43, 0x3d6b4a, 0x30573d], far: 0x1f4433, farTrim: 0x3f6f4f, window: 0x9bd28a },
  // Abandoned station: worn concrete tiles, platform wall.
  { base: [0x5f5853, 0x67605a, 0x58514c], far: 0x3a3330, farTrim: 0x8a7f72, window: 0xb7c4c4 },
  // Riverside: timber boardwalk, the river beyond the railing.
  { base: [0x6b4f39, 0x765840, 0x624834], far: 0x244b5e, farTrim: 0x6f8f92, window: 0xa8d4dc },
  // Factory yard: concrete slabs, brick wall.
  { base: [0x4f4e57, 0x58565f, 0x48474f], far: 0x3e2f33, farTrim: 0x7a6a6a, window: 0xf0a65a },
  // Old cemetery: dark moss and earth, a crumbling wall lit by grave candles.
  { base: [0x2e3a32, 0x34413a, 0x2a332d], far: 0x26252e, farTrim: 0x5d5a78, window: 0xb9a0ff },
];
const districtIndexAt = (x: number): number => Math.max(0, Math.min(DISTRICTS.length - 1, Math.floor(x / VIEW_WIDTH)));

export function createWorldBackdrop(scene: Phaser.Scene, language: Language = 'vi', registerLabel?: (label: Phaser.GameObjects.Text, source: string) => void): Phaser.GameObjects.Container {
  const root = scene.add.container(0, 0);
  // Retain the source only for context restoration, never in the per-frame display list.
  const g = scene.add.graphics().removeFromDisplayList();
  const rect = (x: number, y: number, width: number, height: number, color: number, alpha = 1) => {
    g.fillStyle(color, alpha).fillRect(Math.round(x), Math.round(y), width, height);
  };
  const line = (x0: number, y0: number, x1: number, y1: number, color: number, width = 3, alpha = 1) => {
    g.lineStyle(width, color, alpha).lineBetween(x0, y0, x1, y1);
  };

  // 1. Ground tiles. Neighbouring districts dither into each other over 320px: no hard seams.
  for (let x = 0; x < WORLD_WIDTH; x += TILE) {
    const own = districtIndexAt(x);
    for (let y = FAR_WALL; y < WORLD_PIXEL_HEIGHT; y += TILE) {
      const n = hash(x, y);
      let index = own;
      const intoNext = x - (own + 1) * VIEW_WIDTH + 160, fromPrev = x - own * VIEW_WIDTH;
      if (own < DISTRICTS.length - 1 && intoNext > 0 && n < intoNext / 320) index = own + 1;
      else if (own > 0 && fromPrev < 160 && n < .5 - fromPrev / 320) index = own - 1;
      const palette = PALETTES[index];
      rect(x, y, TILE, TILE, palette.base[Math.floor(hash(y, x) * palette.base.length)]);
    }
  }

  // 2. District ground features, all following the long east-west route the old road used.
  // Old street: an asphalt carriageway, kerbs, lane dashes, drains and a zebra crossing.
  rect(0, MAIN_ROW - 150, VIEW_WIDTH + 120, 300, 0x2c343c);
  for (let x = 0; x < VIEW_WIDTH + 120; x += 8) for (let y = MAIN_ROW - 150; y < MAIN_ROW + 150; y += 8) if (hash(x, y) > .82) rect(x, y, 4, 4, 0x363f48);
  rect(0, MAIN_ROW - 156, VIEW_WIDTH + 120, 6, 0x8a9196);
  rect(0, MAIN_ROW + 150, VIEW_WIDTH + 120, 6, 0x8a9196);
  for (let x = 20; x < VIEW_WIDTH + 100; x += 90) rect(x, MAIN_ROW - 3, 46, 6, 0xd9cf9e, .75);
  for (let i = 0; i < 7; i++) rect(860, MAIN_ROW - 140 + i * 42, 90, 22, 0xd8d4c4, .55);
  for (const [x, y] of [[300, MAIN_ROW - 120], [700, MAIN_ROW + 110], [1180, MAIN_ROW - 100]]) {
    rect(x, y, 34, 22, 0x1b2228); for (let i = 0; i < 4; i++) rect(x + 4 + i * 8, y + 4, 3, 14, 0x48525a);
  }
  for (let x = 0; x < VIEW_WIDTH; x += 48) {
    rect(x, MAIN_ROW - 240, 2, 84, 0x3f4851, .6);
    rect(x, MAIN_ROW + 156, 2, 120, 0x3f4851, .6);
  }

  // Park: a winding dirt path, a pond, flower beds and tufts of grass.
  for (let x = 1240; x < 2600; x += 6) {
    const centre = MAIN_ROW + Math.sin(x / 210) * 46;
    rect(x, centre - 38, 6, 76, 0x7a6448);
    if (hash(x, 1) > .5) rect(x, centre - 38 + hash(x, 2) * 70, 4, 4, 0x8e7756);
  }
  for (let y = -60; y <= 60; y += 6) {
    const half = Math.sqrt(Math.max(0, 1 - (y / 62) ** 2)) * 150;
    rect(1640 - half, groundRow(1100) + y * .6, half * 2, 4, y < -40 ? 0x3f7a8c : 0x2f6476);
  }
  for (let i = 0; i < 26; i++) rect(1560 + hash(i, 9) * 160, groundRow(1100) - 30 + hash(9, i) * 60, 10, 2, 0x8cc3cc, .45);
  for (let i = 0; i < 160; i++) {
    const x = 1300 + hash(i, 3) * 1240, y = FAR_WALL + 20 + hash(3, i) * (NEAR_VERGE - FAR_WALL);
    rect(x, y, 3, 6, 0x4f8257); rect(x + 4, y + 2, 3, 5, 0x4f8257);
    if (i % 5 === 0) rect(x + 1, y - 3, 4, 4, [0xe6c35c, 0xe58a9b, 0xc9b6f2][i % 3]);
  }

  // Abandoned station: tile grid, yellow platform edges and two rail tracks.
  for (let x = 2560; x < 3840; x += 48) rect(x, FAR_WALL, 2, NEAR_VERGE - FAR_WALL, 0x4d4642, .7);
  for (let y = FAR_WALL; y < NEAR_VERGE; y += 36) rect(2560, y, 1280, 2, 0x4d4642, .7);
  for (const track of [groundRow(330), groundRow(1080)]) {
    rect(2500, track - 26, 1400, 52, 0x3c3530);
    for (let x = 2500; x < 3900; x += 22) rect(x, track - 24, 10, 48, 0x5a4434);
    rect(2500, track - 14, 1400, 5, 0x9aa0a2); rect(2500, track + 9, 1400, 5, 0x9aa0a2);
    rect(2500, track - 36, 1400, 6, 0xd3b14b, .8); rect(2500, track + 30, 1400, 6, 0xd3b14b, .8);
  }

  // Riverside: boardwalk planks with joints and nail heads.
  for (let y = FAR_WALL; y < NEAR_VERGE; y += 18) {
    rect(3840, y, 1280, 2, 0x4b3727);
    for (let x = 3840 + (y / 18 % 2) * 60; x < 5120; x += 120) { rect(x, y, 2, 18, 0x4b3727); rect(x + 6, y + 8, 2, 2, 0x9a8a72); }
  }

  // Factory yard: slab joints, cracks, oil stains and hazard-striped loading lanes.
  for (let x = 5120; x < 6400; x += 160) rect(x, FAR_WALL, 3, NEAR_VERGE - FAR_WALL, 0x3c3b43);
  for (let y = FAR_WALL; y < NEAR_VERGE; y += 96) rect(5120, y, 1280, 3, 0x3c3b43);
  for (let i = 0; i < 14; i++) {
    const x = 5180 + hash(i, 5) * 1160, y = FAR_WALL + 40 + hash(5, i) * (NEAR_VERGE - FAR_WALL - 80);
    for (let j = 0; j < 6; j++) line(x + j * 9, y + Math.sin(i + j) * 6, x + (j + 1) * 9, y + Math.sin(i + j + 1) * 6, 0x2f2e35, 2);
  }
  for (const [x, y] of [[5400, 300], [5980, 800], [6250, 420]]) g.fillStyle(0x24252a, .7).fillEllipse(x, y, 80, 32);
  for (const lane of [MAIN_ROW - 120, MAIN_ROW + 120]) for (let x = 5120; x < 6400; x += 40) {
    rect(x, lane, 20, 10, 0xd8b04a, .85); rect(x + 20, lane, 20, 10, 0x2a2a2a, .85);
  }

  // Old cemetery: a flagstone path, grave plots in rows and a ritual circle where the Lich waits.
  for (let x = 6400; x < WORLD_WIDTH; x += 30) {
    rect(x, MAIN_ROW - 40, 26, 34, hash(x, 4) > .5 ? 0x5a5866 : 0x4e4c5a);
    rect(x + 4, MAIN_ROW + 2, 22, 30, hash(4, x) > .5 ? 0x5a5866 : 0x4e4c5a);
  }
  for (const row of [groundRow(300), groundRow(1080)]) for (let x = 6620; x < 7600; x += 110) {
    rect(x, row, 46, 70, 0x3b2e26); rect(x + 4, row + 4, 38, 62, 0x46372d);
  }
  const ritual = { x: 7200, row: groundRow(700) };
  for (let a = 0; a < 64; a++) {
    const angle = a / 64 * Math.PI * 2;
    rect(ritual.x + Math.cos(angle) * 170, ritual.row + Math.sin(angle) * 102, 5, 5, 0x8f7ad8, .55);
    if (a % 8 === 0) rect(ritual.x + Math.cos(angle) * 120, ritual.row + Math.sin(angle) * 72, 8, 8, 0xb9a0ff, .45);
  }

  // 3. Far wall, seen face-on: it closes the top of the 3/4 view the way the sky used to.
  for (let x = 0; x < WORLD_WIDTH; x += 16) {
    const palette = PALETTES[districtIndexAt(x)];
    rect(x, 0, 16, FAR_WALL, palette.far);
    if (hash(x, 7) > .7) rect(x, 4 + hash(7, x) * 20, 16, 4, palette.farTrim, .35);
  }
  for (let x = 0; x < WORLD_WIDTH; x += 64) {
    const palette = PALETTES[districtIndexAt(x)], index = districtIndexAt(x);
    if (index === 1) {
      // Hedge: rounded leafy lumps instead of windows.
      for (let dx = 0; dx < 64; dx += 8) rect(x + dx, 16 + hash(x + dx, 1) * 10, 8, FAR_WALL - 20, 0x2a573d);
    } else if (index === 3) {
      // River surface with drifting highlights.
      for (let i = 0; i < 3; i++) rect(x + hash(x, i) * 48, 18 + i * 22, 12 + hash(i, x) * 18, 2, 0x8fb8c0, .5);
    } else {
      rect(x + 10, 26, 18, 26, 0x141c24); rect(x + 36, 26, 18, 26, 0x141c24);
      if (hash(x, 11) > .62) rect(x + 12, 28, 14, 22, palette.window, .55);
      if (hash(11, x) > .78) rect(x + 38, 28, 14, 22, palette.window, .45);
    }
  }
  rect(0, FAR_WALL - 10, WORLD_WIDTH, 6, 0x7f8a8c, .75);
  rect(0, FAR_WALL - 4, WORLD_WIDTH, 4, 0x16212a, .6);
  // Iron cemetery railing on top of the wall.
  for (let x = 6400; x < WORLD_WIDTH; x += 18) { rect(x, FAR_WALL - 46, 3, 40, 0x1a1a22); rect(x, FAR_WALL - 50, 3, 4, 0x6c6880); }
  // Railing posts along the river so the water reads as a boundary, not as walkable ground.
  for (let x = 3840; x < 5120; x += 32) rect(x, FAR_WALL - 30, 4, 24, 0x6f8f92);
  rect(3840, FAR_WALL - 30, 1280, 4, 0x9ab3b3);

  // 4. Near verge: a darker kerb strip that frames the bottom of the walkable plane.
  for (let x = 0; x < WORLD_WIDTH; x += TILE) for (let y = NEAR_VERGE; y < WORLD_PIXEL_HEIGHT; y += TILE) {
    rect(x, y, TILE, TILE, hash(x, y) > .5 ? 0x223326 : 0x1d2c22);
  }
  rect(0, NEAR_VERGE - 6, WORLD_WIDTH, 6, 0x6b7478, .7);

  // District name plates painted on the far wall, kept live so the language toggle can relabel them.
  for (const district of DISTRICTS.slice(1)) {
    rect(district.start + 21, 58, 160, 26, 0x162d38);
    rect(district.start + 21, 58, 160, 2, 0x6d8b8a);
  }
  const labels: Phaser.GameObjects.Text[] = [];
  for (const district of DISTRICTS.slice(1)) {
    const label = scene.add.text(district.start + 101, 71, localizeText(district.name, language).toUpperCase(), {
      fontFamily: '"Be Vietnam Pro", Arial, sans-serif', fontSize: '12px', fontStyle: 'bold', color: '#b9cdc6',
    }).setOrigin(.5);
    labels.push(label);
    registerLabel?.(label, district.name);
  }

  const chunks: Phaser.GameObjects.RenderTexture[] = [];
  for (let x = 0; x < WORLD_WIDTH; x += VIEW_WIDTH) {
    const chunk = scene.add.renderTexture(x, 0, Math.min(VIEW_WIDTH, WORLD_WIDTH - x), WORLD_PIXEL_HEIGHT).setOrigin(0);
    root.add(chunk);
    chunks.push(chunk);
  }
  for (const label of labels) root.add(label);
  const redraw = () => {
    for (const chunk of chunks) chunk.clear().draw(g, -chunk.x, 0).render();
  };
  redraw();

  // The world scrolls via its parent Container, so use transformed bounds rather than camera culling.
  const bounds = chunks.map(chunk => chunk.getBounds());
  const cull = () => {
    const camera = scene.cameras.main;
    const left = camera.scrollX - 32, right = camera.scrollX + camera.width / camera.zoom + 32;
    const top = camera.scrollY - 32, bottom = camera.scrollY + camera.height / camera.zoom + 32;
    for (let index = 0; index < chunks.length; index++) {
      const box = chunks[index].getBounds(bounds[index]);
      chunks[index].setVisible(box.x + box.width >= left && box.x <= right && box.y + box.height >= top && box.y <= bottom);
    }
  };
  scene.events.on('prerender', cull);
  // DynamicTexture restores its GPU resources, but its pixels must be redrawn by the owner.
  const renderer = scene.game.renderer;
  renderer.on('restorewebgl', redraw);
  root.once('destroy', () => {
    scene.events.off('prerender', cull);
    renderer.off('restorewebgl', redraw);
    g.destroy();
  });
  return root;
}

export type PropKind = 'tree' | 'lamp' | 'bench' | 'car' | 'crate' | 'bush' | 'barrier' | 'tank' | 'pillar' | 'hydrant' | 'rock' | 'bin' | 'grave' | 'deadtree' | 'candle';
export interface PropPlacement { kind: PropKind; x: number; y: number; flip?: boolean }
interface PropArt { width: number; height: number; foot: number; draw: (rect: (x: number, y: number, w: number, h: number, c: number, a?: number) => void, w: number, h: number) => void }

/** Drawn once into textures; feet sit `foot` pixels above the texture bottom so the soft shadow fits. */
const PROP_ART: Record<PropKind, PropArt> = {
  tree: { width: 132, height: 214, foot: 12, draw: (rect, w, h) => {
    const cx = w / 2, base = h - 12;
    rect(cx - 8, base - 96, 16, 96, 0x2a2420); rect(cx - 2, base - 80, 5, 80, 0x4a3c30);
    for (let dy = -200; dy < -70; dy += 6) for (let dx = -62; dx < 62; dx += 6) {
      const edge = Math.min(((dx + 22) / 42) ** 2 + ((dy + 118) / 40) ** 2, ((dx - 22) / 40) ** 2 + ((dy + 112) / 38) ** 2, (dx / 36) ** 2 + ((dy + 160) / 36) ** 2);
      const noise = hash(dx, dy);
      if (edge > 1 || edge > .86 && noise > .55) continue;
      const lit = dy < -150 && dx < 14;
      const colors = lit ? [0x2f6a4c, 0x3c7a58, 0x4d8a62] : [0x1c4a3c, 0x245640, 0x2f6249];
      rect(cx + dx, base + dy, 6, 6, colors[Math.floor(noise * 2.99)]);
    }
  } },
  lamp: { width: 64, height: 190, foot: 10, draw: (rect, w, h) => {
    const base = h - 10;
    rect(18, base - 172, 8, 172, 0x1a2a36); rect(18, base - 176, 36, 6, 0x22384a);
    rect(40, base - 170, 18, 6, 0xf0be76); rect(34, base - 164, 28, 10, 0xf0be76, .18);
    rect(12, base - 8, 20, 8, 0x223342);
  } },
  bench: { width: 112, height: 56, foot: 8, draw: (rect, _w, h) => {
    const base = h - 8;
    rect(6, base - 40, 100, 7, 0x8a6e58); rect(6, base - 30, 100, 6, 0x6a5848);
    rect(2, base - 20, 108, 8, 0x485457); rect(12, base - 14, 7, 14, 0x1d2c34); rect(92, base - 14, 7, 14, 0x1d2c34);
  } },
  car: { width: 164, height: 96, foot: 10, draw: (rect, _w, h) => {
    const base = h - 10;
    rect(8, base - 46, 148, 34, 0x6c3d36); rect(8, base - 46, 148, 5, 0x8a5048);
    rect(36, base - 74, 90, 30, 0x5a332e); rect(44, base - 70, 34, 22, 0x2b3e48); rect(84, base - 70, 34, 22, 0x2b3e48);
    rect(48, base - 66, 10, 14, 0x6f8a94, .6);
    rect(22, base - 18, 28, 18, 0x15191c); rect(114, base - 18, 28, 18, 0x15191c);
    rect(150, base - 40, 6, 8, 0xd8b06a); rect(8, base - 40, 6, 8, 0x8a2f2a);
    for (let i = 0; i < 6; i++) rect(20 + hash(i, 1) * 120, base - 44 + hash(1, i) * 26, 6, 4, 0x8a5a3a);
  } },
  crate: { width: 56, height: 62, foot: 8, draw: (rect, _w, h) => {
    const base = h - 8;
    rect(4, base - 48, 48, 48, 0x8a6440); rect(4, base - 48, 48, 6, 0xa8804f);
    rect(4, base - 26, 48, 4, 0x5a4028); rect(26, base - 48, 4, 48, 0x5a4028);
  } },
  bush: { width: 80, height: 54, foot: 8, draw: (rect, w, h) => {
    const base = h - 8;
    for (let dy = -42; dy < 0; dy += 6) for (let dx = -36; dx < 36; dx += 6) {
      if ((dx / 36) ** 2 + ((dy + 20) / 22) ** 2 > 1) continue;
      rect(w / 2 + dx, base + dy, 6, 6, dy < -26 ? 0x4b8a56 : hash(dx, dy) > .5 ? 0x2f6a42 : 0x386f45);
    }
  } },
  barrier: { width: 100, height: 48, foot: 8, draw: (rect, _w, h) => {
    const base = h - 8;
    rect(8, base - 30, 84, 14, 0xe8e2d0);
    for (let x = 8; x < 92; x += 21) rect(x, base - 30, 10, 14, 0xc4463a);
    rect(14, base - 16, 6, 16, 0x3a3a3a); rect(80, base - 16, 6, 16, 0x3a3a3a);
  } },
  tank: { width: 120, height: 220, foot: 10, draw: (rect, _w, h) => {
    const base = h - 10;
    rect(14, base - 200, 92, 200, 0x46545e); rect(20, base - 206, 80, 10, 0x7c8a88);
    rect(28, base - 196, 12, 190, 0x5e6c74);
    for (let y = base - 170; y < base; y += 52) rect(10, y, 100, 8, 0x2e3e48);
    rect(70, base - 120, 22, 14, 0xd8b04a);
  } },
  pillar: { width: 40, height: 186, foot: 8, draw: (rect, _w, h) => {
    const base = h - 8;
    rect(8, base - 170, 24, 170, 0x5c5450); rect(10, base - 170, 6, 170, 0x7e746c);
    rect(4, base - 178, 32, 10, 0x8a7f72); rect(4, base - 8, 32, 8, 0x3c3530);
  } },
  hydrant: { width: 28, height: 42, foot: 6, draw: (rect, _w, h) => {
    const base = h - 6;
    rect(8, base - 28, 12, 28, 0xb8423a); rect(6, base - 32, 16, 6, 0xd45a4c); rect(2, base - 20, 24, 5, 0x9a342e);
  } },
  rock: { width: 56, height: 36, foot: 6, draw: (rect, _w, h) => {
    const base = h - 6;
    rect(8, base - 20, 40, 20, 0x5d6266); rect(14, base - 26, 26, 8, 0x737a7e); rect(10, base - 6, 36, 6, 0x464b4f);
  } },
  grave: { width: 48, height: 70, foot: 6, draw: (rect, _w, h) => {
    const base = h - 6;
    rect(8, base - 52, 32, 52, 0x6a6878); rect(12, base - 58, 24, 8, 0x6a6878); rect(10, base - 52, 6, 52, 0x807e90);
    rect(20, base - 44, 8, 22, 0x3e3c4a); rect(15, base - 37, 18, 6, 0x3e3c4a); rect(6, base - 6, 36, 6, 0x4a4856);
  } },
  deadtree: { width: 110, height: 180, foot: 10, draw: (rect, _w, h) => {
    const base = h - 10;
    rect(50, base - 130, 12, 130, 0x2b2420); rect(52, base - 120, 4, 110, 0x3e342c);
    for (const [x, y, w] of [[26, -118, 26], [62, -104, 30], [34, -150, 20], [60, -146, 24], [18, -132, 10], [88, -120, 8]] as const) rect(x, base + y, w, 6, 0x2b2420);
  } },
  candle: { width: 20, height: 34, foot: 4, draw: (rect, _w, h) => {
    const base = h - 4;
    rect(7, base - 16, 6, 16, 0xd8d0c0); rect(8, base - 24, 4, 7, 0xffd27a); rect(4, base - 28, 12, 14, 0xffd27a, .18);
  } },
  bin: { width: 40, height: 56, foot: 6, draw: (rect, _w, h) => {
    const base = h - 6;
    rect(6, base - 42, 28, 42, 0x2f5a46); rect(4, base - 46, 32, 6, 0x3f7058); rect(16, base - 34, 8, 3, 0x1b3428);
  } },
};

/** Fixed layout: mostly along the far wall and near verge, with a few low props in the open. */
export const PROP_LAYOUT: readonly PropPlacement[] = (() => {
  const props: PropPlacement[] = [];
  const add = (kind: PropKind, x: number, y: number, flip = false) => props.push({ kind, x, y, flip });
  // Old street.
  for (const x of [120, 470, 820, 1170]) { add('lamp', x, 120); add('lamp', x + 170, 1290, true); }
  add('car', 330, 860); add('car', 980, 380, true); add('barrier', 620, 1210); add('hydrant', 260, 150); add('bin', 700, 140); add('bin', 1000, 1300);
  // Park.
  for (const [x, y] of [[1330, 110], [1480, 1320], [1720, 130], [1900, 1300], [2140, 120], [2400, 1330], [2480, 150], [1600, 330], [2280, 360]]) add('tree', x, y, x % 3 === 0);
  for (const x of [1400, 1820, 2250]) add('bush', x, 1250);
  add('bench', 1780, 170); add('bench', 2200, 1240); add('rock', 1960, 1080); add('lamp', 1500, 1180); add('lamp', 2380, 160, true);
  // Abandoned station.
  for (const x of [2660, 2980, 3300, 3620]) { add('pillar', x, 120); add('pillar', x + 120, 1300); }
  add('bench', 2860, 160); add('bench', 3460, 160); add('crate', 3140, 980); add('crate', 3180, 1000); add('bin', 3720, 1260);
  // Riverside.
  for (const x of [3920, 4260, 4600, 4940]) add('lamp', x, 130, x % 2 === 0);
  add('bench', 4120, 160); add('bench', 4800, 160); add('bush', 4400, 1290); add('bush', 5060, 1300); add('crate', 4500, 360); add('rock', 4700, 1120);
  // Factory yard.
  add('tank', 5560, 130); add('tank', 5700, 140); add('tank', 6260, 1310);
  for (const [x, y] of [[5300, 1000], [5340, 1030], [6050, 300], [6080, 330], [5880, 1200]]) add('crate', x, y);
  add('barrier', 5460, 460); add('barrier', 6140, 1000); add('lamp', 5260, 130); add('lamp', 6100, 1290);
  // Old cemetery: grave rows on the plots, dead trees along the wall, candles round the ritual circle.
  for (const y of [300, 1080]) for (let x = 6643; x < 7600; x += 110) add('grave', x, y + 110);
  for (const [x, y] of [[6480, 120], [6900, 140], [7400, 110], [7620, 1320], [6700, 1320]]) add('deadtree', x, y, x % 2 === 0);
  for (let i = 0; i < 6; i++) add('candle', Math.round(7200 + Math.cos(i / 6 * Math.PI * 2) * 200), Math.round(700 + Math.sin(i / 6 * Math.PI * 2) * 200));
  return props;
})();

export interface WorldProp { image: Phaser.GameObjects.Image; placement: PropPlacement; row: number; width: number; height: number }

/** Upright scenery images, positioned at their ground row and y-sorted together with characters. */
export function createWorldProps(scene: Phaser.Scene, layout: readonly PropPlacement[] = PROP_LAYOUT): WorldProp[] {
  for (const [kind, art] of Object.entries(PROP_ART) as [PropKind, PropArt][]) {
    const key = `prop-${kind}`;
    if (scene.textures.exists(key)) continue;
    const g = scene.add.graphics().removeFromDisplayList();
    // Soft contact shadow under the feet first, so the prop reads as standing on the plane.
    g.fillStyle(0x07131a, .38).fillEllipse(art.width / 2, art.height - art.foot, art.width * .72, art.foot * 1.6);
    art.draw((x, y, w, h, c, a = 1) => { g.fillStyle(c, a).fillRect(Math.round(x), Math.round(y), w, h); }, art.width, art.height);
    g.generateTexture(key, art.width, art.height);
    g.destroy();
  }
  return layout.map(placement => {
    const art = PROP_ART[placement.kind], row = groundRow(placement.y);
    const image = scene.add.image(placement.x, row, `prop-${placement.kind}`)
      .setOrigin(.5, (art.height - art.foot) / art.height).setFlipX(Boolean(placement.flip)).setDepth(rowDepth(row));
    return { image, placement, row, width: art.width, height: art.height };
  });
}

/** A prop standing in front of the hero turns see-through, so it never hides who you are steering. */
export function propOccludes(prop: Pick<WorldProp, 'row' | 'width' | 'height' | 'placement'>, heroX: number, heroRow: number, heroHeight = 120): boolean {
  if (prop.row <= heroRow) return false;
  return Math.abs(prop.placement.x - heroX) < prop.width / 2 + 10 && heroRow - heroHeight < prop.row && heroRow > prop.row - prop.height;
}
