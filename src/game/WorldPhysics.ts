import * as THREE from 'three';
import type { BuiltWorld, ChocolateZone } from './WorldBuilder';

export interface GroundResult {
  hit: boolean;
  y: number;
}

interface WalkableEntry {
  mesh: THREE.Mesh;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  isFlat: boolean;
  isDynamic: boolean;
}

const CELL_SIZE = 16;

export class WorldPhysics {
  private raycaster = new THREE.Raycaster();
  private downDir = new THREE.Vector3(0, -1, 0);
  private rayOrigin = new THREE.Vector3();
  private world: BuiltWorld;
  private grid = new Map<string, WalkableEntry[]>();

  readonly frameStats = {
    groundQueries: 0,
    flatFastHits: 0,
    slopeRaycasts: 0,
  };

  constructor(world: BuiltWorld) {
    this.world = world;
    this.buildSpatialGrid();
  }

  resetFrameStats(): void {
    this.frameStats.groundQueries = 0;
    this.frameStats.flatFastHits = 0;
    this.frameStats.slopeRaycasts = 0;
  }

  private buildSpatialGrid(): void {
    const scaleRoot = this.world.scaleTopMesh.parent ?? this.world.scaleTopMesh;
    const box = new THREE.Box3();
    const seen = new Set<THREE.Mesh>();

    for (const root of this.world.walkableMeshes) {
      root.updateMatrixWorld(true);
      root.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return;
        const mesh = obj as THREE.Mesh;
        if (seen.has(mesh)) return;
        seen.add(mesh);

        box.setFromObject(mesh);
        if (box.isEmpty()) return;

        let isDynamic = mesh === this.world.scaleTopMesh || mesh === scaleRoot;
        if (!isDynamic) {
          let p = mesh.parent;
          while (p) {
            if (p === scaleRoot) {
              isDynamic = true;
              break;
            }
            p = p.parent;
          }
        }

        const height = box.max.y - box.min.y;
        const entry: WalkableEntry = {
          mesh,
          minX: box.min.x,
          maxX: box.max.x,
          minY: box.min.y,
          maxY: box.max.y,
          minZ: box.min.z,
          maxZ: box.max.z,
          isFlat: !isDynamic && height < 2.2,
          isDynamic,
        };

        const cMinX = Math.floor(entry.minX / CELL_SIZE);
        const cMaxX = Math.floor(entry.maxX / CELL_SIZE);
        const cMinZ = Math.floor(entry.minZ / CELL_SIZE);
        const cMaxZ = Math.floor(entry.maxZ / CELL_SIZE);

        for (let cx = cMinX; cx <= cMaxX; cx++) {
          for (let cz = cMinZ; cz <= cMaxZ; cz++) {
            const key = `${cx},${cz}`;
            let bucket = this.grid.get(key);
            if (!bucket) {
              bucket = [];
              this.grid.set(key, bucket);
            }
            bucket.push(entry);
          }
        }
      });
    }
  }

  sampleGround(x: number, y: number, z: number, maxStepUp = 4.0): GroundResult {
    this.frameStats.groundQueries++;
    const cx = Math.floor(x / CELL_SIZE);
    const cz = Math.floor(z / CELL_SIZE);
    const entries = this.grid.get(`${cx},${cz}`);
    if (!entries || entries.length === 0) {
      return { hit: false, y: -999 };
    }

    const ceiling = y + maxStepUp;
    let bestY = -Infinity;
    let found = false;

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (x < entry.minX || x > entry.maxX || z < entry.minZ || z > entry.maxZ) {
        continue;
      }
      if (!entry.isDynamic && entry.minY > ceiling) {
        continue;
      }

      if (entry.isFlat) {
        if (entry.maxY <= ceiling && entry.maxY > bestY) {
          bestY = entry.maxY;
          found = true;
          this.frameStats.flatFastHits++;
        }
      } else {
        this.frameStats.slopeRaycasts++;
        this.rayOrigin.set(x, ceiling, z);
        this.raycaster.set(this.rayOrigin, this.downDir);
        const hits = this.raycaster.intersectObject(entry.mesh, false);
        if (hits.length > 0) {
          const hy = hits[0].point.y;
          if (hy <= ceiling && hy > bestY) {
            bestY = hy;
            found = true;
          }
        }
      }
    }

    return found ? { hit: true, y: bestY } : { hit: false, y: -999 };
  }

  sampleNearestSafePoint(x: number, z: number): THREE.Vector3 {
    const res = this.sampleGround(x, 80, z, 20);
    if (res.hit) return new THREE.Vector3(x, res.y, z);

    // Spiral search outward for nearest walkable tile
    for (let r = 8; r <= 120; r += 8) {
      for (let a = 0; a < 8; a++) {
        const ang = (a / 8) * Math.PI * 2;
        const tx = x + Math.cos(ang) * r;
        const tz = z + Math.sin(ang) * r;
        const test = this.sampleGround(tx, 80, tz, 20);
        if (test.hit) return new THREE.Vector3(tx, test.y, tz);
      }
    }
    return new THREE.Vector3(104.8, -31.0, 52.7);
  }

  resolveHorizontalObstacles(pos: THREE.Vector3, entityRadius: number, entityHeight: number): void {
    const eBottom = pos.y + 0.6;
    const eTop = pos.y + entityHeight;

    for (const obs of this.world.obstacles) {
      if (eTop < obs.minY || eBottom > obs.maxY - 0.5) continue;
      const dx = pos.x - obs.x;
      const dz = pos.z - obs.z;
      const minDist = entityRadius + obs.radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist && distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const push = minDist - dist;
        pos.x += (dx / dist) * push;
        pos.z += (dz / dist) * push;
      }
    }
  }

  getChocolateZone(pos: THREE.Vector3): ChocolateZone | null {
    for (const cz of this.world.chocolateZones) {
      if (cz.bounds.containsPoint(pos)) {
        return cz;
      }
    }
    return null;
  }
}
