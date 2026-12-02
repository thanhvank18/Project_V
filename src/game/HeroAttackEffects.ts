import type Phaser from 'phaser';

export interface EffectPoint { x: number; y: number }
export interface HeroProjectileVisual {
  heroId: string;
  from: EffectPoint;
  point: EffectPoint;
  previous: EffectPoint;
  target: EffectPoint;
  progress: number;
  /** Scale of the readable letter, not the native actor's display scale. */
  scale: number;
  reducedMotion: boolean;
}
export interface HeroSkillVisual {
  heroId: string;
  /** World-space actor anchor (feet), using the authoritative simulation clock. */
  x: number; y: number; at: number;
  direction?: number;
  id?: number;
  height?: number;
  visualKind?: 'pierce' | 'shockwave' | 'guard' | 'sanctuary' | 'lance' | 'heal' | 'volley' | 'repel' | 'frost';
  targetX?: number;
  radius?: number;
  duration?: number;
  targets?: { enemyId?: number; x: number; y?: number }[];
}

/** A letter landing (impact) or a melee hero's closing cut (finisher), drawn at the contact point. */
export interface HeroStrikeVisual { heroId: string; x: number; y: number; at: number; direction: number; kind: 'impact' | 'finisher' }

type Graphics = Phaser.GameObjects.Graphics;
type Weapon = 'arrow' | 'volley' | 'axe' | 'sword' | 'spear' | 'holy-spear' | 'holy-light' | 'blade' | 'arcane';
const MAX_BURSTS = 12;
const MAX_STRIKES = 24;
const STRIKE_LIFETIME = { impact: 260, finisher: 520 } as const;
const SKILL_LIFETIME = 750;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const weaponByHero: Record<string, Weapon> = {
  archer: 'arrow', soldier: 'volley', 'armored-axeman': 'axe', knight: 'sword', 'knight-templar': 'holy-spear',
  lancer: 'spear', priest: 'holy-light', swordsman: 'blade', wizard: 'arcane',
};
const colors = { silver: 0xd7eff7, gold: 0xffd17e, blue: 0x8ed3ff, green: 0xa6efc5, purple: 0xbda0ff };

function stroke(g: Graphics, color: number, alpha: number, width: number, a: EffectPoint, b: EffectPoint): void {
  g.lineStyle(width, color, clamp(alpha, 0, 1)).lineBetween(a.x, a.y, b.x, b.y);
}
function diamond(g: Graphics, x: number, y: number, radius: number, color: number, alpha: number): void {
  g.fillStyle(color, clamp(alpha, 0, 1));
  g.fillTriangle(x - radius, y, x, y - radius, x + radius, y);
  g.fillTriangle(x - radius, y, x, y + radius, x + radius, y);
}
function cross(g: Graphics, x: number, y: number, radius: number, color: number, alpha: number): void {
  g.fillStyle(color, clamp(alpha, 0, 1)).fillRect(x - radius * .22, y - radius, radius * .44, radius * 2);
  g.fillRect(x - radius, y - radius * .22, radius * 2, radius * .44);
}
function crescent(g: Graphics, x: number, y: number, radius: number, direction: number, color: number, alpha: number): void {
  // Angular ribbons fit the native pixel art and leave the glyph's central 24px clear.
  g.fillStyle(color, clamp(alpha, 0, 1));
  g.fillTriangle(x - direction * radius * .6, y - radius, x + direction * radius * .65, y, x - direction * radius * .2, y - radius * .3);
  g.fillTriangle(x + direction * radius * .65, y, x - direction * radius * .6, y + radius, x - direction * radius * .2, y + radius * .3);
}
function arrow(g: Graphics, point: EffectPoint, dx: number, dy: number, size: number, color: number, alpha: number): void {
  const at = (along: number, perpendicular = 0): EffectPoint => ({ x: point.x + dx * along - dy * perpendicular, y: point.y + dy * along + dx * perpendicular });
  stroke(g, color, alpha, 2, at(-34 * size), at(-14 * size));
  stroke(g, color, alpha, 2, at(14 * size), at(25 * size));
  const tip = at(29 * size), a = at(20 * size, 4 * size), b = at(20 * size, -4 * size);
  g.fillStyle(color, alpha).fillTriangle(tip.x, tip.y, a.x, a.y, b.x, b.y);
  stroke(g, color, alpha * .8, 2, at(-34 * size, -5 * size), at(-26 * size));
  stroke(g, color, alpha * .8, 2, at(-34 * size, 5 * size), at(-26 * size));
}

/** A curved crescent of cutting energy: the thrown "sword wave" of a melee letter, bulging toward its flight direction. */
function swordWave(g: Graphics, point: EffectPoint, dx: number, dy: number, size: number, color: number, core: number, alpha: number, width = 1): void {
  const nx = -dy, ny = dx;
  const at = (along: number, side: number): EffectPoint => ({ x: point.x + dx * along + nx * side, y: point.y + dy * along + ny * side });
  const radius = 34 * size * width, thick = 13 * size, segments = 10, spread = 1.25;
  // Outer glow, bright blade, then a white cutting edge; each is an arc thickest at its centre.
  for (const [grow, tint, a, thickness] of [[1.18, color, alpha * .3, 1.5], [1, color, alpha * .85, 1], [.97, core, alpha, .38]] as const) {
    g.fillStyle(tint, clamp(a, 0, 1));
    for (let index = 0; index < segments; index++) {
      const quad = [index, index + 1].flatMap(step => {
        const angle = -spread + 2 * spread * step / segments;
        const taper = Math.cos(angle / spread * Math.PI / 2);
        const outer = radius * grow, inner = outer - thick * thickness * taper - 1;
        const back = radius * .55;
        return [at(Math.cos(angle) * outer - back, Math.sin(angle) * outer), at(Math.cos(angle) * inner - back, Math.sin(angle) * inner)];
      });
      g.fillTriangle(quad[0].x, quad[0].y, quad[1].x, quad[1].y, quad[2].x, quad[2].y);
      g.fillTriangle(quad[1].x, quad[1].y, quad[3].x, quad[3].y, quad[2].x, quad[2].y);
    }
  }
}
function glow(g: Graphics, x: number, y: number, radius: number, color: number, alpha: number): void {
  for (let ring = 3; ring >= 1; ring--) g.fillStyle(color, clamp(alpha * (.18 + (3 - ring) * .22), 0, 1)).fillCircle(x, y, radius * ring / 3);
}
/** A fading streak behind a projectile, sampled along its real flight direction. */
function trail(g: Graphics, point: EffectPoint, dx: number, dy: number, length: number, color: number, alpha: number, width: number): void {
  const steps = 5;
  // Kept short so the streak stays local to the glyph instead of drawing a beam across the path.
  length = Math.min(length, 60);
  for (let step = 0; step < steps; step++) {
    const a = step / steps, b = (step + 1) / steps;
    stroke(g, color, alpha * (1 - a) ** 1.4, Math.max(1, width * (1 - a * .7)),
      { x: point.x - dx * length * a, y: point.y - dy * length * a }, { x: point.x - dx * length * b, y: point.y - dy * length * b });
  }
}

/** Stateless projectile ornaments and a bounded activation queue; no scene timers or independent tweens. */
export class HeroAttackEffects {
  private bursts: HeroSkillVisual[] = [];
  private strikes: HeroStrikeVisual[] = [];

  get activeSkillCount(): number { return this.bursts.length; }
  get activeStrikeCount(): number { return this.strikes.length; }

  reset(): void { this.bursts = []; this.strikes = []; }

  emitStrike(strike: HeroStrikeVisual): void {
    if (![strike.x, strike.y, strike.at].every(Number.isFinite)) return;
    this.strikes.push({ ...strike, direction: strike.direction < 0 ? -1 : 1 });
    if (this.strikes.length > MAX_STRIKES) this.strikes.splice(0, this.strikes.length - MAX_STRIKES);
  }

  emitSkill(skill: HeroSkillVisual): void {
    if (![skill.x, skill.y, skill.at].every(Number.isFinite)) return;
    if (skill.id !== undefined && this.bursts.some(burst => burst.id === skill.id)) return;
    this.bursts.push({ ...skill, height: Number.isFinite(skill.height) ? skill.height : undefined,
      direction: Number.isFinite(skill.direction) ? skill.direction : undefined,
      targetX: Number.isFinite(skill.targetX) ? skill.targetX : undefined,
      targets: skill.targets?.filter(target => Number.isFinite(target.x) && (target.y === undefined || Number.isFinite(target.y))).slice(0, 6).map(target => ({ ...target })) });
    if (this.bursts.length > MAX_BURSTS) this.bursts.splice(0, this.bursts.length - MAX_BURSTS);
  }

  /** Caller clears its shared surface once per frame; this helper never clears another effect's commands. */
  drawProjectile(g: Graphics, shot: HeroProjectileVisual): void {
    if (shot.progress < 0 || shot.progress >= 1 || ![shot.progress, shot.point.x, shot.point.y, shot.from.x, shot.from.y,
      shot.previous.x, shot.previous.y, shot.target.x, shot.target.y, shot.scale].every(Number.isFinite)) return;
    const vx = shot.point.x - shot.previous.x, vy = shot.point.y - shot.previous.y;
    const fallbackX = shot.target.x - shot.from.x, fallbackY = shot.target.y - shot.from.y;
    const length = Math.hypot(vx, vy), fallbackLength = Math.hypot(fallbackX, fallbackY) || 1;
    const dx = length > .001 ? vx / length : fallbackX / fallbackLength;
    const dy = length > .001 ? vy / length : fallbackY / fallbackLength;
    const direction = dx < 0 ? -1 : 1;
    const size = clamp(shot.scale, .75, 2);
    const { x, y } = shot.point, weapon = weaponByHero[shot.heroId] ?? 'arcane';
    const alpha = shot.reducedMotion ? .48 : .78;
    // Reduced motion keeps one compact weapon mark; the letter's own flight/size remains authoritative.
    if (shot.reducedMotion) {
      if (weapon === 'arrow' || weapon === 'volley' || weapon === 'spear' || weapon === 'holy-spear') {
        stroke(g, weapon === 'holy-spear' ? colors.gold : colors.silver, alpha, 2,
          { x: x - dx * 24 * size, y: y - dy * 24 * size }, { x: x - dx * 14 * size, y: y - dy * 14 * size });
        if (weapon === 'volley') for (const side of [-1, 1]) stroke(g, colors.blue, alpha * .7, 1.5,
          { x: x - dx * 28 * size - dy * side * 6 * size, y: y - dy * 28 * size + dx * side * 6 * size },
          { x: x - dx * 18 * size - dy * side * 6 * size, y: y - dy * 18 * size + dx * side * 6 * size });
      } else diamond(g, x - direction * 18 * size, y + 12 * size, 3 * size, weapon === 'holy-light' ? colors.gold : colors.purple, alpha);
      return;
    }
    const travelled = Math.hypot(x - shot.from.x, y - shot.from.y);
    if (weapon === 'sword' || weapon === 'blade' || weapon === 'axe' || weapon === 'spear' || weapon === 'holy-spear') {
      // Melee letters fly as sword waves ("kiếm khí") wrapped around the glyph.
      const palette = { sword: [colors.silver, 0xffffff], blade: [colors.blue, 0xe8f8ff], axe: [colors.gold, 0xfff1c9],
        spear: [colors.silver, 0xffffff], 'holy-spear': [colors.gold, 0xfffbe6] }[weapon];
      const width = weapon === 'axe' ? 1.25 : weapon === 'spear' || weapon === 'holy-spear' ? .7 : 1;
      const pulse = 1 + Math.sin(shot.progress * Math.PI) * .18;
      trail(g, { x: x - dx * 10 * size, y: y - dy * 10 * size }, dx, dy, Math.min(travelled, 70 * size), palette[0], .55, 5 * size);
      for (const [back, fade] of [[26, .22], [13, .42]] as const)
        swordWave(g, { x: x - dx * back * size, y: y - dy * back * size }, dx, dy, size * pulse * .9, palette[0], palette[1], fade, width);
      swordWave(g, { x: x + dx * 6 * size, y: y + dy * 6 * size }, dx, dy, size * pulse, palette[0], palette[1], .85, width);
      if (weapon === 'holy-spear') cross(g, x - dx * 30 * size, y - 16 * size, 4 * size, colors.gold, .6);
      if (weapon === 'axe') for (let spark = 0; spark < 3; spark++) diamond(g, x - dx * (24 + spark * 13) * size + (spark - 1) * 7 * size,
        y - dy * (24 + spark * 13) * size + Math.sin(shot.progress * 20 + spark) * 6 * size, 2.2 * size, colors.gold, .7 - spark * .18);
    } else if (weapon === 'arrow' || weapon === 'volley') {
      const color = weapon === 'volley' ? colors.blue : colors.gold;
      trail(g, { x, y }, dx, dy, Math.min(travelled, 90 * size), color, .8, 5 * size);
      trail(g, { x, y }, dx, dy, Math.min(travelled, 60 * size), 0xffffff, .55, 1.5 * size);
      glow(g, x + dx * 26 * size, y + dy * 26 * size, 14 * size, color, .65);
      arrow(g, shot.point, dx, dy, size, color, .9);
      if (weapon === 'volley') for (const side of [-1, 1]) {
        const offset = { x: x - dx * 12 * size - dy * side * 17 * size, y: y - dy * 12 * size + dx * side * 17 * size };
        trail(g, offset, dx, dy, Math.min(travelled, 55 * size), colors.blue, .4, 2 * size);
        arrow(g, offset, dx, dy, size * .5, colors.blue, .7);
      }
    } else if (weapon === 'holy-light') {
      // A ray of light that lingers behind the glyph, with a small cross and healing motes.
      trail(g, { x, y }, dx, dy, Math.min(travelled, 120 * size), colors.gold, .7, 10 * size);
      trail(g, { x, y }, dx, dy, Math.min(travelled, 90 * size), 0xfffbe6, .7, 2.5 * size);
      glow(g, x, y, 26 * size, colors.gold, .55);
      cross(g, x - dx * 26 * size, y - dy * 26 * size - 4 * size, 6 * size, colors.gold, .8);
      for (let mote = 0; mote < 3; mote++) diamond(g, x - dx * (24 + mote * 14) * size, y - dy * (24 + mote * 14) * size - Math.sin(shot.progress * 12 + mote * 2) * 10 * size,
        2.5 * size, colors.green, .7 - mote * .18);
    } else {
      // Arcane bolt: a glowing orb with two orbiting runes and a sparkling tail.
      const phase = shot.progress * Math.PI * 6;
      trail(g, { x, y }, dx, dy, Math.min(travelled, 80 * size), colors.purple, .5, 6 * size);
      glow(g, x, y, 28 * size, colors.purple, .6);
      glow(g, x, y, 12 * size, colors.blue, .55);
      for (const side of [-1, 1]) diamond(g, x + Math.cos(phase) * 21 * size * side, y + Math.sin(phase) * 13 * size * side,
        3.5 * size, side < 0 ? colors.blue : colors.purple, .85);
      for (let spark = 0; spark < 4; spark++) {
        const back = (20 + spark * 12) * size;
        g.fillStyle(spark % 2 ? colors.blue : 0xf2e8ff, .7 - spark * .15).fillRect(x - dx * back + Math.sin(phase + spark) * 6, y - dy * back + Math.cos(phase * 1.3 + spark) * 6, 3, 3);
      }
    }
  }

  drawSkills(g: Graphics, clock: number, reducedMotion: boolean): void {
    this.strikes = this.strikes.filter(strike => {
      const age = clock - strike.at, lifetime = STRIKE_LIFETIME[strike.kind];
      if (age < 0 || age >= lifetime) return false;
      if (strike.kind === 'finisher') this.drawFinisher(g, strike, age / lifetime, reducedMotion);
      else this.drawImpact(g, strike, age / lifetime, reducedMotion);
      return true;
    });
    this.bursts = this.bursts.filter(skill => {
      const age = clock - skill.at;
      if (age < 0 || age >= SKILL_LIFETIME) return false;
      this.drawSkill(g, skill, age / SKILL_LIFETIME, reducedMotion);
      return true;
    });
  }

  private drawSkill(g: Graphics, skill: HeroSkillVisual, progress: number, reduced: boolean): void {
    const size = clamp((skill.height ?? 136) / 136, .65, 1.6);
    const direction = skill.direction === undefined ? (skill.targetX ?? skill.x + 1) >= skill.x ? 1 : -1 : skill.direction < 0 ? -1 : 1;
    const areaAtTarget = skill.heroId === 'wizard' || skill.heroId === 'armored-axeman';
    const x = areaAtTarget ? skill.targetX ?? skill.x : skill.x;
    const ground = skill.y, y = ground - clamp(skill.height ?? 136, 90, 220) * .5;
    const radius = Number.isFinite(skill.radius) ? clamp(skill.radius!, 0, 380) : 0;
    const fade = (1 - progress) ** 1.3;
    const motion = reduced ? 0 : Math.sin(Math.min(1, progress * 1.4) * Math.PI / 2);
    const spread = (26 + motion * 36) * size;
    const color = skill.heroId === 'wizard' ? colors.blue : skill.heroId === 'priest' ? colors.green
      : skill.heroId === 'soldier' ? colors.blue : colors.gold;
    const alpha = fade * (reduced ? .5 : .75);
    if ((areaAtTarget || skill.heroId === 'swordsman' || skill.heroId === 'knight-templar') && radius > 0) g.lineStyle(1.5, color, alpha * .7).strokeEllipse(x, ground + 4, radius * 2, 28, 32);
    // The reduced version keeps the same emblem fixed in space and only fades its alpha.
    if (reduced) {
      g.lineStyle(2, color, alpha).strokeEllipse(x, ground - 4, 90 * size, 22 * size, 24);
      if (skill.heroId === 'priest' || skill.heroId === 'knight-templar') cross(g, x, y, 13 * size, color, alpha);
      else if (skill.heroId === 'wizard') for (let ray = 0; ray < 3; ray++) {
        const angle = ray * Math.PI / 3;
        stroke(g, color, alpha, 2, { x: x - Math.cos(angle) * 15 * size, y: y - Math.sin(angle) * 15 * size }, { x: x + Math.cos(angle) * 15 * size, y: y + Math.sin(angle) * 15 * size });
      } else if (skill.heroId === 'knight') this.shield(g, x, y, 20 * size, direction, color, alpha);
      else if (skill.heroId === 'archer' || skill.heroId === 'soldier') arrow(g, { x, y }, direction, 0, .7 * size, color, alpha);
      else if (skill.heroId === 'lancer') {
        stroke(g, colors.silver, alpha, 2, { x: x + direction * 8 * size, y }, { x: x + direction * 45 * size, y });
        diamond(g, x + direction * 45 * size, y, 5 * size, colors.silver, alpha);
      }
      else crescent(g, x + direction * 22 * size, y, 22 * size, direction, color, alpha);
      return;
    }
    switch (skill.heroId) {
      case 'archer':
        for (let ray = -1; ray <= 1; ray++) arrow(g, { x: x + ((skill.targetX ?? x + direction * 180) - x) * Math.min(1, progress * 2.4), y: y + ray * 18 * size }, direction, ray * .08, .85 * size, colors.gold, alpha);
        break;
      case 'soldier': {
        const targets = skill.targets ?? [{ x: skill.targetX ?? x + direction * 115 * size, y }];
        for (const target of targets) {
          const ty = target.y ?? ground - 65;
          g.lineStyle(2, colors.blue, alpha).strokeCircle(target.x, ty, (12 + motion * 8) * size);
          cross(g, target.x, ty, 5 * size, colors.blue, alpha);
          stroke(g, colors.blue, alpha * .3, 1, { x: x + direction * 28 * size, y }, { x: target.x - direction * 16 * size, y: ty });
        }
        break;
      }
      case 'armored-axeman':
        crescent(g, x + direction * spread, y + 12 * size, (34 + motion * 22) * size, direction, colors.gold, alpha);
        g.lineStyle(3, colors.gold, alpha * .6).strokeEllipse(x + direction * 25 * size, ground, spread * 3, spread * .55, 28);
        for (let index = 0; index < 5; index++) diamond(g, x + direction * (16 + index * 17 + motion * 20) * size, ground - (index % 2 ? 14 : 6) * size, 3 * size, colors.gold, alpha);
        break;
      case 'knight':
        this.shield(g, x + direction * 8 * size, y, (31 + motion * 7) * size, direction, colors.silver, alpha);
        g.lineStyle(2, colors.blue, alpha * .65).strokeEllipse(x, ground - 3, (80 + motion * 25) * size, 22 * size, 28);
        break;
      case 'knight-templar':
        this.shield(g, x + direction * 8 * size, y, 33 * size, direction, colors.gold, alpha);
        cross(g, x + direction * 8 * size, y - 2 * size, 15 * size, colors.gold, alpha * .8);
        g.lineStyle(2, colors.gold, alpha * .7).strokeEllipse(x, ground - 3, (110 + motion * 45) * size, 30 * size, 32);
        break;
      case 'lancer':
        for (let ray = -1; ray <= 1; ray++) {
          const sy = y + ray * 12 * size;
          const reach = clamp(Math.abs((skill.targetX ?? x + direction * 205 * size) - x), 70 * size, 700);
          const endX = x + direction * (30 * size + motion * (reach - 30 * size));
          stroke(g, colors.silver, alpha * (ray ? .45 : 1), ray ? 1.5 : 3, { x: x + direction * 20 * size, y: sy }, { x: endX, y: sy });
          diamond(g, endX, sy, (ray ? 3 : 7) * size, colors.silver, alpha);
        }
        break;
      case 'priest':
        g.lineStyle(2, colors.green, alpha * .65).strokeEllipse(x, ground - 3, (85 + motion * 65) * size, 28 * size, 32);
        for (let petal = 0; petal < 5; petal++) {
          const angle = petal * Math.PI * 2 / 5 + motion * .4;
          const px = x + Math.cos(angle) * spread, py = y + Math.sin(angle) * spread * .7 - motion * 13 * size;
          cross(g, px, py, 6 * size, petal % 2 ? colors.green : colors.gold, alpha);
        }
        break;
      case 'swordsman':
        crescent(g, x + direction * spread, y - 15 * size, 35 * size, direction, colors.blue, alpha);
        crescent(g, x + direction * (spread + 12 * size), y + 18 * size, 30 * size, direction, colors.silver, alpha * .7);
        g.lineStyle(2, colors.blue, alpha * .45).strokeEllipse(x, ground, spread * 3, spread * .5, 28);
        break;
      default:
        g.lineStyle(2, colors.blue, alpha * .65).strokeEllipse(x, ground - 2, (100 + motion * 95) * size, 30 * size, 32);
        for (let ray = 0; ray < 6; ray++) {
          const angle = ray * Math.PI / 3 + motion * .35;
          const px = x + Math.cos(angle) * spread, py = y + Math.sin(angle) * spread;
          diamond(g, px, py, 5 * size, ray % 2 ? colors.blue : colors.purple, alpha);
          stroke(g, colors.blue, alpha * .6, 1.5, { x: px, y: py }, { x: x + Math.cos(angle) * spread * .6, y: y + Math.sin(angle) * spread * .6 });
        }
    }
  }

  /** Each weapon lands with its own mark: a cut, a pierce, a holy flare or an arcane burst. */
  private drawImpact(g: Graphics, strike: HeroStrikeVisual, progress: number, reduced: boolean): void {
    const weapon = weaponByHero[strike.heroId] ?? 'arcane', { x, y, direction } = strike;
    const fade = (1 - progress) ** 1.3, grow = reduced ? .6 : Math.sin(Math.min(1, progress * 1.6) * Math.PI / 2);
    if (weapon === 'sword' || weapon === 'blade' || weapon === 'axe') {
      const color = weapon === 'blade' ? colors.blue : weapon === 'axe' ? colors.gold : colors.silver;
      const reach = (16 + grow * 22) * (weapon === 'axe' ? 1.3 : 1);
      stroke(g, color, fade * .9, weapon === 'axe' ? 5 : 3.5, { x: x - direction * reach, y: y - reach * .8 }, { x: x + direction * reach, y: y + reach * .8 });
      stroke(g, 0xffffff, fade, 1.5, { x: x - direction * reach * .8, y: y - reach * .65 }, { x: x + direction * reach * .8, y: y + reach * .65 });
    } else if (weapon === 'spear' || weapon === 'holy-spear' || weapon === 'arrow' || weapon === 'volley') {
      const color = weapon === 'holy-spear' || weapon === 'arrow' ? colors.gold : weapon === 'volley' ? colors.blue : colors.silver;
      for (let ray = -2; ray <= 2; ray++) {
        const angle = ray * .32, len = (10 + grow * (ray ? 18 : 30));
        stroke(g, color, fade * (ray ? .6 : .95), ray ? 1.5 : 3, { x: x + direction * 4, y }, { x: x + direction * Math.cos(angle) * len, y: y + Math.sin(angle) * len });
      }
      if (weapon === 'holy-spear') cross(g, x, y, 6 + grow * 6, colors.gold, fade * .7);
    } else if (weapon === 'holy-light') {
      glow(g, x, y, 10 + grow * 22, colors.gold, fade * .7);
      cross(g, x, y, 7 + grow * 9, 0xfffbe6, fade);
    } else {
      g.lineStyle(2, colors.purple, fade * .9).strokeCircle(x, y, 8 + grow * 22);
      g.lineStyle(1.5, colors.blue, fade * .7).strokeCircle(x, y, 4 + grow * 13);
      for (let ray = 0; ray < 6; ray++) {
        const angle = ray * Math.PI / 3 + progress;
        diamond(g, x + Math.cos(angle) * (10 + grow * 24), y + Math.sin(angle) * (10 + grow * 24), 2.5, ray % 2 ? colors.blue : colors.purple, fade);
      }
    }
    if (!reduced) g.fillStyle(0xffffff, Math.max(0, 1 - progress * 4) * .9).fillRect(x - 3, y - 3, 6, 6);
  }

  /** The closing melee cut: two crossing slashes drawn on, a white flash and a ring of sparks. */
  private drawFinisher(g: Graphics, strike: HeroStrikeVisual, progress: number, reduced: boolean): void {
    const weapon = weaponByHero[strike.heroId] ?? 'sword', { x, y, direction } = strike;
    const color = weapon === 'blade' ? colors.blue : weapon === 'axe' || weapon === 'holy-spear' ? colors.gold : colors.silver;
    const fade = (1 - progress) ** 1.2, size = weapon === 'axe' ? 1.25 : 1;
    const draw = reduced ? 1 : Math.min(1, progress * 3.2);
    const slashes = weapon === 'spear' || weapon === 'holy-spear'
      ? [[-1, -.15, 1, .15], [-.8, .35, .8, -.35]] : [[-1, -1, 1, 1], [-1, 1, 1, -1]];
    slashes.forEach(([ax, ay, bx, by], index) => {
      const local = reduced ? 1 : clamp((draw - index * .3) / .7, 0, 1);
      if (local <= 0) return;
      const r = 62 * size;
      const a = { x: x + direction * ax * r, y: y + ay * r * .75 }, end = { x: x + direction * bx * r, y: y + by * r * .75 };
      const b = { x: a.x + (end.x - a.x) * local, y: a.y + (end.y - a.y) * local };
      stroke(g, color, fade * .35, 14 * size, a, b);
      stroke(g, color, fade * .9, 6 * size, a, b);
      stroke(g, 0xffffff, fade, 2 * size, a, b);
    });
    if (reduced) return;
    const flash = Math.max(0, 1 - progress * 3);
    glow(g, x, y, 46 * size * (1 + progress), 0xffffff, flash * .6);
    for (let spark = 0; spark < 10; spark++) {
      const angle = spark * Math.PI / 5 + .2, travel = 18 + progress * (60 + (spark % 3) * 18);
      diamond(g, x + Math.cos(angle) * travel, y + Math.sin(angle) * travel + progress * progress * 20, 3, spark % 2 ? color : 0xfff1cf, fade);
    }
    if (weapon === 'holy-spear') cross(g, x, y - 70 * progress, 12, colors.gold, fade * .8);
  }

  private shield(g: Graphics, x: number, y: number, radius: number, direction: number, color: number, alpha: number): void {
    const points = [{ x: x - direction * radius * .5, y: y - radius }, { x: x + direction * radius * .65, y: y - radius * .7 },
      { x: x + direction * radius * .7, y: y + radius * .35 }, { x, y: y + radius }, { x: x - direction * radius * .5, y: y + radius * .3 }];
    for (let index = 0; index < points.length; index++) stroke(g, color, alpha, 2.5, points[index], points[(index + 1) % points.length]);
  }
}
