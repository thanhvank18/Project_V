import type {
  AttackImpactEvent, AttackTelegraphEvent, Challenge, ChallengeKind, Enemy, EnemyKind, EnginePort, GameEvent, HeroSkillEvent, ItemKind, Phase,
  Progress, RunSummary, Snapshot, Word, WordResult, WorldObject, EnemyRole, PartyMember, PartyPlayer, DamageMode,
} from './types';
import { answersFor, createChallenge, lootChanceFor, WORDS } from './vocabulary';
import { cameraTarget, VIEW_WIDTH, WORLD_WIDTH } from './worldLayout';
import { WordDeck } from './wordDeck';
import { getEnemyCharacter, getEnemyCharacters, getHeroCharacter } from './characterCatalog';
import { getHeroSkill, type HeroSkillDefinition } from './heroSkills';
import { getLearningProgress, getWordLearningLevel } from './learningProgression';
import { BARREL_RADIUS, CHARGE_RADIUS, clipAtGate, createWorldObjects, HEAL_DWELL_MS, insideLane, MAX_ENEMIES, MOMENTUM_LIFETIME, RANGED_RADIUS, shieldsFollowers } from './tacticalRules';
import { createActorState, type ActorState, type PartyActor, type QueuedLetter } from './partyState';
import { attackReach, getHeroCombat, MELEE_LETTER_INTERVAL } from './heroCombat';
import { rollUpgradeOffer, upgradeMilestone, UPGRADES, type UpgradeId } from './upgrades';
import { bossVariantFor, BOSSES, ELITE_FROM_WORDS, ELITE_KINDS, ELITES } from './specialEnemies';
import { DISTRICTS, getDistrictAt } from './worldLayout';
import type { EliteKind } from './types';

/** Gameplay-RNG-independent roll, so upgrades and elites never shift spawn or loot sequences. */
export function hashRoll(...values: number[]): number {
  let h = 0x9e3779b9;
  for (const value of values) { h = Math.imul(h ^ (value | 0), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; }
  return (h >>> 0) / 4294967296;
}
export { WORLD_WIDTH } from './worldLayout';

export const PLAYER_X = 640;
export const PLAYER_SPEED = 160;
/** Playtests showed a steady typist was never touched early on, so pressure starts sooner and ramps faster. */
export const FIRST_SPAWN_MS = 4500;
export const spawnInterval = (words: number): number => Math.max(2800, 5200 - words * 40);
/** Extra speed multiple while a melee hero leaps in for the finishing letter. */
export const LEAP_SPEED_BONUS = 3;
export const PLAYER_BOUNDS = { min: 240, max: WORLD_WIDTH - 240 };
export const BOSS_SLAM_RANGE = 300;
export const FURNACE_RADIUS = 110;
export const JAM_MS = 300;
export const STUN_MS: Record<EnemyKind, number> = { normal: 300, runner: 300, armored: 300, tank: 0 };
export const ENEMY_SPEED: Record<EnemyKind, number> = { normal: 14, runner: 33, armored: 10, tank: 7 };
const KINDS: ChallengeKind[] = ['scramble', 'missing', 'translate', 'hint'];
interface Projectile { shotId: number; enemyId: number; challengeId: number; index: number; firedAt: number; due: number; final: boolean; glyph: string; effective: boolean; ownerId?: string }
type CombatTarget = Enemy | { id: number; kind: 'barrel'; x: number; challenge: Challenge };
export interface GameEngineOptions {
  damageMode?: DamageMode;
  /** Level-up upgrades, elite enemies and district Bosses. Off keeps the classic rules. */
  arcade?: boolean;
}

/** A nearer Tank shields everything farther away on its side, including other Tanks. */
export function canTargetEnemy(enemies: Enemy[], candidate: Enemy, playerX = PLAYER_X): boolean {
  return candidate.state === 'alive' && !enemies.some((enemy) => shieldsFollowers(enemy)
    && enemy.id !== candidate.id && Math.sign(enemy.x - playerX) === Math.sign(candidate.x - playerX)
    && Math.abs(enemy.x - playerX) < Math.abs(candidate.x - playerX));
}

/** The single source of gameplay state. All durations advance on the simulation clock. */
export class GameEngine implements EnginePort {
  clock = 0;
  playerX = PLAYER_X;
  enemies: Enemy[] = [];
  targetId: number | null = null;
  worldObjects: WorldObject[] = [];
  private phase: Phase = 'menu';
  private movement: -1 | 0 | 1 = 0;
  private hp = 100;
  private readonly damageMode: DamageMode;
  private readonly arcade: boolean;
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
  private upgrades: Partial<Record<UpgradeId, number>> = {};
  private upgradeOffer: UpgradeId[] = [];
  private upgradeWords = 0;

  private captureActor(): ActorState {
    return { playerX: this.playerX, targetId: this.targetId, hp: this.hp, movement: this.movement,
      input: this.input, jamUntil: this.jamUntil, boostUntil: this.boostUntil,
      heroId: this.heroId, heroCharge: this.heroCharge, heroActiveUntil: this.heroActiveUntil,
      heroGuardUntil: this.heroGuardUntil, heroWardUntil: this.heroWardUntil,
      lastPlayerHurt: this.lastPlayerHurt, lastMovedAt: this.lastMovedAt, dashUntil: this.dashUntil,
      wardX: this.wardX, inventory: this.inventory, momentum: this.momentum,
      momentumStreak: this.momentumStreak, momentumUntil: this.momentumUntil, healingProgress: this.healingProgress,
      queuedLetters: this.queuedLetters, queuedChallengeId: this.queuedChallengeId, approachTargetId: this.approachTargetId,
      nextMeleeShotAt: this.nextMeleeShotAt, combatPaused: this.combatPaused,
      upgrades: this.upgrades, upgradeOffer: this.upgradeOffer, upgradeWords: this.upgradeWords };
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
      x: actor.state.playerX, hp: actor.state.hp, maxHp: this.playerMaxHp(actor.member.heroId, actor.state.upgrades), targetId: actor.state.targetId }));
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
      state: this.newActor(member.heroId, PLAYER_X + (index - (members.length - 1) / 2) * 72) }));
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
      this.movement = 0; this.input = ''; this.chooseTarget(null);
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
    return living.sort((a, b) => Math.abs(a.x - enemy.x) - Math.abs(b.x - enemy.x))[0]?.id;
  }

  private hurtArea(amount: number, enemy: Enemy, inside: (x: number) => boolean): number {
    if (!this.party.size) return inside(this.playerX) ? this.hurt(amount, enemy) : 0;
    let damage = 0;
    this.forLivingActors(() => { if (inside(this.playerX)) damage += this.hurt(amount, enemy); });
    return damage;
  }

  constructor(private random: () => number = Math.random, progress?: Progress,
    private onWordSeen?: (word: Word) => void, bank: readonly Word[] = WORDS, options: GameEngineOptions = {}) {
    this.damageMode = options.damageMode === 'one-hit' ? 'one-hit' : 'health';
    this.arcade = options.arcade === true;
    this.hp = this.playerMaxHp();
    this.deck = new WordDeck(bank, random);
    if (progress) this.setProgress(progress);
  }

  private playerMaxHp(heroId = this.heroId, upgrades = this.upgrades): number {
    return this.damageMode === 'one-hit' ? 1 : getHeroCombat(heroId).maxHp + 20 * (upgrades.vitality ?? 0);
  }

  private stacks(id: UpgradeId): number { return this.upgrades[id] ?? 0; }

  private newActor(heroId: string, x: number): ActorState {
    return { ...createActorState(heroId, x), hp: this.playerMaxHp(heroId, {}) };
  }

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
    this.movement = 0;
    this.phase = 'playing';
    this.hp = this.playerMaxHp();
    this.clearQueuedAttack(); this.combatPaused = false;
    this.upgrades = {}; this.upgradeOffer = []; this.upgradeWords = 0;
    this.hp = this.playerMaxHp();
    this.score = this.combo = this.bestCombo = this.kills = this.words = this.bossKills = 0;
    this.correctLetters = this.correctKeys = this.wrongKeys = 0;
    this.shotSequence = 0;
    this.momentum = this.momentumStreak = this.momentumUntil = this.lastMovedAt = this.dashUntil = 0;
    this.wardX = PLAYER_X;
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
    this.nextSpawn = FIRST_SPAWN_MS;
    this.nextBoss = mode === 'boss' ? 180_000 : 90_000;
    this.healingProgress = new Map(); this.claims.clear(); this.retiredActors.clear(); this.spawnActorSequence = 0;
    if (this.party.size) {
      [...this.party.values()].forEach((actor, index) => {
        actor.state = this.newActor(actor.member.heroId, PLAYER_X + (index - (this.party.size - 1) / 2) * 72);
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
        : 'Gõ trọn từ tiếng Anh. Tab để chọn mục tiêu.', 5500);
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
    // A solo player choosing an upgrade gets a real breather; parties keep fighting.
    if (this.party.size <= 1 && this.upgradeOffer.length) return;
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

  private updateSpawning(): void {
    const boss = this.enemies.find((enemy) => enemy.kind === 'tank');
    if (!boss && this.clock >= this.nextBoss) {
      if (this.enemies.length <= 3) {
        // Survival Bosses wait for nine long words within the run's current or lower bands.
        if (this.spawn('tank', this.countSide(-1) > this.countSide(1) ? 1 : -1, undefined, false)) {
          this.nextBoss = Infinity;
          this.inform(BOSSES[this.enemies.find(enemy => enemy.kind === 'tank')?.bossVariant ?? 'tank'].warning, 5000);
        } else this.nextBoss = this.clock + 30_000;
      }
    }
    if (this.clock >= this.nextSpawn) {
      const cap = boss ? 3 : Math.min(6, 4 + Math.floor(this.words / 12));
      if (this.enemies.length < cap) {
        const roll = this.rand();
        const kind: EnemyKind = this.words >= 4 && roll > .82 ? 'armored' : this.words >= 2 && roll > .55 ? 'runner' : 'normal';
        const side: -1 | 1 = this.countSide(-1) < this.countSide(1) ? -1 : this.countSide(1) < this.countSide(-1) ? 1 : this.rand() < .5 ? -1 : 1;
        const elite = this.arcade && !boss && this.words >= ELITE_FROM_WORDS && !this.enemies.some(enemy => enemy.elite)
          && hashRoll(this.runSequence, this.enemySequence, 17) < .16
          ? ELITE_KINDS[Math.floor(hashRoll(this.runSequence, this.enemySequence, 29) * ELITE_KINDS.length)] : undefined;
        if (!boss && this.words >= 4 && this.clock >= this.nextFormationAt && this.enemies.length <= cap - 2) this.spawnFormation(side);
        else if (elite) this.spawn(elite === 'juggernaut' ? 'armored' : elite === 'sprinter' ? 'runner' : 'normal', side, undefined, true, 'melee', undefined, elite);
        else this.spawn(kind, side);
      }
      // Only spawn frequency ramps. Speed and visible-enemy caps stay bounded.
      this.nextSpawn = this.clock + spawnInterval(this.words);
      this.spawnActorSequence++;
    }
  }

  private updateEnemy(enemy: Enemy, delta: number): void {
      if (this.phase !== 'playing') return;
      if (enemy.kind === 'tank') this.updateBoss(enemy, delta);
      if (this.phase !== 'playing') return;
      const contact = enemy.kind === 'tank' ? 180 : 92;
      const distance = Math.abs(enemy.x - this.playerX);
      const side = enemy.x >= this.playerX ? 1 : -1;
      const specialist = enemy.role === 'ranged' || enemy.role === 'summoner';
      if (enemy.kind !== 'tank' && !specialist && enemy.attackUntil && distance > contact + 8) enemy.attackUntil = 0;
      if (enemy.kind !== 'tank' && (enemy.state === 'resolving' || this.clock < enemy.stunUntil || this.clock < this.freezeUntil || this.clock < (enemy.freezeUntil ?? 0))) return;
      if (specialist) { this.updateSpecialist(enemy, delta); return; }
      const rageBoost = enemy.kind === 'tank' ? 1 + enemy.rage / 250 : 1;
      const slow = enemy.kind !== 'tank' && this.clock < (enemy.slowUntil ?? 0) ? enemy.slowFactor ?? 1 : 1;
      if (distance > contact && !(enemy.kind === 'tank' && enemy.attackUntil)) {
        const destination = enemy.x - side * enemy.speed * rageBoost * slow * delta / 1000;
        enemy.x = clipAtGate(enemy.x, destination, this.worldObjects);
        if (Math.abs(enemy.x - this.playerX) < contact) enemy.x = this.playerX + side * contact;
      }
      if (enemy.kind !== 'tank' && enemy.state === 'alive' && Math.abs(enemy.x - this.playerX) <= contact && this.clock >= enemy.nextAttackAt) {
        if (!enemy.attackUntil) {
          enemy.attackUntil = this.clock + 500;
          enemy.attackKind = 'melee'; enemy.attackTargetX = this.playerX; enemy.attackStartX = enemy.x;
          enemy.attackTargetPlayerId = this.actorId ?? undefined;
          this.emit({ type: 'attack', enemyId: enemy.id, enemyKind: enemy.kind,
            attackKind: 'melee', x: enemy.x, targetX: this.playerX, duration: 500 } satisfies AttackTelegraphEvent);
        } else if (this.clock >= enemy.attackUntil) {
          const damage = this.hurt(enemy.elite === 'sprinter' ? 9 : enemy.elite === 'juggernaut' ? 22 : enemy.kind === 'runner' ? 12 : enemy.kind === 'armored' ? 18 : 15, enemy);
          this.emit({ type: 'attack-impact', enemyId: enemy.id, enemyKind: enemy.kind,
            attackKind: 'melee', x: enemy.x, targetX: this.playerX, hit: damage > 0, damage } satisfies AttackImpactEvent);
          enemy.x += side * (enemy.elite === 'sprinter' ? 200 : 105);
          enemy.nextAttackAt = this.clock + (enemy.elite === 'sprinter' ? 1300 : 1800);
          enemy.attackUntil = 0;
        }
      }

  }

  setMovement(direction: -1 | 0 | 1): void {
    this.movement = this.phase === 'playing' ? direction : 0;
    if (this.movement) this.approachTargetId = null;
  }

  private movePlayer(delta: number): void {
    const facingTarget = this.getTarget();
    const target = this.combatTarget();
    const approach = !this.combatPaused && this.approachTargetId === target?.id && this.queuedLetters.length > 0
      && target && !this.inAttackRange(target) ? Math.sign(target.x - this.playerX) : 0;
    const direction = this.movement || approach;
    if (!direction) return;
    const knightAdvance = this.heroId === 'knight' && this.clock < this.heroGuardUntil
      && facingTarget && direction === Math.sign(facingTarget.x - this.playerX) ? .25 : 0;
    // The finisher leap covers ground several times faster than walking.
    const leap = approach && this.queuedLetters.some(letter => letter.final) ? LEAP_SPEED_BONUS : 0;
    const speed = PLAYER_SPEED * (1 + this.momentum * .03 + (this.clock < this.dashUntil ? .4 : 0) + knightAdvance + leap + this.stacks('swift') * .15);
    let next = Math.max(PLAYER_BOUNDS.min, Math.min(PLAYER_BOUNDS.max,
      this.playerX + direction * speed * delta / 1000));
    if (!this.movement && target) {
      const stop = target.x - direction * attackReach(this.heroId, target.kind);
      next = direction > 0 ? Math.min(next, stop) : Math.max(next, stop);
    }
    for (const enemy of this.enemies) {
      // A completed word is only a pending hit: the body stays solid until actual death.
      if (enemy.hp <= 0 || enemy.kind !== 'tank') continue;
      const radius = 180;
      if (direction > 0 && enemy.x >= this.playerX) {
        next = Math.min(next, Math.max(this.playerX, enemy.x - radius));
      } else if (direction < 0 && enemy.x <= this.playerX) {
        next = Math.max(next, Math.min(this.playerX, enemy.x + radius));
      }
    }
    if (next !== this.playerX) this.lastMovedAt = this.clock;
    this.playerX = next;
  }

  private flankPosition(side: -1 | 1, distance: number): number {
    const viewLeft = cameraTarget(this.playerX);
    const desired = this.playerX + side * distance;
    // At a world boundary the player is off-center; use the camera edge to avoid visible pop-in.
    const outsideView = side < 0 ? Math.min(desired, viewLeft - 60)
      : Math.max(desired, viewLeft + VIEW_WIDTH + 60);
    return Math.max(-60, Math.min(WORLD_WIDTH + 60, outsideView));
  }

  private recycleDistantEnemies(): void {
    const viewers = this.party.size ? this.players.filter(player => player.hp > 0) : [{ id: '', x: this.playerX }];
    for (const enemy of this.enemies) {
      if (enemy.kind === 'tank' || enemy.attackUntil > this.clock) continue;
      if (viewers.some(viewer => Math.abs(enemy.x - viewer.x) <= 1100
        || enemy.x >= cameraTarget(viewer.x) - 100 && enemy.x <= cameraTarget(viewer.x) + VIEW_WIDTH + 100)) continue;
      if (this.party.size ? [...this.party.values()].some(actor => actor.state.targetId === enemy.id && actor.state.input.length > 0)
        : enemy.id === this.targetId && this.input.length > 0) continue;
      if (this.projectiles.some((shot) => shot.enemyId === enemy.id)) continue;
      const nearest = [...viewers].sort((a, b) => Math.abs(a.x - enemy.x) - Math.abs(b.x - enemy.x))[0];
      if (!nearest) continue;
      const reposition = () => { enemy.x = this.flankPosition(enemy.x >= this.playerX ? 1 : -1, 760); };
      if (nearest.id) this.asActor(nearest.id, reposition); else reposition();
    }
  }

  typeKey(rawKey: string): void {
    if (this.phase !== 'playing' || this.hp <= 0 || this.upgradeOffer.length) return;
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
      if (!this.movement) this.approachTargetId = target.id;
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
      // Every letter but the last is a sword wave thrown from where the hero stands. The last
      // letter is the finisher: the hero leaps into reach and cuts the target down up close.
      if (!final) { this.launchLetter(target, { index, glyph: key, final }); return; }
      this.queuedChallengeId = target.challenge.id;
      this.queuedLetters.push({ index, glyph: key, final });
      if (!this.movement) this.approachTargetId = target.id;
      this.releaseMeleeLetter();
      return;
    }
    this.launchLetter(target, { index, glyph: key, final });
  }

  private combatTarget(): CombatTarget | undefined {
    const world = this.getWorldTarget();
    return this.getTarget() ?? (world?.challenge ? { id: -world.id, kind: 'barrel', x: world.x, challenge: world.challenge } : undefined);
  }

  private inAttackRange(target: CombatTarget): boolean {
    return Math.abs(target.x - this.playerX) <= attackReach(this.heroId, target.kind) + .001;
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
    const baseDuration = Math.round(160 + Math.abs(target.x - this.playerX) / 5);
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
      x: target.x, sourceX: this.playerX, glyph: key, duration, effective, firedAt: this.clock, impactAt: this.clock + duration,
      ...(final && getHeroCombat(this.heroId).class === 'melee' ? { finisher: true } : {}) });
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
    const alive = [...this.enemies.filter((enemy) => this.targetAvailable(enemy.id) && (!this.party.size || Math.abs(enemy.x - this.playerX) <= 1000)
      && canTargetEnemy(this.enemies, enemy, this.playerX)),
      ...this.worldObjects.filter(object => object.kind === 'barrel' && object.state === 'active' && !object.resolving
        && this.targetAvailable(-object.id) && Math.abs(object.x - this.playerX) < 760).map(object => ({ id: -object.id, x: object.x }))]
      .sort((left, right) => left.x - right.x);
    if (!alive.length) return;
    const previous = alive.findIndex((enemy) => enemy.id === this.targetId);
    this.chooseTarget(alive[(previous + (direction < 0 ? -1 : 1) + alive.length) % alive.length].id);
  }

  private chargeHeroSkill(target: Enemy): void {
    if (this.phase !== 'playing') return;
    const skill = getHeroSkill(this.heroId);
    const threshold = this.skillThreshold();
    this.heroCharge++;
    if (this.heroCharge < threshold) return;
    this.heroCharge -= threshold;
    this.activateHeroSkill(skill, target);
  }

  private skillThreshold(): number { return Math.max(2, getHeroSkill(this.heroId).threshold - this.stacks('focus')); }

  /** Pick one of the three offered upgrades; the next offer comes at a later milestone. */
  chooseUpgrade(index: number): void {
    if (this.phase !== 'playing' || this.hp <= 0) return;
    const id = this.upgradeOffer[index];
    if (!id) return;
    this.upgrades = { ...this.upgrades, [id]: this.stacks(id) + 1 };
    this.upgradeOffer = [];
    if (id === 'vitality') this.hp = Math.min(this.playerMaxHp(), this.hp + 20);
    const melee = getHeroCombat(this.heroId).class === 'melee';
    this.emit({ type: 'upgrade', x: this.playerX, value: this.stacks(id) });
    this.inform(`Nâng cấp: ${UPGRADES[id].name[melee ? 'melee' : 'ranged']}!`, 2200);
    this.offerUpgradeIfDue();
  }

  private upgradePicks(): number { return Object.values(this.upgrades).reduce((total, stacks) => total + (stacks ?? 0), 0); }

  private offerUpgradeIfDue(): void {
    if (!this.arcade || this.upgradeOffer.length || this.upgradeWords < upgradeMilestone(this.upgradePicks())) return;
    let roll = 0;
    const seed = [this.runSequence, this.upgradePicks(), this.upgradeWords, [...(this.actorId ?? 'solo')].reduce((sum, char) => sum + char.charCodeAt(0), 0)];
    this.upgradeOffer = rollUpgradeOffer(this.upgrades, () => hashRoll(...seed, roll++));
    if (!this.upgradeOffer.length) return;
    this.input = ''; this.clearQueuedAttack();
    this.emit({ type: 'upgrade-offer', x: this.playerX });
    this.inform('LÊN CẤP! Chọn 1 nâng cấp bằng phím 1, 2 hoặc 3.', 4000);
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
    const ordered = [...enemies].sort((a, b) => Math.abs(b.x - this.playerX) - Math.abs(a.x - this.playerX));
    for (const enemy of ordered) {
      const side = Math.sign(enemy.x - this.playerX) || enemy.side;
      const away = Math.abs(enemy.x - this.playerX);
      let limit = side > 0 ? WORLD_WIDTH + 60 - enemy.x : enemy.x + 60;
      for (const other of this.enemies) {
        if (other.id === enemy.id || other.hp <= 0 || (Math.sign(other.x - this.playerX) || other.side) !== side) continue;
        const otherDistance = Math.abs(other.x - this.playerX);
        if (otherDistance >= away) limit = Math.min(limit, Math.max(0, otherDistance - away - 1));
      }
      const pushed = Math.max(0, Math.min(distance, limit));
      if (pushed <= 0) continue;
      enemy.x += side * pushed;
      affected.push(enemy);
    }
    return affected;
  }

  private activateHeroSkill(skill: HeroSkillDefinition, target: Enemy): void {
    // Read the live target before a finishing letter switches selection or kills its word.
    let targetX = target.x;
    const distance = Math.abs(target.x - this.playerX);
    const eligible = this.enemies.filter(enemy => enemy.kind !== 'tank' && canTargetEnemy(this.enemies, enemy, this.playerX));
    const effect = skill.effect;
    let affected: Enemy[] = [], duration = 500, radius = 0, value: number | undefined;
    switch (effect.kind) {
      case 'push-target':
        affected = this.pushEnemies(eligible.filter(enemy => enemy.id === target.id), effect.distance * (distance > 300 ? 2 : 1));
        break;
      case 'stun-area':
        radius = effect.radius; duration = effect.duration;
        if (distance <= 160) { radius = 225; duration = 900; targetX = this.playerX; }
        affected = eligible.filter(enemy => Math.abs(enemy.x - targetX) <= radius);
        for (const enemy of affected) this.blockEnemy(enemy, 'stun', duration);
        break;
      case 'guard':
        duration = effect.duration;
        this.heroGuardUntil = this.clock + duration;
        break;
      case 'ward':
        duration = effect.duration;
        this.heroWardUntil = this.clock + duration;
        this.wardX = this.playerX; radius = 180; targetX = this.playerX;
        break;
      case 'push-line': {
        const side = Math.sign(targetX - this.playerX) || target.side;
        const reach = Math.abs(targetX - this.playerX);
        affected = this.pushEnemies(eligible.filter(enemy => (Math.sign(enemy.x - this.playerX) || enemy.side) === side
          && Math.abs(enemy.x - this.playerX) <= reach), effect.distance * (reach >= 120 ? 1.5 : 1));
        break;
      }
      case 'heal':
        value = Math.min(effect.amount + (this.clock - this.lastMovedAt >= 1000 ? 3 : 0), this.playerMaxHp() - this.hp);
        this.hp += value;
        break;
      case 'slow':
        duration = effect.duration;
        if (this.movement * Math.sign(targetX - this.playerX) < 0) duration += 1000;
        affected = eligible.filter(enemy => enemy.id === target.id);
        for (const enemy of affected) {
          enemy.slowUntil = Math.max(enemy.slowUntil ?? 0, this.clock + duration);
          enemy.slowFactor = effect.factor;
        }
        break;
      case 'repel':
        radius = effect.radius;
        affected = this.pushEnemies(eligible.filter(enemy => Math.abs(enemy.x - this.playerX) <= radius), effect.distance);
        if (affected.length) this.dashUntil = this.clock + 900;
        break;
      case 'freeze-area':
        radius = effect.radius; duration = effect.duration;
        if (distance > 350) { radius = 200; duration = 1200; }
        affected = eligible.filter(enemy => Math.abs(enemy.x - targetX) <= radius);
        for (const enemy of affected) this.blockEnemy(enemy, 'freeze', duration);
        break;
    }
    const defensive = effect.kind === 'guard' || effect.kind === 'ward' || effect.kind === 'heal';
    this.heroActiveUntil = defensive || affected.length ? this.clock + duration : 0;
    this.emit({ type: 'hero-skill', heroId: this.heroId, skillId: skill.id, visualKind: skill.visualKind,
      x: this.playerX, targetX, radius, duration, targets: affected.map(enemy => ({ enemyId: enemy.id, x: enemy.x })),
      value, skillPhase: 'activate' } satisfies HeroSkillEvent);
  }

  pause(): void {
    this.cancelApproach();
    if (this.party.size) { this.movement = 0; return; }
    if (this.phase === 'playing' || this.phase === 'countdown') { this.phase = 'paused'; this.countdown = 0; this.movement = 0; }
  }

  /** Freezes the whole match, party or not. Rooms call it only when no one else is playing. */
  pauseMatch(): void {
    this.cancelApproach(); this.movement = 0;
    if (this.phase === 'playing' || this.phase === 'countdown') { this.phase = 'paused'; this.countdown = 0; }
  }

  resume(): void {
    if (this.phase === 'paused') { this.phase = 'countdown'; this.countdown = 2000; }
  }

  toMenu(): void { this.phase = 'menu'; this.movement = 0; this.clearQueuedAttack(); this.projectiles = []; this.events = []; this.resetHeroSkill(); }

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
      phase: this.phase, hp: this.hp, maxHp: this.playerMaxHp(), playerX: this.playerX, score: this.score, combo: this.combo, bestCombo: this.bestCombo,
      combat: { class: combat.class, range: combat.range, inRange: !!combatTarget && this.inAttackRange(combatTarget),
        approaching: !this.combatPaused && !this.movement && !!combatTarget && this.approachTargetId === combatTarget.id
          && this.queuedLetters.length > 0 && !this.inAttackRange(combatTarget), queued: this.queuedLetters.length,
        leaping: !this.combatPaused && !this.movement && !!combatTarget && this.approachTargetId === combatTarget.id
          && this.queuedLetters.some(letter => letter.final) && !this.inAttackRange(combatTarget) },
      kills: this.kills, words: this.words, elapsed: this.clock, input: this.input, locked: this.input.length > 0,
      jamRemaining: Math.max(0, this.jamUntil - this.clock), countdown: this.countdown, enemyCount: this.enemies.length,
      target: target ? { id: target.id, kind: target.kind, prompt: target.challenge.prompt,
        appearanceId: targetCharacter!.id, name: targetCharacter!.name,
        label: target.elite ? ELITES[target.elite].label : target.kind === 'tank' && target.bossVariant ? BOSSES[target.bossVariant].label : targetCharacter!.label,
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
        appearanceId: bossCharacter!.id, name: bossCharacter!.name, label: boss.bossVariant ? BOSSES[boss.bossVariant].label : bossCharacter!.label } : null,
      upgrades: this.upgradeSnapshot(),
      inventory: { ...this.inventory }, freezeRemaining: Math.max(0, this.freezeUntil - this.clock),
      boostRemaining: Math.max(0, this.boostUntil - this.clock),
      vocabulary: this.vocabularyAvailability(),
      learning: getLearningProgress(this.words),
      momentum: { level: this.momentum, streak: this.momentumStreak, multiplier: 1 + this.momentum * .1,
        remaining: Math.max(0, this.momentumUntil - this.clock) },
      world: { nearby: this.nearbyWorld(), healingProgress: this.party.size ? Math.max(0, ...this.healingProgress.values())
        : this.worldObjects.find(object => object.kind === 'healing-zone' && object.progress > 0)?.progress ?? 0 },
      ...(this.actorId && this.party.has(this.actorId) ? { party: { selfId: this.actorId, players: [...this.players] } } : {}),
      hero: { id: this.heroId, skillName: heroSkill.name, charge: this.heroCharge, threshold: this.skillThreshold(),
        activeRemaining: Math.max(0, this.heroActiveUntil - this.clock) },
      notice: this.clock < this.noticeUntil ? this.notice : '', summary: this.summary,
    };
  }

  private upgradeSnapshot(): NonNullable<Snapshot['upgrades']> {
    const style = getHeroCombat(this.heroId).class === 'melee' ? 'melee' : 'ranged';
    return { offer: this.upgradeOffer.map(id => ({ id, name: UPGRADES[id].name[style], description: UPGRADES[id].description[style] })),
      owned: (Object.entries(this.upgrades) as [UpgradeId, number][]).filter(([, stacks]) => stacks > 0)
        .map(([id, stacks]) => ({ id, name: UPGRADES[id].name[style], stacks })),
      nextAt: upgradeMilestone(this.upgradePicks()) - this.upgradeWords };
  }

  drainEvents(): GameEvent[] { const events = this.events; this.events = []; return events; }

  private getWorldTarget(): WorldObject | undefined {
    return this.worldObjects.find(object => -object.id === this.targetId && object.kind === 'barrel'
      && this.targetAvailable(-object.id) && object.state === 'active' && !object.resolving && object.challenge && Math.abs(object.x - this.playerX) < 800);
  }

  private nearbyWorld(): NonNullable<Snapshot['world']>['nearby'] {
    const object = this.worldObjects.filter(entry => entry.kind !== 'barrel' && entry.state !== 'used'
      && Math.abs(entry.x - this.playerX) <= entry.radius).sort((a, b) => Math.abs(a.x - this.playerX) - Math.abs(b.x - this.playerX))[0];
    return object ? { id: object.id, kind: object.kind, state: object.state, charges: object.charges,
      label: object.kind === 'gate' ? object.state === 'closed' ? 'Mở cổng' : 'Đóng cổng chặn quái' : 'Dừng lại để hồi máu' } : null;
  }

  interactWorld(): void {
    if (this.phase !== 'playing' || this.input) return;
    const nearby = this.nearbyWorld();
    const object = this.worldObjects.find(entry => entry.id === nearby?.id && entry.kind === 'gate');
    if (!object) return;
    object.state = object.state === 'open' ? 'closed' : 'open';
    this.emit({ type: 'world-interact', worldObjectId: object.id, worldKind: object.kind, x: object.x, state: object.state });
    this.inform(object.state === 'closed' ? 'Đã đóng cổng. Quái bị chặn; Boss có thể phá qua.' : 'Đã mở cổng.');
  }

  private updateWorld(delta: number): void {
    for (const object of this.worldObjects) {
      if (object.kind === 'barrel' && object.state === 'idle' && this.words >= 6
        && this.deck.availability.remaining > 2 && Math.abs(object.x - this.playerX) <= 550) {
        const word = this.allocateWords(1)?.[0];
        if (word) { object.challenge = this.challenge(word, 'translate'); object.state = 'active'; }
      }
      if (object.kind !== 'healing-zone' || object.state === 'used') continue;
      if (Math.abs(object.x - this.playerX) > object.radius || this.movement || this.lastMovedAt === this.clock || this.hp >= this.playerMaxHp()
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
        state: object.state, x: object.x, value });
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
    if (previous !== this.momentum) this.emit({ type: 'momentum', value: this.momentum, duration: MOMENTUM_LIFETIME, x: this.playerX });
  }

  private explodeBarrel(object: WorldObject): void {
    object.state = 'used'; object.resolving = false; object.charges = 0;
    const targets = this.enemies.filter(enemy => enemy.kind !== 'tank' && Math.abs(enemy.x - object.x) <= BARREL_RADIUS);
    for (const enemy of targets) {
      this.blockEnemy(enemy, 'stun', 1200);
      // An environmental layer break never consumes/replaces the unfinished word or kills.
      if (enemy.hp > 1 && enemy.state === 'alive') {
        enemy.hp = Math.max(1, enemy.hp - 1);
        const reserved = this.reservations.get(enemy.id);
        if (reserved?.length) this.deck.release([reserved.pop()!]);
        this.emit({ type: 'armor-break', enemyId: enemy.id, x: enemy.x });
      }
    }
    this.pushEnemies(targets, 90);
    this.emit({ type: 'world-explosion', worldObjectId: object.id, worldKind: 'barrel',
      x: object.x, radius: BARREL_RADIUS, duration: 1200, targets: targets.map(enemy => ({ enemyId: enemy.id, x: enemy.x })) });
    this.bornAt.delete(object.challenge!.id); this.revealed.delete(object.challenge!.id);
  }

  private getTarget(): Enemy | undefined { return this.enemies.find((enemy) => enemy.id === this.targetId && this.targetAvailable(enemy.id) && canTargetEnemy(this.enemies, enemy, this.playerX)); }

  private enforceTargetVisibility(): void {
    const live = this.combatTarget();
    if (this.queuedChallengeId !== null && (!live || live.challenge.id !== this.queuedChallengeId)) {
      this.clearQueuedAttack(); this.input = '';
    }
    if (this.targetId !== null && (!this.targetAvailable(this.targetId) || this.targetId < 0 && !this.getWorldTarget())) {
      this.input = ''; this.chooseTarget(null); return;
    }
    const selected = this.enemies.find((enemy) => enemy.id === this.targetId && enemy.state === 'alive');
    if (selected && this.party.size && !this.input && Math.abs(selected.x - this.playerX) > 1000) {
      this.chooseTarget(null); return;
    }
    if (!selected || canTargetEnemy(this.enemies, selected, this.playerX)) return;
    const blocker = this.enemies.filter((enemy) => shieldsFollowers(enemy)
      && Math.sign(enemy.x - this.playerX) === Math.sign(selected.x - this.playerX)
      && Math.abs(enemy.x - this.playerX) < Math.abs(selected.x - this.playerX))
      .sort((a, b) => Math.abs(a.x - this.playerX) - Math.abs(b.x - this.playerX))[0];
    this.input = '';
    this.chooseTarget(blocker && this.targetAvailable(blocker.id) && canTargetEnemy(this.enemies, blocker, this.playerX) ? blocker.id : null);
    if (!this.targetId) this.selectUrgent();
    this.inform('Mục tiêu được lá chắn che chắn. Hãy phá kẻ chắn trước!', 3000);
  }

  private selectUrgent(): void {
    if (this.actorId && (!this.party.get(this.actorId)?.connected || this.hp <= 0)) { this.chooseTarget(null); return; }
    if (this.input.length && (this.getTarget() || this.getWorldTarget())) return;
    const enemy = this.enemies.filter((entry) => this.targetAvailable(entry.id) && (!this.party.size || Math.abs(entry.x - this.playerX) <= 1000)
      && canTargetEnemy(this.enemies, entry, this.playerX)).sort((a, b) => {
      const time = (entry: Enemy) => Math.max(0, Math.abs(entry.x - this.playerX) - (entry.kind === 'tank' ? 180 : 92)) / entry.speed;
      return time(a) - time(b);
    })[0];
    const barrel = this.worldObjects.find(object => object.kind === 'barrel'
      && this.targetAvailable(-object.id) && object.state === 'active' && !object.resolving && Math.abs(object.x - this.playerX) < 760);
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

  private spawn(kind: EnemyKind, side: -1 | 1, x?: number, allowHigherLevels = true, role: EnemyRole = 'melee', formationId?: number, elite?: EliteKind): boolean {
    if (this.countSide(side) >= 3 || this.enemies.length >= MAX_ENEMIES) return false;
    let planned = this.allocateWords(kind === 'tank' ? 9 : kind === 'armored' ? 2 : 1, kind === 'tank' ? 7 : 1, allowHigherLevels);
    if (!planned && kind === 'armored') { kind = 'normal'; planned = this.allocateWords(1); }
    if (!planned) return false;
    const word = planned.shift()!;
    const hp = kind === 'tank' ? 9 : kind === 'armored' ? 2 : 1;
    const bossVariant = kind === 'tank' && this.arcade ? bossVariantFor(DISTRICTS.indexOf(getDistrictAt(this.playerX)), this.bossKills) : undefined;
    const speed = elite === 'sprinter' ? 58 : elite === 'juggernaut' ? 9 : bossVariant === 'ravager' ? 11 : ENEMY_SPEED[kind];
    const spawnX = this.flankPosition(side, 720);
    const appearances = getEnemyCharacters(kind);
    const appearanceId = appearances[this.appearanceSequence[kind] % appearances.length].id;
    const enemy: Enemy = { id: ++this.enemySequence, kind, side, x: x ?? spawnX, speed,
      appearanceId, role: role === 'shield' && kind !== 'armored' ? 'melee' : role, formationId,
      ...(elite ? { elite } : {}), ...(bossVariant ? { bossVariant } : {}),
      hp, maxHp: hp, challenge: this.challenge(word), state: 'alive', stunUntil: 0, immuneUntil: 0,
      attackUntil: 0, nextAttackAt: this.clock + (kind === 'tank' ? 8000 : 0), bossPhase: 1, rage: 0 };
    this.enemies.push(enemy);
    this.appearanceSequence[kind]++;
    this.reservations.set(enemy.id, planned);
    if (kind === 'tank') this.emit({ type: 'boss-warning', enemyId: enemy.id, x: enemy.x });
    if (elite) this.inform(ELITES[elite].notice, 4000);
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
    if (this.stacks('lifesteal') && this.hp > 0) this.hp = Math.min(this.playerMaxHp(), this.hp + 3 * this.stacks('lifesteal'));
    this.upgradeWords++;
    this.offerUpgradeIfDue();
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
    if (added.length) this.emit({ type: 'formation', formationId: id, x: added[0].x,
      role: added[0].role, targets: added.map(enemy => ({ enemyId: enemy.id, x: enemy.x })) });
    this.nextFormationAt = this.clock + 18_000;
  }

  private updateSpecialist(enemy: Enemy, delta: number): void {
    const distance = Math.abs(enemy.x - this.playerX);
    const side = Math.sign(enemy.x - this.playerX) || enemy.side;
    const slow = this.clock < (enemy.slowUntil ?? 0) ? enemy.slowFactor ?? 1 : 1;
    if (!enemy.attackUntil) {
      const desired = enemy.role === 'summoner' ? 430 : 330;
      if (distance > desired + 12 || distance < 220) {
        const direction = distance < 220 ? side : -side;
        enemy.x = clipAtGate(enemy.x, Math.max(-60, Math.min(WORLD_WIDTH + 60,
          enemy.x + direction * enemy.speed * slow * delta / 1000)), this.worldObjects);
      }
    }
    if (this.clock < enemy.nextAttackAt || distance > 620) return;
    if (!enemy.attackUntil) {
      enemy.attackKind = enemy.role === 'summoner' ? 'summon' : 'ranged';
      enemy.attackTargetPlayerId = this.actorId ?? undefined;
      enemy.attackStartX = enemy.x; enemy.attackTargetX = this.playerX;
      enemy.attackUntil = this.clock + (enemy.attackKind === 'summon' ? 1800 : 1300);
      this.emit({ type: 'attack', enemyId: enemy.id, enemyKind: enemy.kind,
        attackKind: enemy.attackKind, role: enemy.role, x: enemy.x, targetX: enemy.attackTargetX,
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
      const targetX = enemy.attackTargetX ?? this.playerX;
      damage = this.hurtArea(10, enemy, x => Math.abs(x - targetX) <= RANGED_RADIUS);
    }
    this.emit({ type: 'attack-impact', enemyId: enemy.id, enemyKind: enemy.kind,
      attackKind: enemy.attackKind, x: enemy.attackStartX ?? enemy.x, targetX: enemy.attackTargetX ?? this.playerX,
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
          worldObjectId: object.id, worldKind: 'barrel', x: object.x, glyph: shot.glyph,
          duration: 0, firedAt: shot.firedAt, impactAt: this.clock });
        if (shot.final) this.explodeBarrel(object);
        return;
      }
      const enemy = this.enemies.find((entry) => entry.id === shot.enemyId && entry.challenge.id === shot.challengeId);
      if (!enemy) return;
      let appliedStun = 0;
      // A juggernaut ignores ordinary letters; only the word's closing strike moves it.
      const unshaken = enemy.elite === 'juggernaut' && !shot.final;
      if (shot.effective && enemy.kind !== 'tank' && !unshaken) {
        const previousBlock = Math.max(this.clock, enemy.stunUntil, this.freezeUntil, enemy.freezeUntil ?? 0);
        enemy.stunUntil = Math.max(enemy.stunUntil, this.clock + STUN_MS[enemy.kind]);
        enemy.immuneUntil = 0;
        appliedStun = STUN_MS[enemy.kind];
        this.holdAttack(enemy, Math.max(previousBlock, enemy.stunUntil) - previousBlock);
      }
      if (shot.effective) this.applyHitUpgrades(enemy);
      if (shot.effective) this.emit({ type: 'hit', shotId: shot.shotId, challengeId: shot.challengeId,
        enemyId: enemy.id, x: enemy.x, glyph: shot.glyph, effective: true,
        duration: appliedStun, firedAt: shot.firedAt, impactAt: this.clock });
      if (!shot.final) return;
      const clean = !enemy.challenge.mistakes && !enemy.challenge.assisted && this.stacks('clean-crit') > 0;
      const damage = (this.clock < this.boostUntil ? 2 : 1) + (clean ? 1 : 0);
      if (clean && enemy.hp > 1) this.inform('CHÍ MẠNG! Từ sạch phá giáp ngay.', 1400);
      this.applyFinishUpgrades(enemy);
      // A boosted word may break two layers, but it may never skip the Boss Final Strike.
      enemy.hp = enemy.kind === 'tank' && enemy.hp > 1
        ? Math.max(1, enemy.hp - damage) : Math.max(0, enemy.hp - damage);
      if (!enemy.hp) { this.kill(enemy); return; }
      if (enemy.elite === 'juggernaut') this.pushEnemies([enemy], 120);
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
      this.emit({ type: 'armor-break', enemyId: enemy.id, x: enemy.x });
      if (previousPhase !== enemy.bossPhase) {
        this.emit({ type: 'boss-phase', enemyId: enemy.id, x: enemy.x });
        this.inform(`${(enemy.bossVariant ?? 'tank') === 'tank' ? 'Tank' : 'Boss'} chuyển phase ${enemy.bossPhase}! Quan sát đòn đập đất.`, 3500);
      }
      if (final) {
        this.finalUntil.set(enemy.id, this.clock + 16_000);
        this.inform('FINAL STRIKE · Hoàn thành từ mới trong 16 giây!', 7000);
      }
  }

  private applyHitUpgrades(enemy: Enemy): void {
    if (this.stacks('frost') && enemy.kind !== 'tank') {
      enemy.slowUntil = Math.max(enemy.slowUntil ?? 0, this.clock + 1500);
      enemy.slowFactor = Math.min(enemy.slowFactor ?? 1, .65);
    }
    const pierce = this.stacks('pierce');
    if (!pierce) return;
    const nearby = this.enemies.filter(other => other.id !== enemy.id && other.kind !== 'tank' && other.state === 'alive'
      && other.elite !== 'juggernaut' && Math.abs(other.x - enemy.x) <= 220)
      .sort((a, b) => Math.abs(a.x - enemy.x) - Math.abs(b.x - enemy.x)).slice(0, pierce);
    for (const other of nearby) this.blockEnemy(other, 'stun', 280);
  }

  private applyFinishUpgrades(enemy: Enemy): void {
    const shock = this.stacks('shockwave');
    if (!shock) return;
    this.pushEnemies(this.enemies.filter(other => other.id !== enemy.id && other.kind !== 'tank'
      && Math.abs(other.x - enemy.x) <= 200), 70 * shock);
  }

  private updateBoss(enemy: Enemy, delta: number): void {
    const variant = enemy.bossVariant ?? 'tank';
    enemy.rage = Math.min(100, enemy.rage + delta * (variant === 'furnace' ? .0027 : .0018));
    if (enemy.state === 'alive' && this.finalUntil.has(enemy.id) && this.clock >= this.finalUntil.get(enemy.id)!) {
      this.hurt(18, enemy);
      this.finalUntil.set(enemy.id, this.clock + 16_000);
      this.inform('Final Strike quá giờ! Boss phản công. Tiếp tục hoàn thành từ.');
    }
    if (this.phase !== 'playing') return;
    if (enemy.rage >= 100 && !enemy.attackUntil) enemy.nextAttackAt = Math.min(enemy.nextAttackAt, this.clock);
    if (this.clock < enemy.nextAttackAt) return;
    if (!enemy.attackUntil) {
      const sequence = enemy.attackSequence ?? 0;
      enemy.attackKind = variant === 'ravager' ? (enemy.bossPhase >= 2 && sequence % 3 === 2 ? 'slam' : 'charge')
        : variant === 'brood' ? (sequence % 2 === 0 ? 'summon' : enemy.bossPhase >= 2 ? 'charge' : 'slam')
          : variant === 'furnace' ? (sequence % 2 === 0 ? 'ranged' : 'slam')
            : enemy.bossPhase >= 2 && sequence % 2 === 1 ? 'charge' : 'slam';
      enemy.attackSequence = (enemy.attackSequence ?? 0) + 1;
      enemy.attackStartX = enemy.x;
      enemy.attackTargetPlayerId = this.actorId ?? undefined;
      enemy.attackTargetX = enemy.attackKind === 'charge' || enemy.attackKind === 'ranged' ? this.playerX : enemy.x;
      enemy.attackUntil = this.clock + (enemy.bossPhase === 3 ? 1100 : 1500);
      this.emit({ type: 'attack', enemyId: enemy.id, enemyKind: enemy.kind, x: enemy.x,
        attackKind: enemy.attackKind, targetX: enemy.attackTargetX, duration: enemy.attackUntil - this.clock,
        radius: enemy.attackKind === 'charge' ? CHARGE_RADIUS : enemy.attackKind === 'ranged' ? FURNACE_RADIUS : BOSS_SLAM_RANGE,
        ...(enemy.attackKind === 'charge' ? { laneFrom: enemy.x, laneTo: enemy.attackTargetX } : {}), bossPhase: enemy.bossPhase } satisfies AttackTelegraphEvent);
      this.inform(enemy.attackKind === 'charge' ? variant === 'tank' ? 'Tank khóa đường lao — chạy khỏi vạch báo!' : 'Boss khóa đường lao — chạy khỏi vạch báo!'
        : enemy.attackKind === 'summon' ? 'Mẹ Bầy gào gọi đàn — sắp có thêm zombie!'
          : enemy.attackKind === 'ranged' ? 'Lò Thiêu nhắm lửa vào chỗ bạn — di chuyển ngay!' : variant === 'tank' ? 'Tank giơ tay — sắp đập đất!' : 'Boss giơ tay — sắp đập đất!', 1500);
    } else if (this.clock >= enemy.attackUntil && (enemy.attackKind === 'summon' || enemy.attackKind === 'ranged')) {
      let damage = 0;
      const targetX = enemy.attackTargetX ?? this.playerX;
      if (enemy.attackKind === 'summon' && enemy.state === 'alive') {
        for (const offset of [-90, 90]) {
          if (this.enemies.filter(other => other.kind !== 'tank').length >= 3) break;
          this.spawn('normal', enemy.x + offset >= this.playerX ? 1 : -1, enemy.x + offset);
        }
      } else if (enemy.state === 'alive') {
        damage = this.hurtArea(enemy.bossPhase === 3 ? 16 : 13, enemy, x => Math.abs(x - targetX) <= FURNACE_RADIUS);
      }
      this.emit({ type: 'attack-impact', enemyId: enemy.id, enemyKind: enemy.kind, attackKind: enemy.attackKind,
        x: enemy.attackStartX ?? enemy.x, targetX, hit: damage > 0, damage,
        radius: enemy.attackKind === 'ranged' ? FURNACE_RADIUS : 0, bossPhase: enemy.bossPhase } satisfies AttackImpactEvent);
      enemy.attackUntil = 0;
      enemy.rage = Math.max(0, enemy.rage - 30);
      enemy.nextAttackAt = this.clock + (enemy.bossPhase === 3 ? 6000 : 8000);
    } else if (this.clock >= enemy.attackUntil) {
      const from = enemy.attackStartX ?? enemy.x;
      const targetX = enemy.attackTargetX ?? (enemy.attackKind === 'charge' ? this.playerX : enemy.x);
      const charge = enemy.attackKind === 'charge';
      const damage = enemy.state === 'alive' ? this.hurtArea(enemy.bossPhase === 3 ? 16 : 12, enemy,
        x => charge ? insideLane(x, from, targetX, CHARGE_RADIUS) : Math.abs(targetX - x) <= BOSS_SLAM_RANGE) : 0;
      if (charge && enemy.state === 'alive') {
        let destination = targetX;
        const bodies = this.party.size ? this.players.filter(player => player.hp > 0).map(player => player.x) : [this.playerX];
        for (const x of bodies) {
          if (from > targetX && x <= from && x >= targetX - 180) destination = Math.min(from, Math.max(destination, x + 180));
          if (from < targetX && x >= from && x <= targetX + 180) destination = Math.max(from, Math.min(destination, x - 180));
        }
        enemy.x = Math.max(-60, Math.min(WORLD_WIDTH + 60, destination));
        for (const gate of this.worldObjects) if (gate.kind === 'gate' && gate.state === 'closed' && insideLane(gate.x, from, enemy.x, 5)) {
          gate.state = 'open'; this.emit({ type: 'world-interact', worldObjectId: gate.id, worldKind: gate.kind, x: gate.x, state: gate.state });
        }
      }
      this.emit({ type: 'attack-impact', enemyId: enemy.id, enemyKind: enemy.kind,
        attackKind: charge ? 'charge' : 'slam', x: from, targetX, hit: damage > 0, damage,
        ...(charge ? { laneFrom: from, laneTo: targetX } : {}),
        radius: charge ? CHARGE_RADIUS : BOSS_SLAM_RANGE, bossPhase: enemy.bossPhase } satisfies AttackImpactEvent);
      enemy.attackUntil = 0;
      enemy.rage = Math.max(0, enemy.rage - 30);
      enemy.nextAttackAt = this.clock + (variant === 'ravager' ? (enemy.bossPhase === 3 ? 5000 : 7000) : enemy.bossPhase === 3 ? 7000 : 10_000);
    }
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
    this.emit({ type: 'enemy-death', enemyId: enemy.id, x: enemy.x });
    // Replenish a cleared flank promptly rather than leaving a long empty timer after a kill.
    this.nextSpawn = Math.min(this.nextSpawn, this.clock + 1200);
    if (enemy.kind === 'tank') {
      this.bossKills++;
      this.score += 1000;
      if (this.hp > 0) this.hp = Math.min(this.playerMaxHp(), this.hp + 20);
      this.nextBoss = this.clock + 180_000;
      this.emit({ type: 'boss-defeat', enemyId: enemy.id, x: enemy.x });
      this.inform(BOSSES[enemy.bossVariant ?? 'tank'].defeat, 6000);
    }
    const available = (['health', 'freeze', 'damage', 'shield'] as ItemKind[]).filter((item) => this.inventory[item] < 5);
    if (enemy.elite === 'splitter') {
      const before = this.enemies.length;
      for (const offset of [-55, 55]) this.spawn('runner', enemy.x + offset >= this.playerX ? 1 : -1, enemy.x + offset);
      if (this.enemies.length > before) this.inform('Phân bào tách đôi! Hai zombie chạy nhanh lao tới.', 2200);
    }
    if (available.length && this.rand() < lootChanceFor(enemy.challenge.word) + this.stacks('scavenger') * .12) {
      const item = available[Math.floor(this.rand() * available.length)];
      this.inventory[item]++;
      this.emit({ type: 'pickup', item, enemyId: enemy.id, x: enemy.x });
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
        x: this.playerX, targetX: source.x, radius: 0, duration: 500, value: amount,
        targets: [{ enemyId: source.id, x: source.x }], skillPhase: 'block' } satisfies HeroSkillEvent);
      return 0;
    }
    if (this.clock < this.heroWardUntil && Math.abs(this.playerX - this.wardX) <= 180) {
      const effect = getHeroSkill(this.heroId).effect;
      if (effect.kind === 'ward') amount = Math.round(amount * (1 - effect.reduction) * 100) / 100;
    }
    const before = this.hp;
    if (this.damageMode === 'one-hit' && amount > 0) amount = before;
    this.hp = Math.max(0, this.hp - amount);
    const damage = before - this.hp;
    this.emit({ type: 'player-hurt', duration: 400, enemyId: source.id,
      enemyKind: source.kind, sourceX: source.x, x: this.playerX, damage });
    if (this.hp === 0) {
      this.chooseTarget(null); this.input = ''; this.movement = 0;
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
    this.movement = 0;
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
