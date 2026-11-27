import {
  ANGER_CONFIG,
  ANGRY_THRESHOLD,
  CALM_NEED_THRESHOLD,
  CARE_ACTIONS,
  CRITICAL_NEED_THRESHOLD,
  DEFAULT_QUIET_SPACE_TILE_ID,
  LOW_NEED_THRESHOLD,
  MEGA_TANTRUM_THRESHOLD,
  MODE_NEED_RATES,
  NEED_MAX,
  NEED_MIN,
  REGULAR_OFFLINE_ANGER_CAP,
  RING1_TILE_IDS,
  RING_SPACE_CAPACITY,
  stageForLevel,
  xpForLevel,
} from './constants';
import { nextInt, nextRandom } from './rng';
import type {
  BeanSpeechCue,
  DispatchResult,
  GameMode,
  GameState,
  JellyBeanEntity,
  LifeStage,
  SimEvent,
  TileState,
  WeatherType,
} from './types';

export interface NeedsTickOptions {
  mode: GameMode;
  weather: WeatherType;
  isOffline: boolean;
  /** True when island population exceeds `getMaxSpaceCapacity(state)`. */
  isCrowded?: boolean;
  /** True when Quiet Space Corner is built (grants +20% permanent Mood floor). */
  hasQuietSpace?: boolean;
}

export interface BeanSpeechCueContext {
  unlockedRing?: 0 | 1 | 2 | 3;
  beanBucks?: number;
  holesDug?: number;
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function getNeedFloor(mode: GameMode): number {
  return MODE_NEED_RATES[mode].needFloor;
}

export function hasQuietSpaceCorner(state: Pick<GameState, 'island'>): boolean {
  return Object.values(state.island.tiles).some((tile) => tile.building === 'quiet_space_corner');
}

/**
 * Returns the permanent Mood floor, including the +20% Quiet Space Corner bonus (DESIGN.md §3.1).
 */
export function getMoodFloor(mode: GameMode, hasQuietSpace = false): number {
  const baseFloor = getNeedFloor(mode);
  return hasQuietSpace
    ? clamp(baseFloor + ANGER_CONFIG.giveItSpaceMoodFloorBonus, NEED_MIN, NEED_MAX)
    : baseFloor;
}

/**
 * Returns the island's permanent personal-space capacity for Jelly Beans without crowding.
 * Ring 0 = 1 bean; unlocking Ring 1 + Quiet Space Corner raises capacity to 5 beans!
 */
export function getMaxSpaceCapacity(state: Pick<GameState, 'island'>): number {
  const ringCapacity = RING_SPACE_CAPACITY[state.island.unlockedRing] ?? 1;
  const quietBonus = hasQuietSpaceCorner(state) ? ANGER_CONFIG.giveItSpaceSpaceBonus : 0;
  return ringCapacity + quietBonus;
}

/**
 * True when more Jelly Beans live on the island than available personal space capacity.
 */
export function isIslandCrowded(state: Pick<GameState, 'island' | 'beans'>): boolean {
  return state.beans.length > getMaxSpaceCapacity(state);
}

export function isBeanAngry(bean: JellyBeanEntity): boolean {
  return bean.anger >= ANGRY_THRESHOLD;
}

/**
 * Angry Jelly Beans (`anger >= 50`) refuse passive trade/job work until calmed (DESIGN.md §3.1).
 */
export function isBeanRefusingWork(bean: JellyBeanEntity): boolean {
  return isBeanAngry(bean);
}

export function isMegaTantrum(bean: JellyBeanEntity, mode: GameMode): boolean {
  return mode === 'baby' && bean.anger >= MEGA_TANTRUM_THRESHOLD;
}

/**
 * Creates the 12 canonical Ring 1 plot pad tiles (`plot_pad_7`–`plot_pad_18`)
 * matching `island_ring1.glb` from PR-14.
 */
export function createRing1Tiles(): Record<string, TileState> {
  const tiles: Record<string, TileState> = {};
  for (const padId of RING1_TILE_IDS) {
    tiles[padId] = {
      id: padId,
      ring: 1,
      building: null,
      buildingTier: 0,
      crop: null,
    };
  }
  return tiles;
}

/**
 * Computes the diminishing anger reduction for digging a hole within the rolling
 * 5-minute window (first hole = -8, then -5.2, -3.4, ... down to -1 minimum).
 */
export function getHoleDigDiminishingRelief(
  recentTimestampsMs: readonly number[],
  nowMs: number,
): { angerRelief: number; diminishingFactor: number; activeRecentCount: number } {
  const cutoff = nowMs - ANGER_CONFIG.holeDiminishingWindowMs;
  let activeRecentCount = 0;
  for (const ts of recentTimestampsMs) {
    if (ts > cutoff && ts <= nowMs) {
      activeRecentCount += 1;
    }
  }
  const diminishingFactor = Math.pow(ANGER_CONFIG.holeDiminishingDecay, activeRecentCount);
  const raw = ANGER_CONFIG.baseHoleAngerRelief * diminishingFactor;
  const angerRelief = Math.max(ANGER_CONFIG.holeMinAngerRelief, Math.round(raw * 10) / 10);
  return {
    angerRelief,
    diminishingFactor: Math.round(diminishingFactor * 1000) / 1000,
    activeRecentCount,
  };
}

/**
 * Returns all unlocked empty dirt tile IDs eligible for digging a 3D hole.
 */
export function getDiggableTileIds(state: Pick<GameState, 'island'>): string[] {
  const holeSet = new Set(state.island.dugHoles);
  return Object.values(state.island.tiles)
    .filter(
      (tile) =>
        tile.ring <= state.island.unlockedRing &&
        tile.building === null &&
        !holeSet.has(tile.id),
    )
    .map((tile) => tile.id);
}

function awardBeanXpLocal(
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

function resolveBeanLocal(state: GameState, requestedId?: string): JellyBeanEntity | null {
  if (!requestedId) {
    return state.beans.find((b) => b.id === state.activeBeanId) ?? state.beans[0] ?? null;
  }
  return state.beans.find((b) => b.id === requestedId) ?? null;
}

/**
 * Advances a single Jelly Bean's 5 continuous needs, blanket timer, and anger state
 * by `dtSeconds` in a pure, deterministic manner.
 */
export function tickBeanNeeds(
  bean: JellyBeanEntity,
  dtSeconds: number,
  options: NeedsTickOptions,
): JellyBeanEntity {
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) {
    return bean;
  }

  const rates = MODE_NEED_RATES[options.mode];
  const floor = rates.needFloor;
  const moodFloor = getMoodFloor(options.mode, Boolean(options.hasQuietSpace));
  const dtMinutes = dtSeconds / 60;
  const decayScale = bean.isSleeping ? CARE_ACTIONS.sleepingOtherDecayMultiplier : 1;

  const hunger = clamp(
    bean.needs.hunger - rates.hungerPerMin * dtMinutes * decayScale,
    floor,
    NEED_MAX,
  );

  // Warmth accounts for Chilly Wind weather and active Knitted Feather Blanket protection.
  const baseWarmthRate =
    options.weather === 'chilly_wind' ? rates.warmthColdPerMin : rates.warmthPerMin;

  let nextBlanketRemainingSec = bean.blanketRemainingSec;
  let effectiveWarmthMinutes = dtMinutes;
  if (bean.blanketRemainingSec > 0) {
    const coveredSec = Math.min(bean.blanketRemainingSec, dtSeconds);
    const uncoveredSec = dtSeconds - coveredSec;
    effectiveWarmthMinutes =
      (coveredSec * (1 - CARE_ACTIONS.blanketColdResistance) + uncoveredSec) / 60;
    nextBlanketRemainingSec = Math.max(0, bean.blanketRemainingSec - dtSeconds);
  }

  const warmth = clamp(
    bean.needs.warmth - baseWarmthRate * effectiveWarmthMinutes * decayScale,
    floor,
    NEED_MAX,
  );

  const hygiene = clamp(
    bean.needs.hygiene - rates.hygienePerMin * dtMinutes * decayScale,
    floor,
    NEED_MAX,
  );

  let sleep: number;
  let nextIsSleeping = bean.isSleeping;
  if (bean.isSleeping) {
    if (options.isOffline) {
      // Offline tucked-in sleep performs a full peaceful rest.
      sleep = NEED_MAX;
    } else {
      sleep = clamp(
        bean.needs.sleep + CARE_ACTIONS.sleepActiveRestorePerSec * dtSeconds,
        floor,
        NEED_MAX,
      );
      if (sleep >= NEED_MAX) {
        nextIsSleeping = false;
      }
    }
  } else {
    sleep = clamp(bean.needs.sleep - rates.sleepPerMin * dtMinutes, floor, NEED_MAX);
  }

  // Check core distress thresholds & island crowding before mood & anger updates.
  const hasCriticalNeed =
    hunger < CRITICAL_NEED_THRESHOLD ||
    warmth < CRITICAL_NEED_THRESHOLD ||
    sleep < CRITICAL_NEED_THRESHOLD ||
    hygiene < CRITICAL_NEED_THRESHOLD;
  const isCrowded = Boolean(options.isCrowded);
  const allNeedsCalm =
    !isCrowded &&
    hunger >= CALM_NEED_THRESHOLD &&
    warmth >= CALM_NEED_THRESHOLD &&
    sleep >= CALM_NEED_THRESHOLD &&
    hygiene >= CALM_NEED_THRESHOLD;

  // Mood drifts toward the average of the other four needs, modified by Cozy Rain,
  // Quiet Space Hammock relaxation, Baby Mode, and the permanent Quiet Space Mood floor.
  const avgOtherNeeds = (hunger + warmth + sleep + hygiene) / 4;
  const moodDiff = avgOtherNeeds - bean.needs.mood;
  const maxMoodDrift = rates.moodDriftPerMin * dtMinutes;
  const moodAfterDrift = bean.needs.mood + clamp(moodDiff, -maxMoodDrift, maxMoodDrift);
  const rainBoost =
    options.weather === 'cozy_rain' && !hasCriticalNeed
      ? rates.cozyRainMoodBoostPerMin * dtMinutes
      : 0;
  const hammockBoost =
    bean.isInQuietSpace && !hasCriticalNeed
      ? ANGER_CONFIG.quietSpaceMoodLiftPerMin * dtMinutes
      : 0;
  const babyDecay = rates.moodBaseDecayPerMin * dtMinutes;
  const mood = clamp(moodAfterDrift - babyDecay + rainBoost + hammockBoost, moodFloor, NEED_MAX);

  // Anger climbs when any core need is critical (< 20) OR the island is crowded,
  // and cools when all needs are comfortable (>= 40) or while relaxing in Quiet Space.
  let nextAnger = bean.anger;
  if (hasCriticalNeed || isCrowded) {
    nextAnger += rates.angerClimbPerMin * dtMinutes;
  } else if (bean.isInQuietSpace) {
    nextAnger -= ANGER_CONFIG.quietSpaceAngerCoolPerMin * dtMinutes;
  } else if (allNeedsCalm) {
    nextAnger -= rates.angerDecayPerMin * dtMinutes;
  }

  const maxAnger =
    options.mode === 'regular' && options.isOffline ? REGULAR_OFFLINE_ANGER_CAP : NEED_MAX;
  nextAnger = clamp(nextAnger, NEED_MIN, maxAnger);

  return {
    ...bean,
    isSleeping: nextIsSleeping,
    blanketRemainingSec: nextBlanketRemainingSec,
    anger: nextAnger,
    needs: {
      hunger,
      warmth,
      sleep,
      hygiene,
      mood,
    },
  };
}

/**
 * Tactile "Dig More Holes" vent action (DESIGN.md §3.1):
 * Digs a persistent 3D hole on an empty unlocked dirt tile, drops Anger by -8 with
 * 5-minute diminishing returns, and gives a 25% chance to unearth 3–12 Jelly Coins
 * or a buried Candy Shard!
 */
export function digHole(
  state: GameState,
  tileId: string,
  nowMs?: number,
  beanId?: string,
): DispatchResult {
  const effectiveNowMs = nowMs !== undefined ? Math.max(state.lastTickMs, nowMs) : state.lastTickMs;
  const events: SimEvent[] = [];

  const targetBean = resolveBeanLocal(state, beanId);
  if (!targetBean) {
    events.push({
      type: 'ACTION_REJECTED',
      actionType: 'DIG_HOLE',
      reason: 'Bean not found',
    });
    return { state, events };
  }

  const tile = state.island.tiles[tileId];
  if (!tile) {
    events.push({
      type: 'ACTION_REJECTED',
      actionType: 'DIG_HOLE',
      reason: `Tile ${tileId} does not exist`,
    });
    return { state, events };
  }

  if (tile.ring > state.island.unlockedRing) {
    events.push({
      type: 'ACTION_REJECTED',
      actionType: 'DIG_HOLE',
      reason: `Tile ${tileId} is on a locked ring`,
    });
    return { state, events };
  }

  if (tile.building !== null) {
    events.push({
      type: 'ACTION_REJECTED',
      actionType: 'DIG_HOLE',
      reason: 'Cannot dig under a building — tap an empty dirt plot!',
    });
    return { state, events };
  }

  if (state.island.dugHoles.includes(tileId)) {
    events.push({
      type: 'ACTION_REJECTED',
      actionType: 'DIG_HOLE',
      reason: 'There is already a hole dug on this plot!',
    });
    return { state, events };
  }

  const cutoff = effectiveNowMs - ANGER_CONFIG.holeDiminishingWindowMs;
  const prunedTimestamps = state.island.holeDigTimestampsMs.filter(
    (ts) => ts > cutoff && ts <= effectiveNowMs,
  );
  const { angerRelief, diminishingFactor } = getHoleDigDiminishingRelief(
    prunedTimestamps,
    effectiveNowMs,
  );

  // Deterministic 25% buried treasure roll via Mulberry32 PRNG
  const lootGate = nextRandom(state.rngState);
  let nextRngState = lootGate.nextState;
  let lootType: 'none' | 'coins' | 'candy_shard' = 'none';
  let coinsFound = 0;
  let candyShardsFound = 0;
  let xpGained: number = ANGER_CONFIG.holeXpReward;

  if (lootGate.value < ANGER_CONFIG.holeLootChance) {
    const kindRoll = nextRandom(nextRngState);
    nextRngState = kindRoll.nextState;
    if (kindRoll.value < ANGER_CONFIG.holeCoinLootWeight) {
      const coinRoll = nextInt(nextRngState, ANGER_CONFIG.holeCoinMin, ANGER_CONFIG.holeCoinMax);
      nextRngState = coinRoll.nextState;
      lootType = 'coins';
      coinsFound = coinRoll.value;
    } else {
      lootType = 'candy_shard';
      candyShardsFound = 1;
      coinsFound = ANGER_CONFIG.candyShardCoinsBonus;
      xpGained += ANGER_CONFIG.candyShardXpBonus;
    }
  }

  const nextAnger = clamp(
    Math.round((targetBean.anger - angerRelief) * 100) / 100,
    NEED_MIN,
    NEED_MAX,
  );
  const actualAngerReduced = Math.round(Math.max(0, targetBean.anger - nextAnger) * 10) / 10;
  const moodFloor = getMoodFloor(state.mode, hasQuietSpaceCorner(state));

  const ventedBean: JellyBeanEntity = {
    ...targetBean,
    isSleeping: false,
    isInQuietSpace: false,
    anger: nextAnger,
    needs: {
      ...targetBean.needs,
      mood: clamp(targetBean.needs.mood + ANGER_CONFIG.holeMoodBonus, moodFloor, NEED_MAX),
    },
  };

  const xpResult = awardBeanXpLocal(ventedBean, xpGained);

  events.push({
    type: 'HOLE_DUG',
    tileId,
    beanId: targetBean.id,
    angerReduced: actualAngerReduced,
    remainingAnger: nextAnger,
    lootType,
    coinsFound,
    candyShardsFound,
    xpGained,
    diminishingFactor,
  });

  if (xpResult.leveledUp) {
    events.push({
      type: 'LEVEL_UP',
      beanId: targetBean.id,
      newLevel: xpResult.newLevel,
      newStage: xpResult.newStage,
    });
  }

  return {
    state: {
      ...state,
      lastTickMs: effectiveNowMs,
      rngState: nextRngState,
      currencies: {
        ...state.currencies,
        jellyCoins: state.currencies.jellyCoins + coinsFound,
      },
      inventory: {
        ...state.inventory,
        candyShards: state.inventory.candyShards + candyShardsFound,
      },
      island: {
        ...state.island,
        dugHoles: [...state.island.dugHoles, tileId],
        holeDigTimestampsMs: [...prunedTimestamps, effectiveNowMs],
      },
      beans: state.beans.map((b) => (b.id === targetBean.id ? xpResult.bean : b)),
    },
    events,
  };
}

/**
 * Refills a previously dug hole so the dirt pad can be built on or dug again cleanly.
 */
export function refillHole(
  state: GameState,
  tileId: string,
  nowMs?: number,
): DispatchResult {
  const nextLastTickMs = nowMs !== undefined ? Math.max(state.lastTickMs, nowMs) : state.lastTickMs;
  const events: SimEvent[] = [];

  if (!state.island.dugHoles.includes(tileId)) {
    events.push({
      type: 'ACTION_REJECTED',
      actionType: 'REFILL_HOLE',
      reason: 'No dug hole on this plot',
    });
    return { state, events };
  }

  events.push({ type: 'HOLE_REFILLED', tileId });
  return {
    state: {
      ...state,
      lastTickMs: nextLastTickMs,
      island: {
        ...state.island,
        dugHoles: state.island.dugHoles.filter((id) => id !== tileId),
      },
    },
    events,
  };
}

/**
 * "Give It Space" (14 Bean Bucks) Ring 1 Expansion & Quiet Space Corner (DESIGN.md §3.1, PR-15):
 * - Spends 14 Bean Bucks
 * - Unlocks Ring 1 (+12 plot pads: `plot_pad_7`–`plot_pad_18`)
 * - Builds the serene Quiet Space Corner (hammock + lollipop tree)
 * - Instantly clears Anger to 0 across all beans, raises permanent space capacity,
 *   and unlocks the permanent +20% Mood floor!
 */
export function giveItSpace(
  state: GameState,
  requestedTileId?: string,
  nowMs?: number,
): DispatchResult {
  const nextLastTickMs = nowMs !== undefined ? Math.max(state.lastTickMs, nowMs) : state.lastTickMs;
  const events: SimEvent[] = [];

  if (state.island.unlockedRing >= 1 && hasQuietSpaceCorner(state)) {
    events.push({
      type: 'ACTION_REJECTED',
      actionType: 'GIVE_IT_SPACE',
      reason: 'Ring 1 & Quiet Space Corner are already unlocked!',
    });
    return { state, events };
  }

  const costBB = ANGER_CONFIG.giveItSpaceCostBB;
  if (state.currencies.beanBucks < costBB) {
    const missing = costBB - state.currencies.beanBucks;
    events.push({
      type: 'ACTION_REJECTED',
      actionType: 'GIVE_IT_SPACE',
      reason: `Need ${missing} more Bean ${missing === 1 ? 'Buck' : 'Bucks'} to Give It Space!`,
    });
    return { state, events };
  }

  // Merge the 12 Ring 1 pads cleanly without overwriting any existing tiles
  const mergedTiles: Record<string, TileState> = {
    ...createRing1Tiles(),
    ...state.island.tiles,
  };

  let quietSpaceTileId: string | null = null;
  if (!hasQuietSpaceCorner(state)) {
    if (requestedTileId) {
      const requested = mergedTiles[requestedTileId];
      if (!requested || requested.ring > 1) {
        events.push({
          type: 'ACTION_REJECTED',
          actionType: 'GIVE_IT_SPACE',
          reason: `Tile ${requestedTileId} is not available for Quiet Space Corner`,
        });
        return { state, events };
      }
      if (requested.building !== null) {
        events.push({
          type: 'ACTION_REJECTED',
          actionType: 'GIVE_IT_SPACE',
          reason: `Tile ${requestedTileId} is already occupied`,
        });
        return { state, events };
      }
      if (state.island.dugHoles.includes(requestedTileId)) {
        events.push({
          type: 'ACTION_REJECTED',
          actionType: 'GIVE_IT_SPACE',
          reason: `Tile ${requestedTileId} has a dug hole`,
        });
        return { state, events };
      }
      quietSpaceTileId = requestedTileId;
    } else {
      const candidateOrder = [DEFAULT_QUIET_SPACE_TILE_ID, ...RING1_TILE_IDS];
      quietSpaceTileId =
        candidateOrder.find((id) => {
          const t = mergedTiles[id];
          return t && t.building === null && !state.island.dugHoles.includes(id);
        }) ?? null;
    }

    if (quietSpaceTileId && mergedTiles[quietSpaceTileId]) {
      mergedTiles[quietSpaceTileId] = {
        ...mergedTiles[quietSpaceTileId]!,
        building: 'quiet_space_corner',
        buildingTier: 1,
      };
    }
  }

  const nextUnlockedRing: 0 | 1 | 2 | 3 = state.island.unlockedRing < 1 ? 1 : state.island.unlockedRing;
  const moodFloor = getMoodFloor(state.mode, true);

  const activeBean = resolveBeanLocal(state);
  let leveledUpEvent: SimEvent | null = null;
  const nextBeans = state.beans.map((bean) => {
    let calmed: JellyBeanEntity = {
      ...bean,
      anger: 0,
      needs: {
        ...bean.needs,
        mood: clamp(
          Math.max(bean.needs.mood + ANGER_CONFIG.giveItSpaceMoodRestore, moodFloor + 20),
          moodFloor,
          NEED_MAX,
        ),
      },
    };
    if (activeBean && bean.id === activeBean.id) {
      const xpRes = awardBeanXpLocal(calmed, ANGER_CONFIG.giveItSpaceXpReward);
      calmed = xpRes.bean;
      if (xpRes.leveledUp) {
        leveledUpEvent = {
          type: 'LEVEL_UP',
          beanId: bean.id,
          newLevel: xpRes.newLevel,
          newStage: xpRes.newStage,
        };
      }
    }
    return calmed;
  });

  const nextIsland = {
    ...state.island,
    unlockedRing: nextUnlockedRing,
    tiles: mergedTiles,
  };
  const nextCapacity = getMaxSpaceCapacity({ island: nextIsland });

  if (quietSpaceTileId) {
    events.push({
      type: 'BUILDING_PLACED',
      buildingType: 'quiet_space_corner',
      tileId: quietSpaceTileId,
      coinsSpent: 0,
      bucksSpent: costBB,
      xpGained: ANGER_CONFIG.giveItSpaceXpReward,
    });
  }

  events.push({
    type: 'SPACE_GIVEN',
    newRing: 1,
    quietSpaceTileId,
    bucksSpent: costBB,
    maxSpaceCapacity: nextCapacity,
    moodFloorBonus: ANGER_CONFIG.giveItSpaceMoodFloorBonus,
    xpGained: ANGER_CONFIG.giveItSpaceXpReward,
  });

  if (leveledUpEvent) {
    events.push(leveledUpEvent);
  }

  return {
    state: {
      ...state,
      lastTickMs: nextLastTickMs,
      currencies: {
        ...state.currencies,
        beanBucks: state.currencies.beanBucks - costBB,
      },
      island: nextIsland,
      beans: nextBeans,
    },
    events,
  };
}

/**
 * Lets a Jelly Bean chill in the Quiet Space Corner hammock (or hop back out),
 * triggering the relaxed hammock pose in 3D and soothing any lingering anger.
 */
export function useQuietSpace(
  state: GameState,
  beanId?: string,
  relaxing?: boolean,
  nowMs?: number,
): DispatchResult {
  const nextLastTickMs = nowMs !== undefined ? Math.max(state.lastTickMs, nowMs) : state.lastTickMs;
  const events: SimEvent[] = [];

  const target = resolveBeanLocal(state, beanId);
  if (!target) {
    events.push({
      type: 'ACTION_REJECTED',
      actionType: 'USE_QUIET_SPACE',
      reason: 'Bean not found',
    });
    return { state, events };
  }

  if (!hasQuietSpaceCorner(state)) {
    events.push({
      type: 'ACTION_REJECTED',
      actionType: 'USE_QUIET_SPACE',
      reason: 'Unlock Quiet Space Corner first (14 BB)',
    });
    return { state, events };
  }

  const nextRelaxing = relaxing ?? !target.isInQuietSpace;
  const moodFloor = getMoodFloor(state.mode, true);
  let angerReduced = 0;
  let xpGained = 0;
  let updatedBean: JellyBeanEntity = {
    ...target,
    isSleeping: nextRelaxing ? false : target.isSleeping,
    isInQuietSpace: nextRelaxing,
  };

  if (nextRelaxing && !target.isInQuietSpace) {
    const nextAnger = clamp(
      target.anger - ANGER_CONFIG.quietSpaceEnterAngerRelief,
      NEED_MIN,
      NEED_MAX,
    );
    angerReduced = Math.round(Math.max(0, target.anger - nextAnger) * 10) / 10;
    xpGained = ANGER_CONFIG.quietSpaceEnterXp;
    updatedBean = {
      ...updatedBean,
      anger: nextAnger,
      needs: {
        ...updatedBean.needs,
        mood: clamp(
          updatedBean.needs.mood + ANGER_CONFIG.quietSpaceEnterMoodRestore,
          moodFloor,
          NEED_MAX,
        ),
      },
    };
    const xpRes = awardBeanXpLocal(updatedBean, xpGained);
    updatedBean = xpRes.bean;
    events.push({
      type: 'QUIET_SPACE_CHANGED',
      beanId: target.id,
      inQuietSpace: true,
      angerReduced,
      xpGained,
    });
    if (xpRes.leveledUp) {
      events.push({
        type: 'LEVEL_UP',
        beanId: target.id,
        newLevel: xpRes.newLevel,
        newStage: xpRes.newStage,
      });
    }
  } else {
    events.push({
      type: 'QUIET_SPACE_CHANGED',
      beanId: target.id,
      inQuietSpace: nextRelaxing,
      angerReduced: 0,
      xpGained: 0,
    });
  }

  return {
    state: {
      ...state,
      lastTickMs: nextLastTickMs,
      beans: state.beans.map((b) => (b.id === target.id ? updatedBean : b)),
    },
    events,
  };
}

/**
 * Returns the highest-priority canonical speech cue for a Jelly Bean's current state,
 * or null if all needs are comfortable.
 */
export function getBeanSpeechCue(
  bean: JellyBeanEntity,
  parentTitle: string,
  mode: GameMode = 'regular',
  context?: BeanSpeechCueContext,
): BeanSpeechCue | null {
  const title = parentTitle.trim() || 'Mama';

  if (isMegaTantrum(bean, mode)) {
    return {
      cue: 'angry',
      message: `${title}! MEGA TANTRUM!!`,
    };
  }

  if (bean.needs.hunger < LOW_NEED_THRESHOLD) {
    return {
      cue: 'hungry',
      message:
        bean.needs.hunger < CRITICAL_NEED_THRESHOLD
          ? `${title}! Feed me!`
          : 'Jelly Bean hungry!',
    };
  }

  if (bean.needs.warmth < LOW_NEED_THRESHOLD) {
    return {
      cue: 'cold',
      message: `Jelly Bean cold. ${title} help.`,
    };
  }

  if (bean.needs.sleep < LOW_NEED_THRESHOLD) {
    return {
      cue: 'sleepy',
      message: "I'm so sleepy. Jellybean, sleep, sleep.",
    };
  }

  if (bean.needs.hygiene < LOW_NEED_THRESHOLD) {
    return {
      cue: 'hygiene',
      message: 'Jelly Bean needs a toilet!',
    };
  }

  if (isBeanAngry(bean)) {
    if (context && (context.unlockedRing ?? 0) === 0) {
      const missingBucks = Math.max(0, ANGER_CONFIG.giveItSpaceCostBB - (context.beanBucks ?? 0));
      if ((context.holesDug ?? 0) >= 1 && missingBucks > 0) {
        return {
          cue: 'angry',
          message: `Still angry! Need ${missingBucks} more Bean Bucks to give me space... or dig more holes!`,
        };
      }
      if (missingBucks > 0) {
        return {
          cue: 'angry',
          message: `Angry at you! Need ${missingBucks} more Bean Bucks to give me space!`,
        };
      }
    }
    return {
      cue: 'angry',
      message: 'Jelly Bean is angry at you!',
    };
  }

  return null;
}
