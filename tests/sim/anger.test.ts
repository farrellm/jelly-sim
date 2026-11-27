import { describe, expect, it } from 'vitest';
import {
  ANGER_CONFIG,
  ANGRY_THRESHOLD,
  MODE_NEED_RATES,
  RING1_TILE_IDS,
} from '../../src/sim/constants';
import {
  applyOfflineCatchUp,
  createInitialState,
  dispatch,
  getActiveBean,
  tick,
} from '../../src/sim/engine';
import {
  getBeanSpeechCue,
  getDiggableTileIds,
  getHoleDigDiminishingRelief,
  getMaxSpaceCapacity,
  getMoodFloor,
  hasQuietSpaceCorner,
  isBeanAngry,
  isBeanRefusingWork,
  isIslandCrowded,
} from '../../src/sim/needs';
import { getActiveMainQuestView } from '../../src/sim/quests';
import type { GameState } from '../../src/sim/types';
import { getEmptyBuildTileIds } from '../../src/sim/village';
import { loadState, saveState, type StorageLike } from '../../src/storage/persistence';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function createAngryState(options: {
  anger?: number;
  beanBucks?: number;
  nowMs?: number;
  seed?: number;
} = {}): GameState {
  const nowMs = options.nowMs ?? 1_700_000_000_000;
  const base = createInitialState({
    nowMs,
    onboarded: true,
    seed: options.seed ?? 0x5150ace,
  });
  return {
    ...base,
    currencies: {
      ...base.currencies,
      jellyCoins: 200,
      beanBucks: options.beanBucks ?? 0,
    },
    weather: {
      ...base.weather,
      current: 'sunny',
      nextChangeMs: nowMs + 60 * 60 * 1000,
    },
    beans: base.beans.map((b) => ({
      ...b,
      anger: options.anger ?? 65,
      needs: {
        hunger: 75,
        warmth: 80,
        sleep: 75,
        hygiene: 75,
        mood: 45,
      },
    })),
  };
}

describe('PR-15 Anger State Machine, "Dig More Holes" & "Give It Space" (14 BB)', () => {
  it('climbs Anger on critical needs or island crowding, enters Angry state at >= 50, and marks bean as refusing work', () => {
    const t0 = 1_700_000_000_000;
    const base = createInitialState({ nowMs: t0, onboarded: true });

    // Starter Ring 0 space capacity is 1 -> 1 bean is NOT crowded
    expect(getMaxSpaceCapacity(base)).toBe(1);
    expect(isIslandCrowded(base)).toBe(false);

    // Critical need (< 20) drives anger up at +4/min in Regular Mode
    const starving: GameState = {
      ...base,
      beans: base.beans.map((b) => ({
        ...b,
        anger: 46,
        needs: { hunger: 15, warmth: 80, sleep: 80, hygiene: 80, mood: 60 },
      })),
    };
    expect(isBeanAngry(getActiveBean(starving))).toBe(false);
    expect(isBeanRefusingWork(getActiveBean(starving))).toBe(false);

    const afterOneMin = tick(starving, 60, t0 + 60_000);
    const angryBean = getActiveBean(afterOneMin);
    expect(angryBean.anger).toBeCloseTo(46 + MODE_NEED_RATES.regular.angerClimbPerMin, 5);
    expect(angryBean.anger).toBeGreaterThanOrEqual(ANGRY_THRESHOLD);
    expect(isBeanAngry(angryBean)).toBe(true);
    expect(isBeanRefusingWork(angryBean)).toBe(true);

    // Crowded island (2 beans on Ring 0 capacity 1) climbs anger even when all needs are comfortable!
    const crowded: GameState = {
      ...base,
      beans: [
        {
          ...getActiveBean(base),
          anger: 10,
          needs: { hunger: 90, warmth: 90, sleep: 90, hygiene: 90, mood: 90 },
        },
        {
          ...getActiveBean(base),
          id: 'bean-2',
          name: 'Crowdy',
          anger: 10,
          needs: { hunger: 90, warmth: 90, sleep: 90, hygiene: 90, mood: 90 },
        },
      ],
    };
    expect(isIslandCrowded(crowded)).toBe(true);
    const crowdedAfterMin = tick(crowded, 60, t0 + 60_000);
    expect(getActiveBean(crowdedAfterMin).anger).toBeCloseTo(
      10 + MODE_NEED_RATES.regular.angerClimbPerMin,
      5,
    );
  });

  it('digs persistent holes on empty dirt pads with diminishing anger relief over 5 minutes and allows refilling', () => {
    const t0 = 1_700_000_000_000;
    let state = createAngryState({ anger: 80, nowMs: t0 });

    // Rejects digging under the Starter House (plot_pad_0)
    const onHouse = dispatch(state, { type: 'DIG_HOLE', tileId: 'plot_pad_0' }, t0 + 1_000);
    expect(onHouse.events[0]).toMatchObject({ type: 'ACTION_REJECTED', actionType: 'DIG_HOLE' });
    expect(onHouse.state).toBe(state);

    // First hole dug on plot_pad_1: exact -8 anger relief (diminishingFactor = 1.0)
    const dig1 = dispatch(state, { type: 'DIG_HOLE', tileId: 'plot_pad_1' }, t0 + 1_000);
    state = dig1.state;
    expect(state.island.dugHoles).toEqual(['plot_pad_1']);
    expect(getActiveBean(state).anger).toBeCloseTo(72, 4);
    expect(state.quests.counters.holesDug).toBe(1);
    expect(dig1.events).toContainEqual(
      expect.objectContaining({
        type: 'HOLE_DUG',
        tileId: 'plot_pad_1',
        angerReduced: ANGER_CONFIG.baseHoleAngerRelief,
        remainingAnger: 72,
        diminishingFactor: 1,
      }),
    );

    // Dug tile cannot be built on or dug twice until refilled
    expect(getEmptyBuildTileIds(state)).not.toContain('plot_pad_1');
    expect(getDiggableTileIds(state)).not.toContain('plot_pad_1');
    const dupDig = dispatch(state, { type: 'DIG_HOLE', tileId: 'plot_pad_1' }, t0 + 2_000);
    expect(dupDig.events[0]).toMatchObject({ type: 'ACTION_REJECTED', actionType: 'DIG_HOLE' });

    // Second & third holes within 5 minutes yield diminishing anger relief (-5.2, -3.4)
    const dig2 = dispatch(state, { type: 'DIG_HOLE', tileId: 'plot_pad_2' }, t0 + 10_000);
    state = dig2.state;
    const ev2 = dig2.events.find((e) => e.type === 'HOLE_DUG');
    expect(ev2 && ev2.type === 'HOLE_DUG' ? ev2.angerReduced : 0).toBe(5.2);

    const dig3 = dispatch(state, { type: 'DIG_HOLE', tileId: 'plot_pad_3' }, t0 + 20_000);
    state = dig3.state;
    const ev3 = dig3.events.find((e) => e.type === 'HOLE_DUG');
    expect(ev3 && ev3.type === 'HOLE_DUG' ? ev3.angerReduced : 0).toBe(3.4);
    expect(state.island.dugHoles).toEqual(['plot_pad_1', 'plot_pad_2', 'plot_pad_3']);

    // Refilling plot_pad_1 clears the hole so it becomes buildable & diggable again
    const refilled = dispatch(state, { type: 'REFILL_HOLE', tileId: 'plot_pad_1' }, t0 + 25_000);
    state = refilled.state;
    expect(refilled.events).toContainEqual({ type: 'HOLE_REFILLED', tileId: 'plot_pad_1' });
    expect(state.island.dugHoles).toEqual(['plot_pad_2', 'plot_pad_3']);
    expect(getEmptyBuildTileIds(state)).toContain('plot_pad_1');

    // After 5+ minutes elapse, diminishing returns reset back to full -8 relief!
    const afterWindowMs = t0 + ANGER_CONFIG.holeDiminishingWindowMs + 30_000;
    expect(
      getHoleDigDiminishingRelief(state.island.holeDigTimestampsMs, afterWindowMs).angerRelief,
    ).toBe(ANGER_CONFIG.baseHoleAngerRelief);
    const freshDig = dispatch(state, { type: 'DIG_HOLE', tileId: 'plot_pad_1' }, afterWindowMs);
    const freshEv = freshDig.events.find((e) => e.type === 'HOLE_DUG');
    expect(freshEv && freshEv.type === 'HOLE_DUG' ? freshEv.angerReduced : 0).toBe(8);
  });

  it('unearths buried Jelly Coins (3–12 JC) and Candy Shards at ~25% chance across deterministic digs', () => {
    const t0 = 1_700_000_000_000;
    let state = createAngryState({ anger: 90, nowMs: t0, seed: 2026 });

    let coinFinds = 0;
    let shardFinds = 0;
    let totalDigs = 0;

    for (let i = 0; i < 60; i += 1) {
      const now = t0 + i * 2_000;
      const digRes = dispatch(state, { type: 'DIG_HOLE', tileId: 'plot_pad_1' }, now);
      const holeEv = digRes.events.find((e) => e.type === 'HOLE_DUG');
      expect(holeEv).toBeDefined();
      totalDigs += 1;

      if (holeEv && holeEv.type === 'HOLE_DUG') {
        if (holeEv.lootType === 'coins') {
          coinFinds += 1;
          expect(holeEv.coinsFound).toBeGreaterThanOrEqual(ANGER_CONFIG.holeCoinMin);
          expect(holeEv.coinsFound).toBeLessThanOrEqual(ANGER_CONFIG.holeCoinMax);
        } else if (holeEv.lootType === 'candy_shard') {
          shardFinds += 1;
          expect(holeEv.candyShardsFound).toBe(1);
          expect(holeEv.xpGained).toBe(
            ANGER_CONFIG.holeXpReward + ANGER_CONFIG.candyShardXpBonus,
          );
        }
      }

      // Refill so we can keep testing digs cleanly on plot_pad_1
      state = dispatch(digRes.state, { type: 'REFILL_HOLE', tileId: 'plot_pad_1' }, now + 500).state;
    }

    expect(totalDigs).toBe(60);
    expect(coinFinds).toBeGreaterThanOrEqual(3);
    expect(shardFinds).toBeGreaterThanOrEqual(1);
    expect(state.inventory.candyShards).toBe(shardFinds);
    expect(state.currencies.jellyCoins).toBeGreaterThan(200);
  });

  it('spends 14 Bean Bucks on "Give It Space" to unlock Ring 1 (+12 plots), clear Anger to 0, raise space capacity & add +20% Mood floor', () => {
    const t0 = 1_700_000_000_000;
    // Start with only 9 BB -> rejected cleanly with missing Bean Bucks message
    const shortBucks = createAngryState({ anger: 85, beanBucks: 9, nowMs: t0 });
    const rejected = dispatch(shortBucks, { type: 'GIVE_IT_SPACE' }, t0 + 1_000);
    expect(rejected.state).toBe(shortBucks);
    expect(rejected.events[0]).toMatchObject({
      type: 'ACTION_REJECTED',
      actionType: 'GIVE_IT_SPACE',
      reason: 'Need 5 more Bean Bucks to Give It Space!',
    });

    // Fund 14 Bean Bucks & advance active quest to Q6 ("Give It Space")
    let funded: GameState = {
      ...createAngryState({ anger: 85, beanBucks: 14, nowMs: t0 }),
      quests: {
        ...shortBucks.quests,
        completedIds: ['q1_welcome', 'q2_survive', 'q3_toilet', 'q4_green_thumb', 'q5_bundle_up'],
        activeQuestId: 'q6_give_it_space',
        drBubblegumAtDoor: false,
      },
    };

    // Dig 3 holes first -> Dr. Bubblegum dryly comments on the holes!
    funded = dispatch(funded, { type: 'DIG_HOLE', tileId: 'plot_pad_1' }, t0 + 1_000).state;
    funded = dispatch(funded, { type: 'DIG_HOLE', tileId: 'plot_pad_2' }, t0 + 2_000).state;
    funded = dispatch(funded, { type: 'DIG_HOLE', tileId: 'plot_pad_3' }, t0 + 3_000).state;
    expect(getActiveMainQuestView(funded)?.sternDialogue).toContain('3 holes');

    // Canonical angry speech cue mentions missing/space or holes
    const cue = getBeanSpeechCue(getActiveBean(funded), 'Papa', 'regular', {
      unlockedRing: 0,
      beanBucks: 0,
      holesDug: 3,
    });
    expect(cue?.cue).toBe('angry');
    expect(cue?.message).toContain('14 more Bean Bucks');
    expect(cue?.message).toContain('dig more holes');

    // Now spend 14 BB on "Give It Space"!
    const expanded = dispatch(funded, { type: 'GIVE_IT_SPACE' }, t0 + 4_000);
    const next = expanded.state;

    expect(next.currencies.beanBucks).toBe(0);
    expect(next.island.unlockedRing).toBe(1);
    expect(hasQuietSpaceCorner(next)).toBe(true);
    expect(next.island.tiles.plot_pad_7?.building).toBe('quiet_space_corner');
    for (const padId of RING1_TILE_IDS) {
      expect(next.island.tiles[padId]).toBeDefined();
      expect(next.island.tiles[padId]?.ring).toBe(1);
    }

    // Clears Anger to 0, raises permanent space capacity (1 -> 5), and grants +20% permanent Mood floor!
    expect(getActiveBean(next).anger).toBe(0);
    expect(isBeanAngry(getActiveBean(next))).toBe(false);
    expect(getMaxSpaceCapacity(next)).toBe(5);
    expect(getMoodFloor('regular', true)).toBe(30);
    expect(getMoodFloor('baby', true)).toBe(20);

    // Emits SPACE_GIVEN, BUILDING_PLACED, and Dr. Bubblegum's Q6 completion knock!
    expect(expanded.events).toContainEqual(
      expect.objectContaining({
        type: 'SPACE_GIVEN',
        newRing: 1,
        quietSpaceTileId: 'plot_pad_7',
        bucksSpent: 14,
        maxSpaceCapacity: 5,
        moodFloorBonus: 20,
      }),
    );
    expect(expanded.events).toContainEqual(
      expect.objectContaining({
        type: 'DR_BUBBLEGUM_KNOCKED',
        questId: 'q6_give_it_space',
      }),
    );

    // Even after 12 hours offline neglect, permanent Mood floor stays >= 30 in Regular Mode!
    const afterNeglect = applyOfflineCatchUp(next, t0 + 12 * 3600 * 1000);
    expect(getActiveBean(afterNeglect.state).needs.mood).toBeGreaterThanOrEqual(30);
    expect(getActiveBean(afterNeglect.state).needs.hunger).toBe(10);
  });

  it('supports placing Quiet Space Corner via PLACE_BUILDING, relaxing in the hammock, and lossless persistence', () => {
    const t0 = 1_700_000_000_000;
    const storage = createMemoryStorage();
    const funded = createAngryState({ anger: 70, beanBucks: 14, nowMs: t0 });

    // Placing quiet_space_corner on a chosen Ring 0 pad also triggers Ring 1 unlock!
    const placed = dispatch(
      funded,
      { type: 'PLACE_BUILDING', buildingType: 'quiet_space_corner', tileId: 'plot_pad_4' },
      t0 + 1_000,
    );
    expect(placed.state.island.unlockedRing).toBe(1);
    expect(placed.state.island.tiles.plot_pad_4?.building).toBe('quiet_space_corner');
    expect(getActiveBean(placed.state).anger).toBe(0);

    // Dig a hole on a newly unlocked Ring 1 pad (plot_pad_10)!
    const dugRing1 = dispatch(
      placed.state,
      { type: 'DIG_HOLE', tileId: 'plot_pad_10' },
      t0 + 2_000,
    );
    expect(dugRing1.state.island.dugHoles).toContain('plot_pad_10');

    // Make bean slightly grumpy again and send it to chill in the Quiet Space hammock
    const grumpyAgain: GameState = {
      ...dugRing1.state,
      beans: dugRing1.state.beans.map((b) => ({ ...b, anger: 40, needs: { ...b.needs, mood: 55 } })),
    };
    const chilled = dispatch(grumpyAgain, { type: 'USE_QUIET_SPACE', relaxing: true }, t0 + 3_000);
    expect(getActiveBean(chilled.state).isInQuietSpace).toBe(true);
    expect(getActiveBean(chilled.state).anger).toBe(15);
    expect(chilled.events).toContainEqual(
      expect.objectContaining({
        type: 'QUIET_SPACE_CHANGED',
        inQuietSpace: true,
        angerReduced: 25,
      }),
    );

    // Active ticking while in Quiet Space cools residual anger rapidly & lifts mood
    const afterChillTick = tick(chilled.state, 60, t0 + 63_000);
    expect(getActiveBean(afterChillTick).anger).toBeLessThan(15);

    // Save & reload losslessly preserves Ring 1 tiles, dug holes, timestamps, candyShards, and hammock state
    saveState(afterChillTick, { storage, idb: null });
    const reloaded = loadState('regular', { storage, idb: null });
    expect(reloaded.source).toBe('localStorage');
    expect(reloaded.state).toEqual(afterChillTick);
    expect(reloaded.state.island.unlockedRing).toBe(1);
    expect(reloaded.state.island.dugHoles).toContain('plot_pad_10');
    expect(getActiveBean(reloaded.state).isInQuietSpace).toBe(true);
  });
});
