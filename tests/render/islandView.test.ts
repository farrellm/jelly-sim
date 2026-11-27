import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { AssetLoader } from '../../src/render/AssetLoader';
import { IslandView, resolveTileIdFromHit } from '../../src/render/IslandView';
import { createInitialState, dispatch, tick } from '../../src/sim/engine';

function createMockIslandModel(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'island_ring0';

  const coords: Array<[string, number, number]> = [
    ['plot_pad_0', 0, 0],
    ['plot_pad_1', 0, -2.45],
    ['plot_pad_2', 2.12, -1.22],
    ['plot_pad_3', 2.12, 1.22],
    ['plot_pad_4', 0, 2.45],
    ['plot_pad_5', -2.12, 1.22],
    ['plot_pad_6', -2.12, -1.22],
  ];

  for (const [name, x, z] of coords) {
    const pad = new THREE.Group();
    pad.name = name;
    pad.position.set(x, 0, z);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 0.05, 1));
    mesh.name = `${name}_1`;
    pad.add(mesh);
    root.add(pad);
  }

  return root;
}

function createFakeAssetLoader(): AssetLoader {
  return new AssetLoader({
    baseUrl: '/',
    loader: {
      async loadAsync(url: string): Promise<GLTF> {
        const scene = new THREE.Group();
        scene.name = url;
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.0, 0.8));
        scene.add(body);

        if (url.includes('toilet')) {
          const door = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.7, 0.05));
          door.name = 'ToiletDoor';
          scene.add(door);
        } else if (url.includes('hamburger_stand')) {
          const sign = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.4, 0.5));
          sign.name = 'BurgerSign';
          sign.position.y = 1.2;
          scene.add(sign);
        } else if (url.includes('island_ring1')) {
          scene.name = 'island_ring1';
          for (let i = 7; i <= 18; i += 1) {
            const angle = ((i - 7) / 12) * Math.PI * 2;
            const pad = new THREE.Group();
            pad.name = `plot_pad_${i}`;
            pad.position.set(Math.cos(angle) * 5.75, 0, Math.sin(angle) * 5.75);
            const padMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 0.05, 1));
            padMesh.name = `plot_pad_${i}_1`;
            pad.add(padMesh);
            scene.add(pad);
          }
        } else if (url.includes('quiet_space_corner')) {
          scene.name = 'quiet_space_corner';
          const hammock = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.15, 0.45));
          hammock.name = 'HammockBed';
          hammock.position.set(0, 0.36, 0);
          const restSocket = new THREE.Object3D();
          restSocket.name = 'RestSocket';
          restSocket.position.set(0, 0.14, 0);
          hammock.add(restSocket);
          scene.add(hammock);
        } else if (url.includes('dug_hole')) {
          scene.name = 'dug_hole';
        }

        return { scene } as unknown as GLTF;
      },
    },
  });
}

async function flushPromises(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('PR-09 IslandView 3D building mounting, placement highlights & floating +JC popups', () => {
  it('registers all 7 Ring 0 plot pads and resolves tile IDs from both pads and mounted buildings', async () => {
    const loader = createFakeAssetLoader();
    const houseModel = await loader.loadModel('assets/models/starter_house.glb');
    const islandView = new IslandView({
      islandModel: createMockIslandModel(),
      assetLoader: loader,
      initialHouseModel: houseModel,
    });

    expect(islandView.getPlotPadIds()).toHaveLength(7);
    expect(islandView.getMountedBuildingTypes()).toEqual({ plot_pad_0: 'starter_house' });

    // Resolving a hit on a mounted building mesh maps cleanly back to its owning tileId
    const buildingTarget = islandView.getRaycastTargets().find((o) =>
      o.name.startsWith('Building_starter_house_'),
    );
    expect(buildingTarget).toBeDefined();
    expect(resolveTileIdFromHit(buildingTarget!.children[0] ?? null)).toBe('plot_pad_0');

    islandView.dispose();
  });

  it('mounts Toilet and Hamburger Stand models from GameState and highlights only empty pads in placement mode', async () => {
    const loader = createFakeAssetLoader();
    const houseModel = await loader.loadModel('assets/models/starter_house.glb');
    const islandView = new IslandView({
      islandModel: createMockIslandModel(),
      assetLoader: loader,
      initialHouseModel: houseModel,
    });

    let state = {
      ...createInitialState({ nowMs: 1_000, onboarded: true }),
      currencies: { jellyCoins: 300, beanBucks: 0, bonusBeans: 0 },
    };

    islandView.syncFromState(state);
    islandView.setPlacementMode('toilet');
    await flushPromises();

    // plot_pad_0 has Starter House -> pads 1..6 highlighted as valid build targets
    expect(islandView.getVisiblePlacementPadIds().sort()).toEqual([
      'plot_pad_1',
      'plot_pad_2',
      'plot_pad_3',
      'plot_pad_4',
      'plot_pad_5',
      'plot_pad_6',
    ]);

    // Build Toilet on plot_pad_1 and Hamburger Stand on plot_pad_3
    state = dispatch(
      state,
      { type: 'PLACE_BUILDING', buildingType: 'toilet', tileId: 'plot_pad_1' },
      2_000,
    ).state;
    state = dispatch(
      state,
      { type: 'PLACE_BUILDING', buildingType: 'hamburger_stand', tileId: 'plot_pad_3' },
      3_000,
    ).state;
    state = tick(state, 30, 33_000); // Accrue pending coins on Hamburger Stand

    islandView.syncFromState(state);
    await flushPromises();

    expect(islandView.getMountedBuildingTypes()).toEqual({
      plot_pad_0: 'starter_house',
      plot_pad_1: 'toilet',
      plot_pad_3: 'hamburger_stand',
    });

    // Occupied pads 1 and 3 are no longer highlighted for placement
    const remainingPads = islandView.getVisiblePlacementPadIds();
    expect(remainingPads).not.toContain('plot_pad_0');
    expect(remainingPads).not.toContain('plot_pad_1');
    expect(remainingPads).not.toContain('plot_pad_3');
    expect(remainingPads).toHaveLength(4);

    // Exiting placement mode hides all placement rings
    islandView.setPlacementMode(null);
    expect(islandView.getVisiblePlacementPadIds()).toHaveLength(0);

    // Triggering Toilet flush animation runs smoothly without throwing
    islandView.triggerToiletFlush('plot_pad_1');
    islandView.update(0.05);

    islandView.dispose();
  });

  it('spawns, projects, and expires floating +JC popups cleanly above buildings', async () => {
    const loader = createFakeAssetLoader();
    const islandView = new IslandView({
      islandModel: createMockIslandModel(),
      assetLoader: loader,
    });

    const camera = new THREE.PerspectiveCamera(42, 390 / 844, 0.2, 160);
    camera.position.set(0, 7, 11);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);

    islandView.spawnFloatingPopup('plot_pad_3', '+45 JC', 'coin');
    expect(islandView.getActivePopupCount()).toBe(1);

    islandView.update(0.2);
    const projected = islandView.projectFloatingPopups(camera, 390, 844);
    expect(projected).toHaveLength(1);
    expect(projected[0]?.text).toBe('+45 JC');
    expect(projected[0]?.visible).toBe(true);
    expect(projected[0]?.opacity).toBeGreaterThan(0);

    // Advance past popup duration (1.35s) in clamped 0.05s steps
    for (let i = 0; i < 35; i += 1) {
      islandView.update(0.05);
    }
    expect(islandView.getActivePopupCount()).toBe(0);

    islandView.dispose();
  });

  it('mounts island_ring1.glb with snap animation, renders instanced dug holes + dirt puffs, and exposes Quiet Space RestSocket (PR-15)', async () => {
    const loader = createFakeAssetLoader();
    const houseModel = await loader.loadModel('assets/models/starter_house.glb');
    const islandView = new IslandView({
      islandModel: createMockIslandModel(),
      assetLoader: loader,
      initialHouseModel: houseModel,
    });

    let state = {
      ...createInitialState({ nowMs: 1_000, onboarded: true }),
      currencies: { jellyCoins: 100, beanBucks: 14, bonusBeans: 0 },
    };

    islandView.syncFromState(state);
    await flushPromises();
    expect(islandView.isRing1Mounted()).toBe(false);
    expect(islandView.getPlotPadIds()).toHaveLength(7);

    // Dig two holes -> instanced dug_hole mesh count jumps to 2 & dirt puffs erupt
    state = dispatch(state, { type: 'DIG_HOLE', tileId: 'plot_pad_1' }, 2_000).state;
    state = dispatch(state, { type: 'DIG_HOLE', tileId: 'plot_pad_2' }, 3_000).state;
    islandView.syncFromState(state);
    islandView.triggerDigEffect('plot_pad_1');
    await flushPromises();

    expect(islandView.getMountedDugHoleIds().sort()).toEqual(['plot_pad_1', 'plot_pad_2']);
    expect(islandView.getDugHoleInstancedMesh().count).toBe(2);
    expect(islandView.getDugHoleInstancedMesh().visible).toBe(true);
    expect(islandView.getActiveDirtPuffCount()).toBeGreaterThan(0);

    // Advance dirt puff particles cleanly until settled
    for (let i = 0; i < 20; i += 1) {
      islandView.update(0.05);
    }
    expect(islandView.getActiveDirtPuffCount()).toBe(0);

    // Refill plot_pad_2 -> instanced hole count drops to 1
    state = dispatch(state, { type: 'REFILL_HOLE', tileId: 'plot_pad_2' }, 4_000).state;
    islandView.syncFromState(state);
    expect(islandView.getDugHoleInstancedMesh().count).toBe(1);

    // Unlock Ring 1 via "Give It Space" (14 BB) -> loads island_ring1.glb + mounts quiet_space_corner.glb
    state = dispatch(state, { type: 'GIVE_IT_SPACE' }, 5_000).state;
    islandView.syncFromState(state);
    await flushPromises();
    await flushPromises();

    expect(islandView.isRing1Mounted()).toBe(true);
    expect(islandView.getPlotPadIds()).toHaveLength(19); // 7 Ring 0 + 12 Ring 1 pads
    expect(islandView.getMountedBuildingTypes().plot_pad_7).toBe('quiet_space_corner');
    expect(islandView.getRing1SnapProgress()).toBeLessThan(1);

    // Complete Ring 1 snap-in animation
    for (let i = 0; i < 25; i += 1) {
      islandView.update(0.05);
    }
    expect(islandView.getRing1SnapProgress()).toBe(1);
    expect(islandView.getRing1Group().position.y).toBeCloseTo(0, 4);

    // Quiet Space Corner exposes RestSocket position for BeanView hammock pose
    const restPos = islandView.getQuietSpaceRestPosition();
    expect(restPos).not.toBeNull();
    expect(restPos!.y).toBeGreaterThan(0.3);

    islandView.dispose();
  });
});
