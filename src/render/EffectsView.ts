import * as THREE from 'three';

export interface EffectsViewOptions {
  maxMiniBeans?: number;
  maxSparkles?: number;
}

interface MiniBeanParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  baseScale: number;
  elapsed: number;
  duration: number;
}

interface SparkleParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  elapsed: number;
  duration: number;
  baseScale: number;
}

const DEFAULT_MAX_MINI_BEANS = 200;
const DEFAULT_MAX_SPARKLES = 48;
const GRAVITY = -11.4;
const GROUND_BOUNCE_Y = 0.085;
const BOUNCE_RESTITUTION = 0.56;
const HORIZONTAL_BOUNCE_DRAG = 0.82;

const MINI_BEAN_CANDY_PALETTE = [
  '#ff4d79', // Classic Cherry
  '#ffd43b', // Buttered Popcorn / Lemon
  '#51cf66', // Sour Lime
  '#4dabf7', // Cozy Rain Blueberry
  '#ff85b3', // Dr. Bubblegum Pink
  '#ff922b', // Tangerine Fizz
  '#b197fc', // Grape Jam
  '#63e6be', // Mint Swirl
  '#ff6b6b', // Watermelon Red
  '#fff3bf', // Cream Soda
] as const;

/**
 * High-performance instanced 3D effects layer (PR-13):
 * - Comical 100-mini-jelly-bean physics fountain burst on harvesting `100 Jelly Beans`
 *   rendered in a SINGLE `THREE.InstancedMesh` draw call for steady 60 FPS on iPhone!
 * - Lightweight instanced sparkle pops for crop watering, harvests, and feather catches.
 */
export class EffectsView {
  readonly group = new THREE.Group();

  private readonly miniBeanMesh: THREE.InstancedMesh;
  private readonly miniBeanGeometry: THREE.CapsuleGeometry;
  private readonly miniBeanMaterial: THREE.MeshStandardMaterial;
  private readonly miniBeans: MiniBeanParticle[] = [];
  private readonly maxMiniBeans: number;
  private miniBeanCursor = 0;

  private readonly sparkleMesh: THREE.InstancedMesh;
  private readonly sparkleGeometry: THREE.OctahedronGeometry;
  private readonly sparkleMaterial: THREE.MeshBasicMaterial;
  private readonly sparkles: SparkleParticle[] = [];
  private readonly maxSparkles: number;
  private sparkleCursor = 0;

  private readonly dummy = new THREE.Object3D();
  private readonly colorScratch = new THREE.Color();
  private spawnSeed = 0x100beaa;
  private activeMiniBeanCount = 0;
  private activeSparkleCount = 0;
  private disposed = false;

  constructor(options: EffectsViewOptions = {}) {
    this.maxMiniBeans = Math.max(100, options.maxMiniBeans ?? DEFAULT_MAX_MINI_BEANS);
    this.maxSparkles = Math.max(16, options.maxSparkles ?? DEFAULT_MAX_SPARKLES);
    this.group.name = 'EffectsViewRoot';

    // Glossy mini jelly-bean capsule geometry (1 single draw call for all 100+ bouncing beans!)
    this.miniBeanGeometry = new THREE.CapsuleGeometry(0.055, 0.068, 4, 8);
    this.miniBeanMaterial = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.18,
      metalness: 0.02,
    });
    this.miniBeanMesh = new THREE.InstancedMesh(
      this.miniBeanGeometry,
      this.miniBeanMaterial,
      this.maxMiniBeans,
    );
    this.miniBeanMesh.name = 'HundredMiniBeanBurst';
    this.miniBeanMesh.castShadow = false;
    this.miniBeanMesh.receiveShadow = false;
    this.miniBeanMesh.frustumCulled = false;
    this.miniBeanMesh.visible = false;

    for (let i = 0; i < this.maxMiniBeans; i += 1) {
      this.miniBeans.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        baseScale: 1,
        elapsed: 0,
        duration: 3.0,
      });
      this.hideInstance(this.miniBeanMesh, i);
      this.colorScratch.set(MINI_BEAN_CANDY_PALETTE[i % MINI_BEAN_CANDY_PALETTE.length]!);
      this.miniBeanMesh.setColorAt(i, this.colorScratch);
    }
    this.miniBeanMesh.instanceMatrix.needsUpdate = true;
    if (this.miniBeanMesh.instanceColor) {
      this.miniBeanMesh.instanceColor.needsUpdate = true;
    }
    this.group.add(this.miniBeanMesh);

    // Lightweight instanced sparkles (1 draw call)
    this.sparkleGeometry = new THREE.OctahedronGeometry(0.065, 0);
    this.sparkleMaterial = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.92,
    });
    this.sparkleMesh = new THREE.InstancedMesh(
      this.sparkleGeometry,
      this.sparkleMaterial,
      this.maxSparkles,
    );
    this.sparkleMesh.name = 'IslandSparkles';
    this.sparkleMesh.frustumCulled = false;
    this.sparkleMesh.visible = false;

    for (let i = 0; i < this.maxSparkles; i += 1) {
      this.sparkles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        elapsed: 0,
        duration: 0.75,
        baseScale: 1,
      });
      this.hideInstance(this.sparkleMesh, i);
      this.colorScratch.set('#ffe066');
      this.sparkleMesh.setColorAt(i, this.colorScratch);
    }
    this.sparkleMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkleMesh.instanceColor) {
      this.sparkleMesh.instanceColor.needsUpdate = true;
    }
    this.group.add(this.sparkleMesh);
  }

  getActiveMiniBeanCount(): number {
    return this.activeMiniBeanCount;
  }

  getActiveSparkleCount(): number {
    return this.activeSparkleCount;
  }

  getMiniBeanInstancedMesh(): THREE.InstancedMesh {
    return this.miniBeanMesh;
  }

  /**
   * Erupts `count` (default 100) colorful bouncing mini jelly beans in a joyful fountain!
   */
  triggerHundredBeanBurst(origin: THREE.Vector3, count = 100): void {
    if (this.disposed) return;
    const clampedCount = Math.max(1, Math.min(this.maxMiniBeans, Math.floor(count)));

    for (let i = 0; i < clampedCount; i += 1) {
      const idx = this.miniBeanCursor % this.maxMiniBeans;
      this.miniBeanCursor = (this.miniBeanCursor + 1) % this.maxMiniBeans;
      const p = this.miniBeans[idx]!;

      const angle = (Math.PI * 2 * i) / clampedCount + (this.nextRand() - 0.5) * 0.35;
      const radialSpeed = 0.75 + this.nextRand() * 2.45;
      const upwardSpeed = 3.5 + this.nextRand() * 2.65;

      p.active = true;
      p.pos.set(
        origin.x + (this.nextRand() - 0.5) * 0.24,
        origin.y + 0.32 + this.nextRand() * 0.16,
        origin.z + (this.nextRand() - 0.5) * 0.24,
      );
      p.vel.set(Math.cos(angle) * radialSpeed, upwardSpeed, Math.sin(angle) * radialSpeed);
      p.rot.set(
        this.nextRand() * Math.PI * 2,
        this.nextRand() * Math.PI * 2,
        this.nextRand() * Math.PI * 2,
      );
      p.rotVel.set(
        (this.nextRand() - 0.5) * 14,
        (this.nextRand() - 0.5) * 14,
        (this.nextRand() - 0.5) * 14,
      );
      p.baseScale = 0.82 + this.nextRand() * 0.42;
      p.elapsed = 0;
      p.duration = 2.4 + this.nextRand() * 1.15;

      this.colorScratch.set(
        MINI_BEAN_CANDY_PALETTE[(i + Math.floor(this.nextRand() * 10)) % MINI_BEAN_CANDY_PALETTE.length]!,
      );
      this.miniBeanMesh.setColorAt(idx, this.colorScratch);

      this.dummy.position.copy(p.pos);
      this.dummy.rotation.copy(p.rot);
      this.dummy.scale.setScalar(p.baseScale);
      this.dummy.updateMatrix();
      this.miniBeanMesh.setMatrixAt(idx, this.dummy.matrix);
    }

    this.recountActiveMiniBeans();
    this.miniBeanMesh.visible = this.activeMiniBeanCount > 0;
    this.miniBeanMesh.instanceMatrix.needsUpdate = true;
    if (this.miniBeanMesh.instanceColor) {
      this.miniBeanMesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Emits a quick burst of colorful sparkles (for watering crops, harvesting, or feather catches).
   */
  triggerSparkleBurst(origin: THREE.Vector3, colorHex = '#ffe066', count = 10): void {
    if (this.disposed) return;
    const clampedCount = Math.max(1, Math.min(this.maxSparkles, Math.floor(count)));
    this.colorScratch.set(colorHex);

    for (let i = 0; i < clampedCount; i += 1) {
      const idx = this.sparkleCursor % this.maxSparkles;
      this.sparkleCursor = (this.sparkleCursor + 1) % this.maxSparkles;
      const p = this.sparkles[idx]!;

      const angle = (Math.PI * 2 * i) / clampedCount + this.nextRand() * 0.4;
      const speed = 0.85 + this.nextRand() * 1.2;

      p.active = true;
      p.pos.set(origin.x, origin.y + 0.4, origin.z);
      p.vel.set(Math.cos(angle) * speed, 1.5 + this.nextRand() * 1.4, Math.sin(angle) * speed);
      p.elapsed = 0;
      p.duration = 0.55 + this.nextRand() * 0.25;
      p.baseScale = 0.75 + this.nextRand() * 0.55;

      this.sparkleMesh.setColorAt(idx, this.colorScratch);
      this.dummy.position.copy(p.pos);
      this.dummy.rotation.set(0, angle, 0);
      this.dummy.scale.setScalar(p.baseScale);
      this.dummy.updateMatrix();
      this.sparkleMesh.setMatrixAt(idx, this.dummy.matrix);
    }

    this.recountActiveSparkles();
    this.sparkleMesh.visible = this.activeSparkleCount > 0;
    this.sparkleMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkleMesh.instanceColor) {
      this.sparkleMesh.instanceColor.needsUpdate = true;
    }
  }

  update(dtSeconds: number): void {
    if (this.disposed) return;
    const dt = Math.max(0, Math.min(dtSeconds, 0.05));
    if (dt <= 0) return;

    this.updateMiniBeans(dt);
    this.updateSparkles(dt);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.miniBeanGeometry.dispose();
    this.miniBeanMaterial.dispose();
    this.sparkleGeometry.dispose();
    this.sparkleMaterial.dispose();
    this.group.removeFromParent();
  }

  private updateMiniBeans(dt: number): void {
    if (this.activeMiniBeanCount === 0) {
      this.miniBeanMesh.visible = false;
      return;
    }

    let remaining = 0;
    for (let i = 0; i < this.miniBeans.length; i += 1) {
      const p = this.miniBeans[i]!;
      if (!p.active) continue;

      p.elapsed += dt;
      if (p.elapsed >= p.duration) {
        p.active = false;
        this.hideInstance(this.miniBeanMesh, i);
        continue;
      }

      remaining += 1;
      p.vel.y += GRAVITY * dt;
      p.pos.addScaledVector(p.vel, dt);

      if (p.pos.y <= GROUND_BOUNCE_Y) {
        p.pos.y = GROUND_BOUNCE_Y;
        if (p.vel.y < -0.55) {
          p.vel.y = -p.vel.y * BOUNCE_RESTITUTION;
          p.vel.x *= HORIZONTAL_BOUNCE_DRAG;
          p.vel.z *= HORIZONTAL_BOUNCE_DRAG;
          p.rotVel.multiplyScalar(0.75);
        } else {
          p.vel.y = 0;
          p.vel.x *= Math.max(0, 1 - dt * 5.2);
          p.vel.z *= Math.max(0, 1 - dt * 5.2);
          p.rotVel.multiplyScalar(Math.max(0, 1 - dt * 5.0));
        }
      }

      p.rot.x += p.rotVel.x * dt;
      p.rot.y += p.rotVel.y * dt;
      p.rot.z += p.rotVel.z * dt;

      const t = p.elapsed / p.duration;
      const fadeScale = t > 0.78 ? Math.max(0.01, 1 - (t - 0.78) / 0.22) : 1;

      this.dummy.position.copy(p.pos);
      this.dummy.rotation.copy(p.rot);
      this.dummy.scale.setScalar(p.baseScale * fadeScale);
      this.dummy.updateMatrix();
      this.miniBeanMesh.setMatrixAt(i, this.dummy.matrix);
    }

    this.activeMiniBeanCount = remaining;
    this.miniBeanMesh.visible = remaining > 0;
    this.miniBeanMesh.instanceMatrix.needsUpdate = true;
  }

  private updateSparkles(dt: number): void {
    if (this.activeSparkleCount === 0) {
      this.sparkleMesh.visible = false;
      return;
    }

    let remaining = 0;
    for (let i = 0; i < this.sparkles.length; i += 1) {
      const p = this.sparkles[i]!;
      if (!p.active) continue;

      p.elapsed += dt;
      if (p.elapsed >= p.duration) {
        p.active = false;
        this.hideInstance(this.sparkleMesh, i);
        continue;
      }

      remaining += 1;
      p.vel.y -= 4.2 * dt;
      p.pos.addScaledVector(p.vel, dt);

      const t = p.elapsed / p.duration;
      const scale = p.baseScale * Math.max(0.01, 1 - t);

      this.dummy.position.copy(p.pos);
      this.dummy.rotation.set(t * 5, t * 8, t * 3);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.sparkleMesh.setMatrixAt(i, this.dummy.matrix);
    }

    this.activeSparkleCount = remaining;
    this.sparkleMesh.visible = remaining > 0;
    this.sparkleMesh.instanceMatrix.needsUpdate = true;
  }

  private hideInstance(mesh: THREE.InstancedMesh, index: number): void {
    this.dummy.position.set(0, -100, 0);
    this.dummy.rotation.set(0, 0, 0);
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(index, this.dummy.matrix);
  }

  private recountActiveMiniBeans(): void {
    let count = 0;
    for (const p of this.miniBeans) {
      if (p.active) count += 1;
    }
    this.activeMiniBeanCount = count;
  }

  private recountActiveSparkles(): void {
    let count = 0;
    for (const p of this.sparkles) {
      if (p.active) count += 1;
    }
    this.activeSparkleCount = count;
  }

  private nextRand(): number {
    this.spawnSeed = (Math.imul(this.spawnSeed, 1664525) + 1013904223) >>> 0;
    return this.spawnSeed / 0xffffffff;
  }
}
