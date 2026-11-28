import { describe, expect, it } from 'vitest';
import { createInitialState, dispatch, getActiveBean } from '../../src/sim/engine';
import {
  GUMDROP_CONFIG,
  calculateGumdropRewards,
  createGumdropRun,
  getGumdropColorForFlavor,
  getGumdropComboMultiplier,
  setGumdropLane,
  shiftGumdropLane,
  stepGumdropRun,
  type GumdropLane,
  type GumdropRunState,
} from '../../src/sim/minigames';
import { getReadyToClaimQuest } from '../../src/sim/quests';
import type { GameState } from '../../src/sim/types';
import { loadState, migrateState, saveState, type StorageLike } from '../../src/storage/persistence';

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

describe('PR-16 Gumdrop Challenge Mini-Game Simulation (Bean Bucks Earner)', () => {
  it('maps flavors to target gumdrop colors and scales combo multipliers from 1.0x to 4.0x', () => {
    expect(getGumdropColorForFlavor('classic_cherry')).toBe('cherry');
    expect(getGumdropColorForFlavor('cozy_rain_blueberry')).toBe('blueberry');
    expect(getGumdropColorForFlavor('sour_lime')).toBe('lime');
    expect(getGumdropColorForFlavor('watermelon_swirl')).toBe('lime');
    expect(getGumdropColorForFlavor('buttered_popcorn')).toBe('lemon');
    expect(getGumdropColorForFlavor('1497_gold_glaze')).toBe('lemon');

    expect(getGumdropComboMultiplier(0)).toBe(1.0);
    expect(getGumdropComboMultiplier(2)).toBe(1.0);
    expect(getGumdropComboMultiplier(3)).toBe(1.5);
    expect(getGumdropComboMultiplier(6)).toBe(2.0);
    expect(getGumdropComboMultiplier(9)).toBe(2.5);
    expect(getGumdropComboMultiplier(12)).toBe(3.0);
    expect(getGumdropComboMultiplier(15)).toBe(3.5);
    expect(getGumdropComboMultiplier(18)).toBe(4.0);
    expect(getGumdropComboMultiplier(40)).toBe(4.0);
  });

  it('resolves flavor matches, rainbow wildcards, off-color sweets, misses, and sour bombs accurately', () => {
    const base = createGumdropRun({
      flavorId: 'classic_cherry',
      mode: 'regular',
      seed: 101,
    });

    // 1. Matching color builds combo and scales points
    let run: GumdropRunState = {
      ...base,
      playerLane: 1,
      combo: 2,
      maxCombo: 2,
      spawnCooldownSec: 99,
      items: [
        {
          id: 1,
          lane: 1,
          y: GUMDROP_CONFIG.catchZoneMinY + 0.01,
          speed: 0.4,
          kind: 'gumdrop',
          color: 'cherry',
          radius: 0.048,
          wobblePhase: 0,
        },
      ],
    };

    const matchStep = stepGumdropRun(run, 0.05);
    expect(matchStep.state.combo).toBe(3);
    expect(matchStep.state.maxCombo).toBe(3);
    expect(matchStep.state.matchedCount).toBe(1);
    // Combo 3 -> 1.5x multiplier -> 30 * 1.5 = 45 points
    expect(matchStep.state.score).toBe(45);
    expect(matchStep.events[0]).toMatchObject({
      type: 'match',
      pointsDelta: 45,
      combo: 3,
      multiplier: 1.5,
    });

    // 2. Rainbow gumdrop matches any flavor for 50 * multiplier
    run = {
      ...matchStep.state,
      items: [
        {
          id: 2,
          lane: 1,
          y: GUMDROP_CONFIG.catchZoneMinY + 0.01,
          speed: 0.4,
          kind: 'rainbow',
          color: 'blueberry',
          radius: 0.048,
          wobblePhase: 0,
        },
      ],
    };
    const rainbowStep = stepGumdropRun(run, 0.05);
    expect(rainbowStep.state.combo).toBe(4);
    expect(rainbowStep.state.score).toBe(45 + 75);
    expect(rainbowStep.events[0]).toMatchObject({ type: 'rainbow', pointsDelta: 75 });

    // 3. Off-color sweet gumdrop gives +10 pts and resets combo
    run = {
      ...rainbowStep.state,
      items: [
        {
          id: 3,
          lane: 1,
          y: GUMDROP_CONFIG.catchZoneMinY + 0.01,
          speed: 0.4,
          kind: 'gumdrop',
          color: 'lime',
          radius: 0.048,
          wobblePhase: 0,
        },
      ],
    };
    const sweetStep = stepGumdropRun(run, 0.05);
    expect(sweetStep.state.combo).toBe(0);
    expect(sweetStep.state.score).toBe(130);
    expect(sweetStep.events[0]).toMatchObject({ type: 'sweet', pointsDelta: 10 });

    // 4. Sour Bomb in active lane breaks combo, subtracts 45 pts, and applies brief stun
    run = {
      ...sweetStep.state,
      combo: 5,
      items: [
        {
          id: 4,
          lane: 1,
          y: GUMDROP_CONFIG.catchZoneMinY + 0.01,
          speed: 0.4,
          kind: 'sour_bomb',
          color: 'cherry',
          radius: 0.044,
          wobblePhase: 0,
        },
      ],
    };
    const bombStep = stepGumdropRun(run, 0.05);
    expect(bombStep.state.combo).toBe(0);
    expect(bombStep.state.bombsHit).toBe(1);
    expect(bombStep.state.score).toBe(130 - GUMDROP_CONFIG.bombScorePenalty);
    expect(bombStep.state.stunRemainingSec).toBeCloseTo(GUMDROP_CONFIG.bombStunSec, 4);
    expect(bombStep.events[0]).toMatchObject({
      type: 'bomb',
      pointsDelta: -GUMDROP_CONFIG.bombScorePenalty,
    });

    // 5. Dodging a Sour Bomb in another lane awards +5 dodge bonus; missing a matching drop resets combo
    run = {
      ...bombStep.state,
      playerLane: 0,
      combo: 4,
      items: [
        {
          id: 5,
          lane: 2,
          y: GUMDROP_CONFIG.despawnY - 0.01,
          speed: 0.5,
          kind: 'sour_bomb',
          color: 'cherry',
          radius: 0.044,
          wobblePhase: 0,
        },
        {
          id: 6,
          lane: 2,
          y: GUMDROP_CONFIG.despawnY - 0.01,
          speed: 0.5,
          kind: 'gumdrop',
          color: 'cherry',
          radius: 0.048,
          wobblePhase: 0,
        },
      ],
    };
    const dodgeAndMiss = stepGumdropRun(run, 0.05);
    expect(dodgeAndMiss.state.bombsDodged).toBe(1);
    expect(dodgeAndMiss.state.missedMatchCount).toBe(1);
    expect(dodgeAndMiss.state.combo).toBe(0);
    expect(dodgeAndMiss.state.score).toBe(bombStep.state.score + GUMDROP_CONFIG.bombDodgeBonus);

    // 6. Lane shifting clamps cleanly within [0, 2]
    expect(shiftGumdropLane(setGumdropLane(base, 0), -1).playerLane).toBe(0);
    expect(shiftGumdropLane(setGumdropLane(base, 0), 1).playerLane).toBe(1);
    expect(shiftGumdropLane(setGumdropLane(base, 2), 1).playerLane).toBe(2);
  });

  it('deterministically generates dodgeable 3-lane waves across 45s and ramps speed in Baby Mode', () => {
    const runFull45s = (mode: 'regular' | 'baby', seed: number) => {
      let run = createGumdropRun({ flavorId: 'classic_cherry', mode, seed });
      let maxSpeedSeen = 0;
      let totalSpawned = 0;
      const seenIds = new Set<number>();

      while (run.phase === 'playing') {
        // Simple AI: move toward the lowest matching gumdrop, avoiding bombs in that lane
        const upcoming = run.items.filter((i) => i.y < GUMDROP_CONFIG.catchZoneMaxY);
        const dangerousLanes = new Set<GumdropLane>(
          upcoming
            .filter((i) => i.kind === 'sour_bomb' && i.y > 0.55)
            .map((i) => i.lane),
        );
        // Guarantee there is ALWAYS at least one safe lane (never a 3-bomb wall!)
        expect(dangerousLanes.size).toBeLessThan(3);

        const targetDrop = upcoming
          .filter(
            (i) =>
              (i.kind === 'rainbow' || (i.kind === 'gumdrop' && i.color === run.targetColor)) &&
              !dangerousLanes.has(i.lane),
          )
          .sort((a, b) => b.y - a.y)[0];

        if (targetDrop) {
          run = setGumdropLane(run, targetDrop.lane);
        } else if (dangerousLanes.has(run.playerLane)) {
          const safeLane = ([0, 1, 2] as const).find((l) => !dangerousLanes.has(l)) ?? 1;
          run = setGumdropLane(run, safeLane);
        }

        const stepped = stepGumdropRun(run, 0.05);
        run = stepped.state;
        for (const item of run.items) {
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            totalSpawned += 1;
            maxSpeedSeen = Math.max(maxSpeedSeen, item.speed);
          }
        }
      }

      return { run, maxSpeedSeen, totalSpawned };
    };

    const regularA = runFull45s('regular', 2026);
    const regularB = runFull45s('regular', 2026);
    const baby = runFull45s('baby', 2026);

    // 100% deterministic for identical seed & inputs
    expect(regularA.run.score).toBe(regularB.run.score);
    expect(regularA.run.matchedCount).toBe(regularB.run.matchedCount);
    expect(regularA.run.elapsedSec).toBe(GUMDROP_CONFIG.durationSec);
    expect(regularA.run.remainingSec).toBe(0);
    expect(regularA.run.score).toBeGreaterThan(500);
    expect(regularA.run.maxCombo).toBeGreaterThanOrEqual(4);

    // Baby Mode runs faster & spawns denser waves
    expect(baby.maxSpeedSeen).toBeGreaterThan(regularA.maxSpeedSeen * 1.15);
    expect(baby.totalSpawned).toBeGreaterThan(regularA.totalSpawned);
  });

  it('reliably awards 4–12 Bean Bucks and 30–100 Jelly Coins across the full score spectrum', () => {
    const low = calculateGumdropRewards({ score: 0, maxCombo: 0, matchedCount: 0, bombsHit: 3 });
    expect(low.beanBucks).toBe(4);
    expect(low.jellyCoins).toBe(30);
    expect(low.xp).toBe(25);

    const mid = calculateGumdropRewards({ score: 680, maxCombo: 7, matchedCount: 14, bombsHit: 1 });
    expect(mid.beanBucks).toBeGreaterThanOrEqual(6);
    expect(mid.beanBucks).toBeLessThanOrEqual(10);
    expect(mid.jellyCoins).toBeGreaterThanOrEqual(50);
    expect(mid.jellyCoins).toBeLessThanOrEqual(85);

    const high = calculateGumdropRewards({
      score: 1850,
      maxCombo: 18,
      matchedCount: 32,
      bombsHit: 0,
    });
    expect(high.beanBucks).toBe(12);
    expect(high.jellyCoins).toBe(100);
    expect(high.xp).toBe(85);
    expect(high.grade).toBe('Gumdrop Legend');

    // Sweep arbitrary score values to prove strict bounds [4, 12] BB and [30, 100] JC
    for (let score = 0; score <= 3000; score += 125) {
      const r = calculateGumdropRewards({
        score,
        maxCombo: Math.floor(score / 110),
        matchedCount: Math.floor(score / 55),
      });
      expect(r.beanBucks).toBeGreaterThanOrEqual(4);
      expect(r.beanBucks).toBeLessThanOrEqual(12);
      expect(r.jellyCoins).toBeGreaterThanOrEqual(30);
      expect(r.jellyCoins).toBeLessThanOrEqual(100);
    }
  });

  it('dispatches COMPLETE_GUMDROP_RUN to award BB/JC/XP, update high scores, trigger Dr. Bubblegum quests, and persist cleanly', () => {
    const t0 = 1_700_000_000_000;
    const storage = createMemoryStorage();
    let state: GameState = {
      ...createInitialState({ nowMs: t0, onboarded: true, seed: 77 }),
      currencies: { jellyCoins: 20, beanBucks: 0, bonusBeans: 0 },
      quests: {
        ...createInitialState({ nowMs: t0 }).quests,
        completedIds: ['q1_welcome', 'q2_survive', 'q3_toilet', 'q4_green_thumb', 'q5_bundle_up'],
        activeQuestId: 'q6_give_it_space',
        drBubblegumAtDoor: false,
        activeRadiantTask: {
          id: 'radiant_1_radiant_gumdrop_challenge',
          index: 1,
          templateId: 'radiant_gumdrop_challenge',
          baseline: 0,
          targetDelta: 1,
          rewardJellyCoins: 50,
          rewardBeanBucks: 4,
          rewardXp: 32,
        },
      },
      beans: createInitialState({ nowMs: t0, onboarded: true }).beans.map((b) => ({
        ...b,
        anger: 40,
        needs: { ...b.needs, mood: 60 },
      })),
    };

    // Rejects invalid 0-second aborted runs
    const aborted = dispatch(
      state,
      {
        type: 'COMPLETE_GUMDROP_RUN',
        score: 999,
        maxCombo: 10,
        matchedCount: 15,
        caughtCount: 15,
        bombsHit: 0,
        durationSec: 0,
      },
      t0 + 100,
    );
    expect(aborted.events[0]).toMatchObject({
      type: 'ACTION_REJECTED',
      actionType: 'COMPLETE_GUMDROP_RUN',
    });

    // Run 1: solid 820-point run -> awards 4-12 BB, updates high score, completes Dr. Bubblegum radiant task!
    const run1 = dispatch(
      state,
      {
        type: 'COMPLETE_GUMDROP_RUN',
        score: 820,
        maxCombo: 9,
        matchedCount: 16,
        caughtCount: 20,
        bombsHit: 1,
        durationSec: 45,
      },
      t0 + 45_000,
    );
    state = run1.state;

    const run1Ev = run1.events.find((e) => e.type === 'GUMDROP_RUN_COMPLETED');
    expect(run1Ev).toBeDefined();
    if (run1Ev && run1Ev.type === 'GUMDROP_RUN_COMPLETED') {
      expect(run1Ev.beanBucksGained).toBeGreaterThanOrEqual(4);
      expect(run1Ev.beanBucksGained).toBeLessThanOrEqual(12);
      expect(run1Ev.jellyCoinsGained).toBeGreaterThanOrEqual(30);
      expect(run1Ev.jellyCoinsGained).toBeLessThanOrEqual(100);
      expect(run1Ev.isNewHighScore).toBe(true);
      expect(state.currencies.beanBucks).toBe(run1Ev.beanBucksGained);
      expect(state.currencies.jellyCoins).toBe(20 + run1Ev.jellyCoinsGained);
    }

    expect(state.minigames.gumdrop.highScore).toBe(820);
    expect(state.minigames.gumdrop.bestCombo).toBe(9);
    expect(state.minigames.gumdrop.runsCompleted).toBe(1);
    expect(state.quests.counters.gumdropRunsCompleted).toBe(1);

    // Mood lifted & Anger cooled slightly from joyful play
    expect(getActiveBean(state).needs.mood).toBe(72);
    expect(getActiveBean(state).anger).toBe(32);

    // Radiant Gumdrop Champion quest completed -> Dr. Bubblegum knocks at the door!
    expect(state.quests.drBubblegumAtDoor).toBe(true);
    expect(getReadyToClaimQuest(state)?.id).toBe('radiant_1_radiant_gumdrop_challenge');
    expect(run1.events).toContainEqual(
      expect.objectContaining({
        type: 'DR_BUBBLEGUM_KNOCKED',
        questId: 'radiant_1_radiant_gumdrop_challenge',
      }),
    );

    // Run 2: lower score keeps existing high score but increases total runs & Bean Bucks to >= 14 BB!
    const run2 = dispatch(
      state,
      {
        type: 'COMPLETE_GUMDROP_RUN',
        score: 640,
        maxCombo: 11,
        matchedCount: 14,
        caughtCount: 17,
        bombsHit: 0,
        durationSec: 45,
      },
      t0 + 95_000,
    );
    state = run2.state;
    expect(state.minigames.gumdrop.highScore).toBe(820);
    expect(state.minigames.gumdrop.bestCombo).toBe(11);
    expect(state.minigames.gumdrop.runsCompleted).toBe(2);
    expect(state.currencies.beanBucks).toBeGreaterThanOrEqual(14);

    // Two runs earned enough Bean Bucks to afford "Give It Space" (14 BB)!
    const gaveSpace = dispatch(state, { type: 'GIVE_IT_SPACE' }, t0 + 100_000);
    expect(gaveSpace.state.island.unlockedRing).toBe(1);

    // Lossless persistence round-trip
    saveState(gaveSpace.state, { storage, idb: null });
    const reloaded = loadState('regular', { storage, idb: null });
    expect(reloaded.state).toEqual(gaveSpace.state);
    expect(reloaded.state.minigames.gumdrop.highScore).toBe(820);
    expect(reloaded.state.minigames.gumdrop.runsCompleted).toBe(2);

    // Legacy v1 saves missing `minigames` field migrate gracefully without corruption
    const rawWithoutMinigames = JSON.parse(JSON.stringify(gaveSpace.state)) as Record<
      string,
      unknown
    >;
    delete rawWithoutMinigames.minigames;
    const migrated = migrateState(rawWithoutMinigames, 'regular', t0 + 105_000);
    expect(migrated).not.toBeNull();
    expect(migrated?.state.minigames.gumdrop).toEqual({
      highScore: 0,
      bestCombo: 0,
      runsCompleted: 0,
      totalBeanBucksEarned: 0,
    });
  });
});
