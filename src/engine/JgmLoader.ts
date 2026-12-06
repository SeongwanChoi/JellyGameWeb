import { convertTangent, convertTriangles } from './UnitySpace.ts';
import type { Vec3 } from './Math3D.ts';

export interface Submesh {
  first: number;
  count: number;
}

/** Interleaved vertex stride = 12 floats (48 bytes): pos(3), uv(2), normal(3), tangent(4). */
export const VERTEX_STRIDE_FLOATS = 12;

export interface Geometry {
  vertexCount: number;
  vertices: Float32Array;
  indices: Uint32Array;
  submeshes: Submesh[];
  boundsMin: Vec3;
  boundsMax: Vec3;
}

const JGM1_MAGIC = 0x314d474a;

export function parseJgm(buffer: ArrayBuffer, label = ''): Geometry {
  const view = new DataView(buffer);
  let offset = 0;

  const readU32 = (): number => {
    const v = view.getUint32(offset, true);
    offset += 4;
    return v;
  };
  const readF32 = (): number => {
    const v = view.getFloat32(offset, true);
    offset += 4;
    return v;
  };
  const readCount = (max: number): number => {
    const c = readU32();
    if (c > max) {
      throw new Error(`Invalid JGM1 array size ${c} (${label})`);
    }
    return c;
  };

  const magic = readU32();
  if (magic !== JGM1_MAGIC) {
    throw new Error(`Expected JGM1 magic header, got 0x${magic.toString(16)} (${label})`);
  }

  const vertexCount = readCount(10_000_000);
  const vertices = new Float32Array(vertexCount * VERTEX_STRIDE_FLOATS);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let i = 0; i < vertexCount; i++) {
    const x = readF32();
    const y = readF32();
    const z = -readF32();
    const base = i * VERTEX_STRIDE_FLOATS;
    vertices[base + 0] = x;
    vertices[base + 1] = y;
    vertices[base + 2] = z;
    // Default normal (0, 1, 0) and tangent (1, 0, 0, 1) match StageAsset.h defaults
    vertices[base + 5] = 0;
    vertices[base + 6] = 1;
    vertices[base + 7] = 0;
    vertices[base + 8] = 1;
    vertices[base + 9] = 0;
    vertices[base + 10] = 0;
    vertices[base + 11] = 1;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const normalCount = readCount(vertexCount);
  for (let i = 0; i < normalCount; i++) {
    const nx = readF32();
    const ny = readF32();
    const nz = -readF32();
    const base = i * VERTEX_STRIDE_FLOATS;
    vertices[base + 5] = nx;
    vertices[base + 6] = ny;
    vertices[base + 7] = nz;
  }

  const tangentCount = readCount(vertexCount);
  for (let i = 0; i < tangentCount; i++) {
    const [tx, ty, tz, tw] = convertTangent(readF32(), readF32(), readF32(), readF32());
    const base = i * VERTEX_STRIDE_FLOATS;
    vertices[base + 8] = tx;
    vertices[base + 9] = ty;
    vertices[base + 10] = tz;
    vertices[base + 11] = tw;
  }

  for (let channel = 0; channel < 8; channel++) {
    const size = readCount(vertexCount);
    if (channel === 0) {
      for (let i = 0; i < size; i++) {
        const base = i * VERTEX_STRIDE_FLOATS;
        vertices[base + 3] = readF32();
        vertices[base + 4] = readF32();
        offset += 8;
      }
    } else {
      offset += size * 16;
    }
  }

  const colorCount = readCount(vertexCount);
  offset += colorCount * 16;

  const submeshCount = readCount(1024);
  const submeshes: Submesh[] = [];
  const submeshIndexArrays: Uint32Array[] = [];
  let totalIndices = 0;

  for (let s = 0; s < submeshCount; s++) {
    const topology = readU32();
    if (topology !== 0) {
      throw new Error(`Expected triangle topology 0, got ${topology} (${label})`);
    }
    const count = readCount(30_000_000);
    if (count % 3 !== 0) {
      throw new Error(`Incomplete triangle in index buffer (${label})`);
    }
    const idx = new Uint32Array(count);
    for (let k = 0; k < count; k++) {
      const vIdx = readU32();
      if (vIdx >= vertexCount) {
        throw new Error(`Mesh index ${vIdx} outside vertex buffer ${vertexCount} (${label})`);
      }
      idx[k] = vIdx;
    }
    convertTriangles(idx);
    submeshes.push({ first: totalIndices, count });
    submeshIndexArrays.push(idx);
    totalIndices += count;
  }

  const indices = new Uint32Array(totalIndices);
  let cursor = 0;
  for (const arr of submeshIndexArrays) {
    indices.set(arr, cursor);
    cursor += arr.length;
  }

  return {
    vertexCount,
    vertices,
    indices,
    submeshes,
    boundsMin: vertexCount > 0 ? { x: minX, y: minY, z: minZ } : { x: 0, y: 0, z: 0 },
    boundsMax: vertexCount > 0 ? { x: maxX, y: maxY, z: maxZ } : { x: 0, y: 0, z: 0 },
  };
}

export function computeBounds(vertices: Float32Array, vertexCount: number): { min: Vec3; max: Vec3 } {
  if (vertexCount === 0) {
    return { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
  }
  let minX = vertices[0], minY = vertices[1], minZ = vertices[2];
  let maxX = minX, maxY = minY, maxZ = minZ;
  for (let i = 1; i < vertexCount; i++) {
    const base = i * VERTEX_STRIDE_FLOATS;
    const x = vertices[base];
    const y = vertices[base + 1];
    const z = vertices[base + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
  };
}
