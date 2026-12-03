import * as THREE from 'three';
import type { LoadedAssets } from './AssetLoader';
import { cloneModel, createJellyMaterial, toThreePos } from './AssetLoader';
import type { AudioManager } from './AudioManager';
import { JELLY_PURE_RGB } from './DataManager';
import type { Player } from './Player';
import type { JellyColorType, LevelData } from './types';
import type { BuiltWorld } from './WorldBuilder';
import type { WorldPhysics } from './WorldPhysics';

export interface JellyEntity {
  id: number;
  color: Exclude<JellyColorType, 'None'>;
  aiType: 'nonai' | 'wandering' | 'patrol';
  group: THREE.Group;
  mixer: THREE.AnimationMixer | null;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  targetPos: THREE.Vector3 | null;
  waypoints: THREE.Vector3[];
  wpIndex: number;
  wpForward: boolean;
  waitTimer: number;
  absorbing: boolean;
  absorbTimer: number;
  bobPhase: number;
}

const ALL_SPAWN_COLORS: Exclude<JellyColorType, 'None'>[] = [
  'Red',
  'Green',
  'Blue',
  'Cyan',
  'Magenta',
  'Yellow',
  'White',
];

export class JellyManager {
  readonly jellies: JellyEntity[] = [];
  private nextId = 1;
  private rootGroup = new THREE.Group();
  private materials: Record<string, THREE.MeshPhongMaterial> = {};

  private assets: LoadedAssets;
  private world: BuiltWorld;
  private physics: WorldPhysics;
  private audio: AudioManager;

  private readonly maxJellies = 65;
  private readonly absorbDuration = 0.6;
  private readonly absorbMaxSpeed = 30;
  private respawnTimer = 0;
  private readonly _toTarget = new THREE.Vector3();
  private readonly _toGoal = new THREE.Vector3();

  distanceCullingEnabled = true;
  readonly cullingStats = {
    total: 0,
    visible: 0,
    distanceCulled: 0,
    animActive: 0,
  };

  constructor(
    scene: THREE.Scene,
    assets: LoadedAssets,
    level: LevelData,
    world: BuiltWorld,
    physics: WorldPhysics,
    audio: AudioManager
  ) {
    this.assets = assets;
    this.world = world;
    this.physics = physics;
    this.audio = audio;

    this.rootGroup.name = 'EdibleJellies';
    scene.add(this.rootGroup);

    for (const c of ALL_SPAWN_COLORS) {
      this.materials[c] = createJellyMaterial(JELLY_PURE_RGB[c], 0.88);
    }

    this.spawnInitialJellies(level);
  }

  private spawnInitialJellies(level: LevelData): void {
    for (const j of level.jellies) {
      if (j.color === 'None') continue;
      const tp = toThreePos(j.pos);
      const ground = this.physics.sampleGround(tp.x, tp.y + 8, tp.z, 12);
      const spawnPos = new THREE.Vector3(
        tp.x,
        ground.hit ? ground.y : tp.y,
        tp.z
      );
      const wps = (j.waypoints ?? []).map((w) => {
        const tw = toThreePos(w);
        const g = this.physics.sampleGround(tw.x, tw.y + 10, tw.z, 12);
        return new THREE.Vector3(tw.x, g.hit ? g.y : tw.y, tw.z);
      });
      this.spawnOne(j.color, j.aiType, spawnPos, wps);
    }

    // Also add extra White & balanced color jellies around machines so player never gets stuck
    for (let i = 0; i < 8; i++) {
      const color = i % 4 === 0 ? 'White' : ALL_SPAWN_COLORS[i % ALL_SPAWN_COLORS.length];
      this.trySpawnRandomOnFloor(color);
    }
  }

  spawnOne(
    color: Exclude<JellyColorType, 'None'>,
    aiType: 'nonai' | 'wandering' | 'patrol',
    pos: THREE.Vector3,
    waypoints: THREE.Vector3[] = []
  ): JellyEntity {
    const grp = cloneModel(this.assets.models.enemy_jelly);
    grp.scale.setScalar(0.01);

    const mat = this.materials[color];
    grp.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.material = mat;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
      }
    });

    grp.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(grp);
    const visualOffsetY = -box.min.y;
    const holder = new THREE.Group();
    grp.position.y = visualOffsetY;
    holder.add(grp);
    holder.position.copy(pos);
    this.rootGroup.add(holder);

    let mixer: THREE.AnimationMixer | null = null;
    if (this.assets.enemyWalkAnim && aiType !== 'nonai') {
      mixer = new THREE.AnimationMixer(grp);
      const act = mixer.clipAction(this.assets.enemyWalkAnim);
      act.time = Math.random() * 1.5;
      act.play();
    }

    const entity: JellyEntity = {
      id: this.nextId++,
      color,
      aiType,
      group: holder,
      mixer,
      pos: holder.position,
      vel: new THREE.Vector3(),
      targetPos: null,
      waypoints,
      wpIndex: 0,
      wpForward: true,
      waitTimer: Math.random() * 1.2,
      absorbing: false,
      absorbTimer: 0,
      bobPhase: Math.random() * Math.PI * 2,
    };

    if (aiType === 'wandering') {
      entity.targetPos = this.pickWanderPoint(pos);
    } else if (aiType === 'patrol' && waypoints.length > 0) {
      entity.targetPos = waypoints[0].clone();
    }

    this.jellies.push(entity);
    return entity;
  }

  private pickWanderPoint(origin: THREE.Vector3): THREE.Vector3 {
    const b = this.world.mapBounds;
    for (let i = 0; i < 10; i++) {
      const rx = origin.x + (Math.random() * 2 - 1) * 45;
      const rz = origin.z + (Math.random() * 2 - 1) * 45;
      const cx = THREE.MathUtils.clamp(rx, b.minX + 12, b.maxX - 12);
      const cz = THREE.MathUtils.clamp(rz, b.minZ + 12, b.maxZ - 12);
      const g = this.physics.sampleGround(cx, 60, cz, 20);
      if (g.hit) return new THREE.Vector3(cx, g.y, cz);
    }
    return origin.clone();
  }

  private trySpawnRandomOnFloor(color: Exclude<JellyColorType, 'None'>): void {
    const b = this.world.mapBounds;
    for (let i = 0; i < 12; i++) {
      const x = THREE.MathUtils.lerp(b.minX + 15, b.maxX - 15, Math.random());
      const z = THREE.MathUtils.lerp(b.minZ + 15, b.maxZ - 15, Math.random());
      const g = this.physics.sampleGround(x, 60, z, 20);
      if (g.hit) {
        this.spawnOne(color, Math.random() < 0.4 ? 'wandering' : 'nonai', new THREE.Vector3(x, g.y, z));
        return;
      }
    }
  }

  reset(level: LevelData): void {
    for (const j of this.jellies) {
      this.rootGroup.remove(j.group);
    }
    this.jellies.length = 0;
    this.respawnTimer = 0;
    this.spawnInitialJellies(level);
  }

  update(dt: number, elapsed: number, player: Player, orthoSize = 9): void {
    if (dt <= 0) return;

    const playerPos = player.root.position;
    const absorbCenter = player.getAbsorbCenter();
    const triggerRadius = player.getCollisionRadius() + 1.65;

    // 1. Update machines (OverlapTriggerUI + Rotator every 10s)
    for (const m of this.world.machines) {
      m.timer += dt;
      if (!m.isRotating && m.timer >= 10.0) {
        m.timer = 0;
        m.isRotating = true;
        m.rotateElapsed = 0;
        m.spawnedOnce = false;
        const dist = playerPos.distanceTo(m.root.position);
        if (dist < 65) {
          this.audio.playSfx('machine', 2.5);
        }
      }
      if (m.isRotating) {
        m.rotateElapsed += dt;
        const t = Math.min(1, m.rotateElapsed / m.rotateDuration);
        const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        m.rotatorPart.rotation.z = m.baseRotZ + eased * Math.PI * 2;
        if (t >= 1) {
          m.isRotating = false;
          m.rotatorPart.rotation.z = m.baseRotZ;
          if (!m.spawnedOnce && this.jellies.length < this.maxJellies) {
            m.spawnedOnce = true;
            const ground = this.physics.sampleGround(m.spawnPos.x, m.spawnPos.y + 8, m.spawnPos.z, 12);
            const pos = new THREE.Vector3(
              m.spawnPos.x + (Math.random() - 0.5) * 4,
              ground.hit ? ground.y : m.spawnPos.y,
              m.spawnPos.z + (Math.random() - 0.5) * 4
            );
            this.spawnOne(m.color, 'wandering', pos);
          }
        }
      }
    }

    // 2. Background jelly replenishment (RandomJellySpawner)
    this.respawnTimer += dt;
    if (this.respawnTimer >= 2.5) {
      this.respawnTimer = 0;
      if (this.jellies.length < this.maxJellies) {
        const randColor = ALL_SPAWN_COLORS[Math.floor(Math.random() * ALL_SPAWN_COLORS.length)];
        this.trySpawnRandomOnFloor(randColor);
      }
    }

    // 3. Update every jelly (AI + JellyColliderAbsorb) with camera-aware distance culling
    const cullRadius = Math.max(55, orthoSize * 3.4);
    const animRadius = Math.max(45, orthoSize * 2.8);
    const bobRadius = Math.max(40, orthoSize * 2.4);
    const cullSq = cullRadius * cullRadius;
    const animSq = animRadius * animRadius;
    const bobSq = bobRadius * bobRadius;

    this.cullingStats.total = this.jellies.length;
    this.cullingStats.visible = 0;
    this.cullingStats.distanceCulled = 0;
    this.cullingStats.animActive = 0;

    for (let i = this.jellies.length - 1; i >= 0; i--) {
      const j = this.jellies[i];

      if (j.absorbing) {
        j.group.visible = true;
        this.cullingStats.visible++;
        if (j.mixer) {
          j.mixer.update(dt);
          this.cullingStats.animActive++;
        }
        j.absorbTimer += dt;
        const toTarget = this._toTarget.copy(absorbCenter).sub(j.pos);
        const dist = toTarget.length();
        const t = Math.min(1, j.absorbTimer / this.absorbDuration);
        const speed = THREE.MathUtils.lerp(2, this.absorbMaxSpeed, t * t);

        if (dist > 0.05) {
          toTarget.normalize();
          j.pos.addScaledVector(toTarget, speed * dt);
        }
        const shrink = Math.max(0.25, 1 - t * 0.65);
        j.group.scale.setScalar(shrink);

        if (j.absorbTimer >= this.absorbDuration || dist < 0.75) {
          player.onJellyAbsorbed(j.color);
          this.rootGroup.remove(j.group);
          this.jellies.splice(i, 1);
        }
        continue;
      }

      const dx = j.pos.x - playerPos.x;
      const dz = j.pos.z - playerPos.z;
      const distSq = dx * dx + dz * dz;

      if (this.distanceCullingEnabled && distSq > cullSq) {
        j.group.visible = false;
        this.cullingStats.distanceCulled++;
        continue;
      }
      j.group.visible = true;
      this.cullingStats.visible++;

      if (j.mixer && (!this.distanceCullingEnabled || distSq < animSq)) {
        j.mixer.update(dt);
        this.cullingStats.animActive++;
      }

      // Check collision/proximity with player to initiate absorb
      if (player.enabled && distSq <= triggerRadius * triggerRadius) {
        const dy = Math.abs(j.pos.y - playerPos.y);
        if (dy < player.getHeight() + 2.5) {
          j.absorbing = true;
          j.absorbTimer = 0;
          continue;
        }
      }

      // Idle cute jelly bobbing for nonai
      if (j.aiType === 'nonai') {
        if (!this.distanceCullingEnabled || distSq < bobSq) {
          const bob = 1 + Math.sin(elapsed * 3.5 + j.bobPhase) * 0.06;
          j.group.scale.set(1 / Math.sqrt(bob), bob, 1 / Math.sqrt(bob));
        }
        continue;
      }

      // Wandering / Patrol movement
      if (j.waitTimer > 0) {
        j.waitTimer -= dt;
        continue;
      }
      if (!j.targetPos) {
        if (j.aiType === 'wandering') j.targetPos = this.pickWanderPoint(j.pos);
        continue;
      }

      const toGoal = this._toGoal.set(j.targetPos.x - j.pos.x, 0, j.targetPos.z - j.pos.z);
      const dist = toGoal.length();
      if (dist < 1.2) {
        if (j.aiType === 'wandering') {
          j.waitTimer = 0.6 + Math.random() * 1.4;
          j.targetPos = this.pickWanderPoint(j.pos);
        } else if (j.aiType === 'patrol' && j.waypoints.length > 0) {
          j.waitTimer = 0.8;
          if (j.wpForward) {
            if (j.wpIndex >= j.waypoints.length - 1) {
              j.wpForward = false;
              j.wpIndex = Math.max(0, j.wpIndex - 1);
            } else {
              j.wpIndex++;
            }
          } else {
            if (j.wpIndex <= 0) {
              j.wpForward = true;
              j.wpIndex = Math.min(j.waypoints.length - 1, j.wpIndex + 1);
            } else {
              j.wpIndex--;
            }
          }
          j.targetPos = j.waypoints[j.wpIndex].clone();
        }
      } else {
        toGoal.normalize();
        const speed = 7.0;
        const nextX = j.pos.x + toGoal.x * speed * dt;
        const nextZ = j.pos.z + toGoal.z * speed * dt;
        const g = this.physics.sampleGround(nextX, j.pos.y + 2, nextZ, 5);
        if (g.hit && Math.abs(g.y - j.pos.y) < 5) {
          j.pos.set(nextX, g.y, nextZ);
          const yaw = Math.atan2(toGoal.x, toGoal.z);
          j.group.rotation.y = yaw;
        } else if (j.aiType === 'wandering') {
          j.targetPos = this.pickWanderPoint(j.pos);
        }
      }
    }
  }
}
