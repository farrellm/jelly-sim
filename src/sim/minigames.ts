import { NEED_MAX, NEED_MIN, stageForLevel, xpForLevel } from './constants';
import { clamp, getNeedFloor } from './needs';
import { nextInt, nextRandom, normalizeSeed } from './rng';
import type {
  DispatchResult,
  GameMode,
  GameState,
  GumdropStats,
  JellyBeanEntity,
  LifeStage,
  MinigamesState,
  SimEvent,
} from './types';

function awardMiniGameXp(
  bean: JellyBeanEntity,
  xpGain: number,
): { bean: JellyBeanEntity; leveledUp: boolean; newLevel: number; newStage: LifeStage } {
  const safeGain = Math.max(0, Math.floor(xpGain));
  if (safeGain === 0) {
    return { bean, leveledUp: false, newLevel: bean.level, newStage: bean.stage };
  }

  let level = bean.level;
  let xp = bean.xp + safeGain;
  let leveledUp = false;

  while (xp >= xpForLevel(level)) {
    xp -= xpForLevel(level);
    level += 1;
    leveledUp = true;
  }

  const stage = stageForLevel(level);
  return {
    bean: { ...bean, level, xp, stage },
    leveledUp,
    newLevel: level,
    newStage: stage,
  };
}

export type GumdropLane = 0 | 1 | 2;
export type GumdropColorId = 'cherry' | 'blueberry' | 'lime' | 'lemon';
export type GumdropItemKind = 'gumdrop' | 'rainbow' | 'sour_bomb';

export interface GumdropColorVisual {
  id: GumdropColorId;
  label: string;
  fill: string;
  highlight: string;
  border: string;
}

export const GUMDROP_COLORS: readonly GumdropColorId[] = [
  'cherry',
  'blueberry',
  'lime',
  'lemon',
];

export const GUMDROP_COLOR_VISUALS: Readonly<Record<GumdropColorId, GumdropColorVisual>> = {
  cherry: {
    id: 'cherry',
    label: 'Cherry Pink',
    fill: '#ff4d84',
    highlight: '#ffb3cb',
    border: '#c7255a',
  },
  blueberry: {
    id: 'blueberry',
    label: 'Berry Blue',
    fill: '#3b9eff',
    highlight: '#b0dcff',
    border: '#1969c7',
  },
  lime: {
    id: 'lime',
    label: 'Sour Lime',
    fill: '#34d17b',
    highlight: '#aef5cc',
    border: '#19874a',
  },
  lemon: {
    id: 'lemon',
    label: 'Popcorn Gold',
    fill: '#ffb703',
    highlight: '#ffe89e',
    border: '#c27c00',
  },
};

/**
 * Balancing parameters for the 45-second one-thumb Gumdrop Challenge mini-game
 * (DESIGN.md §3.8, PLAN.md PR-16).
 */
export const GUMDROP_CONFIG = {
  durationSec: 45,
  laneCount: 3,
  trampolineY: 0.84,
  catchZoneMinY: 0.76,
  catchZoneMaxY: 0.93,
  despawnY: 1.05,

  baseFallSpeed: 0.34,
  maxFallSpeed: 0.56,
  babyModeSpeedMultiplier: 1.28,

  baseSpawnIntervalSec: 0.82,
  minSpawnIntervalSec: 0.44,
  babyModeSpawnMultiplier: 0.84,

  matchColorChance: 0.46,
  rainbowChance: 0.07,
  baseBombChance: 0.17,
  maxBombChance: 0.27,
  babyModeBombBonus: 0.06,
  doubleDropChance: 0.24,

  matchBasePoints: 30,
  rainbowBasePoints: 50,
  offColorBasePoints: 10,
  bombDodgeBonus: 5,
  bombScorePenalty: 45,
  bombStunSec: 0.42,
  comboStepSize: 3,
  comboMultiplierStep: 0.5,
  maxComboMultiplier: 4.0,

  minBeanBucks: 4,
  maxBeanBucks: 12,
  minJellyCoins: 30,
  maxJellyCoins: 100,
  minXp: 25,
  maxXp: 85,
  targetMasteryScore: 1450,
  moodRestoreOnFinish: 12,
  angerReliefOnFinish: 8,
} as const;

export interface FallingGumdrop {
  id: number;
  lane: GumdropLane;
  /** Normalized vertical coordinate: 0 = top spawn edge, 1 = bottom edge. */
  y: number;
  speed: number;
  kind: GumdropItemKind;
  color: GumdropColorId;
  radius: number;
  wobblePhase: number;
}

export type GumdropFeedbackType =
  | 'match'
  | 'rainbow'
  | 'sweet'
  | 'bomb'
  | 'miss'
  | 'finish';

export interface GumdropFeedbackEvent {
  type: GumdropFeedbackType;
  lane: GumdropLane;
  pointsDelta: number;
  combo: number;
  multiplier: number;
}

export interface GumdropRunState {
  phase: 'playing' | 'finished';
  mode: GameMode;
  targetColor: GumdropColorId;
  flavorId: string;
  durationSec: number;
  elapsedSec: number;
  remainingSec: number;
  playerLane: GumdropLane;
  score: number;
  combo: number;
  maxCombo: number;
  matchedCount: number;
  caughtCount: number;
  missedMatchCount: number;
  bombsHit: number;
  bombsDodged: number;
  stunRemainingSec: number;
  trampolineBounce: number;
  spawnCooldownSec: number;
  nextItemId: number;
  rngState: number;
  items: FallingGumdrop[];
}

export interface GumdropStepResult {
  state: GumdropRunState;
  events: GumdropFeedbackEvent[];
}

export interface GumdropRewardSummary {
  beanBucks: number;
  jellyCoins: number;
  xp: number;
  grade: 'Sweet Start' | 'Sugar Star' | 'Candy Pro' | 'Gumdrop Legend';
}

export interface CreateGumdropRunOptions {
  flavorId?: string;
  mode?: GameMode;
  seed?: number;
  durationSec?: number;
}

export interface GumdropCompletionInput {
  score: number;
  maxCombo: number;
  matchedCount: number;
  caughtCount: number;
  bombsHit: number;
  durationSec: number;
  beanId?: string;
}

export function createInitialGumdropStats(): GumdropStats {
  return {
    highScore: 0,
    bestCombo: 0,
    runsCompleted: 0,
    totalBeanBucksEarned: 0,
  };
}

export function createInitialMinigamesState(): MinigamesState {
  return {
    gumdrop: createInitialGumdropStats(),
  };
}

/**
 * Maps any Jelly Bean flavor ID to one of the 4 bright Gumdrop Challenge target colors.
 */
export function getGumdropColorForFlavor(flavorId: string): GumdropColorId {
  const normalized = flavorId.toLowerCase();
  if (
    normalized.includes('blue') ||
    normalized.includes('berry') ||
    normalized.includes('frost') ||
    normalized.includes('rain')
  ) {
    return 'blueberry';
  }
  if (
    normalized.includes('lime') ||
    normalized.includes('mint') ||
    normalized.includes('watermelon') ||
    normalized.includes('green') ||
    normalized.includes('apple')
  ) {
    return 'lime';
  }
  if (
    normalized.includes('popcorn') ||
    normalized.includes('lemon') ||
    normalized.includes('gold') ||
    normalized.includes('butter') ||
    normalized.includes('honey') ||
    normalized.includes('banana')
  ) {
    return 'lemon';
  }
  return 'cherry';
}

export function getGumdropColorVisual(color: GumdropColorId): GumdropColorVisual {
  return GUMDROP_COLOR_VISUALS[color];
}

/**
 * Computes the active combo multiplier (1.0x up to 4.0x in 0.5x steps every 3 matches).
 */
export function getGumdropComboMultiplier(combo: number): number {
  const safeCombo = Math.max(0, Math.floor(combo));
  const steps = Math.floor(safeCombo / GUMDROP_CONFIG.comboStepSize);
  return Math.min(
    GUMDROP_CONFIG.maxComboMultiplier,
    1 + steps * GUMDROP_CONFIG.comboMultiplierStep,
  );
}

/**
 * Reliably converts a completed 45s Gumdrop Challenge run into:
 * - `4–12 Bean Bucks` (DESIGN.md §3.8, PLAN.md PR-16)
 * - `30–100 Jelly Coins`
 * - `25–85 XP`
 */
export function calculateGumdropRewards(input: {
  score: number;
  maxCombo: number;
  matchedCount: number;
  bombsHit?: number;
}): GumdropRewardSummary {
  const safeScore = Math.max(0, Math.floor(input.score));
  const safeCombo = Math.max(0, Math.floor(input.maxCombo));
  const safeMatched = Math.max(0, Math.floor(input.matchedCount));
  const safeBombs = Math.max(0, Math.floor(input.bombsHit ?? 0));

  // Weighted mastery ratio in [0, 1] rewarding score, flavor combo mastery, and clean dodging
  const scoreRatio = Math.min(1, safeScore / GUMDROP_CONFIG.targetMasteryScore);
  const comboBonus = Math.min(0.18, safeCombo * 0.012);
  const matchBonus = Math.min(0.12, safeMatched * 0.005);
  const bombPenalty = Math.min(0.14, safeBombs * 0.025);
  const mastery = clamp(scoreRatio * 0.8 + comboBonus + matchBonus - bombPenalty, 0, 1);

  const beanBucks = Math.round(
    GUMDROP_CONFIG.minBeanBucks +
      mastery * (GUMDROP_CONFIG.maxBeanBucks - GUMDROP_CONFIG.minBeanBucks),
  );
  const jellyCoins = Math.round(
    GUMDROP_CONFIG.minJellyCoins +
      mastery * (GUMDROP_CONFIG.maxJellyCoins - GUMDROP_CONFIG.minJellyCoins),
  );
  const xp = Math.round(
    GUMDROP_CONFIG.minXp + mastery * (GUMDROP_CONFIG.maxXp - GUMDROP_CONFIG.minXp),
  );

  let grade: GumdropRewardSummary['grade'] = 'Sweet Start';
  if (beanBucks >= 11) {
    grade = 'Gumdrop Legend';
  } else if (beanBucks >= 8) {
    grade = 'Candy Pro';
  } else if (beanBucks >= 6) {
    grade = 'Sugar Star';
  }

  return {
    beanBucks: clamp(beanBucks, GUMDROP_CONFIG.minBeanBucks, GUMDROP_CONFIG.maxBeanBucks),
    jellyCoins: clamp(jellyCoins, GUMDROP_CONFIG.minJellyCoins, GUMDROP_CONFIG.maxJellyCoins),
    xp: clamp(xp, GUMDROP_CONFIG.minXp, GUMDROP_CONFIG.maxXp),
    grade,
  };
}

/**
 * Creates a fresh deterministic 45-second Gumdrop Challenge run state.
 */
export function createGumdropRun(options: CreateGumdropRunOptions = {}): GumdropRunState {
  const flavorId = options.flavorId ?? 'classic_cherry';
  const mode: GameMode = options.mode ?? 'regular';
  const durationSec = Math.max(
    1,
    Math.round(options.durationSec ?? GUMDROP_CONFIG.durationSec),
  );
  const seed = normalizeSeed(options.seed ?? 0x67756d64);

  return {
    phase: 'playing',
    mode,
    targetColor: getGumdropColorForFlavor(flavorId),
    flavorId,
    durationSec,
    elapsedSec: 0,
    remainingSec: durationSec,
    playerLane: 1,
    score: 0,
    combo: 0,
    maxCombo: 0,
    matchedCount: 0,
    caughtCount: 0,
    missedMatchCount: 0,
    bombsHit: 0,
    bombsDodged: 0,
    stunRemainingSec: 0,
    trampolineBounce: 0,
    spawnCooldownSec: 0.25,
    nextItemId: 1,
    rngState: seed,
    items: [],
  };
}

export function setGumdropLane(run: GumdropRunState, lane: GumdropLane): GumdropRunState {
  if (run.phase !== 'playing' || run.playerLane === lane) {
    return run;
  }
  return {
    ...run,
    playerLane: lane,
  };
}

export function shiftGumdropLane(run: GumdropRunState, delta: -1 | 1): GumdropRunState {
  const nextLane = clamp(run.playerLane + delta, 0, 2) as GumdropLane;
  return setGumdropLane(run, nextLane);
}

function pickOffColor(targetColor: GumdropColorId, rngState: number): {
  color: GumdropColorId;
  nextState: number;
} {
  const others = GUMDROP_COLORS.filter((c) => c !== targetColor);
  const roll = nextInt(rngState, 0, others.length - 1);
  return {
    color: others[roll.value] ?? others[0]!,
    nextState: roll.nextState,
  };
}

function spawnWave(
  run: GumdropRunState,
  progress: number,
  rngStart: number,
  nextIdStart: number,
): { items: FallingGumdrop[]; rngState: number; nextItemId: number } {
  let rng = rngStart;
  let nextId = nextIdStart;
  const spawned: FallingGumdrop[] = [];

  const speedMult = run.mode === 'baby' ? GUMDROP_CONFIG.babyModeSpeedMultiplier : 1;
  const baseSpeed =
    (GUMDROP_CONFIG.baseFallSpeed +
      progress * (GUMDROP_CONFIG.maxFallSpeed - GUMDROP_CONFIG.baseFallSpeed)) *
    speedMult;

  const bombChance = Math.min(
    0.36,
    GUMDROP_CONFIG.baseBombChance +
      progress * (GUMDROP_CONFIG.maxBombChance - GUMDROP_CONFIG.baseBombChance) +
      (run.mode === 'baby' ? GUMDROP_CONFIG.babyModeBombBonus : 0),
  );

  // Decide whether to spawn 1 or 2 lanes in this wave (never 3 simultaneous bombs)
  const doubleRoll = nextRandom(rng);
  rng = doubleRoll.nextState;
  const waveSize =
    progress > 0.12 && doubleRoll.value < GUMDROP_CONFIG.doubleDropChance + progress * 0.18
      ? 2
      : 1;

  const availableLanes: GumdropLane[] = [0, 1, 2];
  let bombsInWave = 0;

  for (let i = 0; i < waveSize; i += 1) {
    const laneRoll = nextInt(rng, 0, availableLanes.length - 1);
    rng = laneRoll.nextState;
    const lane = availableLanes.splice(laneRoll.value, 1)[0] ?? 1;

    const kindRoll = nextRandom(rng);
    rng = kindRoll.nextState;

    let kind: GumdropItemKind = 'gumdrop';
    let color: GumdropColorId = run.targetColor;

    // Guarantee at most 1 sour bomb per wave so the player always has safe lanes
    if (bombsInWave === 0 && kindRoll.value < bombChance) {
      kind = 'sour_bomb';
      bombsInWave += 1;
    } else if (kindRoll.value < bombChance + GUMDROP_CONFIG.rainbowChance) {
      kind = 'rainbow';
      color = run.targetColor;
    } else {
      const colorRoll = nextRandom(rng);
      rng = colorRoll.nextState;
      if (colorRoll.value < GUMDROP_CONFIG.matchColorChance) {
        color = run.targetColor;
      } else {
        const picked = pickOffColor(run.targetColor, rng);
        color = picked.color;
        rng = picked.nextState;
      }
    }

    const speedJitterRoll = nextRandom(rng);
    rng = speedJitterRoll.nextState;
    const speedJitter = 0.92 + speedJitterRoll.value * 0.18;

    const phaseRoll = nextRandom(rng);
    rng = phaseRoll.nextState;

    spawned.push({
      id: nextId,
      lane,
      y: i === 0 ? -0.05 : -0.14,
      speed: baseSpeed * speedJitter,
      kind,
      color,
      radius: kind === 'sour_bomb' ? 0.044 : 0.048,
      wobblePhase: phaseRoll.value * Math.PI * 2,
    });
    nextId += 1;
  }

  return { items: spawned, rngState: rng, nextItemId: nextId };
}

/**
 * Advances the Gumdrop Challenge mini-game by `dtSeconds` deterministically.
 */
export function stepGumdropRun(run: GumdropRunState, dtSeconds: number): GumdropStepResult {
  if (run.phase !== 'playing' || !Number.isFinite(dtSeconds) || dtSeconds <= 0) {
    return { state: run, events: [] };
  }

  const dt = Math.min(0.1, dtSeconds);
  const nextElapsed = Math.min(run.durationSec, run.elapsedSec + dt);
  const nextRemaining = Math.max(0, run.durationSec - nextElapsed);
  const progress = clamp(nextElapsed / run.durationSec, 0, 1);

  let score = run.score;
  let combo = run.combo;
  let maxCombo = run.maxCombo;
  let matchedCount = run.matchedCount;
  let caughtCount = run.caughtCount;
  let missedMatchCount = run.missedMatchCount;
  let bombsHit = run.bombsHit;
  let bombsDodged = run.bombsDodged;
  let stunRemainingSec = Math.max(0, run.stunRemainingSec - dt);
  let trampolineBounce = Math.max(0, run.trampolineBounce - dt * 3.8);
  let spawnCooldownSec = run.spawnCooldownSec - dt;
  let rngState = run.rngState;
  let nextItemId = run.nextItemId;

  const events: GumdropFeedbackEvent[] = [];
  const survivingItems: FallingGumdrop[] = [];

  for (const item of run.items) {
    const nextY = item.y + item.speed * dt;

    // Check catch collision with the bouncy jelly trampoline in player's lane
    const inCatchBand =
      nextY >= GUMDROP_CONFIG.catchZoneMinY && nextY <= GUMDROP_CONFIG.catchZoneMaxY;

    if (inCatchBand && item.lane === run.playerLane) {
      if (item.kind === 'sour_bomb') {
        bombsHit += 1;
        combo = 0;
        const penalty = Math.min(score, GUMDROP_CONFIG.bombScorePenalty);
        score = Math.max(0, score - GUMDROP_CONFIG.bombScorePenalty);
        stunRemainingSec = GUMDROP_CONFIG.bombStunSec;
        trampolineBounce = 0.35;
        events.push({
          type: 'bomb',
          lane: item.lane,
          pointsDelta: -penalty,
          combo: 0,
          multiplier: 1,
        });
      } else if (item.kind === 'rainbow') {
        combo += 1;
        maxCombo = Math.max(maxCombo, combo);
        matchedCount += 1;
        caughtCount += 1;
        const mult = getGumdropComboMultiplier(combo);
        const gained = Math.round(GUMDROP_CONFIG.rainbowBasePoints * mult);
        score += gained;
        trampolineBounce = 1.0;
        events.push({
          type: 'rainbow',
          lane: item.lane,
          pointsDelta: gained,
          combo,
          multiplier: mult,
        });
      } else if (item.color === run.targetColor) {
        combo += 1;
        maxCombo = Math.max(maxCombo, combo);
        matchedCount += 1;
        caughtCount += 1;
        const mult = getGumdropComboMultiplier(combo);
        const gained = Math.round(GUMDROP_CONFIG.matchBasePoints * mult);
        score += gained;
        trampolineBounce = 0.85;
        events.push({
          type: 'match',
          lane: item.lane,
          pointsDelta: gained,
          combo,
          multiplier: mult,
        });
      } else {
        // Off-color sweet gumdrop: gentle +10 points, breaks color-match streak
        combo = 0;
        caughtCount += 1;
        score += GUMDROP_CONFIG.offColorBasePoints;
        trampolineBounce = 0.5;
        events.push({
          type: 'sweet',
          lane: item.lane,
          pointsDelta: GUMDROP_CONFIG.offColorBasePoints,
          combo: 0,
          multiplier: 1,
        });
      }
      continue;
    }

    // Past the bottom edge -> resolve miss or bomb dodge
    if (nextY >= GUMDROP_CONFIG.despawnY) {
      if (item.kind === 'sour_bomb') {
        bombsDodged += 1;
        score += GUMDROP_CONFIG.bombDodgeBonus;
      } else if (item.kind === 'rainbow' || item.color === run.targetColor) {
        missedMatchCount += 1;
        if (combo > 0) {
          combo = 0;
          events.push({
            type: 'miss',
            lane: item.lane,
            pointsDelta: 0,
            combo: 0,
            multiplier: 1,
          });
        }
      }
      continue;
    }

    survivingItems.push({
      ...item,
      y: nextY,
    });
  }

  // Spawn new waves until final 1.2s of the round so players can finish catching what's on screen
  if (nextRemaining > 1.2 && spawnCooldownSec <= 0) {
    const wave = spawnWave(run, progress, rngState, nextItemId);
    survivingItems.push(...wave.items);
    rngState = wave.rngState;
    nextItemId = wave.nextItemId;

    const spawnScale = run.mode === 'baby' ? GUMDROP_CONFIG.babyModeSpawnMultiplier : 1;
    const interval =
      (GUMDROP_CONFIG.baseSpawnIntervalSec -
        progress * (GUMDROP_CONFIG.baseSpawnIntervalSec - GUMDROP_CONFIG.minSpawnIntervalSec)) *
      spawnScale;
    spawnCooldownSec = Math.max(0.32, interval);
  }

  const finished = nextRemaining <= 0;
  if (finished) {
    events.push({
      type: 'finish',
      lane: run.playerLane,
      pointsDelta: 0,
      combo,
      multiplier: getGumdropComboMultiplier(combo),
    });
  }

  return {
    state: {
      ...run,
      phase: finished ? 'finished' : 'playing',
      elapsedSec: nextElapsed,
      remainingSec: nextRemaining,
      score,
      combo,
      maxCombo,
      matchedCount,
      caughtCount,
      missedMatchCount,
      bombsHit,
      bombsDodged,
      stunRemainingSec,
      trampolineBounce,
      spawnCooldownSec,
      nextItemId,
      rngState,
      items: finished ? [] : survivingItems,
    },
    events,
  };
}

/**
 * Pure reducer applying a completed Gumdrop Challenge run to `GameState`.
 * Awards 4–12 Bean Bucks, 30–100 Jelly Coins, XP, Mood boost, and updates persistent high-score stats.
 */
export function applyGumdropRunCompletion(
  state: GameState,
  input: GumdropCompletionInput,
  nowMs?: number,
): DispatchResult {
  const nextLastTickMs = nowMs !== undefined ? Math.max(state.lastTickMs, nowMs) : state.lastTickMs;
  const events: SimEvent[] = [];

  const target: JellyBeanEntity | null = input.beanId
    ? state.beans.find((b) => b.id === input.beanId) ?? null
    : state.beans.find((b) => b.id === state.activeBeanId) ?? state.beans[0] ?? null;

  if (!target) {
    events.push({
      type: 'ACTION_REJECTED',
      actionType: 'COMPLETE_GUMDROP_RUN',
      reason: 'Bean not found',
    });
    return { state, events };
  }

  if (!Number.isFinite(input.durationSec) || input.durationSec < 1) {
    events.push({
      type: 'ACTION_REJECTED',
      actionType: 'COMPLETE_GUMDROP_RUN',
      reason: 'Finish the Gumdrop Challenge run to claim rewards!',
    });
    return { state, events };
  }

  const safeScore = Math.max(0, Math.floor(input.score));
  const safeMaxCombo = Math.max(0, Math.floor(input.maxCombo));
  const safeMatched = Math.max(0, Math.floor(input.matchedCount));
  const safeBombs = Math.max(0, Math.floor(input.bombsHit));

  const rewards = calculateGumdropRewards({
    score: safeScore,
    maxCombo: safeMaxCombo,
    matchedCount: safeMatched,
    bombsHit: safeBombs,
  });

  const prevStats = state.minigames.gumdrop;
  const isNewHighScore = safeScore > prevStats.highScore;
  const nextGumdropStats: GumdropStats = {
    highScore: Math.max(prevStats.highScore, safeScore),
    bestCombo: Math.max(prevStats.bestCombo, safeMaxCombo),
    runsCompleted: prevStats.runsCompleted + 1,
    totalBeanBucksEarned: prevStats.totalBeanBucksEarned + rewards.beanBucks,
  };

  const floor = getNeedFloor(state.mode);
  const moodBefore = target.needs.mood;
  const nextMood = clamp(moodBefore + GUMDROP_CONFIG.moodRestoreOnFinish, floor, NEED_MAX);
  const moodRestored = Math.round(nextMood - moodBefore);

  const energizedBean: JellyBeanEntity = {
    ...target,
    isSleeping: false,
    anger: clamp(target.anger - GUMDROP_CONFIG.angerReliefOnFinish, NEED_MIN, NEED_MAX),
    needs: {
      ...target.needs,
      mood: nextMood,
    },
  };

  const xpResult = awardMiniGameXp(energizedBean, rewards.xp);

  events.push({
    type: 'GUMDROP_RUN_COMPLETED',
    beanId: target.id,
    score: safeScore,
    maxCombo: safeMaxCombo,
    isNewHighScore,
    beanBucksGained: rewards.beanBucks,
    jellyCoinsGained: rewards.jellyCoins,
    xpGained: rewards.xp,
    moodRestored,
  });

  if (xpResult.leveledUp) {
    events.push({
      type: 'LEVEL_UP',
      beanId: target.id,
      newLevel: xpResult.newLevel,
      newStage: xpResult.newStage,
    });
  }

  return {
    state: {
      ...state,
      lastTickMs: nextLastTickMs,
      currencies: {
        ...state.currencies,
        jellyCoins: state.currencies.jellyCoins + rewards.jellyCoins,
        beanBucks: state.currencies.beanBucks + rewards.beanBucks,
      },
      beans: state.beans.map((b) => (b.id === target.id ? xpResult.bean : b)),
      minigames: {
        ...state.minigames,
        gumdrop: nextGumdropStats,
      },
    },
    events,
  };
}
