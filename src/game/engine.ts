import type {
  AttackImpactEvent, AttackTelegraphEvent, Challenge, ChallengeKind, Enemy, EnemyKind, EnginePort, GameEvent, HeroSkillEvent, ItemKind, Phase,
  Progress, RunSummary, Snapshot, Word, WordResult, WorldObject, EnemyRole, PartyMember, PartyPlayer, DamageMode,
} from './types';
import { answersFor, createChallenge, lootChanceFor, WORDS } from './vocabulary';
import { cameraTarget, cameraTargetY, CEMETERY_START, distance2D, distanceToSegment, VIEW_DEPTH, VIEW_WIDTH, WORLD_DEPTH, WORLD_WIDTH } from './worldLayout';
import { WordDeck } from './wordDeck';
import { getEnemyCharacter, getEnemyCharacters, getHeroCharacter, LICH_ID } from './characterCatalog';
import { getHeroSkill, type HeroSkillDefinition } from './heroSkills';
import { getLearningProgress, getWordLearningLevel } from './learningProgression';
import { BARREL_RADIUS, CHARGE_RADIUS, clipAtGate, createWorldObjects, HEAL_DWELL_MS, MAX_ENEMIES, MOMENTUM_LIFETIME, objectDistance, RANGED_RADIUS, shieldsFollowers } from './tacticalRules';
import { createActorState, type ActorState, type PartyActor, type QueuedLetter } from './partyState';
import { attackReach, getHeroCombat, MELEE_LETTER_INTERVAL } from './heroCombat';
export { WORLD_DEPTH, WORLD_WIDTH } from './worldLayout';

export const PLAYER_X = 640;
export const PLAYER_Y = 700;
export const PLAYER_SPEED = 160;
export const PLAYER_BOUNDS = { min: 240, max: WORLD_WIDTH - 240 };
export const PLAYER_DEPTH_BOUNDS = { min: 140, max: WORLD_DEPTH - 140 };
/** Deterministic depth offsets for arriving enemies so waves approach from varied angles without consuming RNG. */
// Nearer rows (positive offsets) sit under the typing dock sooner, so they stay shallower than far ones.
const SPAWN_DEPTH_OFFSETS = [0, -260, 180, -140, 220, -380, 120] as const;
/** A shield covers bodies farther away within this half-angle as seen from the player. */
export const SHIELD_HALF_ANGLE = 35;
const SHIELD_COS = Math.cos(SHIELD_HALF_ANGLE * Math.PI / 180);
export const BOSS_SLAM_RANGE = 300;
/** The Lich keeps its distance and marks soul bursts on the ground around the hero. */
export const LICH_RANGE = 430;
export const LICH_BURST_RADIUS = 110;
export const JAM_MS = 300;
export const STUN_MS: Record<EnemyKind, number> = { normal: 300, runner: 300, armored: 300, tank: 0 };
export const ENEMY_SPEED: Record<EnemyKind, number> = { normal: 14, runner: 33, armored: 10, tank: 7 };
const KINDS: ChallengeKind[] = ['scramble', 'missing', 'translate', 'hint'];
interface Projectile { shotId: number; enemyId: number; challengeId: number; index: number; firedAt: number; due: number; final: boolean; glyph: string; effective: boolean; ownerId?: string }
type CombatTarget = Enemy | { id: number; kind: 'barrel'; x: number; y: number; challenge: Challenge };
export interface GameEngineOptions { damageMode?: DamageMode }

/** True when `blocker` is nearer the player and inside the shield cone toward `candidate`. */
export function shieldsFrom(blocker: { x: number; y: number }, candidate: { x: number; y: number }, playerX: number, playerY: number): boolean {
  const bx = blocker.x - playerX, by = blocker.y - playerY, cx = candidate.x - playerX, cy = candidate.y - playerY;
  const near = Math.hypot(bx, by), far = Math.hypot(cx, cy);
  if (near <= 1e-6 || near >= far) return false;
  return (bx * cx + by * cy) / (near * far) >= SHIELD_COS;
}

/** A nearer Tank or shield bearer covers everything farther away inside its cone, including other Tanks. */
export function canTargetEnemy(enemies: Enemy[], candidate: Enemy, playerX = PLAYER_X, playerY = PLAYER_Y): boolean {
  return candidate.state === 'alive' && !enemies.some((enemy) => shieldsFollowers(enemy)
    && enemy.id !== candidate.id && shieldsFrom(enemy, candidate, playerX, playerY));
}

/** The single source of gameplay state. All durations advance on the simulation clock. */
export class GameEngine implements EnginePort {
  clock = 0;
  playerX = PLAYER_X;
  playerY = PLAYER_Y;
  enemies: Enemy[] = [];
  targetId: number | null = null;
  worldObjects: WorldObject[] = [];
  private phase: Phase = 'menu';
  private movement: -1 | 0 | 1 = 0;
  private movementY: -1 | 0 | 1 = 0;
  private hp = 100;
  private readonly damageMode: DamageMode;
  private score = 0;
  private combo = 0;
  private bestCombo = 0;
  private kills = 0;
  private words = 0;
  private bossKills = 0;
  private input = '';
  private jamUntil = 0;
  private countdown = 0;
  private freezeUntil = 0;
  private boostUntil = 0;
  private heroId = 'soldier';
  private heroCharge = 0;
  private heroActiveUntil = 0;
  private heroGuardUntil = 0;
  private heroWardUntil = 0;
  private nextSpawn = 0;
  private nextBoss = 90_000;
  /** The Lich wakes once per run, the first time the hero reaches the cemetery. */
  private lichDone = false;
  private nextLichAt = 0;
  private inventory: Record<ItemKind, number> = { health: 1, freeze: 1, damage: 1, shield: 1 };
  private notice = '';
  private noticeUntil = 0;
  private summary: RunSummary | null = null;
  private events: GameEvent[] = [];
  private projectiles: Projectile[] = [];
  private results = new Map<string, WordResult>();
  private bornAt = new Map<number, number>();
  private revealed = new Map<number, string>();
  private finalUntil = new Map<number, number>();
  private deck: WordDeck;
  private reservations = new Map<number, Word[]>();
  private lastSeenSource?: Progress['seenWords'];
  private lastResultsSource?: Progress['words'];
  private correctLetters = 0;
  private correctKeys = 0;
  private wrongKeys = 0;
  private enemySequence = 0;
  // Independent of gameplay RNG and retained across retries so every skin gets its turn.
  private appearanceSequence: Record<EnemyKind, number> = { normal: 0, runner: 0, armored: 0, tank: 0 };
  private challengeSequence = 0;
  private shotSequence = 0;
  private runSequence = 0;
  private lastPlayerHurt = -Infinity;
  private momentum = 0;
  private momentumStreak = 0;
  private momentumUntil = 0;
  private lastMovedAt = 0;
  private dashUntil = 0;
  private wardX = PLAYER_X;
  private wardY = PLAYER_Y;
  private nextFormationAt = 12_000;
  private formationSequence = 0;
  private party = new Map<string, PartyActor>();
  private retiredActors = new Map<string, PartyActor>();
  private actorId: string | null = null;
  private claims = new Map<number, string>();
  private healingProgress = new Map<number, number>();
  private spawnActorSequence = 0;
  private queuedLetters: QueuedLetter[] = [];
  private queuedChallengeId: number | null = null;
  private approachTargetId: number | null = null;
  private nextMeleeShotAt = 0;
  private combatPaused = false;

  private captureActor(): ActorState {
    return { playerX: this.playerX, playerY: this.playerY, targetId: this.targetId, hp: this.hp, movement: this.movement, movementY: this.movementY,
      input: this.input, jamUntil: this.jamUntil, boostUntil: this.boostUntil,
      heroId: this.heroId, heroCharge: this.heroCharge, heroActiveUntil: this.heroActiveUntil,
      heroGuardUntil: this.heroGuardUntil, heroWardUntil: this.heroWardUntil,
      lastPlayerHurt: this.lastPlayerHurt, lastMovedAt: this.lastMovedAt, dashUntil: this.dashUntil,
      wardX: this.wardX, wardY: this.wardY, inventory: this.inventory, momentum: this.momentum,
      momentumStreak: this.momentumStreak, momentumUntil: this.momentumUntil, healingProgress: this.healingProgress,
      queuedLetters: this.queuedLetters, queuedChallengeId: this.queuedChallengeId, approachTargetId: this.approachTargetId,
      nextMeleeShotAt: this.nextMeleeShotAt, combatPaused: this.combatPaused };
  }

  private syncActor(): void {
    const actor = this.actorId ? this.party.get(this.actorId) ?? this.retiredActors.get(this.actorId) : undefined;
    if (actor) actor.state = this.captureActor();
  }

  private asActor<T>(id: string, action: () => T): T {
    const actor = this.party.get(id) ?? this.retiredActors.get(id);
    if (!actor) throw new Error('Unknown party player');
    if (this.actorId === id) return action();
    const previous = this.actorId;
    this.syncActor(); this.actorId = id; Object.assign(this, actor.state);
    try { return action(); }
    finally {
      this.syncActor(); this.actorId = previous;
      const restore = previous ? this.party.get(previous) ?? this.retiredActors.get(previous) : undefined;
      if (restore) Object.assign(this, restore.state);
    }
  }

  get players(): readonly PartyPlayer[] {
    this.syncActor();
    return [...this.party.values()].map(actor => ({ ...actor.member, connected: actor.connected,
      x: actor.state.playerX, y: actor.state.playerY, hp: actor.state.hp, maxHp: this.playerMaxHp(actor.member.heroId), targetId: actor.state.targetId }));
  }

  configureParty(members: readonly PartyMember[]): void {
    if (this.phase !== 'menu' && this.phase !== 'over') throw new Error('Party can only change before a match');
    if (!members.length || members.length > 4 || new Set(members.map(member => member.id)).size !== members.length
      || new Set(members.map(member => member.heroId)).size !== members.length
      || members.some(member => !member.id.trim() || getHeroCharacter(member.heroId).id !== member.heroId)) {
      throw new Error('Party requires one to four distinct players and heroes');
    }
    this.party.clear(); this.retiredActors.clear(); this.claims.clear();
    members.forEach((member, index) => this.party.set(member.id, { member: { ...member }, connected: true,
      state: this.newActor(member.heroId, PLAYER_X + (index - (members.length - 1) / 2) * 72, PLAYER_Y) }));
    this.actorId = members[0].id;
    Object.assign(this, this.party.get(this.actorId)!.state);
  }

  commandAs<T>(playerId: string, action: () => T): T | undefined {
    const actor = this.party.get(playerId);
    this.syncActor();
    if (!actor || !actor.connected || actor.state.hp <= 0) return undefined;
    if (action.constructor.name === 'AsyncFunction') throw new Error('Party commands must be synchronous');
    return this.asActor(playerId, () => {
      const result = action();
      if (result && typeof (result as { then?: unknown }).then === 'function') throw new Error('Party commands must be synchronous');
      return result;
    });
  }

  snapshotFor(playerId: string): Snapshot {
    if (!this.party.has(playerId)) throw new Error('Unknown party player');
    return this.asActor(playerId, () => this.snapshot());
  }

  setPartyConnected(playerId: string, connected: boolean): void {
    const actor = this.party.get(playerId);
    if (!actor) return;
    this.asActor(playerId, () => {
      actor.connected = connected;
      this.movement = this.movementY = 0; this.input = ''; this.chooseTarget(null);
      this.healingProgress.clear();
    });
  }

  removePartyPlayer(playerId: string): void {
    const actor = this.party.get(playerId);
    if (!actor) return;
    this.setPartyConnected(playerId, false); this.syncActor();
    this.party.delete(playerId);
    // Already fired, genuinely typed letters retain their owner's damage modifier until arrival.
    if (this.projectiles.some(shot => shot.ownerId === playerId)) this.retiredActors.set(playerId, actor);
    if (this.actorId === playerId) {
      this.actorId = this.party.keys().next().value ?? null;
      if (this.actorId) Object.assign(this, this.party.get(this.actorId)!.state);
    }
    if ((!this.party.size || this.players.every(player => player.hp <= 0)) && this.phase === 'playing') this.finishRun('defeat');
  }

  private emit(...events: GameEvent[]): void {
    this.events.push(...events.map(event => this.actorId && !event.playerId ? { ...event, playerId: this.actorId } : event));
  }

  private targetAvailable(id: number): boolean { return !this.actorId || !this.claims.has(id) || this.claims.get(id) === this.actorId; }

  private chooseTarget(id: number | null): void {
    if (id !== this.targetId) { this.clearQueuedAttack(); this.input = ''; }
    if (this.actorId && this.targetId !== null && this.claims.get(this.targetId) === this.actorId) this.claims.delete(this.targetId);
    this.targetId = id !== null && this.targetAvailable(id) ? id : null;
    if (this.actorId && this.targetId !== null) this.claims.set(this.targetId, this.actorId);
  }

  private forLivingActors(action: () => void, connectedOnly = false): void {
    for (const player of this.players) {
      if (player.hp <= 0 || connectedOnly && player.connected === false) continue;
      this.asActor(player.id, action);
    }
  }

  private enemyActor(enemy: Enemy): string | undefined {
    if (!this.party.size) return undefined;
    const living = this.players.filter(player => player.hp > 0);
    const locked = living.find(player => player.id === enemy.attackTargetPlayerId);
    if (enemy.attackUntil && locked) return locked.id;
    if (enemy.attackUntil && enemy.attackTargetPlayerId && !locked) enemy.attackUntil = 0;
    return living.sort((a, b) => distance2D(a.x, a.y, enemy.x, enemy.y) - distance2D(b.x, b.y, enemy.x, enemy.y))[0]?.id;
  }

  private hurtArea(amount: number, enemy: Enemy, inside: (x: number, y: number) => boolean): number {
    if (!this.party.size) return inside(this.playerX, this.playerY) ? this.hurt(amount, enemy) : 0;
    let damage = 0;
    this.forLivingActors(() => { if (inside(this.playerX, this.playerY)) damage += this.hurt(amount, enemy); });
    return damage;
  }

  constructor(private random: () => number = Math.random, progress?: Progress,
    private onWordSeen?: (word: Word) => void, bank: readonly Word[] = WORDS, options: GameEngineOptions = {}) {
    this.damageMode = options.damageMode === 'one-hit' ? 'one-hit' : 'health';
    this.hp = this.playerMaxHp();
    this.deck = new WordDeck(bank, random);
    if (progress) this.setProgress(progress);
  }

  private playerMaxHp(heroId = this.heroId): number { return this.damageMode === 'one-hit' ? 1 : getHeroCombat(heroId).maxHp; }

  private newActor(heroId: string, x: number, y = PLAYER_Y): ActorState {
    return { ...createActorState(heroId, x, y), hp: this.playerMaxHp(heroId) };
  }

  /** Ground-plane distance from the current actor. */
  private distanceTo(point: { x: number; y: number }): number { return distance2D(point.x, point.y, this.playerX, this.playerY); }

  /** Refresh persisted learning history before the next run without recreating the renderer. */
  setProgress(progress: Progress): void {
    // Progress snapshots are immutable; repeated references need no dictionary or history scan.
    if (progress.words !== this.lastResultsSource) {
      this.deck.addSeen(Object.keys(progress.words));
      this.lastResultsSource = progress.words;
    }
    if (progress.seenWords !== this.lastSeenSource) {
      this.deck.addSeen(Object.keys(progress.seenWords ?? {}));
      this.lastSeenSource = progress.seenWords;
    }
  }

  /** Hero selection is a menu action; switching mid-run cannot refresh or stack skill charges. */
  setHero(id?: string): void {
    if (this.phase !== 'menu' && this.phase !== 'over') return;
    const next = getHeroCharacter(id).id;
    if (next === this.heroId) return;
    this.heroId = next;
    this.hp = this.playerMaxHp(next);
    this.resetHeroSkill();
  }

  private resetHeroSkill(): void {
    this.heroCharge = 0;
    this.heroActiveUntil = this.heroGuardUntil = this.heroWardUntil = 0;
    this.dashUntil = 0;
  }

  start(mode: 'survival' | 'boss' = 'survival'): void {
    this.runSequence++;
    this.clock = 0;
    this.playerX = PLAYER_X;
    this.playerY = PLAYER_Y;
    this.movement = this.movementY = 0;
    this.phase = 'playing';
    this.hp = this.playerMaxHp();
    this.clearQueuedAttack(); this.combatPaused = false;
    this.score = this.combo = this.bestCombo = this.kills = this.words = this.bossKills = 0;
    this.correctLetters = this.correctKeys = this.wrongKeys = 0;
    this.shotSequence = 0;
    this.momentum = this.momentumStreak = this.momentumUntil = this.lastMovedAt = this.dashUntil = 0;
    this.wardX = PLAYER_X; this.wardY = PLAYER_Y;
    this.nextFormationAt = 12_000;
    this.formationSequence = 0;
    this.worldObjects = createWorldObjects();
    this.input = '';
    this.resetHeroSkill();
    this.chooseTarget(null);
    this.jamUntil = this.freezeUntil = this.boostUntil = this.countdown = 0;
    this.inventory = { health: 1, freeze: 1, damage: 1, shield: 1 };
    this.enemies = [];
    this.projectiles = [];
    this.events = [];
    this.results.clear();
    this.bornAt.clear();
    this.revealed.clear();
    this.finalUntil.clear();
    this.deck.clearReservations();
    this.reservations.clear();
    this.summary = null;
    this.lastPlayerHurt = -Infinity;
    this.nextSpawn = 6500;
    this.nextBoss = mode === 'boss' ? 180_000 : 90_000;
    this.lichDone = mode === 'boss'; this.nextLichAt = 0;
    this.healingProgress = new Map(); this.claims.clear(); this.retiredActors.clear(); this.spawnActorSequence = 0;
    if (this.party.size) {
      [...this.party.values()].forEach((actor, index) => {
        actor.state = this.newActor(actor.member.heroId, PLAYER_X + (index - (this.party.size - 1) / 2) * 72, PLAYER_Y);
      });
      this.actorId = this.party.keys().next().value!;
      Object.assign(this, this.party.get(this.actorId!)!.state);
    }
    const bossSpawned = mode === 'boss' && this.spawn('tank', 1);
    if (!bossSpawned) {
      this.spawn('normal', -1, 160);
      this.spawn('normal', 1, 1120);
      for (let index = 2; index < this.party.size; index++) this.spawn('normal', index % 2 ? 1 : -1);
    }
    if (this.party.size) this.forLivingActors(() => this.selectUrgent(), true);
    else this.selectUrgent();
    this.inform(bossSpawned ? 'Tập Boss dùng 9 từ dài; có thể cao hơn bậc hiện tại. Hoàn thành từ để phá giáp!'
      : mode === 'boss' ? 'Chưa đủ 9 từ dài mới cho Tank. Tiếp tục với zombie thường.'
        : 'Gõ trọn từ tiếng Anh. ↑↓←→ để đi mọi hướng, Tab để chọn mục tiêu.', 5500);
    this.checkVocabularyComplete();
  }

  step(deltaMs: number): void {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) return;
    let remaining = deltaMs;
    if (this.phase === 'countdown') {
      const elapsed = Math.min(remaining, this.countdown);
      this.countdown -= elapsed;
      remaining -= elapsed;
      if (this.countdown <= 0) this.phase = 'playing';
    }
    if (this.phase !== 'playing') return;
    // Fixed-size slices make collision, stun and telegraph timing independent of render FPS.
    while (remaining > 0 && this.phase === 'playing') {
      const slice = Math.min(10, remaining);
      this.tick(slice);
      remaining -= slice;
    }
  }

  private tick(delta: number): void {
    this.clock += delta;
    const advance = () => {
      this.enforceTargetVisibility();
      this.movePlayer(delta);
      this.releaseMeleeLetter();
      this.updateWorld(delta);
      if (this.momentum > 0 && this.clock >= this.momentumUntil) {
        this.changeMomentum(-1); this.momentumUntil = this.clock + 5000;
      }
    };
    if (this.party.size) this.forLivingActors(advance, true);
    else advance();
    this.resolveProjectiles();
    this.recycleDistantEnemies();
    for (const enemy of [...this.enemies]) {
      const actor = this.enemyActor(enemy);
      if (actor) this.asActor(actor, () => this.updateEnemy(enemy, delta));
      else if (!this.party.size) this.updateEnemy(enemy, delta);
    }
    if (this.phase !== 'playing') return;
    const living = this.players.filter(player => player.hp > 0);
    if (living.length) this.asActor(living[this.spawnActorSequence % living.length].id, () => this.updateSpawning());
    else if (!this.party.size) this.updateSpawning();
    const refresh = () => {
      this.enforceTargetVisibility();
      if (!this.getTarget() && !this.getWorldTarget()) this.selectUrgent();
    };
    if (this.party.size) this.forLivingActors(refresh, true);
    else refresh();
    this.checkVocabularyComplete();
  }

  private inCemetery(): boolean { return this.playerX >= CEMETERY_START - 200; }
  private announceBoss(): void {
    const boss = this.enemies.find(enemy => enemy.kind === 'tank');
    if (boss?.bossVariant === 'lich') this.inform('Pháp sư gọi hồn cổ thức giấc! Bước ra khỏi vòng tím và gõ từ dài để phá kết giới.', 6000);
    else this.inform('CẢNH BÁO: Tank Bảo Hộ! Boss không khựng khi trúng chữ.', 5000);
  }
  /** How close a body walks before attacking; the Lich stops at range. */
  private contactRange(enemy: Enemy): number {
    return enemy.kind === 'tank' ? enemy.bossVariant === 'lich' ? LICH_RANGE : 180 : 92;
  }

  private updateSpawning(): void {
    const boss = this.enemies.find((enemy) => enemy.kind === 'tank');
    if (!boss && !this.lichDone && this.clock >= this.nextLichAt && this.inCemetery() && this.enemies.length <= 4) {
      // Walking to the cemetery is opting in, so its Boss may draw long words from higher bands,
      // like the practice Boss; it still needs nine unseen long words.
      if (this.spawn('tank', this.countSide(-1) > this.countSide(1) ? 1 : -1)) this.announceBoss();
      else this.nextLichAt = this.clock + 20_000;
    } else if (!boss && this.clock >= this.nextBoss) {
      if (this.enemies.length <= 3) {
        // Survival Bosses wait for nine long words within the run's current or lower bands.
        if (this.spawn('tank', this.countSide(-1) > this.countSide(1) ? 1 : -1, undefined, false)) {
          this.nextBoss = Infinity;
          this.announceBoss();
        } else this.nextBoss = this.clock + 30_000;
      }
    }
    if (this.clock >= this.nextSpawn) {
      const cap = boss ? 3 : Math.min(6, 4 + Math.floor(this.words / 20));
      if (this.enemies.length < cap) {
        const roll = this.rand();
        const kind: EnemyKind = this.words >= 4 && roll > .82 ? 'armored' : this.words >= 2 && roll > .55 ? 'runner' : 'normal';
        const side: -1 | 1 = this.countSide(-1) < this.countSide(1) ? -1 : this.countSide(1) < this.countSide(-1) ? 1 : this.rand() < .5 ? -1 : 1;
        if (!boss && this.words >= 4 && this.clock >= this.nextFormationAt && this.enemies.length <= cap - 2) this.spawnFormation(side);
        else this.spawn(kind, side);
      }
      // Only spawn frequency ramps. Speed and visible-enemy caps stay bounded.
      this.nextSpawn = this.clock + Math.max(4000, 6500 - this.words * 35);
      this.spawnActorSequence++;
    }
  }

  private updateEnemy(enemy: Enemy, delta: number): void {
      if (this.phase !== 'playing') return;
      if (enemy.kind === 'tank') this.updateBoss(enemy, delta);
      if (this.phase !== 'playing') return;
      const contact = this.contactRange(enemy);
      const distance = this.distanceTo(enemy);
      const side = enemy.x >= this.playerX ? 1 : -1;
      enemy.side = side;
      const specialist = enemy.role === 'ranged' || enemy.role === 'summoner';
      if (enemy.kind !== 'tank' && !specialist && enemy.attackUntil && distance > contact + 8) enemy.attackUntil = 0;
      if (enemy.kind !== 'tank' && (enemy.state === 'resolving' || this.clock < enemy.stunUntil || this.clock < this.freezeUntil || this.clock < (enemy.freezeUntil ?? 0))) return;
      if (specialist) { this.updateSpecialist(enemy, delta); return; }
      const rageBoost = enemy.kind === 'tank' ? 1 + enemy.rage / 250 : 1;
      const slow = enemy.kind !== 'tank' && this.clock < (enemy.slowUntil ?? 0) ? enemy.slowFactor ?? 1 : 1;
      if (distance > contact && !(enemy.kind === 'tank' && enemy.attackUntil)) {
        // Approach straight along the ground plane; the step never overshoots the contact ring.
        const step = Math.min(enemy.speed * rageBoost * slow * delta / 1000, distance - contact);
        const ux = (this.playerX - enemy.x) / distance, uy = (this.playerY - enemy.y) / distance;
        enemy.x = clipAtGate(enemy.x, enemy.x + ux * step, this.worldObjects);
        enemy.y += uy * step;
        if (this.distanceTo(enemy) < contact) this.placeOnRing(enemy, contact);
      }
      if (enemy.kind !== 'tank' && enemy.state === 'alive' && this.distanceTo(enemy) <= contact + .001 && this.clock >= enemy.nextAttackAt) {
        if (!enemy.attackUntil) {
          enemy.attackUntil = this.clock + 500;
          enemy.attackKind = 'melee'; enemy.attackTargetX = this.playerX; enemy.attackStartX = enemy.x;
          enemy.attackTargetY = this.playerY; enemy.attackStartY = enemy.y;
          enemy.attackTargetPlayerId = this.actorId ?? undefined;
          this.emit({ type: 'attack', enemyId: enemy.id, enemyKind: enemy.kind,
            attackKind: 'melee', x: enemy.x, y: enemy.y, targetX: this.playerX, targetY: this.playerY, duration: 500 } satisfies AttackTelegraphEvent);
        } else if (this.clock >= enemy.attackUntil) {
          const damage = this.hurt(enemy.kind === 'runner' ? 12 : enemy.kind === 'armored' ? 18 : 15, enemy);
          this.emit({ type: 'attack-impact', enemyId: enemy.id, enemyKind: enemy.kind,
            attackKind: 'melee', x: enemy.x, y: enemy.y, targetX: this.playerX, targetY: this.playerY, hit: damage > 0, damage } satisfies AttackImpactEvent);
          this.recoil(enemy, 105);
          enemy.nextAttackAt = this.clock + 1800;
          enemy.attackUntil = 0;
        }
      }

  }

  setMovement(direction: -1 | 0 | 1, vertical: -1 | 0 | 1 = 0): void {
    const playing = this.phase === 'playing';
    this.movement = playing ? direction : 0;
    this.movementY = playing ? vertical : 0;
    if (this.movement || this.movementY) this.approachTargetId = null;
  }

  /** Put a body exactly on a ring around the current actor, keeping its bearing. */
  private placeOnRing(enemy: Enemy, radius: number): void {
    const d = this.distanceTo(enemy);
    const ux = d > 1e-6 ? (enemy.x - this.playerX) / d : enemy.side, uy = d > 1e-6 ? (enemy.y - this.playerY) / d : 0;
    enemy.x = this.playerX + ux * radius; enemy.y = this.playerY + uy * radius;
  }

  /** Step back along the bearing from the actor after a melee strike. */
  private recoil(enemy: Enemy, amount: number): void {
    const d = this.distanceTo(enemy);
    const ux = d > 1e-6 ? (enemy.x - this.playerX) / d : enemy.side, uy = d > 1e-6 ? (enemy.y - this.playerY) / d : 0;
    enemy.x += ux * amount; enemy.y = this.clampDepth(enemy.y + uy * amount, 40);
  }

  private clampDepth(y: number, margin = 0): number { return Math.max(-margin, Math.min(WORLD_DEPTH + margin, y)); }

  private movePlayer(delta: number): void {
    const facingTarget = this.getTarget();
    const target = this.combatTarget();
    const manual = this.movement !== 0 || this.movementY !== 0;
    const approaching = !manual && !this.combatPaused && this.approachTargetId === target?.id && this.queuedLetters.length > 0
      && !!target && !this.inAttackRange(target);
    let dx: number = this.movement, dy: number = this.movementY;
    if (approaching && target) { dx = target.x - this.playerX; dy = target.y - this.playerY; }
    const length = Math.hypot(dx, dy);
    if (!length) return;
    dx /= length; dy /= length; // diagonals are never faster than straight movement
    const knightAdvance = this.heroId === 'knight' && this.clock < this.heroGuardUntil && facingTarget
      && dx * (facingTarget.x - this.playerX) + dy * (facingTarget.y - this.playerY) > 0 ? .25 : 0;
    const speed = PLAYER_SPEED * (1 + this.momentum * .03 + (this.clock < this.dashUntil ? .4 : 0) + knightAdvance);
    let step = speed * delta / 1000;
    if (approaching && target) step = Math.min(step, Math.max(0, this.distanceTo(target) - attackReach(this.heroId, target.kind)));
    let nextX = Math.max(PLAYER_BOUNDS.min, Math.min(PLAYER_BOUNDS.max, this.playerX + dx * step));
    let nextY = Math.max(PLAYER_DEPTH_BOUNDS.min, Math.min(PLAYER_DEPTH_BOUNDS.max, this.playerY + dy * step));
    for (const enemy of this.enemies) {
      // A completed word is only a pending hit: the body stays solid until actual death.
      if (enemy.hp <= 0 || enemy.kind !== 'tank') continue;
      const radius = 180;
      const now = distance2D(this.playerX, this.playerY, enemy.x, enemy.y);
      const after = distance2D(nextX, nextY, enemy.x, enemy.y);
      if (after >= radius || after >= now) continue;
      // Slide around the Boss body instead of passing through it.
      if (now <= radius) { nextX = this.playerX; nextY = this.playerY; continue; }
      const ux = (nextX - enemy.x) / (after || 1), uy = (nextY - enemy.y) / (after || 1);
      nextX = enemy.x + ux * radius; nextY = enemy.y + uy * radius;
      if (distance2D(nextX, nextY, enemy.x, enemy.y) < radius - .01) { nextX = this.playerX; nextY = this.playerY; }
    }
    if (nextX !== this.playerX || nextY !== this.playerY) this.lastMovedAt = this.clock;
    this.playerX = nextX; this.playerY = nextY;
  }

  private flankPosition(side: -1 | 1, distance: number): number {
    const viewLeft = cameraTarget(this.playerX);
    const desired = this.playerX + side * distance;
    // At a world boundary the player is off-center; use the camera edge to avoid visible pop-in.
    const outsideView = side < 0 ? Math.min(desired, viewLeft - 60)
      : Math.max(desired, viewLeft + VIEW_WIDTH + 60);
    return Math.max(-60, Math.min(WORLD_WIDTH + 60, outsideView));
  }

  /** Arrival depth for a new body: a fixed rotation of offsets around the actor, kept on the plane. */
  private spawnDepth(): number {
    const offset = SPAWN_DEPTH_OFFSETS[this.enemySequence % SPAWN_DEPTH_OFFSETS.length];
    return Math.max(60, Math.min(WORLD_DEPTH - 60, this.playerY + offset));
  }

  private inView(x: number, y: number, viewerX: number, viewerY: number, margin: number): boolean {
    const left = cameraTarget(viewerX), top = cameraTargetY(viewerY);
    return x >= left - margin && x <= left + VIEW_WIDTH + margin && y >= top - margin && y <= top + VIEW_DEPTH + margin;
  }

  private recycleDistantEnemies(): void {
    const viewers = this.party.size ? this.players.filter(player => player.hp > 0) : [{ id: '', x: this.playerX, y: this.playerY }];
    for (const enemy of this.enemies) {
      if (enemy.kind === 'tank' || enemy.attackUntil > this.clock) continue;
      if (viewers.some(viewer => distance2D(enemy.x, enemy.y, viewer.x, viewer.y) <= 1100
        || this.inView(enemy.x, enemy.y, viewer.x, viewer.y, 100))) continue;
      if (this.party.size ? [...this.party.values()].some(actor => actor.state.targetId === enemy.id && actor.state.input.length > 0)
        : enemy.id === this.targetId && this.input.length > 0) continue;
      if (this.projectiles.some((shot) => shot.enemyId === enemy.id)) continue;
      const nearest = [...viewers].sort((a, b) => distance2D(a.x, a.y, enemy.x, enemy.y) - distance2D(b.x, b.y, enemy.x, enemy.y))[0];
      if (!nearest) continue;
      const reposition = () => { enemy.x = this.flankPosition(enemy.x >= this.playerX ? 1 : -1, 760); enemy.y = this.spawnDepth(); };
      if (nearest.id) this.asActor(nearest.id, reposition); else reposition();
    }
  }

  typeKey(rawKey: string): void {
    if (this.phase !== 'playing' || this.hp <= 0) return;
    this.enforceTargetVisibility();
    if (rawKey === 'Backspace') {
      this.input = this.input.slice(0, -1);
      this.queuedLetters = this.queuedLetters.filter(letter => letter.index < this.input.length);
      if (!this.queuedLetters.length) this.approachTargetId = null;
      return;
    }
    if (!/^[a-z]$/i.test(rawKey) || this.clock < this.jamUntil) return;
    const world = this.getWorldTarget();
    const target = this.combatTarget();
    if (!target) return;
    const melee = getHeroCombat(this.heroId).class === 'melee';
    // A full buffered word can be resumed after fleeing without adding an impossible extra letter.
    if (melee && this.queuedLetters.length && answersFor(target.challenge.word).includes(this.input)) {
      this.combatPaused = false;
      if (!this.movement && !this.movementY) this.approachTargetId = target.id;
      this.releaseMeleeLetter();
      return;
    }
    const key = rawKey.toLowerCase();
    const next = this.input + key;
    const possibilities = answersFor(target.challenge.word).filter((answer) => answer.startsWith(next));
    if (!possibilities.length) {
      this.wrongKeys++;
      target.challenge.mistakes++;
      this.resultFor(target.challenge.word).mistakes++;
      this.combo = Math.max(0, this.combo - 2);
      this.changeMomentum(-1);
      this.jamUntil = this.clock + JAM_MS;
      if (target.kind === 'tank') target.rage = Math.min(100, target.rage + 6);
      this.emit({ type: 'jam', ...(world ? { worldObjectId: world.id } : { enemyId: target.id }), glyph: key, duration: JAM_MS });
      this.inform('Kẹt đạn! Giữ bình tĩnh, phần đúng vẫn còn.', 1300);
      return;
    }
    this.input = next;
    this.correctKeys++;
    const index = next.length - 1;
    const final = possibilities.includes(next);
    if (melee) {
      this.combatPaused = false;
      this.queuedChallengeId = target.challenge.id;
      // Retyping an already launched position does not create another visual, hit or charge.
      if (!target.challenge.credited.has(index) || final) this.queuedLetters.push({ index, glyph: key, final });
      if (!this.movement && !this.movementY && this.queuedLetters.length) this.approachTargetId = target.id;
      this.releaseMeleeLetter();
      return;
    }
    this.launchLetter(target, { index, glyph: key, final });
  }

  private combatTarget(): CombatTarget | undefined {
    const world = this.getWorldTarget();
    return this.getTarget() ?? (world?.challenge ? { id: -world.id, kind: 'barrel', x: world.x, y: world.y, challenge: world.challenge } : undefined);
  }

  private inAttackRange(target: CombatTarget): boolean {
    return this.distanceTo(target) <= attackReach(this.heroId, target.kind) + .001;
  }

  private clearQueuedAttack(): void {
    this.queuedLetters = []; this.queuedChallengeId = null; this.approachTargetId = null;
    this.nextMeleeShotAt = 0;
  }

  cancelApproach(): void { this.approachTargetId = null; this.combatPaused = true; }

  private releaseMeleeLetter(): void {
    if (this.phase !== 'playing' || this.hp <= 0 || this.combatPaused || !this.queuedLetters.length) return;
    const target = this.combatTarget();
    if (!target || target.challenge.id !== this.queuedChallengeId) { this.clearQueuedAttack(); this.input = ''; return; }
    if (!this.inAttackRange(target) || this.clock < this.nextMeleeShotAt || this.clock < this.jamUntil) return;
    const letter = this.queuedLetters.shift()!;
    this.nextMeleeShotAt = this.clock + MELEE_LETTER_INTERVAL;
    this.launchLetter(target, letter);
    if (!this.queuedLetters.length) this.approachTargetId = null;
  }

  /** A letter earns charge, damage and word completion only after it actually launches. */
  private launchLetter(target: CombatTarget, letter: QueuedLetter): void {
    const { index, glyph: key, final } = letter;
    const world = target.kind === 'barrel' ? this.getWorldTarget() : undefined;
    const effective = !target.challenge.credited.has(index);
    const shotId = ++this.shotSequence;
    const baseDuration = Math.round(160 + this.distanceTo(target) / 5);
    // The finisher resolves after every earlier letter, even while the target is approaching.
    const finalDue = Math.max(this.clock + baseDuration, ...this.projectiles
      .filter((shot) => shot.enemyId === target.id && shot.challengeId === target.challenge.id).map((shot) => shot.due));
    const duration = final ? finalDue - this.clock : baseDuration;
    if (effective) {
      target.challenge.credited.add(index);
      this.correctLetters++;
      this.projectiles.push({ ownerId: this.actorId ?? undefined, shotId, enemyId: target.id, challengeId: target.challenge.id, index,
        firedAt: this.clock, due: this.clock + duration, final, glyph: key, effective: true });
    }
    this.emit({ type: 'shot', shotId, challengeId: target.challenge.id, ...(world ? { worldObjectId: world.id } : { enemyId: target.id }),
      x: target.x, y: target.y, sourceX: this.playerX, sourceY: this.playerY, glyph: key, duration, effective, firedAt: this.clock, impactAt: this.clock + duration });
    if (effective && target.kind !== 'barrel') this.chargeHeroSkill(target);
    if (final) {
      // A short alternative may finish on a position already credited by a longer alternative.
      if (!effective) this.projectiles.push({ ownerId: this.actorId ?? undefined, shotId, enemyId: target.id, challengeId: target.challenge.id,
        index, firedAt: this.clock, due: this.clock + duration, final: true, glyph: key, effective: false });
      this.finishWord(target);
      if (target.kind !== 'barrel') target.state = 'resolving';
      else if (world) world.resolving = true;
      this.input = '';
      this.chooseTarget(null);
      this.selectUrgent();
    }
  }

  cycleTarget(direction = 1): void {
    if (this.phase !== 'playing') return;
    this.enforceTargetVisibility();
    if (this.input.length > 0) return;
    // Cycle clockwise by bearing around the player (screen left first, as before on a single row).
    const bearing = (entry: { x: number; y: number }) => Math.atan2(entry.y - this.playerY, entry.x - this.playerX);
    const order = (entry: { x: number; y: number }) => { const angle = bearing(entry); return angle < -Math.PI / 2 ? angle + 2 * Math.PI : angle; };
    const alive = [...this.enemies.filter((enemy) => this.targetAvailable(enemy.id) && (!this.party.size || this.distanceTo(enemy) <= 1000)
      && canTargetEnemy(this.enemies, enemy, this.playerX, this.playerY)),
      ...this.worldObjects.filter(object => object.kind === 'barrel' && object.state === 'active' && !object.resolving
        && this.targetAvailable(-object.id) && this.distanceTo(object) < 760).map(object => ({ id: -object.id, x: object.x, y: object.y }))]
      .sort((left, right) => order(right) - order(left) || left.x - right.x);
    if (!alive.length) return;
    const previous = alive.findIndex((enemy) => enemy.id === this.targetId);
    this.chooseTarget(alive[(previous + (direction < 0 ? -1 : 1) + alive.length) % alive.length].id);
  }

  private chargeHeroSkill(target: Enemy): void {
    if (this.phase !== 'playing') return;
    const skill = getHeroSkill(this.heroId);
    this.heroCharge++;
    if (this.heroCharge < skill.threshold) return;
    this.heroCharge -= skill.threshold;
    this.activateHeroSkill(skill, target);
  }

  /** Preserve attack warnings when a local skill extends an existing stun/freeze interval. */
  private blockEnemy(enemy: Enemy, kind: 'stun' | 'freeze', duration: number): void {
    const previous = Math.max(this.clock, this.freezeUntil, enemy.stunUntil, enemy.freezeUntil ?? 0);
    if (kind === 'stun') enemy.stunUntil = Math.max(enemy.stunUntil, this.clock + duration);
    else enemy.freezeUntil = Math.max(enemy.freezeUntil ?? 0, this.clock + duration);
    const next = Math.max(previous, enemy.stunUntil, enemy.freezeUntil ?? 0);
    this.holdAttack(enemy, next - previous);
  }

  /** Move outward without crossing another body, a shielding Boss, the player or world bounds. */
  private pushEnemies(enemies: Enemy[], distance: number): Enemy[] {
    const affected: Enemy[] = [];
    const ordered = [...enemies].sort((a, b) => this.distanceTo(b) - this.distanceTo(a));
    for (const enemy of ordered) {
      const away = this.distanceTo(enemy);
      const ux = away > 1e-6 ? (enemy.x - this.playerX) / away : enemy.side, uy = away > 1e-6 ? (enemy.y - this.playerY) / away : 0;
      // Room to the edge of the plane along the push ray.
      let limit = Infinity;
      if (ux > 1e-6) limit = Math.min(limit, (WORLD_WIDTH + 60 - enemy.x) / ux);
      if (ux < -1e-6) limit = Math.min(limit, (enemy.x + 60) / -ux);
      if (uy > 1e-6) limit = Math.min(limit, (WORLD_DEPTH + 40 - enemy.y) / uy);
      if (uy < -1e-6) limit = Math.min(limit, (enemy.y + 40) / -uy);
      for (const other of this.enemies) {
        // Never push through another body standing farther out on the same bearing.
        if (other.id === enemy.id || other.hp <= 0 || !shieldsFrom(enemy, other, this.playerX, this.playerY)) continue;
        const otherDistance = this.distanceTo(other);
        if (otherDistance >= away) limit = Math.min(limit, Math.max(0, otherDistance - away - 1));
      }
      const pushed = Math.max(0, Math.min(distance, limit));
      if (pushed <= 0) continue;
      enemy.x += ux * pushed; enemy.y += uy * pushed;
      affected.push(enemy);
    }
    return affected;
  }

  private activateHeroSkill(skill: HeroSkillDefinition, target: Enemy): void {
    // Read the live target before a finishing letter switches selection or kills its word.
    let targetX = target.x, targetY = target.y;
    const distance = this.distanceTo(target);
    const eligible = this.enemies.filter(enemy => enemy.kind !== 'tank' && canTargetEnemy(this.enemies, enemy, this.playerX, this.playerY));
    const near = (enemy: Enemy, x: number, y: number, radius: number) => distance2D(enemy.x, enemy.y, x, y) <= radius;
    const effect = skill.effect;
    let affected: Enemy[] = [], duration = 500, radius = 0, value: number | undefined;
    switch (effect.kind) {
      case 'push-target':
        affected = this.pushEnemies(eligible.filter(enemy => enemy.id === target.id), effect.distance * (distance > 300 ? 2 : 1));
        break;
      case 'stun-area':
        radius = effect.radius; duration = effect.duration;
        if (distance <= 160) { radius = 225; duration = 900; targetX = this.playerX; targetY = this.playerY; }
        affected = eligible.filter(enemy => near(enemy, targetX, targetY, radius));
        for (const enemy of affected) this.blockEnemy(enemy, 'stun', duration);
        break;
      case 'guard':
        duration = effect.duration;
        this.heroGuardUntil = this.clock + duration;
        break;
      case 'ward':
        duration = effect.duration;
        this.heroWardUntil = this.clock + duration;
        this.wardX = this.playerX; this.wardY = this.playerY; radius = 180; targetX = this.playerX; targetY = this.playerY;
        break;
      case 'push-line': {
        const reach = distance;
        // Everything on the line toward the target, up to the target itself.
        affected = this.pushEnemies(eligible.filter(enemy => this.distanceTo(enemy) <= reach + .001
          && (enemy.id === target.id || shieldsFrom(enemy, target, this.playerX, this.playerY))), effect.distance * (reach >= 120 ? 1.5 : 1));
        break;
      }
      case 'heal':
        value = Math.min(effect.amount + (this.clock - this.lastMovedAt >= 1000 ? 3 : 0), this.playerMaxHp() - this.hp);
        this.hp += value;
        break;
      case 'slow':
        duration = effect.duration;
        if (this.movement * (targetX - this.playerX) + this.movementY * (targetY - this.playerY) < 0) duration += 1000;
        affected = eligible.filter(enemy => enemy.id === target.id);
        for (const enemy of affected) {
          enemy.slowUntil = Math.max(enemy.slowUntil ?? 0, this.clock + duration);
          enemy.slowFactor = effect.factor;
        }
        break;
      case 'repel':
        radius = effect.radius;
        affected = this.pushEnemies(eligible.filter(enemy => this.distanceTo(enemy) <= radius), effect.distance);
        if (affected.length) this.dashUntil = this.clock + 900;
        break;
      case 'freeze-area':
        radius = effect.radius; duration = effect.duration;
        if (distance > 350) { radius = 200; duration = 1200; }
        affected = eligible.filter(enemy => near(enemy, targetX, targetY, radius));
        for (const enemy of affected) this.blockEnemy(enemy, 'freeze', duration);
        break;
    }
    const defensive = effect.kind === 'guard' || effect.kind === 'ward' || effect.kind === 'heal';
    this.heroActiveUntil = defensive || affected.length ? this.clock + duration : 0;
    this.emit({ type: 'hero-skill', heroId: this.heroId, skillId: skill.id, visualKind: skill.visualKind,
      x: this.playerX, y: this.playerY, targetX, targetY, radius, duration, targets: affected.map(enemy => ({ enemyId: enemy.id, x: enemy.x, y: enemy.y })),
      value, skillPhase: 'activate' } satisfies HeroSkillEvent);
  }

  pause(): void {
    this.cancelApproach();
    if (this.party.size) { this.movement = this.movementY = 0; return; }
    if (this.phase === 'playing' || this.phase === 'countdown') { this.phase = 'paused'; this.countdown = 0; this.movement = this.movementY = 0; }
  }

  resume(): void {
    if (this.phase === 'paused') { this.phase = 'countdown'; this.countdown = 2000; }
  }

  toMenu(): void { this.phase = 'menu'; this.movement = this.movementY = 0; this.clearQueuedAttack(); this.projectiles = []; this.events = []; this.resetHeroSkill(); }

  useItem(item: ItemKind): void {
    if (this.phase !== 'playing' || !this.inventory[item]) return;
    if (item === 'health') {
      if (this.hp >= this.playerMaxHp()) { this.inform('HP đang đầy. Túi cứu thương được giữ lại.'); return; }
      this.hp = Math.min(this.playerMaxHp(), this.hp + 25);
      this.inform('+25 HP');
    } else if (item === 'freeze') {
      const previousFreeze = this.freezeUntil;
      this.freezeUntil = this.clock + 3000;
      for (const enemy of this.enemies) {
        if (enemy.kind === 'tank') continue;
        const previousBlock = Math.max(this.clock, previousFreeze, enemy.stunUntil, enemy.freezeUntil ?? 0);
        const extension = Math.max(previousBlock, this.freezeUntil) - previousBlock;
        // Preserve the remaining attack warning instead of striking instantly on thaw.
        this.holdAttack(enemy, extension);
      }
      this.inform('Đóng băng zombie 3 giây. Boss được miễn nhiễm.');
    } else if (item === 'damage') {
      this.boostUntil = this.clock + 6000;
      this.inform('Đạn mạnh: x2 sát thương mỗi từ trong 6 giây.');
    } else {
      const target = this.getTarget();
      if (!target) return;
      if (!target.challenge.assisted) {
        target.challenge.assisted = true;
        this.resultFor(target.challenge.word).assisted++;
      }
      const answer = answersFor(target.challenge.word).find((word) => word.startsWith(this.input))!;
      const distinguishing = target.challenge.word.translationHint?.split(' ');
      this.revealed.set(target.challenge.id, [...answer].map((letter, index) => index === 0 || index === answer.length - 1
        || index === this.input.length || distinguishing?.[index] === letter ? letter : '_').join(' '));
      this.inform('Đã hiện gợi ý. Lượt này được ghi là có hỗ trợ.');
    }
    this.inventory[item]--;
  }

  snapshot(): Snapshot {
    const target = this.getTarget();
    const world = this.getWorldTarget();
    const boss = this.enemies.find((enemy) => enemy.kind === 'tank');
    const targetCharacter = target ? getEnemyCharacter(target.appearanceId, target.kind) : undefined;
    const bossCharacter = boss ? getEnemyCharacter(boss.appearanceId, boss.kind) : undefined;
    const heroSkill = getHeroSkill(this.heroId);
    const combat = getHeroCombat(this.heroId);
    const combatTarget = this.combatTarget();
    return {
      phase: this.phase, hp: this.hp, maxHp: this.playerMaxHp(), playerX: this.playerX, playerY: this.playerY, score: this.score, combo: this.combo, bestCombo: this.bestCombo,
      combat: { class: combat.class, range: combat.range, inRange: !!combatTarget && this.inAttackRange(combatTarget),
        approaching: !this.combatPaused && !this.movement && !this.movementY && !!combatTarget && this.approachTargetId === combatTarget.id
          && this.queuedLetters.length > 0 && !this.inAttackRange(combatTarget), queued: this.queuedLetters.length },
      kills: this.kills, words: this.words, elapsed: this.clock, input: this.input, locked: this.input.length > 0,
      jamRemaining: Math.max(0, this.jamUntil - this.clock), countdown: this.countdown, enemyCount: this.enemies.length,
      target: target ? { id: target.id, kind: target.kind, prompt: target.challenge.prompt,
        appearanceId: targetCharacter!.id, name: targetCharacter!.name, label: targetCharacter!.label,
        hint: this.revealed.get(target.challenge.id) ?? (target.challenge.kind === 'hint'
          || target.challenge.kind === 'translate' ? target.challenge.hint : ''),
        type: target.challenge.kind, length: target.challenge.word.answer.length,
        meaning: target.challenge.word.meaning, partOfSpeech: target.challenge.word.partOfSpeech,
        difficulty: target.challenge.word.difficulty, learningLevel: getWordLearningLevel(target.challenge.word) } : world?.challenge ? {
        id: -world.id, kind: 'barrel', worldObjectId: world.id, prompt: world.challenge.prompt,
        hint: this.revealed.get(world.challenge.id) ?? world.challenge.hint, type: world.challenge.kind,
        length: world.challenge.word.answer.length, meaning: world.challenge.word.meaning,
        partOfSpeech: world.challenge.word.partOfSpeech, difficulty: world.challenge.word.difficulty,
        learningLevel: getWordLearningLevel(world.challenge.word), label: 'Thùng nổ' } : null,
      boss: boss ? { hp: boss.hp, maxHp: boss.maxHp, phase: boss.bossPhase, rage: boss.rage,
        appearanceId: bossCharacter!.id, name: bossCharacter!.name, label: bossCharacter!.label } : null,
      inventory: { ...this.inventory }, freezeRemaining: Math.max(0, this.freezeUntil - this.clock),
      boostRemaining: Math.max(0, this.boostUntil - this.clock),
      vocabulary: this.vocabularyAvailability(),
      learning: getLearningProgress(this.words),
      momentum: { level: this.momentum, streak: this.momentumStreak, multiplier: 1 + this.momentum * .1,
        remaining: Math.max(0, this.momentumUntil - this.clock) },
      world: { nearby: this.nearbyWorld(), healingProgress: this.party.size ? Math.max(0, ...this.healingProgress.values())
        : this.worldObjects.find(object => object.kind === 'healing-zone' && object.progress > 0)?.progress ?? 0 },
      ...(this.actorId && this.party.has(this.actorId) ? { party: { selfId: this.actorId, players: [...this.players] } } : {}),
      hero: { id: this.heroId, skillName: heroSkill.name, charge: this.heroCharge, threshold: heroSkill.threshold,
        activeRemaining: Math.max(0, this.heroActiveUntil - this.clock) },
      notice: this.clock < this.noticeUntil ? this.notice : '', summary: this.summary,
    };
  }

  drainEvents(): GameEvent[] { const events = this.events; this.events = []; return events; }

  private getWorldTarget(): WorldObject | undefined {
    return this.worldObjects.find(object => -object.id === this.targetId && object.kind === 'barrel'
      && this.targetAvailable(-object.id) && object.state === 'active' && !object.resolving && object.challenge && this.distanceTo(object) < 800);
  }

  private nearbyWorld(): NonNullable<Snapshot['world']>['nearby'] {
    const object = this.worldObjects.filter(entry => entry.kind !== 'barrel' && entry.state !== 'used'
      && objectDistance(entry, this.playerX, this.playerY) <= entry.radius)
      .sort((a, b) => objectDistance(a, this.playerX, this.playerY) - objectDistance(b, this.playerX, this.playerY))[0];
    return object ? { id: object.id, kind: object.kind, state: object.state, charges: object.charges,
      label: object.kind === 'gate' ? object.state === 'closed' ? 'Mở cổng' : 'Đóng cổng chặn quái' : 'Dừng lại để hồi máu' } : null;
  }

  interactWorld(): void {
    if (this.phase !== 'playing' || this.input) return;
    const nearby = this.nearbyWorld();
    const object = this.worldObjects.find(entry => entry.id === nearby?.id && entry.kind === 'gate');
    if (!object) return;
    object.state = object.state === 'open' ? 'closed' : 'open';
    this.emit({ type: 'world-interact', worldObjectId: object.id, worldKind: object.kind, x: object.x, y: object.y, state: object.state });
    this.inform(object.state === 'closed' ? 'Đã đóng cổng. Quái bị chặn; Boss có thể phá qua.' : 'Đã mở cổng.');
  }

  private updateWorld(delta: number): void {
    for (const object of this.worldObjects) {
      if (object.kind === 'barrel' && object.state === 'idle' && this.words >= 6
        && this.deck.availability.remaining > 2 && this.distanceTo(object) <= 550) {
        const word = this.allocateWords(1)?.[0];
        if (word) { object.challenge = this.challenge(word, 'translate'); object.state = 'active'; }
      }
      if (object.kind !== 'healing-zone' || object.state === 'used') continue;
      if (this.distanceTo(object) > object.radius || this.movement || this.movementY || this.lastMovedAt === this.clock || this.hp >= this.playerMaxHp()
        || this.clock - this.lastPlayerHurt < 1000) { this.setHealingProgress(object, 0); continue; }
      const previous = this.party.size ? this.healingProgress.get(object.id) ?? 0 : object.progress;
      const progress = Math.min(1, previous + delta / HEAL_DWELL_MS);
      this.setHealingProgress(object, progress);
      if (progress < 1) continue;
      const value = Math.min(15, this.playerMaxHp() - this.hp);
      this.hp += value; object.charges--; this.setHealingProgress(object, 0);
      if (!object.charges) {
        object.state = 'used';
        for (const actor of this.party.values()) actor.state.healingProgress.delete(object.id);
      }
      this.emit({ type: 'world-interact', worldObjectId: object.id, worldKind: object.kind,
        state: object.state, x: object.x, y: object.y, value });
    }
  }

  private setHealingProgress(object: WorldObject, progress: number): void {
    if (!this.party.size) { object.progress = progress; return; }
    this.healingProgress.set(object.id, progress);
    object.progress = Math.max(0, ...[...this.party.values()].map(actor => actor.state.healingProgress.get(object.id) ?? 0));
  }

  private changeMomentum(change: number): void {
    const previous = this.momentum;
    this.momentum = Math.max(0, Math.min(5, this.momentum + change));
    this.momentumStreak = change > 0 ? this.momentumStreak + 1 : Math.max(0, this.momentumStreak - 1);
    if (change > 0) this.momentumUntil = this.clock + MOMENTUM_LIFETIME;
    if (previous !== this.momentum) this.emit({ type: 'momentum', value: this.momentum, duration: MOMENTUM_LIFETIME, x: this.playerX, y: this.playerY });
  }

  private explodeBarrel(object: WorldObject): void {
    object.state = 'used'; object.resolving = false; object.charges = 0;
    const targets = this.enemies.filter(enemy => enemy.kind !== 'tank' && distance2D(enemy.x, enemy.y, object.x, object.y) <= BARREL_RADIUS);
    for (const enemy of targets) {
      this.blockEnemy(enemy, 'stun', 1200);
      // An environmental layer break never consumes/replaces the unfinished word or kills.
      if (enemy.hp > 1 && enemy.state === 'alive') {
        enemy.hp = Math.max(1, enemy.hp - 1);
        const reserved = this.reservations.get(enemy.id);
        if (reserved?.length) this.deck.release([reserved.pop()!]);
        this.emit({ type: 'armor-break', enemyId: enemy.id, x: enemy.x, y: enemy.y });
      }
    }
    this.pushEnemies(targets, 90);
    this.emit({ type: 'world-explosion', worldObjectId: object.id, worldKind: 'barrel',
      x: object.x, y: object.y, radius: BARREL_RADIUS, duration: 1200, targets: targets.map(enemy => ({ enemyId: enemy.id, x: enemy.x, y: enemy.y })) });
    this.bornAt.delete(object.challenge!.id); this.revealed.delete(object.challenge!.id);
  }

  private getTarget(): Enemy | undefined { return this.enemies.find((enemy) => enemy.id === this.targetId && this.targetAvailable(enemy.id) && canTargetEnemy(this.enemies, enemy, this.playerX, this.playerY)); }

  private enforceTargetVisibility(): void {
    const live = this.combatTarget();
    if (this.queuedChallengeId !== null && (!live || live.challenge.id !== this.queuedChallengeId)) {
      this.clearQueuedAttack(); this.input = '';
    }
    if (this.targetId !== null && (!this.targetAvailable(this.targetId) || this.targetId < 0 && !this.getWorldTarget())) {
      this.input = ''; this.chooseTarget(null); return;
    }
    const selected = this.enemies.find((enemy) => enemy.id === this.targetId && enemy.state === 'alive');
    if (selected && this.party.size && !this.input && this.distanceTo(selected) > 1000) {
      this.chooseTarget(null); return;
    }
    if (!selected || canTargetEnemy(this.enemies, selected, this.playerX, this.playerY)) return;
    const blocker = this.enemies.filter((enemy) => shieldsFollowers(enemy) && shieldsFrom(enemy, selected, this.playerX, this.playerY))
      .sort((a, b) => this.distanceTo(a) - this.distanceTo(b))[0];
    this.input = '';
    this.chooseTarget(blocker && this.targetAvailable(blocker.id) && canTargetEnemy(this.enemies, blocker, this.playerX, this.playerY) ? blocker.id : null);
    if (!this.targetId) this.selectUrgent();
    this.inform('Mục tiêu được lá chắn che chắn. Hãy phá kẻ chắn trước!', 3000);
  }

  private selectUrgent(): void {
    if (this.actorId && (!this.party.get(this.actorId)?.connected || this.hp <= 0)) { this.chooseTarget(null); return; }
    if (this.input.length && (this.getTarget() || this.getWorldTarget())) return;
    const enemy = this.enemies.filter((entry) => this.targetAvailable(entry.id) && (!this.party.size || this.distanceTo(entry) <= 1000)
      && canTargetEnemy(this.enemies, entry, this.playerX, this.playerY)).sort((a, b) => {
      const time = (entry: Enemy) => Math.max(0, this.distanceTo(entry) - this.contactRange(entry)) / entry.speed;
      return time(a) - time(b);
    })[0];
    const barrel = this.worldObjects.find(object => object.kind === 'barrel'
      && this.targetAvailable(-object.id) && object.state === 'active' && !object.resolving && this.distanceTo(object) < 760);
    this.chooseTarget(enemy?.id ?? (barrel ? -barrel.id : null));
  }

  private rand(): number { return Math.max(0, Math.min(.999999, this.random())); }
  private countSide(side: -1 | 1): number { return this.enemies.filter((enemy) => (enemy.x >= this.playerX ? 1 : -1) === side).length; }

  private vocabularyAvailability(): { remaining: number; total: number; bossReady: boolean } {
    return { ...this.deck.availability };
  }

  private allocateWords(count: number, minimumLength = 1, allowHigherLevels = true): Word[] | undefined {
    return this.deck.reserve(count, minimumLength >= 7, getLearningProgress(this.words).level, allowHigherLevels);
  }

  private nextReservedWord(enemy: Enemy): Word | undefined {
    const words = this.reservations.get(enemy.id) ?? [];
    while (words.length) {
      const word = words.shift()!;
      if (this.deck.isUnseen(word)) return word;
      this.deck.release([word]);
    }
    // If external history invalidates a held layer, never silently replace it with a harder survival word.
    return this.allocateWords(1, enemy.kind === 'tank' ? 7 : 1, enemy.kind !== 'tank')?.[0];
  }

  private challenge(word: Word, forcedKind?: ChallengeKind): Challenge {
    const id = ++this.challengeSequence;
    const challenge = createChallenge(word, forcedKind ?? KINDS[(id - 1) % KINDS.length], id, this.random);
    this.deck.markShown(word);
    try { this.onWordSeen?.(word); }
    catch { this.inform('Chưa lưu được lịch sử từ. Phiên này vẫn không lặp từ.'); }
    this.bornAt.set(id, this.clock);
    this.resultFor(word).encounters++;
    return challenge;
  }

  private spawn(kind: EnemyKind, side: -1 | 1, x?: number, allowHigherLevels = true, role: EnemyRole = 'melee', formationId?: number): boolean {
    if (this.countSide(side) >= 3 || this.enemies.length >= MAX_ENEMIES) return false;
    let planned = this.allocateWords(kind === 'tank' ? 9 : kind === 'armored' ? 2 : 1, kind === 'tank' ? 7 : 1, allowHigherLevels);
    if (!planned && kind === 'armored') { kind = 'normal'; planned = this.allocateWords(1); }
    if (!planned) return false;
    const word = planned.shift()!;
    const hp = kind === 'tank' ? 9 : kind === 'armored' ? 2 : 1;
    const speed = ENEMY_SPEED[kind];
    const spawnX = this.flankPosition(side, 720);
    const appearances = getEnemyCharacters(kind);
    const appearanceId = appearances[this.appearanceSequence[kind] % appearances.length].id;
    // Explicit placements (opening pair, formations, summons) share the actor's depth; waves rotate around it.
    const spawnY = x === undefined ? this.spawnDepth() : this.playerY;
    const lich = kind === 'tank' && this.inCemetery();
    if (lich) this.lichDone = true;
    const enemy: Enemy = { id: ++this.enemySequence, kind, side, x: x ?? spawnX, y: spawnY, speed,
      appearanceId: lich ? LICH_ID : appearanceId, ...(lich ? { bossVariant: 'lich' as const } : {}), role: role === 'shield' && kind !== 'armored' ? 'melee' : role, formationId,
      hp, maxHp: hp, challenge: this.challenge(word), state: 'alive', stunUntil: 0, immuneUntil: 0,
      attackUntil: 0, nextAttackAt: this.clock + (kind === 'tank' ? 8000 : 0), bossPhase: 1, rage: 0 };
    this.enemies.push(enemy);
    this.appearanceSequence[kind]++;
    this.reservations.set(enemy.id, planned);
    if (kind === 'tank') this.emit({ type: 'boss-warning', enemyId: enemy.id, x: enemy.x, y: enemy.y });
    return true;
  }

  private resultFor(word: Word): WordResult {
    let result = this.results.get(word.answer);
    if (!result) {
      result = { word: word.answer, meaning: word.meaning, encounters: 0, completed: 0, mistakes: 0, assisted: 0, totalResponseMs: 0 };
      this.results.set(word.answer, result);
    }
    return result;
  }

  private finishWord(enemy: { challenge: Challenge; kind: EnemyKind | 'barrel'; rage?: number }): void {
    const challenge = enemy.challenge;
    const result = this.resultFor(challenge.word);
    result.completed++;
    result.totalResponseMs += Math.max(0, this.clock - (this.bornAt.get(challenge.id) ?? this.clock));
    this.words++;
    if (!challenge.mistakes) this.combo++;
    if (!challenge.mistakes && !challenge.assisted) this.changeMomentum(1);
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.score += Math.round((100 + Math.min(10, this.combo) * 10) * (1 + this.momentum * .1));
    if (enemy.kind === 'tank') enemy.rage = Math.max(0, (enemy.rage ?? 0) - 8);
  }

  private spawnFormation(preferredSide: -1 | 1): void {
    const side = this.countSide(preferredSide) <= 1 ? preferredSide : preferredSide === 1 ? -1 : 1;
    if (this.countSide(side) > 1) return;
    const id = ++this.formationSequence;
    const pattern = (id - 1) % 3;
    const before = new Set(this.enemies.map(enemy => enemy.id));
    if (pattern === 1) {
      this.spawn('runner', -1, undefined, true, 'melee', id);
      this.spawn('runner', 1, undefined, true, 'melee', id);
    } else {
      const inner = this.flankPosition(side, 690);
      this.spawn('armored', side, inner, true, 'shield', id);
      const role: EnemyRole = pattern === 2 && !this.enemies.some(enemy => enemy.role === 'summoner') ? 'summoner' : 'ranged';
      this.spawn('normal', side, inner + side * 75, true, role, id);
    }
    const added = this.enemies.filter(enemy => !before.has(enemy.id));
    if (added.length) this.emit({ type: 'formation', formationId: id, x: added[0].x, y: added[0].y,
      role: added[0].role, targets: added.map(enemy => ({ enemyId: enemy.id, x: enemy.x, y: enemy.y })) });
    this.nextFormationAt = this.clock + 18_000;
  }

  private updateSpecialist(enemy: Enemy, delta: number): void {
    const distance = this.distanceTo(enemy);
    const side = Math.sign(enemy.x - this.playerX) || enemy.side;
    enemy.side = side < 0 ? -1 : 1;
    const slow = this.clock < (enemy.slowUntil ?? 0) ? enemy.slowFactor ?? 1 : 1;
    if (!enemy.attackUntil) {
      const desired = enemy.role === 'summoner' ? 430 : 330;
      if (distance > desired + 12 || distance < 220) {
        // Keep a firing ring: back away when crowded, close in when too far.
        const away = distance < 220 ? 1 : -1;
        const ux = distance > 1e-6 ? (enemy.x - this.playerX) / distance : side, uy = distance > 1e-6 ? (enemy.y - this.playerY) / distance : 0;
        const step = enemy.speed * slow * delta / 1000;
        enemy.x = clipAtGate(enemy.x, Math.max(-60, Math.min(WORLD_WIDTH + 60, enemy.x + away * ux * step)), this.worldObjects);
        enemy.y = this.clampDepth(enemy.y + away * uy * step, 40);
      }
    }
    if (this.clock < enemy.nextAttackAt || distance > 620) return;
    if (!enemy.attackUntil) {
      enemy.attackKind = enemy.role === 'summoner' ? 'summon' : 'ranged';
      enemy.attackTargetPlayerId = this.actorId ?? undefined;
      enemy.attackStartX = enemy.x; enemy.attackTargetX = this.playerX;
      enemy.attackStartY = enemy.y; enemy.attackTargetY = this.playerY;
      enemy.attackUntil = this.clock + (enemy.attackKind === 'summon' ? 1800 : 1300);
      this.emit({ type: 'attack', enemyId: enemy.id, enemyKind: enemy.kind,
        attackKind: enemy.attackKind, role: enemy.role, x: enemy.x, y: enemy.y, targetX: enemy.attackTargetX, targetY: enemy.attackTargetY,
        duration: enemy.attackUntil - this.clock, radius: RANGED_RADIUS });
      return;
    }
    if (this.clock < enemy.attackUntil) return;
    let damage = 0;
    if (enemy.attackKind === 'summon') {
      const cap = this.enemies.some(entry => entry.kind === 'tank') ? 3 : MAX_ENEMIES;
      if ((enemy.summons ?? 0) < 2 && this.enemies.length < cap) {
        const spawnSide: -1 | 1 = side < 0 ? -1 : 1;
        if (this.spawn('normal', spawnSide, enemy.x + side * 55)) enemy.summons = (enemy.summons ?? 0) + 1;
      }
      if ((enemy.summons ?? 0) >= 2) enemy.role = 'ranged';
    } else {
      const targetX = enemy.attackTargetX ?? this.playerX, targetY = enemy.attackTargetY ?? this.playerY;
      // The marked circle is locked when the shot is aimed; stepping out of it dodges.
      damage = this.hurtArea(10, enemy, (x, y) => distance2D(x, y, targetX, targetY) <= RANGED_RADIUS);
    }
    this.emit({ type: 'attack-impact', enemyId: enemy.id, enemyKind: enemy.kind,
      attackKind: enemy.attackKind, x: enemy.attackStartX ?? enemy.x, y: enemy.attackStartY ?? enemy.y,
      targetX: enemy.attackTargetX ?? this.playerX, targetY: enemy.attackTargetY ?? this.playerY,
      radius: RANGED_RADIUS, hit: damage > 0, damage });
    enemy.attackUntil = 0;
    enemy.nextAttackAt = this.clock + (enemy.attackKind === 'summon' ? 9000 : 4200);
  }

  private resolveProjectiles(): void {
    const arrived = this.projectiles.filter((shot) => shot.due <= this.clock);
    this.projectiles = this.projectiles.filter((shot) => shot.due > this.clock);
    for (const shot of arrived) {
      if (shot.ownerId) {
        if (this.party.has(shot.ownerId) || this.retiredActors.has(shot.ownerId)) this.asActor(shot.ownerId, () => this.resolveProjectile(shot));
      } else this.resolveProjectile(shot);
    }
    for (const id of this.retiredActors.keys()) if (!this.projectiles.some(shot => shot.ownerId === id)) this.retiredActors.delete(id);
  }

  private resolveProjectile(shot: Projectile): void {
      if (shot.enemyId < 0) {
        const object = this.worldObjects.find(entry => entry.id === -shot.enemyId && entry.challenge?.id === shot.challengeId && entry.state === 'active');
        if (!object) return;
        if (shot.effective) this.emit({ type: 'hit', shotId: shot.shotId, challengeId: shot.challengeId,
          worldObjectId: object.id, worldKind: 'barrel', x: object.x, y: object.y, glyph: shot.glyph,
          duration: 0, firedAt: shot.firedAt, impactAt: this.clock });
        if (shot.final) this.explodeBarrel(object);
        return;
      }
      const enemy = this.enemies.find((entry) => entry.id === shot.enemyId && entry.challenge.id === shot.challengeId);
      if (!enemy) return;
      let appliedStun = 0;
      if (shot.effective && enemy.kind !== 'tank') {
        const previousBlock = Math.max(this.clock, enemy.stunUntil, this.freezeUntil, enemy.freezeUntil ?? 0);
        enemy.stunUntil = Math.max(enemy.stunUntil, this.clock + STUN_MS[enemy.kind]);
        enemy.immuneUntil = 0;
        appliedStun = STUN_MS[enemy.kind];
        this.holdAttack(enemy, Math.max(previousBlock, enemy.stunUntil) - previousBlock);
      }
      if (shot.effective) this.emit({ type: 'hit', shotId: shot.shotId, challengeId: shot.challengeId,
        enemyId: enemy.id, x: enemy.x, y: enemy.y, glyph: shot.glyph, effective: true,
        duration: appliedStun, firedAt: shot.firedAt, impactAt: this.clock });
      if (!shot.final) return;
      const damage = this.clock < this.boostUntil ? 2 : 1;
      // A boosted word may break two layers, but it may never skip the Boss Final Strike.
      enemy.hp = enemy.kind === 'tank' && enemy.hp > 1
        ? Math.max(1, enemy.hp - damage) : Math.max(0, enemy.hp - damage);
      if (!enemy.hp) { this.kill(enemy); return; }
      const previousPhase = enemy.bossPhase;
      if (enemy.kind === 'tank') enemy.bossPhase = enemy.hp > 6 ? 1 : enemy.hp > 3 ? 2 : 3;
      const final = enemy.kind === 'tank' && enemy.hp === 1;
      const next = this.nextReservedWord(enemy);
      if (!next) {
        // A concurrent history refresh can invalidate reserved words. Retire without a fake kill or loot.
        this.enemies = this.enemies.filter((entry) => entry.id !== enemy.id);
        this.deck.release(this.reservations.get(enemy.id) ?? []);
        this.reservations.delete(enemy.id);
        this.bornAt.delete(enemy.challenge.id);
        this.revealed.delete(enemy.challenge.id);
        this.finalUntil.delete(enemy.id);
        if (this.targetId === enemy.id) { this.chooseTarget(null); this.input = ''; }
        this.inform('Không còn từ mới phù hợp cho lớp giáp tiếp theo.');
        return;
      }
      this.bornAt.delete(enemy.challenge.id);
      this.revealed.delete(enemy.challenge.id);
      enemy.challenge = this.challenge(next, final ? 'translate' : undefined);
      enemy.state = 'alive';
      this.emit({ type: 'armor-break', enemyId: enemy.id, x: enemy.x, y: enemy.y });
      if (previousPhase !== enemy.bossPhase) {
        this.emit({ type: 'boss-phase', enemyId: enemy.id, x: enemy.x, y: enemy.y });
        if (enemy.bossVariant === 'lich') {
          // Each phase raises two of the cemetery's dead beside the Lich, within the usual enemy cap.
          for (const offset of [-140, 140]) this.spawn('normal', offset < 0 ? -1 : 1, Math.max(PLAYER_BOUNDS.min, Math.min(PLAYER_BOUNDS.max, enemy.x + offset)));
          this.inform('Pháp sư gọi hồn gọi thêm xác sống! Vòng phép nhiều hơn.', 3500);
        } else this.inform(`Tank chuyển phase ${enemy.bossPhase}! Quan sát đòn đập đất.`, 3500);
      }
      if (final) {
        this.finalUntil.set(enemy.id, this.clock + 16_000);
        this.inform('FINAL STRIKE · Hoàn thành từ mới trong 16 giây!', 7000);
      }
  }

  private updateBoss(enemy: Enemy, delta: number): void {
    enemy.rage = Math.min(100, enemy.rage + delta * .0018);
    if (enemy.state === 'alive' && this.finalUntil.has(enemy.id) && this.clock >= this.finalUntil.get(enemy.id)!) {
      this.hurt(18, enemy);
      this.finalUntil.set(enemy.id, this.clock + 16_000);
      this.inform('Final Strike quá giờ! Boss phản công. Tiếp tục hoàn thành từ.');
    }
    if (this.phase !== 'playing') return;
    if (enemy.rage >= 100 && !enemy.attackUntil) enemy.nextAttackAt = Math.min(enemy.nextAttackAt, this.clock);
    if (this.clock < enemy.nextAttackAt) return;
    if (enemy.bossVariant === 'lich') { this.lichAttack(enemy); return; }
    if (!enemy.attackUntil) {
      enemy.attackKind = enemy.bossPhase >= 2 && (enemy.attackSequence ?? 0) % 2 === 1 ? 'charge' : 'slam';
      enemy.attackSequence = (enemy.attackSequence ?? 0) + 1;
      enemy.attackStartX = enemy.x; enemy.attackStartY = enemy.y;
      enemy.attackTargetPlayerId = this.actorId ?? undefined;
      enemy.attackTargetX = enemy.attackKind === 'charge' ? this.playerX : enemy.x;
      enemy.attackTargetY = enemy.attackKind === 'charge' ? this.playerY : enemy.y;
      enemy.attackUntil = this.clock + (enemy.bossPhase === 3 ? 1100 : 1500);
      this.emit({ type: 'attack', enemyId: enemy.id, enemyKind: enemy.kind, x: enemy.x, y: enemy.y,
        attackKind: enemy.attackKind, targetX: enemy.attackTargetX, targetY: enemy.attackTargetY, duration: enemy.attackUntil - this.clock,
        radius: enemy.attackKind === 'charge' ? CHARGE_RADIUS : BOSS_SLAM_RANGE,
        ...(enemy.attackKind === 'charge' ? { laneFrom: enemy.x, laneTo: enemy.attackTargetX, laneFromY: enemy.y, laneToY: enemy.attackTargetY } : {}), bossPhase: enemy.bossPhase } satisfies AttackTelegraphEvent);
      this.inform(enemy.attackKind === 'charge' ? 'Tank khóa đường lao — chạy khỏi vạch báo!' : 'Tank giơ tay — sắp đập đất!', 1500);
    } else if (this.clock >= enemy.attackUntil) {
      const from = enemy.attackStartX ?? enemy.x, fromY = enemy.attackStartY ?? enemy.y;
      const charge = enemy.attackKind === 'charge';
      const targetX = enemy.attackTargetX ?? (charge ? this.playerX : enemy.x);
      const targetY = enemy.attackTargetY ?? (charge ? this.playerY : enemy.y);
      const damage = enemy.state === 'alive' ? this.hurtArea(enemy.bossPhase === 3 ? 16 : 12, enemy,
        (x, y) => charge ? distanceToSegment(x, y, from, fromY, targetX, targetY) <= CHARGE_RADIUS
          : distance2D(x, y, targetX, targetY) <= BOSS_SLAM_RANGE) : 0;
      if (charge && enemy.state === 'alive') {
        // Travel the locked lane, stopping a body-width short of any hero standing on or past it.
        const length = distance2D(from, fromY, targetX, targetY);
        const ux = length ? (targetX - from) / length : 0, uy = length ? (targetY - fromY) / length : 0;
        let travel = length;
        const bodies = this.party.size ? this.players.filter(player => player.hp > 0) : [{ x: this.playerX, y: this.playerY }];
        for (const body of bodies) {
          const along = (body.x - from) * ux + (body.y - fromY) * uy;
          const across = Math.abs((body.x - from) * uy - (body.y - fromY) * ux);
          if (along >= 0 && along <= length + 180 && across <= 180) travel = Math.min(travel, Math.max(0, along - 180));
        }
        enemy.x = Math.max(-60, Math.min(WORLD_WIDTH + 60, from + ux * travel));
        enemy.y = this.clampDepth(fromY + uy * travel, 40);
        for (const gate of this.worldObjects) if (gate.kind === 'gate' && gate.state === 'closed'
          && gate.x >= Math.min(from, enemy.x) - 5 && gate.x <= Math.max(from, enemy.x) + 5) {
          gate.state = 'open'; this.emit({ type: 'world-interact', worldObjectId: gate.id, worldKind: gate.kind, x: gate.x, y: gate.y, state: gate.state });
        }
      }
      this.emit({ type: 'attack-impact', enemyId: enemy.id, enemyKind: enemy.kind,
        attackKind: charge ? 'charge' : 'slam', x: from, y: fromY, targetX, targetY, hit: damage > 0, damage,
        ...(charge ? { laneFrom: from, laneTo: targetX, laneFromY: fromY, laneToY: targetY } : {}),
        radius: charge ? CHARGE_RADIUS : BOSS_SLAM_RANGE, bossPhase: enemy.bossPhase } satisfies AttackImpactEvent);
      enemy.attackUntil = 0;
      enemy.rage = Math.max(0, enemy.rage - 30);
      enemy.nextAttackAt = this.clock + (enemy.bossPhase === 3 ? 7000 : 10_000);
    }
  }

  /**
   * Soul bursts: one circle on the hero in phase 1, then two and three spread around them, so the
   * answer is to keep moving in any direction while still typing.
   */
  private lichAttack(enemy: Enemy): void {
    if (!enemy.attackUntil) {
      const count = enemy.bossPhase >= 3 ? 3 : enemy.bossPhase === 2 ? 2 : 1;
      const turn = (enemy.attackSequence ?? 0) * 1.3;
      const targets = [{ x: this.playerX, y: this.playerY }];
      for (let index = 1; index < count; index++) {
        const angle = turn + index * Math.PI * 2 / count;
        targets.push({ x: Math.max(PLAYER_BOUNDS.min, Math.min(PLAYER_BOUNDS.max, this.playerX + Math.cos(angle) * 210)),
          y: this.clampDepth(this.playerY + Math.sin(angle) * 210, 40) });
      }
      enemy.attackKind = 'ranged';
      enemy.attackSequence = (enemy.attackSequence ?? 0) + 1;
      enemy.attackStartX = enemy.x; enemy.attackStartY = enemy.y;
      enemy.attackTargets = targets;
      enemy.attackTargetX = targets[0].x; enemy.attackTargetY = targets[0].y;
      enemy.attackTargetPlayerId = this.actorId ?? undefined;
      enemy.attackUntil = this.clock + (enemy.bossPhase === 3 ? 1150 : 1450);
      this.emit({ type: 'attack', enemyId: enemy.id, enemyKind: enemy.kind, x: enemy.x, y: enemy.y, attackKind: 'ranged',
        targetX: targets[0].x, targetY: targets[0].y, duration: enemy.attackUntil - this.clock, radius: LICH_BURST_RADIUS,
        targets: targets.map(target => ({ enemyId: enemy.id, x: target.x, y: target.y })), bossPhase: enemy.bossPhase } satisfies AttackTelegraphEvent);
      this.inform('Pháp sư gọi hồn đánh dấu mặt đất — bước ra khỏi vòng tím!', 1500);
      return;
    }
    if (this.clock < enemy.attackUntil) return;
    const targets = enemy.attackTargets ?? [{ x: enemy.attackTargetX ?? this.playerX, y: enemy.attackTargetY ?? this.playerY }];
    const damage = enemy.state === 'alive' ? this.hurtArea(enemy.bossPhase === 3 ? 14 : 10, enemy,
      (x, y) => targets.some(target => distance2D(x, y, target.x, target.y) <= LICH_BURST_RADIUS)) : 0;
    this.emit({ type: 'attack-impact', enemyId: enemy.id, enemyKind: enemy.kind, attackKind: 'ranged',
      x: enemy.attackStartX ?? enemy.x, y: enemy.attackStartY ?? enemy.y, targetX: targets[0].x, targetY: targets[0].y,
      targets: targets.map(target => ({ enemyId: enemy.id, x: target.x, y: target.y })),
      hit: damage > 0, damage, radius: LICH_BURST_RADIUS, bossPhase: enemy.bossPhase } satisfies AttackImpactEvent);
    enemy.attackUntil = 0; enemy.attackTargets = undefined;
    enemy.rage = Math.max(0, enemy.rage - 30);
    enemy.nextAttackAt = this.clock + (enemy.bossPhase === 3 ? 4500 : 6500);
  }

  private kill(enemy: Enemy): void {
    // Ignore stale or duplicate death callbacks before awarding score or rolling for loot.
    if (!this.enemies.some((entry) => entry.id === enemy.id)) return;
    this.enemies = this.enemies.filter((entry) => entry.id !== enemy.id);
    this.deck.release(this.reservations.get(enemy.id) ?? []);
    this.reservations.delete(enemy.id);
    this.kills++;
    this.bornAt.delete(enemy.challenge.id);
    this.revealed.delete(enemy.challenge.id);
    this.finalUntil.delete(enemy.id);
    this.emit({ type: 'enemy-death', enemyId: enemy.id, x: enemy.x, y: enemy.y });
    // Replenish a cleared flank promptly rather than leaving a long empty timer after a kill.
    this.nextSpawn = Math.min(this.nextSpawn, this.clock + 1200);
    if (enemy.kind === 'tank') {
      this.bossKills++;
      this.score += 1000;
      if (this.hp > 0) this.hp = Math.min(this.playerMaxHp(), this.hp + 20);
      this.nextBoss = this.clock + 180_000;
      this.emit({ type: 'boss-defeat', enemyId: enemy.id, x: enemy.x, y: enemy.y });
      this.inform(enemy.bossVariant === 'lich' ? 'Pháp sư gọi hồn cổ đã bị hạ! +20 HP · +1000 điểm. Sinh tồn tiếp tục!' : 'Tank đã bị hạ! +20 HP · +1000 điểm. Sinh tồn tiếp tục!', 6000);
    }
    const available = (['health', 'freeze', 'damage', 'shield'] as ItemKind[]).filter((item) => this.inventory[item] < 5);
    if (available.length && this.rand() < lootChanceFor(enemy.challenge.word)) {
      const item = available[Math.floor(this.rand() * available.length)];
      this.inventory[item]++;
      this.emit({ type: 'pickup', item, enemyId: enemy.id, x: enemy.x, y: enemy.y });
      this.inform('Nhặt được tiếp tế! Dùng phím 1–4 khi cần.');
    }
    if (this.targetId === enemy.id) { this.chooseTarget(null); this.input = ''; }
    if (!this.getTarget()) this.selectUrgent();
  }

  private holdAttack(enemy: Enemy, duration: number): void {
    if (duration <= 0) return;
    if (enemy.attackUntil > this.clock) enemy.attackUntil += duration;
    enemy.nextAttackAt = Math.max(this.clock, enemy.nextAttackAt) + duration;
  }

  private hurt(amount: number, source: Enemy): number {
    if (this.phase !== 'playing' || this.hp <= 0 || this.clock - this.lastPlayerHurt < 650) return 0;
    this.lastPlayerHurt = this.clock;
    if (this.clock < this.heroGuardUntil) {
      const skill = getHeroSkill(this.heroId);
      this.heroGuardUntil = this.heroActiveUntil = 0;
      this.emit({ type: 'hero-skill', heroId: this.heroId, skillId: skill.id, visualKind: skill.visualKind,
        x: this.playerX, y: this.playerY, targetX: source.x, targetY: source.y, radius: 0, duration: 500, value: amount,
        targets: [{ enemyId: source.id, x: source.x, y: source.y }], skillPhase: 'block' } satisfies HeroSkillEvent);
      return 0;
    }
    if (this.clock < this.heroWardUntil && distance2D(this.playerX, this.playerY, this.wardX, this.wardY) <= 180) {
      const effect = getHeroSkill(this.heroId).effect;
      if (effect.kind === 'ward') amount = Math.round(amount * (1 - effect.reduction) * 100) / 100;
    }
    const before = this.hp;
    if (this.damageMode === 'one-hit' && amount > 0) amount = before;
    this.hp = Math.max(0, this.hp - amount);
    const damage = before - this.hp;
    this.emit({ type: 'player-hurt', duration: 400, enemyId: source.id,
      enemyKind: source.kind, sourceX: source.x, sourceY: source.y, x: this.playerX, y: this.playerY, damage });
    if (this.hp === 0) {
      this.chooseTarget(null); this.input = ''; this.movement = this.movementY = 0;
      if (!this.party.size || this.players.every(player => player.hp <= 0)) this.finishRun('defeat');
    }
    return damage;
  }

  private checkVocabularyComplete(): void {
    if (this.phase !== 'playing' || this.enemies.length || this.projectiles.length) return;
    if (this.worldObjects.some(object => object.kind === 'barrel' && object.state === 'active')) return;
    if (this.deck.availability.remaining > 0) return;
    this.finishRun('vocabulary-complete');
  }

  private finishRun(reason: 'defeat' | 'vocabulary-complete'): void {
    if (this.phase !== 'playing') return;
    this.phase = 'over';
    this.movement = this.movementY = 0;
    this.clearQueuedAttack();
    this.projectiles = [];
    const minutes = this.clock / 60_000;
    this.summary = { id: `${Date.now()}-${this.runSequence}-${Math.round(this.random() * 1e9)}`,
      endedAt: Date.now(), score: this.score, kills: this.kills, words: this.words, bestCombo: this.bestCombo,
      durationMs: this.clock, accuracy: this.correctKeys + this.wrongKeys ? this.correctKeys / (this.correctKeys + this.wrongKeys) * 100 : 0,
      wpm: minutes > 0 ? this.correctLetters / 5 / minutes : 0, bossKills: this.bossKills,
      results: [...this.results.values()].map((result) => ({ ...result })), reason };
    this.emit({ type: reason === 'defeat' ? 'game-over' : 'vocabulary-complete' });
    if (reason === 'vocabulary-complete') this.inform('Đã khám phá hết bộ từ mới. Hoàn thành!', 60_000);
  }

  private inform(message: string, duration = 3000): void { this.notice = message; this.noticeUntil = this.clock + duration; }
}
