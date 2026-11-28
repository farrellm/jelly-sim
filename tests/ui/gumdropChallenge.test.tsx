import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AudioEngine, type SfxName } from '../../src/audio/AudioEngine';
import { createInitialState, dispatch, getActiveBean } from '../../src/sim/engine';
import { calculateGumdropRewards } from '../../src/sim/minigames';
import { BottomDock } from '../../src/ui/BottomDock';
import { GumdropChallengeModal } from '../../src/ui/GumdropChallengeModal';
import { PlaySheet } from '../../src/ui/PlaySheet';
import { MockAudioContext } from '../audio/mockAudioContext';

describe('PR-16 PlaySheet, GumdropChallengeModal & Gumdrop Web Audio SFX', () => {
  it('renders PlaySheet with Gumdrop Challenge hero card, records, Bean Bucks preview, and gumdrop icon', () => {
    const t0 = 1_700_000_000_000;
    let state = createInitialState({ nowMs: t0, onboarded: true, beanName: 'Mochi' });
    state = dispatch(
      state,
      {
        type: 'COMPLETE_GUMDROP_RUN',
        score: 1120,
        maxCombo: 12,
        matchedCount: 22,
        caughtCount: 25,
        bombsHit: 0,
        durationSec: 45,
      },
      t0 + 45_000,
    ).state;

    const html = renderToStaticMarkup(
      createElement(PlaySheet, {
        state,
        onLaunchGumdrop: () => {},
        onLaunchFeatherKnit: () => {},
        onClose: () => {},
      }),
    );

    expect(html).toContain('Gumdrop Challenge');
    expect(html).toContain('45s');
    expect(html).toContain('4–12 BB');
    expect(html).toContain('30–100 JC');
    expect(html).toContain('1120');
    expect(html).toContain('×12');
    expect(html).toContain('Cherry Pink');
    expect(html).toContain('assets/icons/gumdrop.png');
    expect(html).toContain('assets/icons/bean_buck.png');
    expect(html).toContain('Play Gumdrop Challenge!');
  });

  it('renders GumdropChallengeModal across ready, playing (3 lanes), and finished (rewards & replay) phases', () => {
    const readyHtml = renderToStaticMarkup(
      createElement(GumdropChallengeModal, {
        beanName: 'Pip',
        flavorId: 'classic_cherry',
        mode: 'baby',
        highScore: 650,
        bestCombo: 8,
        runsCompleted: 2,
        currentBeanBucks: 6,
        initialPhase: 'ready',
        onCompleteRun: () => {},
        onClose: () => {},
      }),
    );

    expect(readyHtml).toContain('Gumdrop Challenge');
    expect(readyHtml).toContain('BABY MODE');
    expect(readyHtml).toContain('Cherry Pink');
    expect(readyHtml).toContain('Sour Bombs');
    expect(readyHtml).toContain('4–12 Bean Bucks');
    expect(readyHtml).toContain('Start 45s Gumdrop Challenge!');

    const playingHtml = renderToStaticMarkup(
      createElement(GumdropChallengeModal, {
        beanName: 'Pip',
        flavorId: 'cozy_rain_blueberry',
        mode: 'regular',
        highScore: 650,
        bestCombo: 8,
        runsCompleted: 2,
        currentBeanBucks: 6,
        initialPhase: 'playing',
        onCompleteRun: () => {},
        onClose: () => {},
      }),
    );

    expect(playingHtml).toContain('Berry Blue');
    expect(playingHtml).toContain('Gumdrop Challenge 3-lane playfield');
    expect(playingHtml).toContain('Left');
    expect(playingHtml).toContain('Center');
    expect(playingHtml).toContain('Right');
    expect(playingHtml).toContain('45s');

    const rewards = calculateGumdropRewards({
      score: 1480,
      maxCombo: 15,
      matchedCount: 28,
      bombsHit: 0,
    });
    const finishedHtml = renderToStaticMarkup(
      createElement(GumdropChallengeModal, {
        beanName: 'Pip',
        flavorId: 'classic_cherry',
        mode: 'regular',
        highScore: 650,
        bestCombo: 8,
        runsCompleted: 2,
        currentBeanBucks: 6,
        initialPhase: 'finished',
        initialSummary: {
          score: 1480,
          maxCombo: 15,
          matchedCount: 28,
          caughtCount: 30,
          bombsHit: 0,
          bombsDodged: 8,
          durationSec: 45,
          rewards,
          isNewHighScore: true,
        },
        onCompleteRun: () => {},
        onClose: () => {},
      }),
    );

    expect(finishedHtml).toContain('NEW HIGH SCORE!');
    expect(finishedHtml).toContain('1480');
    expect(finishedHtml).toContain(`+${rewards.beanBucks} BB`);
    expect(finishedHtml).toContain(`+${rewards.jellyCoins} JC`);
    expect(finishedHtml).toContain(`+${rewards.xp} XP`);
    expect(finishedHtml).toContain('Play Again (45s)');
    expect(finishedHtml).toContain('Back to Island');
  });

  it('wires PlaySheet and gumdrop.png icon into BottomDock Play tab', () => {
    const state = createInitialState({ beanName: 'Mochi', onboarded: true });
    const html = renderToStaticMarkup(
      createElement(BottomDock, {
        activeTab: 'play',
        bean: getActiveBean(state),
        apples: 5,
        blankets: 0,
        jellyCoins: 50,
        playSheet: createElement(PlaySheet, {
          state,
          onLaunchGumdrop: () => {},
          onLaunchFeatherKnit: () => {},
        }),
        onSelectTab: () => {},
        onFeedApple: () => {},
        onBuyApple: () => {},
        onToggleSleep: () => {},
        onWarmUp: () => {},
        onWash: () => {},
        onPet: () => {},
      }),
    );

    expect(html).toContain('assets/icons/gumdrop.png');
    expect(html).toContain('Mini-Games &amp; Challenges');
    expect(html).toContain('Play Gumdrop Challenge!');
  });

  it('plays all new PR-16 Gumdrop Challenge Web Audio SFX cleanly', async () => {
    const mockCtx = new MockAudioContext();
    const engine = new AudioEngine({
      windowTarget: null,
      documentTarget: null,
      createContext: () => mockCtx as unknown as AudioContext,
      setIntervalFn: () => 1,
      clearIntervalFn: () => {},
    });

    await engine.unlock();

    const gumdropSfx: SfxName[] = [
      'gumdrop_catch',
      'gumdrop_combo',
      'gumdrop_bomb',
      'gumdrop_win',
    ];
    for (const sfx of gumdropSfx) {
      expect(engine.playSfx(sfx)).toBe(true);
    }

    engine.dispose();
  });
});
