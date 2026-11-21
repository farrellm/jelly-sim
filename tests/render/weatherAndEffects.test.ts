import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { AssetLoader } from '../../src/render/AssetLoader';
import { BeanView } from '../../src/render/BeanView';
import { EffectsView } from '../../src/render/EffectsView';
import { IslandView } from '../../src/render/IslandView';
import { resolveFeatherIdFromHit, WeatherView } from '../../src/render/WeatherView';
import { createInitialState, dispatch, getActiveBean, tick } from '../../src/sim/engine';
import type { GameState } from '../../src/sim/types';

function createMockIslandModel(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'island_ring0';
  const coords: Array<[string, number, number]> = [
    ['plot_pad_0', 0, 0],
    ['plot_pad_1', 0, -2.45],
    ['plot_pad_2', 2.12, -1.22],
    ['plot_pad_3', 2.12, 1.22],
  ];
  for (const [name, x, z] of coords) {
    const pad = new THREE.Group();
    pad.name = name;
    pad.position.set(x, 0, z);
    pad.add(new THREE.Mesh(new THREE.BoxGeometry(1, 0.05, 1)));
    root.add(pad);
  }
  return root;
}

function createFakeFarmAssetLoader(): AssetLoader {
  return new AssetLoader({
    baseUrl: '/',
    loader: {
      async loadAsync(url: string): Promise<GLTF> {
        const scene = new THREE.Group();
        scene.name = url;
        scene.add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.4, 0.6)));

        if (url.includes('garden_plot')) {
          const socket = new THREE.Object3D();
          socket.name = 'CropSocket';
          socket.position.set(0, 0.18, 0);
          scene.add(socket);
        } else if (url.includes('apple_tree')) {
          const apples = new THREE.Mesh(new THREE.SphereGeometry(0.2, 6, 4));
          apples.name = 'CanopyApples';
          scene.add(apples);
        } else if (url.includes('feather_loom')) {
          const shuttle = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.06, 0.06));
          shuttle.name = 'LoomShuttle';
          scene.add(shuttle);
        }
        return { scene } as unknown as GLTF;
      },
    },
  });
}

async function flushPromises(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('PR-13 3D Garden Rendering, 100-Bean Burst, WeatherView & Blanket Draping', () => {
  it('erupts 100 instanced bouncing mini-beans in a single draw call and expires them cleanly', () => {
    const effects = new EffectsView();
    const instancedMesh = effects.getMiniBeanInstancedMesh();

    expect(instancedMesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(effects.getActiveMiniBeanCount()).toBe(0);
    expect(instancedMesh.visible).toBe(false);

    effects.triggerHundredBeanBurst(new THREE.Vector3(1.2, 0, -0.8), 100);
    expect(effects.getActiveMiniBeanCount()).toBe(100);
    expect(instancedMesh.visible).toBe(true);

    // Simulate ~1.2s of fountain arc + island ground bouncing
    for (let i = 0; i < 24; i += 1) {
      effects.update(0.05);
    }
    expect(effects.getActiveMiniBeanCount()).toBe(100);

    // Advance past max lifetime (~3.55s) -> all 100 mini-beans settle and hide cleanly
    for (let i = 0; i < 60; i += 1) {
      effects.update(0.05);
    }
    expect(effects.getActiveMiniBeanCount()).toBe(0);
    expect(instancedMesh.visible).toBe(false);

    // Sparkle burst also spawns and expires cleanly
    effects.triggerSparkleBurst(new THREE.Vector3(0, 0, 0), '#5ec8ff', 10);
    expect(effects.getActiveSparkleCount()).toBe(10);
    for (let i = 0; i < 25; i += 1) {
      effects.update(0.05);
    }
    expect(effects.getActiveSparkleCount()).toBe(0);

    effects.dispose();
  });

  it('renders instanced Cozy Rain streaks, shifts sky/sun lighting, and mounts clickable Chilly Wind feathers', () => {
    const sunLight = new THREE.DirectionalLight('#fff6e5', 1.65);
    const hemiLight = new THREE.HemisphereLight('#f2fbff', '#9fe0b4', 1.15);
    const skyTop = { value: new THREE.Color('#6ec8fa') };
    const skyMid = { value: new THREE.Color('#b6e6ff') };
    const skyHorizon = { value: new THREE.Color('#e3f7ff') };
    const skyBottom = { value: new THREE.Color('#9edcf8') };

    const featherTemplate = new THREE.Group();
    featherTemplate.name = 'feather';
    featherTemplate.add(new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.3, 6)));

    const weatherView = new WeatherView({
      featherTemplate,
      lightingTargets: {
        sunLight,
        hemiLight,
        skyUniforms: {
          uTopColor: skyTop,
          uMidColor: skyMid,
          uHorizonColor: skyHorizon,
          uBottomColor: skyBottom,
        },
      },
    });

    // Switch to Cozy Rain -> instanced rain streaks appear and sun dims cozily
    weatherView.syncState({ current: 'cozy_rain', driftingFeathers: [] });
    for (let i = 0; i < 30; i += 1) {
      weatherView.update(0.05);
    }

    expect(weatherView.getRainInstancedMesh().visible).toBe(true);
    expect(weatherView.getRainBlend()).toBeGreaterThan(0.8);
    expect(sunLight.intensity).toBeLessThan(1.2);
    expect(skyTop.value.r).toBeLessThan(0.4);

    // Switch to Chilly Wind with 2 drifting feathers -> clickable feather targets mount & resolve IDs
    weatherView.syncState({
      current: 'chilly_wind',
      driftingFeathers: [
        { id: 'feather-1', spawnedAtMs: 1_000, expiresAtMs: 65_000, laneX: -0.4, laneZ: 0.3 },
        { id: 'feather-2', spawnedAtMs: 2_000, expiresAtMs: 66_000, laneX: 0.5, laneZ: -0.2 },
      ],
    });
    for (let i = 0; i < 40; i += 1) {
      weatherView.update(0.05);
    }

    expect(weatherView.getWindBlend()).toBeGreaterThan(0.8);
    expect(weatherView.getActiveFeatherIds().sort()).toEqual(['feather-1', 'feather-2']);
    const targets = weatherView.getFeatherRaycastTargets();
    expect(targets).toHaveLength(2);
    expect(resolveFeatherIdFromHit(targets[0]!.children[0] ?? null)).toBe('feather-1');

    // Collecting feather-1 removes it cleanly from the 3D scene
    weatherView.syncState({
      current: 'chilly_wind',
      driftingFeathers: [
        { id: 'feather-2', spawnedAtMs: 2_000, expiresAtMs: 66_000, laneX: 0.5, laneZ: -0.2 },
      ],
    });
    expect(weatherView.getActiveFeatherIds()).toEqual(['feather-2']);

    weatherView.dispose();
  });

  it('mounts 3D garden plots, scales crops from sprout -> mid -> ripe, and toggles Apple Tree CanopyApples', async () => {
    const loader = createFakeFarmAssetLoader();
    const islandView = new IslandView({
      islandModel: createMockIslandModel(),
      assetLoader: loader,
    });

    const t0 = 1_700_000_000_000;
    let state: GameState = {
      ...createInitialState({ nowMs: t0, onboarded: true }),
      currencies: { jellyCoins: 600, beanBucks: 0, bonusBeans: 0 },
      weather: {
        ...createInitialState({ nowMs: t0 }).weather,
        current: 'sunny',
        nextChangeMs: t0 + 3_600_000,
      },
    };

    // Place Garden Plot, Apple Tree, and Feather Loom
    state = dispatch(state, { type: 'PLACE_BUILDING', buildingType: 'garden_plot', tileId: 'plot_pad_1' }, t0).state;
    state = dispatch(state, { type: 'PLACE_BUILDING', buildingType: 'apple_tree', tileId: 'plot_pad_2' }, t0).state;
    state = dispatch(state, { type: 'PLACE_BUILDING', buildingType: 'feather_loom', tileId: 'plot_pad_3' }, t0).state;
    state = dispatch(state, { type: 'PLANT_CROP', tileId: 'plot_pad_1', cropId: 'parsley' }, t0).state;

    islandView.syncFromState(state);
    await flushPromises();
    await flushPromises();

    expect(islandView.getMountedBuildingTypes()).toEqual({
      plot_pad_0: 'starter_house',
      plot_pad_1: 'garden_plot',
      plot_pad_2: 'apple_tree',
      plot_pad_3: 'feather_loom',
    });
    expect(islandView.getMountedCropStages().plot_pad_1).toEqual({
      cropId: 'parsley',
      stage: 'sprout',
      watered: false,
    });

    // Advance Parsley to mid -> ripe
    state = tick(state, 25, t0 + 25_000);
    islandView.syncFromState(state);
    expect(islandView.getMountedCropStages().plot_pad_1?.stage).toBe('mid');

    state = tick(state, 20, t0 + 45_000);
    islandView.syncFromState(state);
    expect(islandView.getMountedCropStages().plot_pad_1?.stage).toBe('ripe');

    // Harvest Parsley -> 3D crop unmounts cleanly
    state = dispatch(state, { type: 'HARVEST_CROP', tileId: 'plot_pad_1' }, t0 + 45_000).state;
    islandView.syncFromState(state);
    expect(islandView.getMountedCropStages().plot_pad_1).toBeUndefined();

    // Apple Tree CanopyApples hides after harvest and reappears after 90s regrow
    const treeNode = islandView.group.getObjectByName('Building_apple_tree_plot_pad_2');
    const canopyApples = treeNode?.getObjectByName('CanopyApples');
    expect(canopyApples?.visible).toBe(true);

    state = dispatch(state, { type: 'HARVEST_APPLE_TREE', tileId: 'plot_pad_2' }, t0 + 45_000).state;
    islandView.syncFromState(state);
    expect(canopyApples?.visible).toBe(false);

    state = tick(state, 90, t0 + 135_000);
    islandView.syncFromState(state);
    expect(canopyApples?.visible).toBe(true);

    // Feather Loom weave animation updates cleanly
    islandView.triggerLoomWeave();
    islandView.update(0.05);

    islandView.dispose();
  });

  it('visibly drapes knitted_blanket.glb on BeanView when blanket is equipped and restores Warmth', () => {
    const larvaRoot = new THREE.Group();
    larvaRoot.name = 'jellybean_larva';
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 6), new THREE.MeshStandardMaterial());
    body.name = 'Body';
    larvaRoot.add(body);

    const blanketTemplate = new THREE.Group();
    blanketTemplate.name = 'knitted_blanket';
    blanketTemplate.add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.35, 0.6)));

    const beanView = new BeanView({
      larvaModel: larvaRoot,
      blanketTemplate,
    });

    const t0 = 1_700_000_000_000;
    let state: GameState = {
      ...createInitialState({ nowMs: t0, onboarded: true }),
      inventory: {
        ...createInitialState({ nowMs: t0 }).inventory,
        feathers: 5,
      },
      beans: createInitialState({ nowMs: t0 }).beans.map((b) => ({
        ...b,
        needs: { ...b.needs, warmth: 18 },
      })),
    };

    // Before blanket: shivering cold, blanket hidden
    beanView.syncState(getActiveBean(state), state.mode);
    expect(beanView.getVisualState().isCold).toBe(true);
    expect(beanView.isBlanketVisible()).toBe(false);

    // Knit blanket from 5 feathers & wrap bean -> Warmth jumps to 100 & blanket visibly drapes!
    state = dispatch(state, { type: 'KNIT_BLANKET' }, t0 + 1_000).state;
    state = dispatch(state, { type: 'USE_BLANKET' }, t0 + 2_000).state;
    const warmedBean = getActiveBean(state);

    expect(warmedBean.needs.warmth).toBe(100);
    expect(warmedBean.blanketRemainingSec).toBeGreaterThan(0);

    beanView.syncState(warmedBean, state.mode);
    for (let i = 0; i < 15; i += 1) {
      beanView.update(0.04);
    }

    expect(beanView.getVisualState().isCold).toBe(false);
    expect(beanView.getVisualState().hasBlanket).toBe(true);
    expect(beanView.isBlanketVisible()).toBe(true);

    beanView.dispose();
  });
});
