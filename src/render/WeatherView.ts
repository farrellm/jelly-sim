import * as THREE from 'three';
import type { DriftingFeather, WeatherState, WeatherType } from '../sim/types';

export interface WeatherLightingTargets {
  sceneBackground?: THREE.Color;
  hemiLight?: THREE.HemisphereLight;
  sunLight?: THREE.DirectionalLight;
  rimLight?: THREE.DirectionalLight;
  skyUniforms?: {
    uTopColor: { value: THREE.Color };
    uMidColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uBottomColor: { value: THREE.Color };
  };
  oceanUniforms?: {
    uShallowColor: { value: THREE.Color };
    uDeepColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uFoamColor: { value: THREE.Color };
  };
  cloudMaterial?: THREE.MeshStandardMaterial;
}

export interface WeatherViewOptions {
  featherTemplate?: THREE.Object3D | null;
  lightingTargets?: WeatherLightingTargets;
  rainStreakCount?: number;
  windLeafCount?: number;
}

interface RainStreakParticle {
  x: number;
  y: number;
  z: number;
  speedY: number;
  scaleY: number;
  phase: number;
}

interface WindLeafParticle {
  x: number;
  y: number;
  z: number;
  speedX: number;
  speedY: number;
  phase: number;
  rotSpeed: number;
  scale: number;
}

interface MountedFeather {
  id: string;
  root: THREE.Group;
  baseX: number;
  baseZ: number;
  phase: number;
  bobSpeed: number;
  popProgress: number;
}

interface WeatherPalette {
  skyTop: THREE.Color;
  skyMid: THREE.Color;
  skyHorizon: THREE.Color;
  skyBottom: THREE.Color;
  oceanShallow: THREE.Color;
  oceanDeep: THREE.Color;
  oceanFoam: THREE.Color;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  rimColor: THREE.Color;
  rimIntensity: number;
  cloudColor: THREE.Color;
}

const WEATHER_PALETTES: Record<WeatherType, WeatherPalette> = {
  sunny: {
    skyTop: new THREE.Color('#6ec8fa'),
    skyMid: new THREE.Color('#b6e6ff'),
    skyHorizon: new THREE.Color('#e3f7ff'),
    skyBottom: new THREE.Color('#9edcf8'),
    oceanShallow: new THREE.Color('#80d9fa'),
    oceanDeep: new THREE.Color('#57bce8'),
    oceanFoam: new THREE.Color('#f5fdff'),
    hemiSky: new THREE.Color('#f2fbff'),
    hemiGround: new THREE.Color('#9fe0b4'),
    hemiIntensity: 1.15,
    sunColor: new THREE.Color('#fff6e5'),
    sunIntensity: 1.65,
    rimColor: new THREE.Color('#ffd9eb'),
    rimIntensity: 0.42,
    cloudColor: new THREE.Color('#ffffff'),
  },
  cozy_rain: {
    skyTop: new THREE.Color('#4c6b9a'),
    skyMid: new THREE.Color('#7796bd'),
    skyHorizon: new THREE.Color('#aec4dc'),
    skyBottom: new THREE.Color('#6585ad'),
    oceanShallow: new THREE.Color('#5d96ba'),
    oceanDeep: new THREE.Color('#3f6f96'),
    oceanFoam: new THREE.Color('#d2e8f8'),
    hemiSky: new THREE.Color('#b8d4f5'),
    hemiGround: new THREE.Color('#6e9d8d'),
    hemiIntensity: 0.95,
    sunColor: new THREE.Color('#d6e8ff'),
    sunIntensity: 0.92,
    rimColor: new THREE.Color('#ffda9e'),
    rimIntensity: 0.62,
    cloudColor: new THREE.Color('#c2d3e6'),
  },
  chilly_wind: {
    skyTop: new THREE.Color('#5c96db'),
    skyMid: new THREE.Color('#9ec7f5'),
    skyHorizon: new THREE.Color('#d8e9ff'),
    skyBottom: new THREE.Color('#86b9ea'),
    oceanShallow: new THREE.Color('#6dbbe8'),
    oceanDeep: new THREE.Color('#498fc7'),
    oceanFoam: new THREE.Color('#eef7ff'),
    hemiSky: new THREE.Color('#d8eeff'),
    hemiGround: new THREE.Color('#8ec9b4'),
    hemiIntensity: 1.05,
    sunColor: new THREE.Color('#eaf4ff'),
    sunIntensity: 1.32,
    rimColor: new THREE.Color('#c7e4ff'),
    rimIntensity: 0.52,
    cloudColor: new THREE.Color('#e8f2ff'),
  },
};

const DEFAULT_RAIN_STREAK_COUNT = 136;
const DEFAULT_WIND_LEAF_COUNT = 26;
const RAIN_VOLUME_RADIUS = 7.4;
const RAIN_TOP_Y = 9.2;
const RAIN_BOTTOM_Y = -0.35;
const FEATHER_ISLAND_SPREAD = 2.65;

const LEAF_COLORS = ['#ffb3c6', '#ffd166', '#a8e6cf', '#cdb4db', '#ffaf87'] as const;

function deterministicUnit(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function tagFeatherSubtree(root: THREE.Object3D, featherId: string): void {
  root.userData.featherId = featherId;
  root.traverse((child) => {
    child.userData.featherId = featherId;
  });
}

/**
 * Resolves a raycasted 3D feather mesh back to its `DriftingFeather.id`.
 */
export function resolveFeatherIdFromHit(object: THREE.Object3D | null): string | null {
  let current: THREE.Object3D | null = object;
  while (current) {
    if (typeof current.userData?.featherId === 'string' && current.userData.featherId.length > 0) {
      return current.userData.featherId;
    }
    current = current.parent;
  }
  return null;
}

/**
 * 3D dynamic weather renderer (PR-13):
 * - Single-draw-call `THREE.InstancedMesh` Cozy Rain streaks with smooth fade
 * - Single-draw-call `THREE.InstancedMesh` Chilly Wind drifting candy leaves
 * - Smooth sky, ocean, cloud, and directional/hemisphere lighting shifts
 * - Clickable 3D drifting `feather.glb` instances during Chilly Wind
 */
export class WeatherView {
  readonly group = new THREE.Group();

  private readonly rainMesh: THREE.InstancedMesh;
  private readonly rainGeometry: THREE.CylinderGeometry;
  private readonly rainMaterial: THREE.MeshBasicMaterial;
  private readonly rainParticles: RainStreakParticle[] = [];

  private readonly windMesh: THREE.InstancedMesh;
  private readonly windGeometry: THREE.PlaneGeometry;
  private readonly windMaterial: THREE.MeshBasicMaterial;
  private readonly windParticles: WindLeafParticle[] = [];

  private readonly feathersGroup = new THREE.Group();
  private readonly mountedFeathers = new Map<string, MountedFeather>();
  private readonly featherTemplate: THREE.Object3D | null;
  private readonly fallbackFeatherGeometry: THREE.ConeGeometry;
  private readonly fallbackFeatherMaterial: THREE.MeshStandardMaterial;

  private readonly lightingTargets: WeatherLightingTargets;

  private currentWeather: WeatherType = 'sunny';
  private rainBlend = 0;
  private windBlend = 0;
  private elapsedSec = 0;
  private disposed = false;

  private readonly dummy = new THREE.Object3D();

  constructor(options: WeatherViewOptions = {}) {
    this.featherTemplate = options.featherTemplate ?? null;
    this.lightingTargets = options.lightingTargets ?? {};

    this.group.name = 'WeatherViewRoot';
    this.feathersGroup.name = 'DriftingFeathers';

    // 1. Instanced Cozy Rain streaks (1 draw call, iPhone-safe)
    const rainCount = Math.max(1, options.rainStreakCount ?? DEFAULT_RAIN_STREAK_COUNT);
    this.rainGeometry = new THREE.CylinderGeometry(0.011, 0.014, 0.72, 4, 1, true);
    this.rainMaterial = new THREE.MeshBasicMaterial({
      color: '#dcf2ff',
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.rainMesh = new THREE.InstancedMesh(this.rainGeometry, this.rainMaterial, rainCount);
    this.rainMesh.name = 'CozyRainStreaks';
    this.rainMesh.frustumCulled = false;
    this.rainMesh.visible = false;

    for (let i = 0; i < rainCount; i += 1) {
      const angle = deterministicUnit(i * 3 + 1) * Math.PI * 2;
      const radius = Math.sqrt(deterministicUnit(i * 3 + 2)) * RAIN_VOLUME_RADIUS;
      this.rainParticles.push({
        x: Math.cos(angle) * radius,
        y: RAIN_BOTTOM_Y + deterministicUnit(i * 3 + 3) * (RAIN_TOP_Y - RAIN_BOTTOM_Y),
        z: Math.sin(angle) * radius,
        speedY: 9.2 + deterministicUnit(i * 7 + 5) * 4.0,
        scaleY: 0.75 + deterministicUnit(i * 5 + 9) * 0.65,
        phase: deterministicUnit(i * 11 + 2) * Math.PI * 2,
      });
    }
    this.group.add(this.rainMesh);

    // 2. Instanced Chilly Wind pastel leaves/wisps (1 draw call)
    const windCount = Math.max(1, options.windLeafCount ?? DEFAULT_WIND_LEAF_COUNT);
    this.windGeometry = new THREE.PlaneGeometry(0.18, 0.11);
    this.windMaterial = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.windMesh = new THREE.InstancedMesh(this.windGeometry, this.windMaterial, windCount);
    this.windMesh.name = 'ChillyWindLeaves';
    this.windMesh.frustumCulled = false;
    this.windMesh.visible = false;

    const color = new THREE.Color();
    for (let i = 0; i < windCount; i += 1) {
      this.windParticles.push({
        x: (deterministicUnit(i * 4 + 13) * 2 - 1) * 7.5,
        y: 0.5 + deterministicUnit(i * 4 + 17) * 5.2,
        z: (deterministicUnit(i * 4 + 19) * 2 - 1) * 5.8,
        speedX: 2.3 + deterministicUnit(i * 6 + 23) * 1.8,
        speedY: 0.35 + deterministicUnit(i * 6 + 29) * 0.45,
        phase: deterministicUnit(i * 9 + 31) * Math.PI * 2,
        rotSpeed: 2.2 + deterministicUnit(i * 9 + 37) * 2.6,
        scale: 0.8 + deterministicUnit(i * 5 + 41) * 0.55,
      });
      color.set(LEAF_COLORS[i % LEAF_COLORS.length]!);
      this.windMesh.setColorAt(i, color);
    }
    if (this.windMesh.instanceColor) {
      this.windMesh.instanceColor.needsUpdate = true;
    }
    this.group.add(this.windMesh);

    // 3. Clickable drifting feathers container
    this.fallbackFeatherGeometry = new THREE.ConeGeometry(0.13, 0.42, 6);
    this.fallbackFeatherMaterial = new THREE.MeshStandardMaterial({
      color: '#ffeef6',
      emissive: '#ff9ec8',
      emissiveIntensity: 0.25,
      roughness: 0.45,
    });
    this.group.add(this.feathersGroup);
  }

  getWeather(): WeatherType {
    return this.currentWeather;
  }

  getRainBlend(): number {
    return this.rainBlend;
  }

  getWindBlend(): number {
    return this.windBlend;
  }

  getRainInstancedMesh(): THREE.InstancedMesh {
    return this.rainMesh;
  }

  getActiveFeatherIds(): string[] {
    return Array.from(this.mountedFeathers.keys());
  }

  getFeatherRaycastTargets(): THREE.Object3D[] {
    const targets: THREE.Object3D[] = [];
    for (const entry of this.mountedFeathers.values()) {
      targets.push(entry.root);
    }
    return targets;
  }

  /**
   * Synchronizes visual weather mood and clickable 3D drifting feathers with simulation state.
   */
  syncState(weather: Pick<WeatherState, 'current' | 'driftingFeathers'>): void {
    if (this.disposed) return;
    this.currentWeather = weather.current;
    this.syncDriftingFeathers(weather.driftingFeathers);
  }

  update(dtSeconds: number): void {
    if (this.disposed) return;
    const dt = Math.max(0, Math.min(dtSeconds, 0.05));
    this.elapsedSec += dt;

    // Smoothly blend rain and wind intensities
    const targetRain = this.currentWeather === 'cozy_rain' ? 1 : 0;
    const targetWind = this.currentWeather === 'chilly_wind' ? 1 : 0;
    const blendStep = Math.min(1, dt * 1.9);

    this.rainBlend += (targetRain - this.rainBlend) * blendStep;
    this.windBlend += (targetWind - this.windBlend) * blendStep;
    if (Math.abs(targetRain - this.rainBlend) < 0.002) this.rainBlend = targetRain;
    if (Math.abs(targetWind - this.windBlend) < 0.002) this.windBlend = targetWind;

    this.updateLighting(dt);
    this.updateRainStreaks(dt);
    this.updateWindLeaves(dt);
    this.updateDriftingFeathers(dt);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const feather of this.mountedFeathers.values()) {
      this.feathersGroup.remove(feather.root);
    }
    this.mountedFeathers.clear();

    this.rainGeometry.dispose();
    this.rainMaterial.dispose();
    this.windGeometry.dispose();
    this.windMaterial.dispose();
    this.fallbackFeatherGeometry.dispose();
    this.fallbackFeatherMaterial.dispose();
    this.group.removeFromParent();
  }

  private syncDriftingFeathers(feathers: readonly DriftingFeather[]): void {
    const desiredIds = new Set<string>();

    for (const feather of feathers) {
      desiredIds.add(feather.id);
      if (this.mountedFeathers.has(feather.id)) {
        continue;
      }

      const root = new THREE.Group();
      root.name = `DriftingFeather_${feather.id}`;

      const visual = this.featherTemplate
        ? this.featherTemplate.clone(true)
        : new THREE.Mesh(this.fallbackFeatherGeometry, this.fallbackFeatherMaterial);
      visual.scale.setScalar(this.featherTemplate ? 1.55 : 1.0);
      root.add(visual);

      // Generous invisible touch halo so tapping drifting feathers on a 390px iPhone feels effortless
      const hitHalo = new THREE.Mesh(
        this.fallbackFeatherGeometry,
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hitHalo.scale.set(2.4, 2.0, 2.4);
      root.add(hitHalo);

      const baseX = feather.laneX * FEATHER_ISLAND_SPREAD;
      const baseZ = feather.laneZ * FEATHER_ISLAND_SPREAD;
      const phase = (feather.laneX * 3.1 + feather.laneZ * 5.3) * Math.PI;
      root.position.set(baseX, 1.55, baseZ);
      root.scale.setScalar(0.1);

      tagFeatherSubtree(root, feather.id);
      this.feathersGroup.add(root);

      this.mountedFeathers.set(feather.id, {
        id: feather.id,
        root,
        baseX,
        baseZ,
        phase,
        bobSpeed: 1.8 + Math.abs(feather.laneX) * 0.8,
        popProgress: 0,
      });
    }

    for (const [id, entry] of Array.from(this.mountedFeathers.entries())) {
      if (!desiredIds.has(id)) {
        this.feathersGroup.remove(entry.root);
        this.mountedFeathers.delete(id);
      }
    }
  }

  private updateLighting(dt: number): void {
    const palette = WEATHER_PALETTES[this.currentWeather];
    const t = Math.min(1, dt * 1.85);
    const targets = this.lightingTargets;

    if (targets.sceneBackground) {
      targets.sceneBackground.lerp(palette.skyMid, t);
    }
    if (targets.hemiLight) {
      targets.hemiLight.color.lerp(palette.hemiSky, t);
      targets.hemiLight.groundColor.lerp(palette.hemiGround, t);
      targets.hemiLight.intensity += (palette.hemiIntensity - targets.hemiLight.intensity) * t;
    }
    if (targets.sunLight) {
      targets.sunLight.color.lerp(palette.sunColor, t);
      targets.sunLight.intensity += (palette.sunIntensity - targets.sunLight.intensity) * t;
    }
    if (targets.rimLight) {
      targets.rimLight.color.lerp(palette.rimColor, t);
      targets.rimLight.intensity += (palette.rimIntensity - targets.rimLight.intensity) * t;
    }
    if (targets.skyUniforms) {
      targets.skyUniforms.uTopColor.value.lerp(palette.skyTop, t);
      targets.skyUniforms.uMidColor.value.lerp(palette.skyMid, t);
      targets.skyUniforms.uHorizonColor.value.lerp(palette.skyHorizon, t);
      targets.skyUniforms.uBottomColor.value.lerp(palette.skyBottom, t);
    }
    if (targets.oceanUniforms) {
      targets.oceanUniforms.uShallowColor.value.lerp(palette.oceanShallow, t);
      targets.oceanUniforms.uDeepColor.value.lerp(palette.oceanDeep, t);
      targets.oceanUniforms.uHorizonColor.value.lerp(palette.skyHorizon, t);
      targets.oceanUniforms.uFoamColor.value.lerp(palette.oceanFoam, t);
    }
    if (targets.cloudMaterial) {
      targets.cloudMaterial.color.lerp(palette.cloudColor, t);
    }
  }

  private updateRainStreaks(dt: number): void {
    const visible = this.rainBlend > 0.01;
    this.rainMesh.visible = visible;
    if (!visible) return;

    this.rainMaterial.opacity = this.rainBlend * 0.56;
    const slantX = -0.14;
    const slantZ = 0.08;

    for (let i = 0; i < this.rainParticles.length; i += 1) {
      const p = this.rainParticles[i]!;
      p.y -= p.speedY * dt;
      p.x += slantX * p.speedY * dt;
      p.z += slantZ * p.speedY * dt;

      if (p.y < RAIN_BOTTOM_Y) {
        p.y = RAIN_TOP_Y + (i % 5) * 0.25;
        const angle = deterministicUnit(i * 3 + 1 + Math.floor(this.elapsedSec)) * Math.PI * 2;
        const radius = Math.sqrt(deterministicUnit(i * 3 + 2)) * RAIN_VOLUME_RADIUS;
        p.x = Math.cos(angle) * radius;
        p.z = Math.sin(angle) * radius;
      }

      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(slantZ, 0, -slantX);
      this.dummy.scale.set(1, p.scaleY, 1);
      this.dummy.updateMatrix();
      this.rainMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.rainMesh.instanceMatrix.needsUpdate = true;
  }

  private updateWindLeaves(dt: number): void {
    const visible = this.windBlend > 0.01;
    this.windMesh.visible = visible;
    if (!visible) return;

    this.windMaterial.opacity = this.windBlend * 0.82;

    for (let i = 0; i < this.windParticles.length; i += 1) {
      const p = this.windParticles[i]!;
      p.x += p.speedX * dt;
      p.y -= p.speedY * dt + Math.sin(this.elapsedSec * 2.6 + p.phase) * 0.015;
      p.z += Math.cos(this.elapsedSec * 1.9 + p.phase) * 0.55 * dt;

      if (p.x > 7.8 || p.y < 0.15) {
        p.x = -7.6 - (i % 4) * 0.4;
        p.y = 1.6 + deterministicUnit(i * 4 + 17) * 4.4;
        p.z = (deterministicUnit(i * 4 + 19) * 2 - 1) * 5.2;
      }

      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(
        this.elapsedSec * p.rotSpeed + p.phase,
        this.elapsedSec * (p.rotSpeed * 0.8),
        Math.sin(this.elapsedSec * 3.1 + p.phase) * 0.8,
      );
      this.dummy.scale.setScalar(p.scale);
      this.dummy.updateMatrix();
      this.windMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.windMesh.instanceMatrix.needsUpdate = true;
  }

  private updateDriftingFeathers(dt: number): void {
    for (const feather of this.mountedFeathers.values()) {
      if (feather.popProgress < 1) {
        feather.popProgress = Math.min(1, feather.popProgress + dt * 3.2);
      }
      const easeScale = THREE.MathUtils.lerp(0.1, 1, feather.popProgress);
      const t = this.elapsedSec * feather.bobSpeed + feather.phase;
      const swayX = Math.sin(t * 0.9) * 0.42;
      const bobY = 1.38 + Math.sin(t * 1.4) * 0.28;
      const swayZ = Math.cos(t * 0.75) * 0.34;

      feather.root.position.set(feather.baseX + swayX, bobY, feather.baseZ + swayZ);
      feather.root.rotation.set(
        0.22 + Math.sin(t * 1.5) * 0.26,
        this.elapsedSec * 0.9 + feather.phase,
        Math.cos(t * 1.2) * 0.34,
      );
      feather.root.scale.setScalar(easeScale);
    }
  }
}
