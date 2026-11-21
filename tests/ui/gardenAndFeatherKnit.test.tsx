import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AudioEngine, type SfxName } from '../../src/audio/AudioEngine';
import { createInitialState, dispatch, getActiveBean, tick } from '../../src/sim/engine';
import type { GameState } from '../../src/sim/types';
import { BottomDock } from '../../src/ui/BottomDock';
import { FeatherKnitOverlay } from '../../src/ui/FeatherKnitOverlay';
import { GardenSheet } from '../../src/ui/GardenSheet';
import { TopHud } from '../../src/ui/TopHud';
import { MockAudioContext } from '../audio/mockAudioContext';

describe('PR-13 GardenSheet, FeatherKnitOverlay, TopHud Weather & Cozy Rain Audio', () => {
  it('renders GardenSheet with check-in stat counter, 4 canonical seeds, Cozy Rain 2x, and ripe harvest CTA', () => {
    const t0 = 1_700_000_000_000;
    let state: GameState = {
      ...createInitialState({ nowMs: t0, onboarded: true }),
      currencies: { jellyCoins: 500, beanBucks: 5, bonusBeans: 0 },
      inventory: {
        ...createInitialState({ nowMs: t0 }).inventory,
        parsley: 2,
        tomatoes: 2,
        feathers: 5,
      },
      weather: {
        ...createInitialState({ nowMs: t0 }).weather,
        current: 'cozy_rain',
        forecast: 'sunny',
        nextChangeMs: t0 + 600_000,
      },
    };

    state = dispatch(state, { type: 'PLACE_BUILDING', buildingType: 'garden_plot', tileId: 'plot_pad_1' }, t0).state;
    state = dispatch(state, { type: 'PLACE_BUILDING', buildingType: 'apple_tree', tileId: 'plot_pad_2' }, t0).state;
    state = dispatch(state, { type: 'PLACE_BUILDING', buildingType: 'hamburger_stand', tileId: 'plot_pad_3' }, t0).state;
    state = dispatch(state, { type: 'PLANT_CROP', tileId: 'plot_pad_1', cropId: 'hundred_beans' }, t0).state;
    // Grow 100 Jelly Beans to full ripeness in Cozy Rain (180s = 2x speed!)
    state = tick(state, 180, t0 + 180_000);
    for (let i = 0; i < 12; i += 1) {
      state = dispatch(state, { type: 'CHECK_IN_GARDEN' }, t0 + 180_000 + i * 100).state;
    }

    const html = renderToStaticMarkup(
      createElement(GardenSheet, {
        state,
        selectedPad: null,
        onPlantCrop: () => {},
        onWaterCrop: () => {},
        onHarvestCrop: () => {},
        onHarvestAppleTree: () => {},
        onOpenFeatherKnit: () => {},
        onGoToBuildGarden: () => {},
      }),
    );

    expect(html).toContain('Island Garden');
    expect(html).toContain('Checked garden 12 times today!');
    expect(html).toContain('Cozy Rain');
    expect(html).toContain('2x');
    expect(html).toContain('Knit Blanket!');
    expect(html).toContain('Burst 100!');
    expect(html).toContain('Pick ×3');
    expect(html).toContain('Stand 30 JC/min (2x)');
    expect(html).toContain('assets/icons/crop_parsley.png');
    expect(html).toContain('assets/icons/crop_tomato.png');
    expect(html).toContain('assets/icons/crop_candycane.png');
    expect(html).toContain('assets/icons/crop_100beans.png');
  });

  it('renders FeatherKnitOverlay in Catch phase (<5 feathers) and 3-Swipe Knit phase (>=5 feathers)', () => {
    const catchHtml = renderToStaticMarkup(
      createElement(FeatherKnitOverlay, {
        beanName: 'Mochi',
        parentTitle: 'Papa',
        feathers: 2,
        blankets: 0,
        hasFeatherLoom: false,
        weather: 'chilly_wind',
        isCold: true,
        onCatchFeather: () => {},
        onKnitBlanket: () => {},
        onWrapBlanket: () => {},
        onClose: () => {},
      }),
    );

    expect(catchHtml).toContain('Feather Catch!');
    expect(catchHtml).toContain('Mochi cold! Papa help!');
    expect(catchHtml).toContain('2/5');
    expect(catchHtml).toContain('assets/icons/feather.png');
    expect(catchHtml).toContain('assets/icons/larva.png');

    const knitHtml = renderToStaticMarkup(
      createElement(FeatherKnitOverlay, {
        beanName: 'Mochi',
        parentTitle: 'Papa',
        feathers: 5,
        blankets: 0,
        hasFeatherLoom: true,
        weather: 'chilly_wind',
        isCold: true,
        onCatchFeather: () => {},
        onKnitBlanket: () => {},
        onWrapBlanket: () => {},
        onClose: () => {},
      }),
    );

    expect(knitHtml).toContain('Knit a Cozy Blanket');
    expect(knitHtml).toContain('Stitch 1');
    expect(knitHtml).toContain('Stitch 2');
    expect(knitHtml).toContain('Stitch 3');
    expect(knitHtml).toContain('Feather Loom Bonus');
    expect(knitHtml).toContain('assets/icons/knitted_blanket.png');
  });

  it('supports mini-game feather catching while keeping island drift collection strict', () => {
    const t0 = 1_700_000_000_000;
    let state = createInitialState({ nowMs: t0, onboarded: true });

    // Strict island tap still rejects when no drifting feathers are on screen
    const strictRes = dispatch(state, { type: 'COLLECT_FEATHER' }, t0 + 100);
    expect(strictRes.events[0]).toMatchObject({ type: 'ACTION_REJECTED' });

    // Mini-game feather catch reliably gathers 5 feathers for knitting a blanket
    for (let i = 0; i < 5; i += 1) {
      const res = dispatch(state, { type: 'COLLECT_FEATHER', fromMiniGame: true }, t0 + 200 + i * 100);
      expect(res.events.some((e) => e.type === 'FEATHER_COLLECTED')).toBe(true);
      state = res.state;
    }
    expect(state.inventory.feathers).toBe(5);

    const knitted = dispatch(state, { type: 'KNIT_BLANKET' }, t0 + 1_000);
    expect(knitted.state.inventory.blankets).toBe(1);
    expect(knitted.state.inventory.feathers).toBe(0);
  });

  it('renders TopHud weather & active blanket pills and BottomDock Farm tab with garden icon', () => {
    const state = createInitialState({ beanName: 'Mochi', onboarded: true });
    const wrappedBean = { ...getActiveBean(state), blanketRemainingSec: 900 };

    const topHtml = renderToStaticMarkup(
      createElement(TopHud, {
        bean: wrappedBean,
        jellyCoins: 90,
        beanBucks: 5,
        weather: 'cozy_rain',
        forecast: 'chilly_wind',
        feathers: 3,
        onResetView: () => {},
      }),
    );

    expect(topHtml).toContain('Cozy Rain');
    expect(topHtml).toContain('2x Crops');
    expect(topHtml).toContain('Chilly Wind');
    expect(topHtml).toContain('Cozy 15m');
    expect(topHtml).toContain('assets/icons/knitted_blanket.png');

    const dockHtml = renderToStaticMarkup(
      createElement(BottomDock, {
        activeTab: 'care',
        bean: wrappedBean,
        apples: 3,
        blankets: 2,
        jellyCoins: 90,
        onSelectTab: () => {},
        onFeedApple: () => {},
        onBuyApple: () => {},
        onToggleSleep: () => {},
        onWarmUp: () => {},
        onWash: () => {},
        onPet: () => {},
      }),
    );

    expect(dockHtml).toContain('assets/icons/garden_plot.png');
    expect(dockHtml).toContain('assets/icons/knitted_blanket.png');
  });

  it('plays Web Audio Cozy Rain ambience loop and new M3 farm/feather SFX cleanly', async () => {
    const mockCtx = new MockAudioContext();
    const engine = new AudioEngine({
      windowTarget: null,
      documentTarget: null,
      createContext: () => mockCtx as unknown as AudioContext,
      setIntervalFn: () => 1,
      clearIntervalFn: () => {},
    });

    await engine.unlock();

    // Activate Cozy Rain ambience -> looping filtered pink-noise source starts
    engine.setRainAmbience(true);
    expect(engine.isRainAmbienceActive()).toBe(true);
    const rainSource = mockCtx.bufferSources[mockCtx.bufferSources.length - 1];
    expect(rainSource).toBeDefined();
    expect(rainSource!.startedAt).not.toBeNull();

    // Muting stops rain ambience; unmuting restores it
    engine.setEnabled(false);
    expect(engine.isRainAmbienceActive()).toBe(false);
    engine.setEnabled(true);
    expect(engine.isRainAmbienceActive()).toBe(true);

    // Returning to sunny stops rain ambience
    engine.setRainAmbience(false);
    expect(engine.isRainAmbienceActive()).toBe(false);

    // All new PR-13 SFX play cleanly without Web Audio errors
    const farmSfx: SfxName[] = ['water', 'harvest', 'feather', 'knit', 'bean_burst'];
    for (const sfx of farmSfx) {
      expect(engine.playSfx(sfx)).toBe(true);
    }

    engine.dispose();
  });
});
