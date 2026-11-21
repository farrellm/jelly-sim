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

/**
 * Counts evaluated scene triangles across all nodes (including instanced meshes
 * referenced by multiple nodes, such as Ring 1's 12 shared-mesh plot pads).
 */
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

describe('PR-14 island Ring 1, Quiet Space Corner, Dug Hole & Gumdrop asset pack', () => {
  it('commits reproducible Blender script and source .blend file', () => {
    expect(existsSync(resolve(ROOT, 'assets-src/scripts/build_space_m4.py'))).toBe(true);
    expect(existsSync(resolve(ROOT, 'assets-src/blend/space_m4.blend'))).toBe(true);
  });

  it('exports island_ring1.glb within 2,200 tris and 85 KB budgets with 12 canonical plot pads', () => {
    const glbPath = resolve(ROOT, 'public/assets/models/island_ring1.glb');
    expect(existsSync(glbPath)).toBe(true);

    const sizeBytes = statSync(glbPath).size;
    expect(sizeBytes).toBeGreaterThan(2048);
    expect(sizeBytes).toBeLessThanOrEqual(85 * 1024);

    const { gltf } = parseGlb(readFileSync(glbPath));
    const totalTris = countSceneTriangles(gltf);
    expect(totalTris).toBeGreaterThan(800);
    expect(totalTris).toBeLessThanOrEqual(2200);

    const nodes = gltf.nodes ?? [];
    const root = nodes.find((n) => n.name === 'island_ring1');
    assertIdentityRoot(root);

    const childNames = (root?.children ?? []).map((idx) => nodes[idx]?.name);
    for (let i = 7; i <= 18; i += 1) {
      expect(childNames).toContain(`plot_pad_${i}`);
      const padNode = nodes.find((n) => n.name === `plot_pad_${i}`);
      expect(padNode?.translation).toBeDefined();
      const [px, py, pz] = padNode!.translation!;
      // Plot pads rest flush on Y = 0 surface at ~5.75m ring radius
      expect(Math.abs(py)).toBeLessThan(0.01);
      expect(Math.hypot(px, pz)).toBeCloseTo(5.75, 1);
    }
  });

  it('docks island_ring1.glb flush around island_ring0.glb with zero seam gaps or Z-fighting', () => {
    const ring0 = parseGlb(readFileSync(resolve(ROOT, 'public/assets/models/island_ring0.glb')));
    const ring1 = parseGlb(readFileSync(resolve(ROOT, 'public/assets/models/island_ring1.glb')));

    const r0Root = (ring0.gltf.nodes ?? []).find((n) => n.name === 'island_ring0');
    const r1Root = (ring1.gltf.nodes ?? []).find((n) => n.name === 'island_ring1');
    expect(r0Root?.mesh).toBeDefined();
    expect(r1Root?.mesh).toBeDefined();

    const r0Pts = extractMeshPositions(ring0, r0Root!.mesh!);
    const r1Pts = extractMeshPositions(ring1, r1Root!.mesh!);

    // Deduplicate top-surface (Y ≈ 0) seam ring vertices around r ≈ 4.35m
    const dedup = (pts: Array<[number, number, number]>) => {
      const unique: Array<[number, number, number]> = [];
      for (const p of pts) {
        if (Math.abs(p[1]) > 1e-3) continue;
        const rad = Math.hypot(p[0], p[2]);
        if (rad < 4.0 || rad > 4.7) continue;
        if (!unique.some((q) => Math.hypot(p[0] - q[0], p[2] - q[2]) < 1e-3)) {
          unique.push(p);
        }
      }
      return unique;
    };

    const r0Seam = dedup(r0Pts);
    const r1Seam = dedup(r1Pts);
    expect(r0Seam.length).toBe(24);
    expect(r1Seam.length).toBe(24);

    // Every Ring 1 seam vertex matches its corresponding Ring 0 seam vertex within < 1mm
    for (const p1 of r1Seam) {
      const minDist = Math.min(
        ...r0Seam.map((p0) => Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2])),
      );
      expect(minDist).toBeLessThan(0.001);
    }

    // Ring 1 must have ZERO top-surface (Y ≈ 0) vertices inside Ring 0's inner plateau (no coplanar Z-fighting)
    const r1FlatInteriorVerts = r1Pts.filter((p) => Math.abs(p[1]) < 1e-3 && Math.hypot(p[0], p[2]) < 4.1);
    expect(r1FlatInteriorVerts).toHaveLength(0);
  });

  it('exports quiet_space_corner.glb within 1,200 tris and 65 KB with HammockBed and RestSocket', () => {
    const glbPath = resolve(ROOT, 'public/assets/models/quiet_space_corner.glb');
    expect(existsSync(glbPath)).toBe(true);

    const sizeBytes = statSync(glbPath).size;
    expect(sizeBytes).toBeGreaterThan(2048);
    expect(sizeBytes).toBeLessThanOrEqual(65 * 1024);

    const { gltf } = parseGlb(readFileSync(glbPath));
    const tris = countSceneTriangles(gltf);
    expect(tris).toBeGreaterThan(250);
    expect(tris).toBeLessThanOrEqual(1200);

    const nodes = gltf.nodes ?? [];
    const root = nodes.find((n) => n.name === 'quiet_space_corner');
    assertIdentityRoot(root);
    expect(root?.mesh).toBeDefined();

    const bounds = getMeshPositionBounds(gltf, root!.mesh!);
    expect(Math.abs(bounds.min[1])).toBeLessThan(0.01);
    expect(bounds.max[1]).toBeGreaterThan(1.3);

    const rootChildren = (root?.children ?? []).map((idx) => nodes[idx]);
    const hammock = rootChildren.find((n) => n?.name === 'HammockBed');
    expect(hammock).toBeDefined();
    expect(hammock?.mesh).toBeDefined();

    const hammockChildren = (hammock?.children ?? []).map((idx) => nodes[idx]);
    const restSocket = hammockChildren.find((n) => n?.name === 'RestSocket');
    expect(restSocket).toBeDefined();
  });

  it('exports dug_hole.glb and gumdrop.glb as instancing-ready single meshes <= 350 tris and <= 20 KB', () => {
    for (const [filename, rootName, minHeight] of [
      ['dug_hole.glb', 'dug_hole', 0.15],
      ['gumdrop.glb', 'gumdrop', 0.35],
    ] as const) {
      const glbPath = resolve(ROOT, 'public/assets/models', filename);
      expect(existsSync(glbPath), `missing ${filename}`).toBe(true);

      const sizeBytes = statSync(glbPath).size;
      expect(sizeBytes).toBeGreaterThan(512);
      expect(sizeBytes).toBeLessThanOrEqual(20 * 1024);

      const { gltf } = parseGlb(readFileSync(glbPath));
      const tris = countSceneTriangles(gltf);
      expect(tris).toBeGreaterThan(60);
      expect(tris).toBeLessThanOrEqual(350);

      expect(gltf.meshes?.length).toBe(1);
      const root = (gltf.nodes ?? []).find((n) => n.name === rootName);
      assertIdentityRoot(root);
      expect(root?.mesh).toBe(0);

      const bounds = getMeshPositionBounds(gltf, 0);
      expect(Math.abs(bounds.min[1])).toBeLessThan(0.01);
      expect(bounds.max[1]).toBeGreaterThan(minHeight);
    }

    // Verify gumdrop exposes separate candy body & sparkling sugar crystal material slots for per-flavor tinting
    const { gltf: gumdropGltf } = parseGlb(
      readFileSync(resolve(ROOT, 'public/assets/models/gumdrop.glb')),
    );
    const matNames = (gumdropGltf.materials ?? []).map((m) => m.name);
    expect(matNames).toContain('gumdrop_candy');
    expect(matNames).toContain('sugar_crystal');
  });

  it('renders 128x128 transparent RGBA studio PNG icons for all 4 PR-14 assets', () => {
    for (const iconName of [
      'island_ring1.png',
      'quiet_space_corner.png',
      'dug_hole.png',
      'gumdrop.png',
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
