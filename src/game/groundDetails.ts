import type Phaser from 'phaser';

/**
 * Small touches from the reference: footprints that fade behind the hero, and light ambient
 * particles that change by district (paper, leaves, dust, mist, embers) and by night.
 */
type Graphics = Phaser.GameObjects.Graphics;
interface Footprint { x: number; row: number; at: number; side: -1 | 1 }

export const FOOTPRINT_SPACING = 30;
export const FOOTPRINT_LIFETIME = 5000;
export const MAX_FOOTPRINTS = 48;
const PARTICLES = 26;

const frac = (value: number) => value - Math.floor(value);
const seed = (index: number, salt: number) => frac(Math.sin(index * 91.7 + salt * 13.1) * 43758.5453);

export class GroundDetails {
  private prints: Footprint[] = [];
  private travelled = 0;
  private side: -1 | 1 = 1;
  private last: { x: number; row: number } | null = null;
  private decals: Graphics;
  private air: Graphics;
  constructor(scene: Phaser.Scene, world: Phaser.GameObjects.Container) {
    this.decals = scene.add.graphics().setDepth(4.5);
    this.air = scene.add.graphics().setDepth(30);
    world.add([this.decals, this.air]);
  }
  get footprintCount(): number { return this.prints.length; }
  reset(): void { this.prints = []; this.travelled = 0; this.last = null; this.decals.clear(); this.air.clear(); }

  /** Called every frame with the hero's feet; drops a print each FOOTPRINT_SPACING pixels walked. */
  track(x: number, row: number, clock: number): void {
    if (![x, row, clock].every(Number.isFinite)) return;
    if (this.last) {
      const step = Math.hypot(x - this.last.x, row - this.last.row);
      // A teleport (respawn, restart) is not a walk.
      if (step < 60) this.travelled += step; else this.travelled = 0;
    }
    this.last = { x, row };
    if (this.travelled < FOOTPRINT_SPACING) return;
    this.travelled = 0;
    this.side = this.side === 1 ? -1 : 1;
    this.prints.push({ x, row, at: clock, side: this.side });
    if (this.prints.length > MAX_FOOTPRINTS) this.prints.shift();
  }

  render(clock: number, cameraX: number, cameraY: number, district: number, night: boolean, reduced: boolean): void {
    this.decals.clear(); this.air.clear();
    this.prints = this.prints.filter(print => clock - print.at < FOOTPRINT_LIFETIME && clock >= print.at);
    for (const print of this.prints) {
      const fade = 1 - (clock - print.at) / FOOTPRINT_LIFETIME;
      this.decals.fillStyle(0x0b0907, .28 * fade).fillEllipse(print.x + print.side * 6, print.row + 2, 7, 4);
    }
    if (reduced) return;
    for (let index = 0; index < PARTICLES; index++) this.particle(index, clock, cameraX, cameraY, district, night);
  }

  private particle(index: number, clock: number, cameraX: number, cameraY: number, district: number, night: boolean): void {
    const g = this.air, a = seed(index, 1), b = seed(index, 2), c = seed(index, 3);
    const t = clock / 1000;
    if (night && (district === 1 || district === 3)) {
      // Fireflies: slow wander, soft pulse.
      const x = cameraX + frac(a + Math.sin(t * .3 + index) * .02) * 1280, y = cameraY + 120 + frac(b + Math.cos(t * .25 + index) * .02) * 520;
      g.fillStyle(0xf6f0a0, .35 + .35 * Math.sin(t * 2 + index)).fillRect(Math.round(x), Math.round(y), 3, 3);
      return;
    }
    if (district === 1) {
      // Leaves falling diagonally and swaying.
      const x = cameraX + frac(a + t * .03) * 1280 + Math.sin(t * 1.4 + index) * 14, y = cameraY + frac(b + t * (.06 + c * .04)) * 720;
      g.fillStyle(c > .5 ? 0x8bbf5a : 0xd9b85a, .7).fillRect(Math.round(x), Math.round(y), 4, 3);
    } else if (district === 2) {
      // Dust motes hanging in the old station air.
      const x = cameraX + frac(a + t * .006) * 1280, y = cameraY + frac(b + Math.sin(t * .4 + index) * .01) * 720;
      g.fillStyle(0xe8dcc0, .25 + c * .2).fillRect(Math.round(x), Math.round(y), 2, 2);
    } else if (district === 3) {
      // Mist drifting off the river.
      const x = cameraX + frac(a + t * .015) * 1400 - 60, y = cameraY + 90 + b * 260;
      g.fillStyle(0xcfe4ea, .06 + c * .05).fillRect(Math.round(x), Math.round(y), 60 + Math.round(c * 50), 4);
    } else if (district === 5) {
      // Wisps circling slowly over the graves.
      const angle = t * (.3 + c * .3) + index;
      const x = cameraX + a * 1280 + Math.cos(angle) * 30, y = cameraY + 150 + b * 480 + Math.sin(angle) * 18;
      g.fillStyle(0xb9a0ff, .3 + .25 * Math.sin(t * 1.7 + index)).fillRect(Math.round(x), Math.round(y), 3, 3);
    } else if (district === 4) {
      // Embers rising from the factory yard.
      const x = cameraX + frac(a + Math.sin(t * .8 + index) * .01) * 1280, y = cameraY + 720 - frac(b + t * (.08 + c * .06)) * 720;
      g.fillStyle(c > .4 ? 0xffa64d : 0xffd27a, .65).fillRect(Math.round(x), Math.round(y), 2, 3);
    } else {
      // Paper scraps blown along the old street.
      const x = cameraX + frac(a + t * (.04 + c * .03)) * 1280, y = cameraY + 140 + b * 520 + Math.sin(t * 2 + index) * 6;
      g.fillStyle(0xd8d4c4, .45).fillRect(Math.round(x), Math.round(y), 5, 3);
    }
  }
}
