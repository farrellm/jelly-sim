import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../..');

interface GltfNode {
  name?: string;
  mesh?: number;
  translation?: [number, number, number];
  scale?: [number, number, number];
  children?: number[];
}

interface GltfPrimitive {
  indices?: number;
  attributes: { POSITION?: number };
  mode?: number;
  material?: number;
}

interface GltfMesh {
  name?: string;
  primitives: GltfPrimitive[];
}

interface GltfBufferView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
}

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
  min?: number[];
  max?: number[];
}

interface GltfMaterial {
  name?: string;
}

interface GltfJson {
  nodes?: GltfNode[];
  meshes?: GltfMesh[];
  accessors?: GltfAccessor[];
  bufferViews?: GltfBufferView[];
  materials?: GltfMaterial[];
}

interface ParsedGlb {
  gltf: GltfJson;
  binChunk: Buffer;
}

function parseGlb(buf: Buffer): ParsedGlb {
  expect(buf.subarray(0, 4).toString('ascii')).toBe('glTF');
  expect(buf.readUInt32LE(4)).toBe(2);

  const jsonLen = buf.readUInt32LE(12);
  expect(buf.subarray(16, 20).toString('ascii')).toBe('JSON');
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8').trim()) as GltfJson;

  const binHeaderOffset = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binHeaderOffset);
  expect(buf.subarray(binHeaderOffset + 4, binHeaderOffset + 8).toString('ascii')).toBe('BIN\0');
  const binChunk = buf.subarray(binHeaderOffset + 8, binHeaderOffset + 8 + binLen);

  return { gltf, binChunk };
}

function countMeshTriangles(gltf: GltfJson, meshIndex: number): number {
  const mesh = gltf.meshes?.[meshIndex];
  const accessors = gltf.accessors ?? [];
  if (!mesh) return 0;

  let total = 0;
  for (const prim of mesh.primitives) {
    const mode = prim.mode ?? 4; // 4 = TRIANGLES
    if (mode !== 4) continue;
    if (prim.indices !== undefined) {
      total += Math.floor((accessors[prim.indices]?.count ?? 0) / 3);
    } else if (prim.attributes.POSITION !== undefined) {
      total += Math.floor((accessors[prim.attributes.POSITION]?.count ?? 0) / 3);
    }
  }
  return total;
}

function countSceneTriangles(gltf: GltfJson): number {
  let total = 0;
  for (const node of gltf.nodes ?? []) {
    if (node.mesh !== undefined) {
      total += countMeshTriangles(gltf, node.mesh);
    }
  }
  return total;
}

function getMeshPositionBounds(
  gltf: GltfJson,
  meshIndex: number,
): { min: [number, number, number]; max: [number, number, number] } {
  const mesh = gltf.meshes?.[meshIndex];
  const accessors = gltf.accessors ?? [];
  expect(mesh).toBeDefined();

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const prim of mesh?.primitives ?? []) {
    if (prim.attributes.POSITION === undefined) continue;
    const acc = accessors[prim.attributes.POSITION];
    if (!acc?.min || !acc?.max) continue;
    minX = Math.min(minX, acc.min[0] ?? Infinity);
    minY = Math.min(minY, acc.min[1] ?? Infinity);
    minZ = Math.min(minZ, acc.min[2] ?? Infinity);
    maxX = Math.max(maxX, acc.max[0] ?? -Infinity);
    maxY = Math.max(maxY, acc.max[1] ?? -Infinity);
    maxZ = Math.max(maxZ, acc.max[2] ?? -Infinity);
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

function extractMeshPositions(parsed: ParsedGlb, meshIndex: number): Array<[number, number, number]> {
  const mesh = parsed.gltf.meshes?.[meshIndex];
  const accessors = parsed.gltf.accessors ?? [];
  const views = parsed.gltf.bufferViews ?? [];
  expect(mesh).toBeDefined();

  const pts: Array<[number, number, number]> = [];
  for (const prim of mesh?.primitives ?? []) {
    if (prim.attributes.POSITION === undefined) continue;
    const acc = accessors[prim.attributes.POSITION];
    if (!acc || acc.bufferView === undefined) continue;
    const view = views[acc.bufferView];
    if (!view) continue;
    const stride = view.byteStride ?? 12;
    const baseOffset = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    for (let i = 0; i < acc.count; i += 1) {
      const off = baseOffset + i * stride;
      pts.push([
        parsed.binChunk.readFloatLE(off),
        parsed.binChunk.readFloatLE(off + 4),
        parsed.binChunk.readFloatLE(off + 8),
      ]);
    }
  }
  return pts;
}

function assertIdentityRoot(node: GltfNode | undefined): void {
  expect(node).toBeDefined();
  if (node?.translation) {
    expect(node.translation.map((v) => Math.round(v * 1e5) / 1e5)).toEqual([0, 0, 0]);
  }
  if (node?.scale) {
    expect(node.scale.map((v) => Math.round(v * 1e5) / 1e5)).toEqual([1, 1, 1]);
  }
}

function readPngHeader(filepath: string): {
  width: number;
  height: number;
  colorType: number;
} {
  const buf = readFileSync(filepath);
  expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    colorType: buf.readUInt8(25),
  };
}

describe('PR-17 adult bean, Ring 2, college, kitchen, cottage, hats & time-zone dial pack', () => {
  it('commits reproducible Blender script and source .blend file', () => {
    expect(existsSync(resolve(ROOT, 'assets-src/scripts/build_village_m5.py'))).toBe(true);
    expect(existsSync(resolve(ROOT, 'assets-src/blend/village_m5.blend'))).toBe(true);
  });

  it('exports jellybean_adult.glb within 1,200 tris and 45 KB with facial nodes, HatSocket, and HandSocket', () => {
    const glbPath = resolve(ROOT, 'public/assets/models/jellybean_adult.glb');
    expect(existsSync(glbPath)).toBe(true);

    const sizeBytes = statSync(glbPath).size;
    expect(sizeBytes).toBeGreaterThan(2048);
    expect(sizeBytes).toBeLessThanOrEqual(45 * 1024);

    const { gltf } = parseGlb(readFileSync(glbPath));
    const tris = countSceneTriangles(gltf);
    expect(tris).toBeGreaterThan(300);
    expect(tris).toBeLessThanOrEqual(1200);

    const nodes = gltf.nodes ?? [];
    const byName = (name: string) => nodes.find((n) => n.name === name);
    const childNames = (parent: GltfNode | undefined) =>
      (parent?.children ?? []).map((idx) => nodes[idx]?.name);

    const root = byName('jellybean_adult');
    assertIdentityRoot(root);

    const rootChildren = childNames(root);
    expect(rootChildren).toContain('Body');
    expect(rootChildren).toContain('Eyes');
    expect(rootChildren).toContain('Brows');
    expect(rootChildren).toContain('Mouth');
    expect(rootChildren).toContain('Cheeks');
    expect(rootChildren).toContain('HatSocket');
    expect(rootChildren).toContain('HandSocket');

    const bodyNode = byName('Body');
    expect(bodyNode?.mesh).toBeDefined();
    const bodyBounds = getMeshPositionBounds(gltf, bodyNode!.mesh!);
    // Feet rest strictly on Y = 0 ground plane and stand taller than the baby Larva
    expect(Math.abs(bodyBounds.min[1])).toBeLessThan(0.01);
    expect(bodyBounds.max[1]).toBeGreaterThan(0.7);

    const eyesChildren = childNames(byName('Eyes'));
    expect(eyesChildren).toContain('Eye_L');
    expect(eyesChildren).toContain('Eye_R');

    const browsChildren = childNames(byName('Brows'));
    expect(browsChildren).toContain('Brow_L');
    expect(browsChildren).toContain('Brow_R');
  });

  it('aligns HatSocket cleanly across grad_cap.glb and chef_hat.glb within 400 tris and 20 KB budgets', () => {
    const adult = parseGlb(readFileSync(resolve(ROOT, 'public/assets/models/jellybean_adult.glb')));
    const adultNodes = adult.gltf.nodes ?? [];
    const bodyNode = adultNodes.find((n) => n.name === 'Body');
    const hatSocket = adultNodes.find((n) => n.name === 'HatSocket');
    expect(bodyNode?.mesh).toBeDefined();
    expect(hatSocket?.translation).toBeDefined();

    const bodyBounds = getMeshPositionBounds(adult.gltf, bodyNode!.mesh!);
    const socketY = hatSocket!.translation![1];
    // HatSocket sits right at the top crown of the Adult Jelly Bean
    expect(socketY).toBeGreaterThan(bodyBounds.max[1] - 0.04);
    expect(socketY).toBeLessThanOrEqual(bodyBounds.max[1] + 0.01);

    for (const [filename, rootName, minCrownClearance] of [
      ['grad_cap.glb', 'grad_cap', 0.05],
      ['chef_hat.glb', 'chef_hat', 0.18],
    ] as const) {
      const glbPath = resolve(ROOT, 'public/assets/models', filename);
      expect(existsSync(glbPath), `missing ${filename}`).toBe(true);

      const sizeBytes = statSync(glbPath).size;
      expect(sizeBytes).toBeGreaterThan(512);
      expect(sizeBytes).toBeLessThanOrEqual(20 * 1024);

      const { gltf } = parseGlb(readFileSync(glbPath));
      const tris = countSceneTriangles(gltf);
      expect(tris).toBeGreaterThan(60);
      expect(tris).toBeLessThanOrEqual(400);

      const root = (gltf.nodes ?? []).find((n) => n.name === rootName);
      assertIdentityRoot(root);
      expect(root?.mesh).toBe(0);

      const bounds = getMeshPositionBounds(gltf, 0);
      // Hat collar extends slightly below socket origin (Y <= 0) to hug crown snugly with zero gap
      expect(bounds.min[1]).toBeLessThanOrEqual(0);
      expect(bounds.min[1]).toBeGreaterThan(-0.1);
      // Hat crown sits cleanly above the bean's top apex when parented to HatSocket at identity transform
      expect(socketY + bounds.max[1]).toBeGreaterThan(bodyBounds.max[1] + minCrownClearance);
    }
  });

  it('exports island_ring2.glb within 2,500 tris and 85 KB with 16 canonical Ring 2 plot pads', () => {
    const glbPath = resolve(ROOT, 'public/assets/models/island_ring2.glb');
    expect(existsSync(glbPath)).toBe(true);

    const sizeBytes = statSync(glbPath).size;
    expect(sizeBytes).toBeGreaterThan(2048);
    expect(sizeBytes).toBeLessThanOrEqual(85 * 1024);

    const { gltf } = parseGlb(readFileSync(glbPath));
    const totalTris = countSceneTriangles(gltf);
    expect(totalTris).toBeGreaterThan(1000);
    expect(totalTris).toBeLessThanOrEqual(2500);

    const nodes = gltf.nodes ?? [];
    const root = nodes.find((n) => n.name === 'island_ring2');
    assertIdentityRoot(root);

    const childNames = (root?.children ?? []).map((idx) => nodes[idx]?.name);
    for (let i = 19; i <= 34; i += 1) {
      expect(childNames).toContain(`plot_pad_${i}`);
      const padNode = nodes.find((n) => n.name === `plot_pad_${i}`);
      expect(padNode?.translation).toBeDefined();
      const [px, py, pz] = padNode!.translation!;
      expect(Math.abs(py)).toBeLessThan(0.01);
      expect(Math.hypot(px, pz)).toBeCloseTo(8.65, 1);
    }
  });

  it('docks island_ring2.glb flush around island_ring1.glb with zero seam gaps or Z-fighting', () => {
    const ring1 = parseGlb(readFileSync(resolve(ROOT, 'public/assets/models/island_ring1.glb')));
    const ring2 = parseGlb(readFileSync(resolve(ROOT, 'public/assets/models/island_ring2.glb')));

    const r1Root = (ring1.gltf.nodes ?? []).find((n) => n.name === 'island_ring1');
    const r2Root = (ring2.gltf.nodes ?? []).find((n) => n.name === 'island_ring2');
    expect(r1Root?.mesh).toBeDefined();
    expect(r2Root?.mesh).toBeDefined();

    const r1Pts = extractMeshPositions(ring1, r1Root!.mesh!);
    const r2Pts = extractMeshPositions(ring2, r2Root!.mesh!);

    // Deduplicate top-surface (Y ≈ 0) seam ring vertices around r ≈ 7.25m
    const dedup = (pts: Array<[number, number, number]>) => {
      const unique: Array<[number, number, number]> = [];
      for (const p of pts) {
        if (Math.abs(p[1]) > 1e-3) continue;
        const rad = Math.hypot(p[0], p[2]);
        if (rad < 6.9 || rad > 7.6) continue;
        if (!unique.some((q) => Math.hypot(p[0] - q[0], p[2] - q[2]) < 1e-3)) {
          unique.push(p);
        }
      }
      return unique;
    };

    const r1OuterSeam = dedup(r1Pts);
    const r2InnerSeam = dedup(r2Pts);
    expect(r1OuterSeam.length).toBe(24);
    expect(r2InnerSeam.length).toBe(24);

    for (const p2 of r2InnerSeam) {
      const minDist = Math.min(
        ...r1OuterSeam.map((p1) => Math.hypot(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2])),
      );
      expect(minDist).toBeLessThan(0.001);
    }

    // Ring 2 must have ZERO top-surface (Y ≈ 0) vertices inside Ring 1's plateau
    const r2FlatInteriorVerts = r2Pts.filter((p) => Math.abs(p[1]) < 1e-3 && Math.hypot(p[0], p[2]) < 6.9);
    expect(r2FlatInteriorVerts).toHaveLength(0);
  });

  it('exports kitchen_annex.glb, jelly_college.glb, and villager_cottage.glb within 1,500 tris and 65 KB', () => {
    for (const [filename, rootName, minHeight] of [
      ['kitchen_annex.glb', 'kitchen_annex', 1.3],
      ['jelly_college.glb', 'jelly_college', 1.6],
      ['villager_cottage.glb', 'villager_cottage', 1.2],
    ] as const) {
      const glbPath = resolve(ROOT, 'public/assets/models', filename);
      expect(existsSync(glbPath), `missing ${filename}`).toBe(true);

      const sizeBytes = statSync(glbPath).size;
      expect(sizeBytes).toBeGreaterThan(2048);
      expect(sizeBytes).toBeLessThanOrEqual(65 * 1024);

      const { gltf } = parseGlb(readFileSync(glbPath));
      const tris = countSceneTriangles(gltf);
      expect(tris).toBeGreaterThan(250);
      expect(tris).toBeLessThanOrEqual(1500);

      const root = (gltf.nodes ?? []).find((n) => n.name === rootName);
      assertIdentityRoot(root);
      expect(root?.mesh).toBeDefined();

      const bounds = getMeshPositionBounds(gltf, root!.mesh!);
      expect(Math.abs(bounds.min[1])).toBeLessThan(0.01);
      expect(bounds.max[1]).toBeGreaterThan(minHeight);
    }

    // Verify villager_cottage exposes distinct hinged FrontDoor & DoorstepSocket matching starter_house
    const { gltf: cottageGltf } = parseGlb(
      readFileSync(resolve(ROOT, 'public/assets/models/villager_cottage.glb')),
    );
    const nodes = cottageGltf.nodes ?? [];
    const root = nodes.find((n) => n.name === 'villager_cottage');
    const children = (root?.children ?? []).map((idx) => nodes[idx]);
    const frontDoor = children.find((n) => n?.name === 'FrontDoor');
    expect(frontDoor).toBeDefined();
    expect(frontDoor?.mesh).toBeDefined();
    expect(children.find((n) => n?.name === 'DoorstepSocket')).toBeDefined();
  });

  it('exports timezone_dial.glb within 1,500 tris and 65 KB with spinning DialCarousel child & 4 phone materials', () => {
    const glbPath = resolve(ROOT, 'public/assets/models/timezone_dial.glb');
    expect(existsSync(glbPath)).toBe(true);

    const sizeBytes = statSync(glbPath).size;
    expect(sizeBytes).toBeGreaterThan(2048);
    expect(sizeBytes).toBeLessThanOrEqual(65 * 1024);

    const { gltf } = parseGlb(readFileSync(glbPath));
    const tris = countSceneTriangles(gltf);
    expect(tris).toBeGreaterThan(300);
    expect(tris).toBeLessThanOrEqual(1500);

    const nodes = gltf.nodes ?? [];
    const root = nodes.find((n) => n.name === 'timezone_dial');
    assertIdentityRoot(root);
    expect(root?.mesh).toBeDefined();

    const baseBounds = getMeshPositionBounds(gltf, root!.mesh!);
    expect(Math.abs(baseBounds.min[1])).toBeLessThan(0.01);

    const children = (root?.children ?? []).map((idx) => nodes[idx]);
    const carousel = children.find((n) => n?.name === 'DialCarousel');
    expect(carousel).toBeDefined();
    expect(carousel?.mesh).toBeDefined();

    // Verify all 4 canonical timezone phones (Tokyo, London, New York, Honolulu) are present
    const matNames = (gltf.materials ?? []).map((m) => m.name);
    expect(matNames).toContain('phone_tokyo');
    expect(matNames).toContain('phone_london');
    expect(matNames).toContain('phone_newyork');
    expect(matNames).toContain('phone_honolulu');
  });

  it('renders 128x128 transparent RGBA studio PNG icons for all 8 PR-17 assets', () => {
    for (const iconName of [
      'jellybean_adult.png',
      'island_ring2.png',
      'kitchen_annex.png',
      'jelly_college.png',
      'villager_cottage.png',
      'grad_cap.png',
      'chef_hat.png',
      'timezone_dial.png',
    ]) {
      const iconPath = resolve(ROOT, 'public/assets/icons', iconName);
      expect(existsSync(iconPath), `missing ${iconName}`).toBe(true);
      const header = readPngHeader(iconPath);
      expect(header.width).toBe(128);
      expect(header.height).toBe(128);
      // PNG colorType 6 = Truecolour with alpha (RGBA)
      expect(header.colorType).toBe(6);
    }
  });
});
