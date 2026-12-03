import * as THREE from 'three';
import type { LoadedAssets } from './AssetLoader';
import { cloneModel, createJellyMaterial, toThreePos, toThreeQuat } from './AssetLoader';
import { JELLY_PURE_RGB } from './DataManager';
import type { LevelData } from './types';

export interface SolidObstacle {
  x: number;
  z: number;
  minY: number;
  maxY: number;
  radius: number;
}

export interface MilkPuddleInstance {
  mesh: THREE.Group;
  position: THREE.Vector3;
  radius: number;
  active: boolean;
  respawnTimer: number;
  respawnTime: number;
}

export interface MachineInstance {
  color: 'Red' | 'Green' | 'Blue' | 'White';
  root: THREE.Group;
  rotatorPart: THREE.Object3D;
  spawnPos: THREE.Vector3;
  timer: number;
  isRotating: boolean;
  rotateElapsed: number;
  rotateDuration: number;
  baseRotZ: number;
  spawnedOnce: boolean;
}

export interface PuddingInstance {
  mesh: THREE.Group;
  position: THREE.Vector3;
  radius: number;
  baseScale: THREE.Vector3;
  wiggleTime: number;
}

export interface ChocolateZone {
  bounds: THREE.Box3;
  surfaceY: number;
  buoyancyForce: number;
  viscosity: number;
  flowForce: number;
  waveSpeed: number;
  waveForce: number;
}

export interface BuiltWorld {
  walkableMeshes: THREE.Object3D[];
  obstacles: SolidObstacle[];
  milkPuddles: MilkPuddleInstance[];
  machines: MachineInstance[];
  puddings: PuddingInstance[];
  chocolateZones: ChocolateZone[];
  chocolateVisual: THREE.Mesh | null;
  scaleBasePos: THREE.Vector3;
  scaleTopMesh: THREE.Object3D;
  scaleTopOriginalY: number;
  scaleTopPressedY: number;
  scaleRadius: number;
  arrowMesh: THREE.Group;
  mapBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  update: (dt: number, elapsed: number) => void;
  dispose: () => void;
}

const CANDY_COLORS = [0xff6b8b, 0xffd166, 0x06d6a0, 0x4cc9f0, 0xc77dff, 0xff9f1c];

export function buildWorld(
  scene: THREE.Scene,
  assets: LoadedAssets,
  level: LevelData
): BuiltWorld {
  const worldRoot = new THREE.Group();
  worldRoot.name = 'DessertWorld';
  scene.add(worldRoot);

  const walkableMeshes: THREE.Object3D[] = [];
  const obstacles: SolidObstacle[] = [];
  const milkPuddles: MilkPuddleInstance[] = [];
  const machines: MachineInstance[] = [];
  const puddings: PuddingInstance[] = [];
  const chocolateZones: ChocolateZone[] = [];

  // Shared materials using extracted Unity textures
  const cookieMat = new THREE.MeshStandardMaterial({
    map: assets.textures.cookie_albedo,
    normalMap: assets.textures.cookie_normal,
    roughness: 0.72,
    metalness: 0.05,
  });

  const mapObjMat = new THREE.MeshStandardMaterial({
    map: assets.textures.map_objects_albedo,
    normalMap: assets.textures.map_objects_normal,
    roughness: 0.52,
    metalness: 0.08,
  });

  const puddingMat = new THREE.MeshPhongMaterial({
    map: assets.textures.pudding_albedo,
    normalMap: assets.textures.pudding_normal,
    specular: new THREE.Color(0xfff0d0),
    shininess: 90,
  });

  const scaleMat = new THREE.MeshStandardMaterial({
    map: assets.textures.scale_albedo,
    normalMap: assets.textures.scale_normal,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: assets.textures.scale_emission,
    emissiveIntensity: 0.85,
    roughness: 0.35,
    metalness: 0.25,
  });

  const machineMat = new THREE.MeshStandardMaterial({
    map: assets.textures.machine_albedo,
    normalMap: assets.textures.machine_normal,
    roughness: 0.3,
    metalness: 0.35,
  });

  const mnmMat = new THREE.MeshStandardMaterial({
    map: assets.textures.mnm_albedo,
    roughness: 0.28,
    metalness: 0.1,
  });

  const milkMat = new THREE.MeshPhongMaterial({
    color: new THREE.Color(0xf7fbff),
    specular: new THREE.Color(0xffffff),
    shininess: 100,
    transparent: true,
    opacity: 0.92,
  });

  // 1. Main Plate (cookie terrain)
  const plateGroup = cloneModel(assets.models.plate);
  plateGroup.position.copy(toThreePos(level.plate.pos));
  plateGroup.quaternion.copy(toThreeQuat(level.plate.rot));
  plateGroup.scale.set(
    0.01 * level.plate.scale[0],
    0.01 * level.plate.scale[1],
    0.01 * level.plate.scale[2]
  );
  plateGroup.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.material = cookieMat;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
    }
  });
  worldRoot.add(plateGroup);
  walkableMeshes.push(plateGroup);

  // 2. Added Cookie Tiles
  for (const c of level.addedCookies) {
    const tile = cloneModel(assets.models.cookie_tile);
    tile.position.copy(toThreePos(c.pos));
    tile.quaternion.copy(toThreeQuat(c.rot));
    tile.scale.set(0.01 * c.scale[0], 0.01 * c.scale[1], 0.01 * c.scale[2]);
    tile.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.material = cookieMat;
        mesh.castShadow = false;
        mesh.receiveShadow = true;
      }
    });
    worldRoot.add(tile);
    walkableMeshes.push(tile);
  }

  worldRoot.updateMatrixWorld(true);
  plateGroup.traverse((o) => { o.matrixAutoUpdate = false; });
  for (const wm of walkableMeshes) {
    if (wm !== plateGroup) wm.traverse((o) => { o.matrixAutoUpdate = false; });
  }

  // Helper raycaster to snap ground-placed objects onto cookie tiles cleanly if needed
  const snapRay = new THREE.Raycaster();
  const findGroundY = (x: number, z: number, startY = 80): number | null => {
    snapRay.set(new THREE.Vector3(x, startY, z), new THREE.Vector3(0, -1, 0));
    const hits = snapRay.intersectObjects(walkableMeshes, true);
    return hits.length > 0 ? hits[0].point.y : null;
  };

  // Compute overall walkable bounds
  const worldBox = new THREE.Box3().setFromObject(worldRoot);
  const mapBounds = {
    minX: worldBox.min.x,
    maxX: worldBox.max.x,
    minZ: worldBox.min.z,
    maxZ: worldBox.max.z,
  };

  // 3. Weighing Scale Goal (저울.fbx)
  const scaleGroup = cloneModel(assets.models.scale);
  const scalePos = toThreePos(level.scalePlatform.pos);
  scaleGroup.position.copy(scalePos);
  scaleGroup.quaternion.copy(toThreeQuat(level.scalePlatform.rot));
  scaleGroup.scale.set(
    0.01 * level.scalePlatform.scale[0],
    0.01 * level.scalePlatform.scale[1],
    0.01 * level.scalePlatform.scale[2]
  );

  let scaleTopMesh: THREE.Object3D = scaleGroup;
  scaleGroup.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.material = scaleMat;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (mesh.name.includes('002')) {
        scaleTopMesh = mesh;
      }
    }
  });
  worldRoot.add(scaleGroup);
  walkableMeshes.push(scaleGroup);

  const scaleBox = new THREE.Box3().setFromObject(scaleGroup);
  const scaleCenter = new THREE.Vector3();
  scaleBox.getCenter(scaleCenter);
  const scaleSize = new THREE.Vector3();
  scaleBox.getSize(scaleSize);
  const scaleTopOriginalY = scaleTopMesh.position.y;
  // Local scale of scaleGroup is ~0.028, so 1 world unit sink = 1 / 0.028 local units
  const localScaleFactor = Math.max(0.001, scaleGroup.scale.y);
  const scaleTopPressedY = scaleTopOriginalY - 1.0 / localScaleFactor;

  // Floating Goal Arrow above the Scale (arrow.fbx)
  const arrowMesh = cloneModel(assets.models.arrow);
  arrowMesh.scale.setScalar(0.07);
  arrowMesh.position.set(scaleCenter.x, scaleBox.max.y + 4, scaleCenter.z);
  const arrowMat = new THREE.MeshStandardMaterial({
    color: 0xffd166,
    emissive: 0xff9f1c,
    emissiveIntensity: 0.7,
    roughness: 0.25,
  });
  arrowMesh.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = arrowMat;
  });
  worldRoot.add(arrowMesh);

  // 4. Chocolate River / Fluid Zones
  let chocolateVisual: THREE.Mesh | null = null;
  let chocolateBaseY = 0;
  const chocWaterData = level.chocolateZones.find((z) => z.name === 'ChocolateWater') ?? level.chocolateZones[0];
  if (chocWaterData) {
    const cPos = toThreePos(chocWaterData.pos);
    const w = Math.max(380, chocWaterData.scale[0] * 1.4);
    const d = Math.max(380, chocWaterData.scale[2] * 0.65);
    const geom = new THREE.PlaneGeometry(w, d, 1, 1);
    geom.rotateX(-Math.PI / 2);
    const chocMat = new THREE.MeshPhongMaterial({
      color: new THREE.Color(0x3f1d0d),
      emissive: new THREE.Color(0x1b0903),
      specular: new THREE.Color(0x8c5638),
      shininess: 85,
    });
    chocolateVisual = new THREE.Mesh(geom, chocMat);
    chocolateBaseY = cPos.y + 1.5;
    chocolateVisual.position.set(
      (mapBounds.minX + mapBounds.maxX) * 0.5,
      chocolateBaseY,
      (mapBounds.minZ + mapBounds.maxZ) * 0.5
    );
    chocolateVisual.receiveShadow = true;
    worldRoot.add(chocolateVisual);

    const fluidBounds = new THREE.Box3(
      new THREE.Vector3(mapBounds.minX - 60, cPos.y - 25, mapBounds.minZ - 60),
      new THREE.Vector3(mapBounds.maxX + 60, cPos.y + 6, mapBounds.maxZ + 60)
    );
    chocolateZones.push({
      bounds: fluidBounds,
      surfaceY: chocolateVisual.position.y,
      buoyancyForce: 28,
      viscosity: 6,
      flowForce: 8,
      waveSpeed: 2.2,
      waveForce: 3.5,
    });
  }

  // 5. Jelly Dispenser Machines (machine_red/green/blue/white)
  for (const m of level.machines) {
    const mGroup = cloneModel(assets.models.machine);
    const pos = toThreePos(m.pos);
    // Ensure machine sits on a solid cookie surface if slightly off-edge
    const gy = findGroundY(pos.x, pos.z, pos.y + 15);
    if (gy === null) {
      const support = cloneModel(assets.models.cookie_tile);
      support.position.set(pos.x, pos.y - 0.6, pos.z);
      support.scale.set(0.016, 0.016, 0.016);
      support.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          (o as THREE.Mesh).material = cookieMat;
          (o as THREE.Mesh).receiveShadow = true;
        }
      });
      worldRoot.add(support);
      walkableMeshes.push(support);
    }

    mGroup.position.copy(pos);
    mGroup.quaternion.copy(toThreeQuat(m.rot));
    mGroup.scale.set(0.01 * m.scale[0], 0.01 * m.scale[1], 0.01 * m.scale[2]);

    const jellyOrbMat = createJellyMaterial(JELLY_PURE_RGB[m.color], 0.92);
    let rotatorPart: THREE.Object3D = mGroup;
    mGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        if (mesh.name.includes('Sphere') || mesh.name.includes('구체')) {
          mesh.material = jellyOrbMat;
          mesh.castShadow = false;
          mesh.receiveShadow = false;
        } else {
          mesh.material = machineMat;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
        if (mesh.name === '실린더002' || mesh.name === '실린더004') {
          rotatorPart = mesh;
        }
      }
    });
    worldRoot.add(mGroup);

    const mBox = new THREE.Box3().setFromObject(mGroup);
    const mCenter = new THREE.Vector3();
    mBox.getCenter(mCenter);
    const mSize = new THREE.Vector3();
    mBox.getSize(mSize);
    obstacles.push({
      x: mCenter.x,
      z: mCenter.z,
      minY: mBox.min.y,
      maxY: mBox.max.y,
      radius: Math.max(mSize.x, mSize.z) * 0.36,
    });

    const spawnOffset = new THREE.Vector3(0, 0, Math.max(mSize.z * 0.55, 8));
    spawnOffset.applyQuaternion(mGroup.quaternion);

    machines.push({
      color: m.color,
      root: mGroup,
      rotatorPart,
      spawnPos: new THREE.Vector3(
        mCenter.x + spawnOffset.x,
        pos.y + 3,
        mCenter.z + spawnOffset.z
      ),
      timer: Math.random() * 4,
      isRotating: false,
      rotateElapsed: 0,
      rotateDuration: 1.2,
      baseRotZ: rotatorPart.rotation.z,
      spawnedOnce: false,
    });
  }

  // 6. Milk Puddles (milk.fbx)
  for (const mp of level.milkPuddles) {
    const milkGroup = cloneModel(assets.models.milk);
    const pos = toThreePos(mp.pos);
    milkGroup.position.copy(pos);
    milkGroup.quaternion.copy(toThreeQuat(mp.rot));
    milkGroup.scale.set(0.01 * mp.scale[0], 0.01 * mp.scale[1], 0.01 * mp.scale[2]);
    milkGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const mesh = o as THREE.Mesh;
        mesh.material = milkMat;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    worldRoot.add(milkGroup);
    const box = new THREE.Box3().setFromObject(milkGroup);
    const sz = new THREE.Vector3();
    box.getSize(sz);
    milkPuddles.push({
      mesh: milkGroup,
      position: pos.clone(),
      radius: Math.max(sz.x, sz.z, 6) * 0.55,
      active: true,
      respawnTimer: 0,
      respawnTime: 7.0,
    });
  }

  // 7. Dessert Props
  level.props.forEach((pr, idx) => {
    const modelSrc = assets.models[pr.kind];
    if (!modelSrc) return;
    const propGroup = cloneModel(modelSrc);
    propGroup.position.copy(toThreePos(pr.pos));
    propGroup.quaternion.copy(toThreeQuat(pr.rot));
    propGroup.scale.set(0.01 * pr.scale[0], 0.01 * pr.scale[1], 0.01 * pr.scale[2]);

    const mat =
      pr.kind === 'pudding1' || pr.kind === 'pudding2'
        ? puddingMat
        : pr.kind === 'chocoball'
          ? mnmMat
          : pr.kind === 'candy'
            ? new THREE.MeshStandardMaterial({
                color: CANDY_COLORS[idx % CANDY_COLORS.length],
                roughness: 0.25,
                metalness: 0.05,
              })
            : mapObjMat;

    const isPudding = pr.kind === 'pudding1' || pr.kind === 'pudding2';
    propGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const mesh = o as THREE.Mesh;
        mesh.material = mat;
        mesh.castShadow = false;
        mesh.receiveShadow = true;
      }
    });
    worldRoot.add(propGroup);
    propGroup.updateMatrixWorld(true);

    const pBox = new THREE.Box3().setFromObject(propGroup);
    const pCenter = new THREE.Vector3();
    pBox.getCenter(pCenter);
    const pSize = new THREE.Vector3();
    pBox.getSize(pSize);

    if (pSize.y >= 6) {
      propGroup.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true;
      });
    }

    if (isPudding) {
      puddings.push({
        mesh: propGroup,
        position: pCenter.clone(),
        radius: Math.max(pSize.x, pSize.z) * 0.55,
        baseScale: propGroup.scale.clone(),
        wiggleTime: 0,
      });
    } else {
      propGroup.traverse((o) => {
        o.matrixAutoUpdate = false;
      });
    }

    // Large tall props act as obstacles
    if (pSize.y > 2.5 && pSize.x < 40 && pSize.z < 40) {
      obstacles.push({
        x: pCenter.x,
        z: pCenter.z,
        minY: pBox.min.y,
        maxY: pBox.max.y,
        radius: Math.min(Math.max(pSize.x, pSize.z) * 0.38, 8),
      });
    }
  });

  const update = (dt: number, elapsed: number) => {
    // Arrow bobbing & spinning above Scale goal
    arrowMesh.position.y = scaleBox.max.y + 4.5 + Math.sin(elapsed * 3.0) * 1.1;
    arrowMesh.rotation.y += dt * 1.6;

    // Gentle uniform chocolate wave bob
    if (chocolateVisual) {
      chocolateVisual.position.y = chocolateBaseY + Math.sin(elapsed * 1.6) * 0.28;
    }

    // Milk puddle respawn timers
    for (const mp of milkPuddles) {
      if (!mp.active) {
        mp.respawnTimer -= dt;
        if (mp.respawnTimer <= 0) {
          mp.active = true;
          mp.mesh.visible = true;
        }
      } else {
        mp.mesh.rotation.y += dt * 0.6;
      }
    }

    // Pudding wiggle springs
    for (const p of puddings) {
      if (p.wiggleTime > 0) {
        p.wiggleTime = Math.max(0, p.wiggleTime - dt);
        const amp = (p.wiggleTime / 0.8) * 0.22;
        const s = Math.sin(p.wiggleTime * 28) * amp;
        p.mesh.scale.set(
          p.baseScale.x * (1 + s),
          p.baseScale.y * (1 - s * 1.15),
          p.baseScale.z * (1 + s)
        );
      } else {
        p.mesh.scale.copy(p.baseScale);
      }
    }
  };

  const dispose = () => {
    scene.remove(worldRoot);
  };

  return {
    walkableMeshes,
    obstacles,
    milkPuddles,
    machines,
    puddings,
    chocolateZones,
    chocolateVisual,
    scaleBasePos: scaleCenter,
    scaleTopMesh,
    scaleTopOriginalY,
    scaleTopPressedY,
    scaleRadius: Math.max(scaleSize.x, scaleSize.z) * 0.45,
    arrowMesh,
    mapBounds,
    update,
    dispose,
  };
}
