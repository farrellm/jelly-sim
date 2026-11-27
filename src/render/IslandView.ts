import * as THREE from 'three';
import { getCropGrowthStage, isAppleTreeReady } from '../sim/farm';
import type { BuildingType, CropGrowthStage, CropId, GameState, TileState } from '../sim/types';
import { AssetLoader } from './AssetLoader';

export type FloatingPopupAccent = 'coin' | 'buck' | 'xp' | 'burger' | 'crop' | 'anger';

export interface ProjectedFloatingPopup {
  id: number;
  text: string;
  accent: FloatingPopupAccent;
  x: number;
  y: number;
  opacity: number;
  scale: number;
  visible: boolean;
}

export interface IslandViewOptions {
  islandModel: THREE.Object3D;
  assetLoader: AssetLoader;
  initialHouseModel?: THREE.Object3D | null;
  coinTemplate?: THREE.Object3D | null;
}

interface MountedBuilding {
  tileId: string;
  type: BuildingType;
  tier: number;
  root: THREE.Group;
  model: THREE.Object3D;
  baseScale: number;
  popProgress: number;
  doorNode: THREE.Object3D | null;
  doorBaseRotY: number;
  doorAnimRemaining: number;
  burgerSignNode: THREE.Object3D | null;
  burgerSignBaseY: number;
  coinBadge: THREE.Object3D | null;
  hasPendingCoins: boolean;
  cropSocketNode: THREE.Object3D | null;
  ripeGlowRing: THREE.Mesh | null;
  wateredDewRing: THREE.Mesh | null;
  canopyApplesNode: THREE.Object3D | null;
  applesReady: boolean;
  applesPopProgress: number;
  loomShuttleNode: THREE.Object3D | null;
  loomShuttleBaseX: number;
  loomWeaveRemaining: number;
  hammockBedNode: THREE.Object3D | null;
  hammockBaseRotZ: number;
  restSocketNode: THREE.Object3D | null;
}

interface MountedCrop {
  tileId: string;
  cropId: CropId;
  stage: CropGrowthStage;
  watered: boolean;
  root: THREE.Group;
  currentScale: number;
  targetScale: number;
}

interface FloatingPopupItem {
  id: number;
  text: string;
  accent: FloatingPopupAccent;
  worldOrigin: THREE.Vector3;
  elapsed: number;
  duration: number;
}

interface CoinBurstItem {
  mesh: THREE.Object3D;
  velocity: THREE.Vector3;
  elapsed: number;
  duration: number;
}

interface DirtPuffItem {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  rotVelocity: THREE.Vector3;
  baseScale: number;
  elapsed: number;
  duration: number;
}

interface MountedDugHoleState {
  popProgress: number;
  rotationY: number;
}

export const CANONICAL_PLOT_PAD_RE = /^plot_pad_\d+$/;

const PAD_SURFACE_Y = 0.026;
const FLOAT_POPUP_DURATION = 1.35;
const DOOR_FLUSH_DURATION = 0.72;
const COIN_BURST_DURATION = 0.75;
const RING1_SNAP_DURATION = 0.85;
const DIRT_PUFF_DURATION = 0.62;
const MAX_DUG_HOLES = 20;

export const BUILDING_MODEL_PATHS: Partial<Record<BuildingType, string>> = {
  starter_house: 'assets/models/starter_house.glb',
  toilet: 'assets/models/toilet.glb',
  hamburger_stand: 'assets/models/hamburger_stand.glb',
  garden_plot: 'assets/models/garden_plot.glb',
  apple_tree: 'assets/models/apple_tree.glb',
  feather_loom: 'assets/models/feather_loom.glb',
  quiet_space_corner: 'assets/models/quiet_space_corner.glb',
};

const RING1_MODEL_PATH = 'assets/models/island_ring1.glb';
const DUG_HOLE_MODEL_PATH = 'assets/models/dug_hole.glb';

export const CROP_MODEL_PATHS: Record<CropId, string> = {
  parsley: 'assets/models/crop_parsley.glb',
  tomato: 'assets/models/crop_tomato.glb',
  candy_cane: 'assets/models/crop_candycane.glb',
  hundred_beans: 'assets/models/crop_100beans.glb',
};

const CROP_STAGE_SCALES: Record<CropGrowthStage, number> = {
  sprout: 0.42,
  mid: 0.74,
  ripe: 1.06,
};

const LOOM_WEAVE_DURATION = 1.4;

const COIN_MODEL_PATH = 'assets/models/jelly_coin.glb';

/**
 * Walks up a glTF scene graph from a hit mesh (which GLTFLoader may split into
 * multi-material primitive children like `plot_pad_0_1`) to its canonical
 * `plot_pad_<n>` node.
 */
export function findCanonicalPlotPad(object: THREE.Object3D | null): THREE.Object3D | null {
  let current: THREE.Object3D | null = object;
  while (current) {
    if (CANONICAL_PLOT_PAD_RE.test(current.name)) {
      return current;
    }
    current = current.parent;
  }
  return null;
}

/**
 * Resolves either a canonical plot pad mesh or a mounted building mesh back to its `tileId`.
 */
export function resolveTileIdFromHit(object: THREE.Object3D | null): string | null {
  let current: THREE.Object3D | null = object;
  while (current) {
    if (typeof current.userData?.tileId === 'string' && current.userData.tileId.length > 0) {
      return current.userData.tileId;
    }
    if (CANONICAL_PLOT_PAD_RE.test(current.name)) {
      return current.name;
    }
    current = current.parent;
  }
  return null;
}

function tagSubtreeTileId(root: THREE.Object3D, tileId: string): void {
  root.userData.tileId = tileId;
  root.traverse((child) => {
    child.userData.tileId = tileId;
  });
}

function computeBuildingRotationY(tileId: string, localPos: THREE.Vector3): number {
  if (tileId === 'plot_pad_0') {
    return 0;
  }
  // Outer ring pads face nicely toward the cozy island center plaza.
  return Math.atan2(-localPos.x, -localPos.z);
}

function getBuildingTierScale(type: BuildingType, tier: number): number {
  if (type === 'starter_house') {
    return 1 + Math.max(0, tier - 1) * 0.055;
  }
  return 1;
}

/**
 * Manages the 3D island diorama surface: raycastable plot pads, selection and
 * valid-build ghost highlights, mounted `.glb` buildings (Starter House, Toilet,
 * Hamburger Stand), ready-to-collect coin badges, and floating `+JC` popups.
 */
export class IslandView {
  readonly group = new THREE.Group();

  private readonly assetLoader: AssetLoader;
  private readonly islandModel: THREE.Object3D;
  private readonly ring1Group = new THREE.Group();
  private readonly holesGroup = new THREE.Group();
  private readonly buildingsGroup = new THREE.Group();
  private readonly highlightsGroup = new THREE.Group();
  private readonly ghostGroup = new THREE.Group();
  private readonly fxGroup = new THREE.Group();

  private readonly padNodes = new Map<string, THREE.Object3D>();
  private readonly padPositions = new Map<string, THREE.Vector3>();
  private readonly mountedBuildings = new Map<string, MountedBuilding>();
  private readonly mountedCrops = new Map<string, MountedCrop>();
  private readonly mountedDugHoles = new Map<string, MountedDugHoleState>();
  private readonly loadingKeys = new Map<string, string>();
  private readonly loadingCropKeys = new Map<string, string>();
  private readonly placementRings = new Map<string, THREE.Mesh>();

  private readonly selectionRing: THREE.Mesh;
  private readonly placementRingGeometry: THREE.RingGeometry;
  private readonly placementRingMaterial: THREE.MeshBasicMaterial;
  private readonly ripeRingGeometry: THREE.RingGeometry;
  private readonly ripeRingMaterial: THREE.MeshBasicMaterial;
  private readonly wateredRingMaterial: THREE.MeshBasicMaterial;
  private readonly ghostMaterial: THREE.MeshStandardMaterial;
  private readonly fallbackCoinGeometry: THREE.CylinderGeometry;
  private readonly fallbackCoinMaterial: THREE.MeshStandardMaterial;
  private readonly fallbackHoleGeometry: THREE.CylinderGeometry;
  private readonly fallbackHoleMaterial: THREE.MeshStandardMaterial;
  private readonly dirtPuffGeometry: THREE.DodecahedronGeometry;
  private readonly dirtPuffMaterials: THREE.MeshStandardMaterial[];
  private readonly holeDummy = new THREE.Object3D();

  private dugHoleInstancedMesh: THREE.InstancedMesh;
  private dugHoleTemplateLoaded = false;
  private dugHoleMatricesDirty = false;

  private ring1Mounted = false;
  private ring1Loading = false;
  private ring1SnapProgress = 1;
  private pendingRing1Animate = false;
  private hasSyncedOnce = false;
  private quietSpaceOccupied = false;

  private coinTemplate: THREE.Object3D | null;
  private ghostPreviewMesh: THREE.Object3D | null = null;
  private ghostPreviewType: BuildingType | null = null;
  private ghostPreviewToken = 0;

  private tilesSnapshot: Record<string, TileState> = {};
  private unlockedRing = 0;
  private dugHoles: readonly string[] = [];
  private selectedTileId: string | null = null;
  private placementBuildingType: BuildingType | null = null;

  private readonly floatingPopups: FloatingPopupItem[] = [];
  private readonly coinBursts: CoinBurstItem[] = [];
  private readonly dirtPuffs: DirtPuffItem[] = [];
  private popupSeq = 0;
  private elapsedSec = 0;
  private disposed = false;

  private readonly tempWorld = new THREE.Vector3();
  private readonly tempProjected = new THREE.Vector3();

  constructor(options: IslandViewOptions) {
    this.assetLoader = options.assetLoader;
    this.islandModel = options.islandModel;
    this.coinTemplate = options.coinTemplate ?? null;

    this.group.name = 'IslandViewRoot';
    this.ring1Group.name = 'IslandRing1Root';
    this.holesGroup.name = 'IslandDugHoles';
    this.buildingsGroup.name = 'IslandBuildings';
    this.highlightsGroup.name = 'IslandHighlights';
    this.ghostGroup.name = 'IslandGhostPreview';
    this.fxGroup.name = 'IslandEffects';

    this.group.add(this.islandModel);
    this.group.add(this.ring1Group);
    this.group.add(this.holesGroup);
    this.group.add(this.highlightsGroup);
    this.group.add(this.buildingsGroup);
    this.group.add(this.ghostGroup);
    this.group.add(this.fxGroup);

    this.placementRingGeometry = new THREE.RingGeometry(0.72, 0.92, 28);
    this.placementRingGeometry.rotateX(-Math.PI / 2);
    this.placementRingMaterial = new THREE.MeshBasicMaterial({
      color: '#44d685',
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.ripeRingGeometry = new THREE.RingGeometry(0.58, 0.74, 24);
    this.ripeRingGeometry.rotateX(-Math.PI / 2);
    this.ripeRingMaterial = new THREE.MeshBasicMaterial({
      color: '#ffd43b',
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.wateredRingMaterial = new THREE.MeshBasicMaterial({
      color: '#5ec8ff',
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.ghostMaterial = new THREE.MeshStandardMaterial({
      color: '#6ff2a8',
      emissive: '#2bbf72',
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.56,
      roughness: 0.35,
      metalness: 0.0,
      depthWrite: false,
    });

    this.fallbackCoinGeometry = new THREE.CylinderGeometry(0.14, 0.14, 0.05, 14);
    this.fallbackCoinGeometry.rotateX(Math.PI / 2);
    this.fallbackCoinMaterial = new THREE.MeshStandardMaterial({
      color: '#ffca3a',
      emissive: '#e39b00',
      emissiveIntensity: 0.25,
      roughness: 0.22,
      metalness: 0.45,
    });

    this.fallbackHoleGeometry = new THREE.CylinderGeometry(0.44, 0.56, 0.16, 14);
    this.fallbackHoleGeometry.translate(0, 0.08, 0);
    this.fallbackHoleMaterial = new THREE.MeshStandardMaterial({
      color: '#8f5d38',
      roughness: 0.85,
      metalness: 0.0,
    });
    this.dugHoleInstancedMesh = new THREE.InstancedMesh(
      this.fallbackHoleGeometry,
      this.fallbackHoleMaterial,
      MAX_DUG_HOLES,
    );
    this.dugHoleInstancedMesh.name = 'DugHoleInstances';
    this.dugHoleInstancedMesh.castShadow = true;
    this.dugHoleInstancedMesh.receiveShadow = true;
    this.dugHoleInstancedMesh.frustumCulled = false;
    this.dugHoleInstancedMesh.count = 0;
    this.dugHoleInstancedMesh.visible = false;
    this.holesGroup.add(this.dugHoleInstancedMesh);

    this.dirtPuffGeometry = new THREE.DodecahedronGeometry(0.085, 0);
    this.dirtPuffMaterials = [
      new THREE.MeshStandardMaterial({ color: '#9d6b45', roughness: 0.88, metalness: 0.0 }),
      new THREE.MeshStandardMaterial({ color: '#c6976c', roughness: 0.9, metalness: 0.0 }),
      new THREE.MeshStandardMaterial({ color: '#7a4d2c', roughness: 0.86, metalness: 0.0 }),
    ];

    this.selectionRing = this.createSelectionRing();
    this.highlightsGroup.add(this.selectionRing);

    this.registerPlotPadsFromRoot(this.islandModel);

    if (options.initialHouseModel) {
      this.mountBuildingMesh('plot_pad_0', 'starter_house', 1, options.initialHouseModel, false);
    }

    if (!this.coinTemplate) {
      void this.preloadCoinTemplate();
    }
    void this.preloadDugHoleTemplate();
  }

  getPlotPadIds(): string[] {
    return Array.from(this.padNodes.keys());
  }

  getPadPosition(tileId: string): THREE.Vector3 | null {
    const pos = this.padPositions.get(tileId);
    return pos ? pos.clone() : null;
  }

  getMountedBuildingTypes(): Record<string, BuildingType> {
    const out: Record<string, BuildingType> = {};
    for (const [tileId, entry] of this.mountedBuildings.entries()) {
      out[tileId] = entry.type;
    }
    return out;
  }

  getMountedCropStages(): Record<
    string,
    { cropId: CropId; stage: CropGrowthStage; watered: boolean }
  > {
    const out: Record<string, { cropId: CropId; stage: CropGrowthStage; watered: boolean }> = {};
    for (const [tileId, crop] of this.mountedCrops.entries()) {
      out[tileId] = { cropId: crop.cropId, stage: crop.stage, watered: crop.watered };
    }
    return out;
  }

  getSelectedTileId(): string | null {
    return this.selectedTileId;
  }

  getPlacementBuildingType(): BuildingType | null {
    return this.placementBuildingType;
  }

  getVisiblePlacementPadIds(): string[] {
    const visible: string[] = [];
    for (const [tileId, ring] of this.placementRings.entries()) {
      if (ring.visible) {
        visible.push(tileId);
      }
    }
    return visible;
  }

  getActivePopupCount(): number {
    return this.floatingPopups.length;
  }

  isRing1Mounted(): boolean {
    return this.ring1Mounted;
  }

  getRing1SnapProgress(): number {
    return this.ring1SnapProgress;
  }

  getRing1Group(): THREE.Group {
    return this.ring1Group;
  }

  getMountedDugHoleIds(): string[] {
    return Array.from(this.mountedDugHoles.keys());
  }

  getDugHoleInstancedMesh(): THREE.InstancedMesh {
    return this.dugHoleInstancedMesh;
  }

  getActiveDirtPuffCount(): number {
    return this.dirtPuffs.length;
  }

  setQuietSpaceOccupied(occupied: boolean): void {
    this.quietSpaceOccupied = occupied;
  }

  /**
   * Returns the Quiet Space Corner hammock `RestSocket` position in IslandView's local
   * coordinate space (same space as BeanView inside `islandAnchor`), or null if not built.
   */
  getQuietSpaceRestPosition(): THREE.Vector3 | null {
    const quietSpace = Array.from(this.mountedBuildings.values()).find(
      (b) => b.type === 'quiet_space_corner',
    );
    if (!quietSpace) return null;

    this.group.updateWorldMatrix(true, true);
    const worldPos = new THREE.Vector3();
    if (quietSpace.restSocketNode) {
      quietSpace.restSocketNode.getWorldPosition(worldPos);
    } else {
      quietSpace.root.getWorldPosition(worldPos);
      worldPos.y += 0.42;
    }
    return this.group.worldToLocal(worldPos);
  }

  /**
   * Plays the dramatic Ring 1 snap-onto-island animation when "Give It Space" is unlocked!
   */
  triggerRingUnlockAnimation(ring: number): void {
    if (this.disposed || ring < 1) return;
    this.pendingRing1Animate = true;
    if (this.ring1Mounted) {
      this.ring1SnapProgress = 0;
      this.ring1Group.position.y = -1.65;
      this.ring1Group.scale.setScalar(0.84);
      this.pendingRing1Animate = false;
    }
  }

  /**
   * Spawns a tactile burst of earthy dirt clods & dust puffs when digging a hole on `tileId`.
   */
  triggerDigEffect(tileId: string): void {
    if (this.disposed) return;
    const pos = this.padPositions.get(tileId) ?? new THREE.Vector3(0, 0, 0);
    const count = 12;
    for (let i = 0; i < count; i += 1) {
      const mat = this.dirtPuffMaterials[i % this.dirtPuffMaterials.length];
      if (!mat) continue;
      const mesh = new THREE.Mesh(this.dirtPuffGeometry, mat);
      const angle = (Math.PI * 2 * i) / count + this.elapsedSec * 0.6;
      const spread = 0.08 + (i % 3) * 0.06;
      mesh.position.set(
        pos.x + Math.cos(angle) * spread,
        pos.y + PAD_SURFACE_Y + 0.08,
        pos.z + Math.sin(angle) * spread,
      );
      const baseScale = 0.72 + (i % 4) * 0.24;
      mesh.scale.setScalar(baseScale);
      this.fxGroup.add(mesh);

      const radialSpeed = 0.85 + (i % 4) * 0.36;
      this.dirtPuffs.push({
        mesh,
        velocity: new THREE.Vector3(
          Math.cos(angle) * radialSpeed,
          1.95 + (i % 3) * 0.62,
          Math.sin(angle) * radialSpeed,
        ),
        rotVelocity: new THREE.Vector3(6 + (i % 3) * 3, 5 + (i % 4) * 2, 4 + (i % 2) * 4),
        baseScale,
        elapsed: 0,
        duration: DIRT_PUFF_DURATION + (i % 3) * 0.06,
      });
    }
  }

  getRaycastTargets(): THREE.Object3D[] {
    const targets: THREE.Object3D[] = Array.from(this.padNodes.values());
    for (const mounted of this.mountedBuildings.values()) {
      targets.push(mounted.root);
    }
    return targets;
  }

  setSelectedTile(tileId: string | null): void {
    this.selectedTileId = tileId;
    if (!tileId) {
      this.selectionRing.visible = false;
      this.updateGhostPreviewTransform();
      return;
    }

    const pos = this.padPositions.get(tileId);
    if (!pos) {
      this.selectionRing.visible = false;
      this.updateGhostPreviewTransform();
      return;
    }

    this.selectionRing.position.set(pos.x, pos.y + 0.055, pos.z);
    this.selectionRing.visible = true;
    this.updateGhostPreviewTransform();
  }

  /**
   * Toggles build placement mode, highlighting all empty unlocked plot pads and
   * loading a translucent ghost `.glb` preview of the chosen building.
   */
  setPlacementMode(buildingType: BuildingType | null): void {
    if (this.disposed) return;
    this.placementBuildingType = buildingType;
    this.refreshPlacementHighlights();

    if (!buildingType) {
      this.clearGhostPreview();
      return;
    }

    if (this.ghostPreviewType === buildingType && this.ghostPreviewMesh) {
      this.updateGhostPreviewTransform();
      return;
    }

    this.ghostPreviewType = buildingType;
    const token = ++this.ghostPreviewToken;
    const modelPath = BUILDING_MODEL_PATHS[buildingType];
    if (!modelPath) {
      this.clearGhostPreview();
      return;
    }

    void this.assetLoader
      .loadModel(modelPath, { castShadow: false, receiveShadow: false })
      .then((model) => {
        if (this.disposed || token !== this.ghostPreviewToken || this.placementBuildingType !== buildingType) {
          return;
        }
        this.clearGhostPreview();
        this.ghostPreviewType = buildingType;
        model.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.material = this.ghostMaterial;
            obj.castShadow = false;
            obj.receiveShadow = false;
          }
        });
        this.ghostPreviewMesh = model;
        this.ghostGroup.add(model);
        this.updateGhostPreviewTransform();
      })
      .catch(() => {
        // Ignore preview load errors cleanly; mint placement rings still guide the user.
      });
  }

  /**
   * Declaratively synchronizes mounted 3D buildings, tiers, and ready-coin indicators
   * with the pure-TS GameState island snapshot.
   */
  syncFromState(state: Pick<GameState, 'island'>): void {
    if (this.disposed) return;

    const prevUnlockedRing = this.unlockedRing;
    const wasSyncedBefore = this.hasSyncedOnce;
    this.hasSyncedOnce = true;

    this.tilesSnapshot = state.island.tiles;
    this.unlockedRing = state.island.unlockedRing;
    this.dugHoles = state.island.dugHoles;

    if (this.unlockedRing >= 1 && !this.ring1Mounted && !this.ring1Loading) {
      const animateSnap =
        this.pendingRing1Animate || (wasSyncedBefore && prevUnlockedRing < 1);
      this.pendingRing1Animate = false;
      void this.loadRing1(animateSnap);
    }

    this.syncBuildingsFromSnapshot();
    this.syncDugHoles();
    this.refreshPlacementHighlights();
    this.updateGhostPreviewTransform();
  }

  private syncBuildingsFromSnapshot(): void {
    const activeTileIds = new Set<string>();

    for (const [tileId, tile] of Object.entries(this.tilesSnapshot)) {
      if (!tile.building) continue;
      if (!this.padPositions.has(tileId)) continue;
      activeTileIds.add(tileId);

      const existing = this.mountedBuildings.get(tileId);
      const hasPending = tile.building === 'hamburger_stand' && Math.floor(tile.pendingCoins ?? 0) >= 1;

      if (existing && existing.type === tile.building) {
        if (existing.tier !== tile.buildingTier) {
          existing.tier = tile.buildingTier;
          existing.baseScale = getBuildingTierScale(tile.building, tile.buildingTier);
          existing.popProgress = 0;
        }
        existing.hasPendingCoins = hasPending;
        if (existing.coinBadge) {
          existing.coinBadge.visible = hasPending;
        }
        if (existing.type === 'apple_tree') {
          const nextReady = isAppleTreeReady(tile);
          if (nextReady && !existing.applesReady) {
            existing.applesPopProgress = 0;
          }
          existing.applesReady = nextReady;
          if (existing.canopyApplesNode) {
            existing.canopyApplesNode.visible = nextReady;
          }
        }
        if (existing.type === 'garden_plot') {
          this.syncCropForTile(tileId, tile);
        }
        continue;
      }

      if (existing) {
        this.unmountBuilding(tileId);
      }

      const modelPath = BUILDING_MODEL_PATHS[tile.building];
      if (!modelPath) continue;

      const loadKey = `${tile.building}:${tile.buildingTier}`;
      if (this.loadingKeys.get(tileId) === loadKey) {
        continue;
      }
      this.loadingKeys.set(tileId, loadKey);

      const requestedType = tile.building;
      const requestedTier = tile.buildingTier;
      void this.assetLoader
        .loadModel(modelPath, { castShadow: true, receiveShadow: true })
        .then((model) => {
          if (this.disposed) return;
          if (this.loadingKeys.get(tileId) !== loadKey) return;
          this.loadingKeys.delete(tileId);

          const latestTile = this.tilesSnapshot[tileId];
          if (!latestTile || latestTile.building !== requestedType) {
            return;
          }
          const latestHasPending =
            requestedType === 'hamburger_stand' && Math.floor(latestTile.pendingCoins ?? 0) >= 1;
          const latestApplesReady =
            requestedType === 'apple_tree' ? isAppleTreeReady(latestTile) : false;
          this.mountBuildingMesh(
            tileId,
            requestedType,
            requestedTier,
            model,
            true,
            latestHasPending,
            latestApplesReady,
          );
          if (requestedType === 'garden_plot') {
            this.syncCropForTile(tileId, latestTile);
          }
        })
        .catch(() => {
          if (this.loadingKeys.get(tileId) === loadKey) {
            this.loadingKeys.delete(tileId);
          }
        });
    }

    for (const tileId of Array.from(this.mountedBuildings.keys())) {
      if (!activeTileIds.has(tileId)) {
        this.unmountBuilding(tileId);
      }
    }

    for (const tileId of Array.from(this.mountedCrops.keys())) {
      const tile = this.tilesSnapshot[tileId];
      if (!tile || tile.building !== 'garden_plot' || !tile.crop) {
        this.unmountCrop(tileId);
      }
    }
  }

  /**
   * Animates the Toilet door swinging playfully when used.
   */
  triggerToiletFlush(tileId?: string): void {
    if (this.disposed) return;
    const target = tileId
      ? this.mountedBuildings.get(tileId)
      : Array.from(this.mountedBuildings.values()).find((b) => b.type === 'toilet');

    if (target) {
      target.doorAnimRemaining = DOOR_FLUSH_DURATION;
      target.popProgress = Math.min(target.popProgress, 0.35);
    }
  }

  /**
   * Vibrates the Starter House FrontDoor subtly when Dr. Bubblegum knocks!
   */
  triggerFrontDoorKnock(): void {
    if (this.disposed) return;
    const house = Array.from(this.mountedBuildings.values()).find(
      (b) => b.type === 'starter_house',
    );
    if (house) {
      house.doorAnimRemaining = DOOR_FLUSH_DURATION;
    }
  }

  /**
   * Plays an energetic shuttle-weaving animation on any built Feather Loom!
   */
  triggerLoomWeave(): void {
    if (this.disposed) return;
    for (const mounted of this.mountedBuildings.values()) {
      if (mounted.type === 'feather_loom') {
        mounted.loomWeaveRemaining = LOOM_WEAVE_DURATION;
        mounted.popProgress = Math.min(mounted.popProgress, 0.5);
      }
    }
  }

  /**
   * Spawns a projected floating text popup (`+15 JC`, `+5 JC`, etc.) above a tile,
   * accompanied by spinning 3D coin particles when accent is `'coin'`.
   */
  spawnFloatingPopup(
    tileId: string,
    text: string,
    accent: FloatingPopupAccent = 'coin',
  ): void {
    if (this.disposed) return;
    const pos = this.padPositions.get(tileId) ?? new THREE.Vector3(0, 0, 0);
    const anchor = new THREE.Vector3(pos.x, pos.y + 1.38, pos.z);

    this.popupSeq += 1;
    this.floatingPopups.push({
      id: this.popupSeq,
      text,
      accent,
      worldOrigin: anchor,
      elapsed: 0,
      duration: FLOAT_POPUP_DURATION,
    });

    if (accent === 'coin') {
      this.spawnCoinBurst(new THREE.Vector3(pos.x, pos.y + 0.95, pos.z), 4);
    }
  }

  /**
   * Advances building pop-ins, Hamburger Stand rooftop signs, coin indicators,
   * placement ring pulses, and floating popups.
   */
  update(dtSeconds: number): void {
    if (this.disposed) return;
    const dt = Math.max(0, Math.min(dtSeconds, 0.05));
    this.elapsedSec += dt;

    // Smooth snap-onto-island animation when Ring 1 unlocks via "Give It Space"
    if (this.ring1Mounted && this.ring1SnapProgress < 1) {
      this.ring1SnapProgress = Math.min(1, this.ring1SnapProgress + dt / RING1_SNAP_DURATION);
      const t = this.ring1SnapProgress;
      const easeOutBack = 1 + 1.45 * Math.pow(t - 1, 3) + 0.45 * Math.pow(t - 1, 2);
      const clampedEase = t >= 1 ? 1 : easeOutBack;
      this.ring1Group.position.y = THREE.MathUtils.lerp(-1.65, 0, Math.min(1.06, clampedEase));
      this.ring1Group.scale.setScalar(THREE.MathUtils.lerp(0.84, 1, Math.min(1.03, clampedEase)));
      if (t >= 1) {
        this.ring1Group.position.y = 0;
        this.ring1Group.scale.setScalar(1);
      }
    }

    // Pop-in animation for freshly dug persistent 3D holes (single InstancedMesh draw call)
    let anyHoleAnimating = false;
    for (const hole of this.mountedDugHoles.values()) {
      if (hole.popProgress < 1) {
        hole.popProgress = Math.min(1, hole.popProgress + dt * 4.5);
        anyHoleAnimating = true;
      }
    }
    if (anyHoleAnimating || this.dugHoleMatricesDirty) {
      this.updateDugHoleInstances();
    }

    if (this.selectionRing.visible) {
      const pulse = 1 + 0.06 * Math.sin(this.elapsedSec * 4.5);
      this.selectionRing.scale.set(pulse, 1, pulse);
    }

    if (this.placementBuildingType) {
      const ringPulse = 1 + 0.075 * Math.sin(this.elapsedSec * 5.2);
      this.placementRingMaterial.opacity = 0.58 + 0.25 * Math.sin(this.elapsedSec * 5.2);
      for (const ring of this.placementRings.values()) {
        if (ring.visible) {
          ring.scale.set(ringPulse, 1, ringPulse);
        }
      }
      if (this.ghostPreviewMesh && this.ghostPreviewMesh.visible) {
        this.ghostPreviewMesh.position.y =
          PAD_SURFACE_Y + 0.05 + 0.045 * Math.sin(this.elapsedSec * 3.8);
      }
    }

    for (const mounted of this.mountedBuildings.values()) {
      // Elastic pop-in scale when placed or upgraded
      if (mounted.popProgress < 1) {
        mounted.popProgress = Math.min(1, mounted.popProgress + dt * 2.8);
        const t = mounted.popProgress;
        const overshoot = 1 + Math.sin(t * Math.PI) * 0.16;
        const scale = mounted.baseScale * THREE.MathUtils.lerp(0.15, 1, t) * overshoot;
        mounted.root.scale.setScalar(scale);
      } else {
        mounted.root.scale.setScalar(mounted.baseScale);
      }

      // Toilet door playful wiggle on flush / Starter House FrontDoor rattle on Dr. Bubblegum knock
      if (mounted.doorNode) {
        if (mounted.doorAnimRemaining > 0) {
          mounted.doorAnimRemaining = Math.max(0, mounted.doorAnimRemaining - dt);
          const p = 1 - mounted.doorAnimRemaining / DOOR_FLUSH_DURATION;
          const amp = mounted.type === 'starter_house' ? 0.16 : 0.45;
          const freq = mounted.type === 'starter_house' ? Math.PI * 4 : Math.PI * 2;
          mounted.doorNode.rotation.y = mounted.doorBaseRotY + Math.sin(p * freq) * amp;
        } else {
          mounted.doorNode.rotation.y = mounted.doorBaseRotY;
        }
      }

      // Hamburger Stand rooftop burger sign bob & floating ready coin indicator
      if (mounted.burgerSignNode) {
        const bobSpeed = mounted.hasPendingCoins ? 4.2 : 1.9;
        const bobAmp = mounted.hasPendingCoins ? 0.06 : 0.025;
        mounted.burgerSignNode.position.y =
          mounted.burgerSignBaseY + Math.sin(this.elapsedSec * bobSpeed) * bobAmp;
        mounted.burgerSignNode.rotation.y = Math.sin(this.elapsedSec * 1.4) * 0.14;
      }

      if (mounted.coinBadge && mounted.coinBadge.visible) {
        mounted.coinBadge.position.y = 1.72 + Math.sin(this.elapsedSec * 4.4) * 0.09;
        mounted.coinBadge.rotation.y = this.elapsedSec * 2.6;
      }

      // Apple Tree canopy apples pop-in & gentle ripe sway
      if (mounted.canopyApplesNode && mounted.applesReady) {
        if (mounted.applesPopProgress < 1) {
          mounted.applesPopProgress = Math.min(1, mounted.applesPopProgress + dt * 3.0);
        }
        const appleScale = THREE.MathUtils.lerp(0.15, 1, mounted.applesPopProgress);
        const ripePulse = 1 + 0.045 * Math.sin(this.elapsedSec * 3.2);
        mounted.canopyApplesNode.scale.setScalar(appleScale * ripePulse);
      }

      // Feather Loom shuttle gentle idle glide + rapid weaving when knitting a blanket
      if (mounted.loomShuttleNode) {
        if (mounted.loomWeaveRemaining > 0) {
          mounted.loomWeaveRemaining = Math.max(0, mounted.loomWeaveRemaining - dt);
          mounted.loomShuttleNode.position.x =
            mounted.loomShuttleBaseX + Math.sin(this.elapsedSec * 18.0) * 0.19;
        } else {
          mounted.loomShuttleNode.position.x =
            mounted.loomShuttleBaseX + Math.sin(this.elapsedSec * 2.0) * 0.06;
        }
      }

      // Quiet Space Corner gentle hammock sway
      if (mounted.hammockBedNode) {
        const swayAmp = this.quietSpaceOccupied ? 0.08 : 0.032;
        mounted.hammockBedNode.rotation.z =
          mounted.hammockBaseRotZ + Math.sin(this.elapsedSec * 1.45) * swayAmp;
      }

      // Garden Plot ripe glow / watered dew ring pulse
      if (mounted.ripeGlowRing && mounted.ripeGlowRing.visible) {
        const pulse = 1 + 0.08 * Math.sin(this.elapsedSec * 5.0);
        mounted.ripeGlowRing.scale.set(pulse, 1, pulse);
      }
      if (mounted.wateredDewRing && mounted.wateredDewRing.visible) {
        const dewPulse = 1 + 0.04 * Math.sin(this.elapsedSec * 3.2);
        mounted.wateredDewRing.scale.set(dewPulse, 1, dewPulse);
      }
    }

    // Smooth crop stage scale-growth & ripe celebration bounce
    for (const crop of this.mountedCrops.values()) {
      const diff = crop.targetScale - crop.currentScale;
      if (Math.abs(diff) > 0.004) {
        crop.currentScale += diff * Math.min(1, dt * 6.5);
      } else {
        crop.currentScale = crop.targetScale;
      }

      if (crop.stage === 'ripe') {
        const ripeBounce = 1 + 0.06 * Math.sin(this.elapsedSec * 4.8);
        crop.root.scale.set(
          crop.currentScale * (1 / Math.sqrt(ripeBounce)),
          crop.currentScale * ripeBounce,
          crop.currentScale * (1 / Math.sqrt(ripeBounce)),
        );
        crop.root.rotation.y = Math.sin(this.elapsedSec * 1.9) * 0.14;
      } else {
        crop.root.scale.setScalar(crop.currentScale);
        crop.root.rotation.y = Math.sin(this.elapsedSec * 1.1) * 0.04;
      }
    }

    for (let i = this.floatingPopups.length - 1; i >= 0; i -= 1) {
      const popup = this.floatingPopups[i];
      if (!popup) continue;
      popup.elapsed += dt;
      if (popup.elapsed >= popup.duration) {
        this.floatingPopups.splice(i, 1);
      }
    }

    for (let i = this.coinBursts.length - 1; i >= 0; i -= 1) {
      const burst = this.coinBursts[i];
      if (!burst) continue;
      burst.elapsed += dt;
      const t = Math.min(1, burst.elapsed / burst.duration);
      burst.velocity.y -= 5.2 * dt;
      burst.mesh.position.addScaledVector(burst.velocity, dt);
      burst.mesh.rotation.y += dt * 9.0;
      burst.mesh.scale.setScalar(Math.max(0.01, (1 - t * 0.7) * 0.9));
      if (t >= 1) {
        this.fxGroup.remove(burst.mesh);
        this.coinBursts.splice(i, 1);
      }
    }

    for (let i = this.dirtPuffs.length - 1; i >= 0; i -= 1) {
      const puff = this.dirtPuffs[i];
      if (!puff) continue;
      puff.elapsed += dt;
      const t = Math.min(1, puff.elapsed / puff.duration);
      puff.velocity.y -= 8.8 * dt;
      puff.mesh.position.addScaledVector(puff.velocity, dt);
      if (puff.mesh.position.y < PAD_SURFACE_Y + 0.02) {
        puff.mesh.position.y = PAD_SURFACE_Y + 0.02;
        puff.velocity.y *= -0.25;
        puff.velocity.x *= 0.75;
        puff.velocity.z *= 0.75;
      }
      puff.mesh.rotation.x += puff.rotVelocity.x * dt;
      puff.mesh.rotation.y += puff.rotVelocity.y * dt;
      puff.mesh.rotation.z += puff.rotVelocity.z * dt;
      const fadeScale = t < 0.25 ? 0.65 + (t / 0.25) * 0.45 : Math.max(0.01, 1.1 - ((t - 0.25) / 0.75) * 1.09);
      puff.mesh.scale.setScalar(puff.baseScale * fadeScale);
      if (t >= 1) {
        this.fxGroup.remove(puff.mesh);
        this.dirtPuffs.splice(i, 1);
      }
    }
  }

  /**
   * Projects active 3D floating `+JC` popups into 2D viewport CSS coordinates.
   */
  projectFloatingPopups(
    camera: THREE.Camera,
    viewportWidth: number,
    viewportHeight: number,
  ): ProjectedFloatingPopup[] {
    if (this.floatingPopups.length === 0 || viewportWidth <= 0 || viewportHeight <= 0) {
      return [];
    }

    this.group.updateWorldMatrix(true, false);
    const projected: ProjectedFloatingPopup[] = [];

    for (const popup of this.floatingPopups) {
      const t = Math.min(1, popup.elapsed / popup.duration);
      const riseY = t * 0.95;

      this.tempWorld
        .copy(popup.worldOrigin)
        .add(new THREE.Vector3(0, riseY, 0))
        .applyMatrix4(this.group.matrixWorld);
      this.tempProjected.copy(this.tempWorld).project(camera);

      const inFront = this.tempProjected.z >= -1 && this.tempProjected.z <= 1;
      const rawX = (this.tempProjected.x * 0.5 + 0.5) * viewportWidth;
      const rawY = (-this.tempProjected.y * 0.5 + 0.5) * viewportHeight;

      const opacity = t < 0.2 ? t / 0.2 : t > 0.65 ? Math.max(0, 1 - (t - 0.65) / 0.35) : 1;
      const scale = t < 0.18 ? 0.78 + (t / 0.18) * 0.3 : 1.08 - t * 0.12;

      projected.push({
        id: popup.id,
        text: popup.text,
        accent: popup.accent,
        x: THREE.MathUtils.clamp(rawX, 54, Math.max(54, viewportWidth - 54)),
        y: THREE.MathUtils.clamp(rawY, 84, Math.max(84, viewportHeight - 120)),
        opacity,
        scale,
        visible: inFront,
      });
    }

    return projected;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.clearGhostPreview();

    for (const burst of this.coinBursts) {
      this.fxGroup.remove(burst.mesh);
    }
    this.coinBursts.length = 0;
    for (const puff of this.dirtPuffs) {
      this.fxGroup.remove(puff.mesh);
    }
    this.dirtPuffs.length = 0;
    this.floatingPopups.length = 0;
    this.mountedDugHoles.clear();

    for (const tileId of Array.from(this.mountedCrops.keys())) {
      this.unmountCrop(tileId);
    }

    for (const tileId of Array.from(this.mountedBuildings.keys())) {
      this.unmountBuilding(tileId);
    }

    this.placementRingGeometry.dispose();
    this.placementRingMaterial.dispose();
    this.ripeRingGeometry.dispose();
    this.ripeRingMaterial.dispose();
    this.wateredRingMaterial.dispose();
    this.ghostMaterial.dispose();
    this.fallbackCoinGeometry.dispose();
    this.fallbackCoinMaterial.dispose();
    this.fallbackHoleGeometry.dispose();
    this.fallbackHoleMaterial.dispose();
    this.dirtPuffGeometry.dispose();
    for (const mat of this.dirtPuffMaterials) {
      mat.dispose();
    }
    this.dirtPuffMaterials.length = 0;

    this.selectionRing.geometry.dispose();
    if (Array.isArray(this.selectionRing.material)) {
      for (const m of this.selectionRing.material) m.dispose();
    } else {
      this.selectionRing.material.dispose();
    }

    this.group.removeFromParent();
  }

  private createSelectionRing(): THREE.Mesh {
    const ringGeo = new THREE.RingGeometry(0.76, 0.94, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#ff6b9d',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.name = 'PlotSelectionRing';
    ring.visible = false;
    ring.position.y = 0.055;
    return ring;
  }

  private registerPlotPadsFromRoot(rootObject: THREE.Object3D): void {
    this.group.updateMatrixWorld(true);
    rootObject.updateMatrixWorld(true);
    rootObject.traverse((child) => {
      if (!CANONICAL_PLOT_PAD_RE.test(child.name)) return;
      if (this.padNodes.has(child.name)) return;

      const worldPos = new THREE.Vector3();
      child.getWorldPosition(worldPos);
      const localPos = this.group.worldToLocal(worldPos.clone());
      localPos.y = 0;

      this.padNodes.set(child.name, child);
      this.padPositions.set(child.name, localPos);
      tagSubtreeTileId(child, child.name);

      const placementRing = new THREE.Mesh(
        this.placementRingGeometry,
        this.placementRingMaterial,
      );
      placementRing.name = `PlacementRing_${child.name}`;
      placementRing.position.set(localPos.x, 0.05, localPos.z);
      placementRing.visible = false;
      this.highlightsGroup.add(placementRing);
      this.placementRings.set(child.name, placementRing);
    });
  }

  private async loadRing1(animateSnap: boolean): Promise<void> {
    if (this.disposed || this.ring1Mounted || this.ring1Loading) return;
    this.ring1Loading = true;
    try {
      const model = await this.assetLoader.loadModel(RING1_MODEL_PATH, {
        castShadow: true,
        receiveShadow: true,
      });
      if (this.disposed) return;

      this.ring1Mounted = true;
      this.ring1Loading = false;

      // Measure pads at final resting position (y = 0, scale = 1) before starting snap-in animation
      this.ring1Group.position.set(0, 0, 0);
      this.ring1Group.scale.setScalar(1);
      this.ring1Group.add(model);
      this.registerPlotPadsFromRoot(model);

      if (animateSnap) {
        this.ring1SnapProgress = 0;
        this.ring1Group.position.y = -1.65;
        this.ring1Group.scale.setScalar(0.84);
      } else {
        this.ring1SnapProgress = 1;
      }

      // Mount any Ring 1 buildings (such as Quiet Space Corner on plot_pad_7) & holes now that pads exist!
      this.syncBuildingsFromSnapshot();
      this.syncDugHoles();
      this.refreshPlacementHighlights();
      this.updateGhostPreviewTransform();
    } catch {
      this.ring1Loading = false;
    }
  }

  private syncDugHoles(): void {
    const activeSet = new Set<string>();
    let changed = false;

    for (const tileId of this.dugHoles) {
      if (!this.padPositions.has(tileId)) continue;
      activeSet.add(tileId);
      if (!this.mountedDugHoles.has(tileId)) {
        const seedHash = tileId.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7);
        this.mountedDugHoles.set(tileId, {
          popProgress: 0,
          rotationY: ((seedHash % 360) * Math.PI) / 180,
        });
        changed = true;
      }
    }

    for (const tileId of Array.from(this.mountedDugHoles.keys())) {
      if (!activeSet.has(tileId)) {
        this.mountedDugHoles.delete(tileId);
        changed = true;
      }
    }

    if (changed || this.dugHoleMatricesDirty) {
      this.updateDugHoleInstances();
    }
  }

  private updateDugHoleInstances(): void {
    this.dugHoleMatricesDirty = false;
    let index = 0;

    for (const [tileId, state] of this.mountedDugHoles.entries()) {
      if (index >= MAX_DUG_HOLES) break;
      const pos = this.padPositions.get(tileId);
      if (!pos) continue;

      const t = state.popProgress;
      const scale =
        t < 1
          ? THREE.MathUtils.lerp(0.15, 1, t) * (1 + Math.sin(t * Math.PI) * 0.18)
          : 1;

      this.holeDummy.position.set(pos.x, PAD_SURFACE_Y, pos.z);
      this.holeDummy.rotation.set(0, state.rotationY, 0);
      this.holeDummy.scale.set(scale, scale, scale);
      this.holeDummy.updateMatrix();
      this.dugHoleInstancedMesh.setMatrixAt(index, this.holeDummy.matrix);
      index += 1;
    }

    this.dugHoleInstancedMesh.count = index;
    this.dugHoleInstancedMesh.visible = index > 0;
    this.dugHoleInstancedMesh.instanceMatrix.needsUpdate = true;
  }

  private async preloadDugHoleTemplate(): Promise<void> {
    if (this.dugHoleTemplateLoaded) return;
    try {
      const holeModel = await this.assetLoader.loadModel(DUG_HOLE_MODEL_PATH, {
        castShadow: true,
        receiveShadow: true,
      });
      if (this.disposed) return;

      let sourceMesh: THREE.Mesh | null = null;
      holeModel.traverse((obj) => {
        if (!sourceMesh && obj instanceof THREE.Mesh && obj.geometry) {
          sourceMesh = obj;
        }
      });
      if (!sourceMesh) return;

      const meshObj = sourceMesh as THREE.Mesh;
      const upgraded = new THREE.InstancedMesh(
        meshObj.geometry,
        meshObj.material,
        MAX_DUG_HOLES,
      );
      upgraded.name = 'DugHoleInstances';
      upgraded.castShadow = true;
      upgraded.receiveShadow = true;
      upgraded.frustumCulled = false;

      this.holesGroup.remove(this.dugHoleInstancedMesh);
      this.dugHoleInstancedMesh = upgraded;
      this.holesGroup.add(upgraded);
      this.dugHoleTemplateLoaded = true;
      this.dugHoleMatricesDirty = true;
      this.updateDugHoleInstances();
    } catch {
      // Fallback soil mound instanced mesh stays active cleanly.
    }
  }

  private isTileValidForPlacement(tileId: string): boolean {
    const tile = this.tilesSnapshot[tileId];
    if (!tile) return false;
    return (
      tile.ring <= this.unlockedRing &&
      tile.building === null &&
      !this.dugHoles.includes(tileId)
    );
  }

  private refreshPlacementHighlights(): void {
    const active = this.placementBuildingType !== null;
    for (const [tileId, ring] of this.placementRings.entries()) {
      ring.visible = active && this.isTileValidForPlacement(tileId);
    }
  }

  private updateGhostPreviewTransform(): void {
    if (!this.ghostPreviewMesh || !this.placementBuildingType) {
      return;
    }

    const candidateTileId =
      this.selectedTileId && this.isTileValidForPlacement(this.selectedTileId)
        ? this.selectedTileId
        : Array.from(this.padNodes.keys()).find((id) => this.isTileValidForPlacement(id)) ?? null;

    if (!candidateTileId) {
      this.ghostPreviewMesh.visible = false;
      return;
    }

    const pos = this.padPositions.get(candidateTileId);
    if (!pos) {
      this.ghostPreviewMesh.visible = false;
      return;
    }

    this.ghostPreviewMesh.visible = true;
    this.ghostPreviewMesh.position.set(pos.x, PAD_SURFACE_Y + 0.05, pos.z);
    this.ghostPreviewMesh.rotation.y = computeBuildingRotationY(candidateTileId, pos);
  }

  private clearGhostPreview(): void {
    if (this.ghostPreviewMesh) {
      this.ghostGroup.remove(this.ghostPreviewMesh);
      this.ghostPreviewMesh = null;
    }
    this.ghostPreviewType = null;
  }

  private mountBuildingMesh(
    tileId: string,
    type: BuildingType,
    tier: number,
    model: THREE.Object3D,
    animatePop: boolean,
    hasPendingCoins = false,
    applesReady = false,
  ): void {
    const pos = this.padPositions.get(tileId);
    if (!pos) return;

    const root = new THREE.Group();
    root.name = `Building_${type}_${tileId}`;
    root.position.set(pos.x, PAD_SURFACE_Y, pos.z);
    root.rotation.y = computeBuildingRotationY(tileId, pos);

    const baseScale = getBuildingTierScale(type, tier);
    root.scale.setScalar(animatePop ? baseScale * 0.15 : baseScale);
    root.add(model);

    const doorNode =
      type === 'starter_house'
        ? model.getObjectByName('FrontDoor') ?? null
        : model.getObjectByName('ToiletDoor') ?? null;
    const burgerSignNode = model.getObjectByName('BurgerSign') ?? null;
    const cropSocketNode = type === 'garden_plot' ? model.getObjectByName('CropSocket') ?? null : null;
    const canopyApplesNode =
      type === 'apple_tree' ? model.getObjectByName('CanopyApples') ?? null : null;
    const loomShuttleNode =
      type === 'feather_loom' ? model.getObjectByName('LoomShuttle') ?? null : null;
    const hammockBedNode =
      type === 'quiet_space_corner' ? model.getObjectByName('HammockBed') ?? null : null;
    const restSocketNode =
      type === 'quiet_space_corner' ? model.getObjectByName('RestSocket') ?? null : null;

    if (canopyApplesNode) {
      canopyApplesNode.visible = applesReady;
    }

    let coinBadge: THREE.Object3D | null = null;
    if (type === 'hamburger_stand') {
      coinBadge = this.createCoinInstance(1.1);
      coinBadge.name = 'StandPendingCoinBadge';
      coinBadge.position.set(0, 1.72, 0);
      coinBadge.visible = hasPendingCoins;
      root.add(coinBadge);
    }

    let ripeGlowRing: THREE.Mesh | null = null;
    let wateredDewRing: THREE.Mesh | null = null;
    if (type === 'garden_plot') {
      ripeGlowRing = new THREE.Mesh(this.ripeRingGeometry, this.ripeRingMaterial);
      ripeGlowRing.name = `RipeGlowRing_${tileId}`;
      ripeGlowRing.position.set(0, 0.04, 0);
      ripeGlowRing.visible = false;
      root.add(ripeGlowRing);

      wateredDewRing = new THREE.Mesh(this.ripeRingGeometry, this.wateredRingMaterial);
      wateredDewRing.name = `WateredDewRing_${tileId}`;
      wateredDewRing.position.set(0, 0.035, 0);
      wateredDewRing.visible = false;
      root.add(wateredDewRing);
    }

    tagSubtreeTileId(root, tileId);
    this.buildingsGroup.add(root);

    this.mountedBuildings.set(tileId, {
      tileId,
      type,
      tier,
      root,
      model,
      baseScale,
      popProgress: animatePop ? 0 : 1,
      doorNode,
      doorBaseRotY: doorNode ? doorNode.rotation.y : 0,
      doorAnimRemaining: 0,
      burgerSignNode,
      burgerSignBaseY: burgerSignNode ? burgerSignNode.position.y : 0,
      coinBadge,
      hasPendingCoins,
      cropSocketNode,
      ripeGlowRing,
      wateredDewRing,
      canopyApplesNode,
      applesReady,
      applesPopProgress: applesReady ? 1 : 0,
      loomShuttleNode,
      loomShuttleBaseX: loomShuttleNode ? loomShuttleNode.position.x : 0,
      loomWeaveRemaining: 0,
      hammockBedNode,
      hammockBaseRotZ: hammockBedNode ? hammockBedNode.rotation.z : 0,
      restSocketNode,
    });
  }

  private unmountBuilding(tileId: string): void {
    this.unmountCrop(tileId);
    const existing = this.mountedBuildings.get(tileId);
    if (!existing) return;
    this.buildingsGroup.remove(existing.root);
    this.mountedBuildings.delete(tileId);
  }

  private syncCropForTile(tileId: string, tile: TileState): void {
    const plot = this.mountedBuildings.get(tileId);
    if (!plot || plot.type !== 'garden_plot') return;

    const cropState = tile.crop;
    if (!cropState) {
      this.unmountCrop(tileId);
      if (plot.ripeGlowRing) plot.ripeGlowRing.visible = false;
      if (plot.wateredDewRing) plot.wateredDewRing.visible = false;
      return;
    }

    const stage = getCropGrowthStage(cropState);
    if (plot.ripeGlowRing) {
      plot.ripeGlowRing.visible = stage === 'ripe';
    }
    if (plot.wateredDewRing) {
      plot.wateredDewRing.visible = cropState.watered && stage !== 'ripe';
    }

    const existingCrop = this.mountedCrops.get(tileId);
    if (existingCrop && existingCrop.cropId === cropState.cropId) {
      existingCrop.stage = stage;
      existingCrop.watered = cropState.watered;
      existingCrop.targetScale = CROP_STAGE_SCALES[stage];
      return;
    }

    if (existingCrop) {
      this.unmountCrop(tileId);
    }

    const modelPath = CROP_MODEL_PATHS[cropState.cropId];
    const loadKey = `${cropState.cropId}`;
    if (this.loadingCropKeys.get(tileId) === loadKey) {
      return;
    }
    this.loadingCropKeys.set(tileId, loadKey);

    const requestedCropId = cropState.cropId;
    void this.assetLoader
      .loadModel(modelPath, { castShadow: true, receiveShadow: false })
      .then((cropModel) => {
        if (this.disposed) return;
        if (this.loadingCropKeys.get(tileId) !== loadKey) return;
        this.loadingCropKeys.delete(tileId);

        const latestTile = this.tilesSnapshot[tileId];
        const latestPlot = this.mountedBuildings.get(tileId);
        if (
          !latestTile ||
          latestTile.building !== 'garden_plot' ||
          !latestTile.crop ||
          latestTile.crop.cropId !== requestedCropId ||
          !latestPlot
        ) {
          return;
        }

        const latestStage = getCropGrowthStage(latestTile.crop);
        const targetScale = CROP_STAGE_SCALES[latestStage];

        const cropRoot = new THREE.Group();
        cropRoot.name = `Crop_${requestedCropId}_${tileId}`;
        cropRoot.scale.setScalar(0.14);
        cropRoot.add(cropModel);
        tagSubtreeTileId(cropRoot, tileId);

        if (latestPlot.cropSocketNode) {
          latestPlot.cropSocketNode.add(cropRoot);
        } else {
          cropRoot.position.set(0, 0.18, 0);
          latestPlot.root.add(cropRoot);
        }

        this.mountedCrops.set(tileId, {
          tileId,
          cropId: requestedCropId,
          stage: latestStage,
          watered: latestTile.crop.watered,
          root: cropRoot,
          currentScale: 0.14,
          targetScale,
        });
      })
      .catch(() => {
        if (this.loadingCropKeys.get(tileId) === loadKey) {
          this.loadingCropKeys.delete(tileId);
        }
      });
  }

  private unmountCrop(tileId: string): void {
    this.loadingCropKeys.delete(tileId);
    const existing = this.mountedCrops.get(tileId);
    if (!existing) return;
    existing.root.removeFromParent();
    this.mountedCrops.delete(tileId);
  }

  private createCoinInstance(scale = 0.85): THREE.Object3D {
    if (this.coinTemplate) {
      const clone = this.coinTemplate.clone(true);
      clone.scale.setScalar(scale);
      return clone;
    }
    const mesh = new THREE.Mesh(this.fallbackCoinGeometry, this.fallbackCoinMaterial);
    mesh.scale.setScalar(scale);
    return mesh;
  }

  private spawnCoinBurst(origin: THREE.Vector3, count: number): void {
    for (let i = 0; i < count; i += 1) {
      const coin = this.createCoinInstance(0.75);
      coin.position.copy(origin);
      this.fxGroup.add(coin);

      const angle = (Math.PI * 2 * i) / count + this.elapsedSec * 0.5;
      const horizSpeed = 0.72 + (i % 2) * 0.28;
      this.coinBursts.push({
        mesh: coin,
        velocity: new THREE.Vector3(
          Math.cos(angle) * horizSpeed,
          2.2 + (i % 2) * 0.45,
          Math.sin(angle) * horizSpeed,
        ),
        elapsed: 0,
        duration: COIN_BURST_DURATION,
      });
    }
  }

  private async preloadCoinTemplate(): Promise<void> {
    try {
      const coinModel = await this.assetLoader.loadModel(COIN_MODEL_PATH, {
        castShadow: false,
        receiveShadow: false,
      });
      if (this.disposed) return;
      this.coinTemplate = coinModel;

      // Upgrade any already-mounted Hamburger Stand coin badge from fallback mesh to .glb
      for (const mounted of this.mountedBuildings.values()) {
        if (mounted.type === 'hamburger_stand' && mounted.coinBadge) {
          const wasVisible = mounted.coinBadge.visible;
          mounted.root.remove(mounted.coinBadge);
          const upgraded = this.createCoinInstance(1.1);
          upgraded.name = 'StandPendingCoinBadge';
          upgraded.position.set(0, 1.72, 0);
          upgraded.visible = wasVisible;
          tagSubtreeTileId(upgraded, mounted.tileId);
          mounted.root.add(upgraded);
          mounted.coinBadge = upgraded;
        }
      }
    } catch {
      // Fallback gold cylinder coin stays active cleanly.
    }
  }
}
