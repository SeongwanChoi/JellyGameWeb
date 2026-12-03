import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { RGB } from './types';

const TINY_PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

export interface LoadedAssets {
  models: Record<string, THREE.Group>;
  textures: Record<string, THREE.Texture>;
  playerAnims: {
    idle: THREE.AnimationClip | null;
    walk: THREE.AnimationClip | null;
    jump: THREE.AnimationClip | null;
    fail: THREE.AnimationClip | null;
  };
  enemyWalkAnim: THREE.AnimationClip | null;
}

const MODEL_NAMES = [
  'heartbear_walk',
  'heartbear_idle',
  'heartbear_jump',
  'heartbear_fail',
  'enemy_jelly',
  'cookie_tile',
  'scale',
  'plate',
  'machine',
  'milk',
  'arrow',
  'bread',
  'candy',
  'caramel',
  'chocoball',
  'cookie1',
  'cookie3',
  'cookie_round',
  'donnut',
  'dubai',
  'maka',
  'mashmellow1',
  'mashmellow2',
  'muffin',
  'oreo',
  'pancake',
  'pretzel',
  'pudding1',
  'pudding2',
  'stick_candy',
  'suger',
  'tang',
];

const TEXTURE_FILES: Record<string, { path: string; srgb: boolean }> = {
  cookie_albedo: { path: '/assets/textures/cookie_albedo.png', srgb: true },
  cookie_normal: { path: '/assets/textures/cookie_normal.png', srgb: false },
  map_objects_albedo: { path: '/assets/textures/map_objects_albedo.png', srgb: true },
  map_objects_normal: { path: '/assets/textures/map_objects_normal.png', srgb: false },
  scale_albedo: { path: '/assets/textures/scale_albedo.png', srgb: true },
  scale_emission: { path: '/assets/textures/scale_emission.png', srgb: true },
  scale_normal: { path: '/assets/textures/scale_normal.png', srgb: false },
  machine_albedo: { path: '/assets/textures/machine_albedo.png', srgb: true },
  machine_normal: { path: '/assets/textures/machine_normal.png', srgb: false },
  pudding_albedo: { path: '/assets/textures/pudding_albedo.png', srgb: true },
  pudding_normal: { path: '/assets/textures/pudding_normal.png', srgb: false },
  mnm_albedo: { path: '/assets/textures/mnm_albedo.png', srgb: true },
  sphere_candy_albedo: { path: '/assets/textures/sphere_candy_albedo.png', srgb: true },
};

export async function loadAllAssets(
  onProgress?: (progress: number, label: string) => void
): Promise<LoadedAssets> {
  // Intercept embedded FBX texture references so FBXLoader never fires 404 fetches
  const loadingManager = new THREE.LoadingManager();
  loadingManager.setURLModifier((url) => {
    if (/\.(png|jpg|jpeg|tga|bmp)$/i.test(url) && !url.startsWith('/assets/')) {
      return TINY_PIXEL;
    }
    return url;
  });

  const fbxLoader = new FBXLoader(loadingManager);
  const texLoader = new THREE.TextureLoader();

  const models: Record<string, THREE.Group> = {};
  const textures: Record<string, THREE.Texture> = {};

  const texEntries = Object.entries(TEXTURE_FILES);
  const totalCount = texEntries.length + MODEL_NAMES.length;
  let completed = 0;

  const bump = (label: string) => {
    completed++;
    onProgress?.(completed / totalCount, label);
  };

  await Promise.all(
    texEntries.map(async ([key, info]) => {
      const tex = await texLoader.loadAsync(info.path);
      if (info.srgb) {
        tex.colorSpace = THREE.SRGBColorSpace;
      }
      tex.needsUpdate = true;
      textures[key] = tex;
      bump(`텍스처 불러오는 중 (${key})`);
    })
  );

  // Load FBX models in small batches to keep UI responsive
  const BATCH = 4;
  for (let i = 0; i < MODEL_NAMES.length; i += BATCH) {
    const slice = MODEL_NAMES.slice(i, i + BATCH);
    await Promise.all(
      slice.map(async (name) => {
        const grp = await fbxLoader.loadAsync(`/assets/models/${name}.fbx`);
        models[name] = grp;
        bump(`모델 불러오는 중 (${name})`);
      })
    );
  }

  return {
    models,
    textures,
    playerAnims: {
      idle: models.heartbear_idle?.animations[0] ?? null,
      walk: models.heartbear_walk?.animations[0] ?? null,
      jump: models.heartbear_jump?.animations[0] ?? null,
      fail: models.heartbear_fail?.animations[0] ?? null,
    },
    enemyWalkAnim: models.enemy_jelly?.animations[0] ?? null,
  };
}

export function cloneModel(src: THREE.Group): THREE.Group {
  return SkeletonUtils.clone(src) as THREE.Group;
}

export function createJellyMaterial(rgb: RGB, opacity = 0.88): THREE.MeshPhongMaterial {
  const color = new THREE.Color(rgb.r / 255, rgb.g / 255, rgb.b / 255);
  const specular = color.clone().lerp(new THREE.Color(1, 1, 1), 0.75);
  return new THREE.MeshPhongMaterial({
    color,
    emissive: color.clone().multiplyScalar(0.16),
    specular,
    shininess: 110,
    transparent: true,
    opacity,
  });
}

export function toThreePos(p: [number, number, number]): THREE.Vector3 {
  return new THREE.Vector3(-p[0], p[1], p[2]);
}

export function toThreeQuat(q: [number, number, number, number]): THREE.Quaternion {
  return new THREE.Quaternion(q[0], -q[1], -q[2], q[3]).normalize();
}
