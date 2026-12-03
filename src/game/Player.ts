import * as THREE from 'three';
import type { LoadedAssets } from './AssetLoader';
import { cloneModel, createJellyMaterial, toThreePos } from './AssetLoader';
import type { AudioManager } from './AudioManager';
import type { CameraController } from './CameraController';
import {
  addRGB,
  DataManager,
  JELLY_PURE_RGB,
} from './DataManager';
import type { JellyColorType, LevelData, RGB } from './types';
import type { BuiltWorld } from './WorldBuilder';
import type { WorldPhysics } from './WorldPhysics';

export interface PlayerCallbacks {
  onHudUpdate: () => void;
  onToast: (message: string, color?: string) => void;
  onTargetColorReached: (reached: boolean) => void;
}

export class Player {
  readonly root = new THREE.Group();
  private visualPivot = new THREE.Group();
  private model: THREE.Group;
  private material: THREE.MeshPhongMaterial;
  private mixer: THREE.AnimationMixer;
  private actions: {
    idle: THREE.AnimationAction | null;
    walk: THREE.AnimationAction | null;
    jump: THREE.AnimationAction | null;
    fail: THREE.AnimationAction | null;
  };
  private activeAction: THREE.AnimationAction | null = null;

  // Physics / FSM state (ported from PlayerController.cs & heart bear prefab)
  private baseMoveSpeed = 14.0;
  moveSpeed = 14.0;
  readonly rotateSpeed = 12.0;
  readonly originalJumpForce = 10.0;
  jumpForce = 10.0;
  readonly gravity = -20.0;
  readonly terminalVelocity = -53.0;

  verticalVelocity = 0;
  isGrounded = false;
  enabled = true;

  private keys = new Set<string>();
  private jumpQueued = false;
  private state: 'idle' | 'move' | 'jump' | 'fail' = 'idle';

  // Visual color blend
  private currentRgb: RGB = { r: 255, g: 255, b: 255 };
  private colorTween: {
    start: RGB;
    target: RGB;
    elapsed: number;
    duration: number;
  } | null = null;

  // Scale queue (PlayerScaleController.cs)
  private currentScaleValue = 2;
  private scaleQueue: Array<() => void> = [];
  private scaleTween: {
    start: number;
    target: number;
    elapsed: number;
    duration: number;
    onDone?: () => void;
  } | null = null;

  // Squash & stretch jelly wobble (SoftBody3D visual equivalent)
  private squashY = 1.0;
  private squashVel = 0.0;
  private wobblePhase = 0;

  // Chocolate wave timer
  private chocDir = new THREE.Vector3(1, 0, 0);
  private chocDirTimer = 0;

  // Reusable scratch math objects to avoid per-frame GC
  private readonly _moveDir = new THREE.Vector3();
  private readonly _upAxis = new THREE.Vector3(0, 1, 0);
  private readonly _targetQ = new THREE.Quaternion();
  private readonly _scratchColor = new THREE.Color();
  private readonly _whiteColor = new THREE.Color(1, 1, 1);

  private scene: THREE.Scene;
  private data: DataManager;
  private audio: AudioManager;
  private cameraCtrl: CameraController;
  private physics: WorldPhysics;
  private world: BuiltWorld;
  private callbacks: PlayerCallbacks;

  private blobShadow: THREE.Mesh;
  private blobShadowMat: THREE.MeshBasicMaterial;
  private blobShadowTex: THREE.CanvasTexture;
  private lastGroundY = 0;

  private modelMinY = 0;
  private modelBaseHeight = 1.76;

  constructor(
    scene: THREE.Scene,
    assets: LoadedAssets,
    level: LevelData,
    data: DataManager,
    audio: AudioManager,
    cameraCtrl: CameraController,
    physics: WorldPhysics,
    world: BuiltWorld,
    callbacks: PlayerCallbacks
  ) {
    this.scene = scene;
    this.data = data;
    this.audio = audio;
    this.cameraCtrl = cameraCtrl;
    this.physics = physics;
    this.world = world;
    this.callbacks = callbacks;

    this.model = cloneModel(assets.models.heartbear_walk);
    this.model.scale.setScalar(0.01);

    this.material = createJellyMaterial(data.initialViewColor, 0.9);
    this.model.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.material = this.material;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
      }
    });

    // Align bear feet cleanly at y = 0 of root
    this.model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.model);
    this.modelMinY = box.min.y;
    this.modelBaseHeight = Math.max(1.2, box.max.y - box.min.y);
    this.model.position.y = -this.modelMinY;

    this.visualPivot.add(this.model);
    this.root.add(this.visualPivot);
    scene.add(this.root);

    // Lightweight procedural Blob Shadow (1 quad/circle, no shadow map pass needed)
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 64;
    shadowCanvas.height = 64;
    const sCtx = shadowCanvas.getContext('2d')!;
    const grad = sCtx.createRadialGradient(32, 32, 4, 32, 32, 30);
    grad.addColorStop(0, 'rgba(35, 16, 8, 0.72)');
    grad.addColorStop(0.65, 'rgba(35, 16, 8, 0.30)');
    grad.addColorStop(1, 'rgba(35, 16, 8, 0)');
    sCtx.fillStyle = grad;
    sCtx.fillRect(0, 0, 64, 64);

    this.blobShadowTex = new THREE.CanvasTexture(shadowCanvas);
    this.blobShadowMat = new THREE.MeshBasicMaterial({
      map: this.blobShadowTex,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const shadowGeo = new THREE.CircleGeometry(1.0, 16);
    shadowGeo.rotateX(-Math.PI / 2);
    this.blobShadow = new THREE.Mesh(shadowGeo, this.blobShadowMat);
    this.blobShadow.renderOrder = 1;
    this.blobShadow.frustumCulled = false;
    scene.add(this.blobShadow);

    // Animations
    this.mixer = new THREE.AnimationMixer(this.model);
    const clip = (c: THREE.AnimationClip | null) =>
      c ? this.mixer.clipAction(c) : null;
    this.actions = {
      idle: clip(assets.playerAnims.idle),
      walk: clip(assets.playerAnims.walk),
      jump: clip(assets.playerAnims.jump),
      fail: clip(assets.playerAnims.fail),
    };
    if (this.actions.jump) {
      this.actions.jump.setLoop(THREE.LoopOnce, 1);
      this.actions.jump.clampWhenFinished = true;
    }
    if (this.actions.fail) {
      this.actions.fail.setLoop(THREE.LoopOnce, 1);
      this.actions.fail.clampWhenFinished = true;
    }
    this.playAnim('idle');

    this.resetPositionAndState(level);
    this.bindInput();
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (!this.enabled) return;
    const code = e.code;
    this.keys.add(code);

    if (code === 'Space' && this.isGrounded) {
      this.jumpQueued = true;
    } else if (code === 'KeyR') {
      this.handleReset();
    } else if (code === 'Digit1') {
      this.setScaleLevelDirect(1);
    } else if (code === 'Digit2') {
      this.setScaleLevelDirect(2);
    } else if (code === 'Digit3') {
      this.setScaleLevelDirect(3);
    } else if (code === 'Digit4') {
      this.setScaleLevelDirect(4);
    } else if (code === 'Digit5') {
      this.setScaleLevelDirect(5);
    } else if (code === 'KeyO') {
      // Debug shortcut from ClearJudge.cs
      this.data.systemCurrentColor = { ...this.data.thisGameRangeRule.color };
      this.data.currentColor = { ...this.data.thisGameRangeRule.color };
      this.startColorBlend(this.data.currentColor, 0.25);
      this.setScaleLevelDirect(this.data.targetScaleLevel);
      this.callbacks.onTargetColorReached(true);
      this.callbacks.onToast('목표 상태 적용됨! 저울로 이동하세요', '#ffe066');
      this.callbacks.onHudUpdate();
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onBlur = () => {
    this.keys.clear();
  };

  private bindInput(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.audio.stopWalking();
    this.scene.remove(this.blobShadow);
    this.blobShadow.geometry.dispose();
    this.blobShadowMat.dispose();
    this.blobShadowTex.dispose();
  }

  private updateBlobShadow(groundY: number): void {
    const heightAbove = Math.max(0, this.root.position.y - groundY);
    const heightFade = Math.max(0.45, 1 - heightAbove * 0.04);
    const r = this.currentScaleValue * 1.05 * heightFade;
    this.blobShadow.position.set(this.root.position.x, groundY + 0.08, this.root.position.z);
    this.blobShadow.scale.set(r, 1, r);
    this.blobShadowMat.opacity = 0.42 * heightFade;
  }

  resetPositionAndState(level: LevelData): void {
    const rawSpawn = toThreePos(level.playerSpawn.pos);
    const safe = this.physics.sampleNearestSafePoint(rawSpawn.x, rawSpawn.z);
    this.root.position.copy(safe);
    this.root.rotation.set(0, 0, 0);
    this.lastGroundY = safe.y;

    this.currentScaleValue = this.data.scalePerLevel[0];
    this.root.scale.setScalar(this.currentScaleValue);
    this.updateBlobShadow(this.lastGroundY);
    this.moveSpeed = this.baseMoveSpeed;
    this.jumpForce = this.originalJumpForce;
    this.verticalVelocity = 0;
    this.isGrounded = true;
    this.enabled = true;
    this.state = 'idle';
    this.scaleQueue = [];
    this.scaleTween = null;
    this.keys.clear();

    this.currentRgb = { ...this.data.initialViewColor };
    this.applyMaterialColor(this.currentRgb);
    this.colorTween = null;

    this.playAnim('idle');
    this.cameraCtrl.resetZoom();
    this.cameraCtrl.snapToTarget(this.root.position);
  }

  getCollisionRadius(): number {
    return 0.75 * this.currentScaleValue;
  }

  getHeight(): number {
    return this.modelBaseHeight * this.currentScaleValue;
  }

  getAbsorbCenter(): THREE.Vector3 {
    return new THREE.Vector3(
      this.root.position.x,
      this.root.position.y + this.getHeight() * 0.45,
      this.root.position.z
    );
  }

  private playAnim(name: 'idle' | 'walk' | 'jump' | 'fail'): void {
    const next = this.actions[name] ?? this.actions.walk ?? this.actions.idle;
    if (!next || next === this.activeAction) return;
    if (this.activeAction) {
      this.activeAction.fadeOut(0.15);
    }
    next.reset().fadeIn(0.15).play();
    this.activeAction = next;
  }

  triggerFailAnimation(): void {
    this.enabled = false;
    this.state = 'fail';
    this.audio.stopWalking();
    this.playAnim('fail');
  }

  private applyMaterialColor(rgb: RGB): void {
    this._scratchColor.setRGB(rgb.r / 255, rgb.g / 255, rgb.b / 255);
    this.material.color.copy(this._scratchColor);
    this.material.emissive.copy(this._scratchColor).multiplyScalar(0.16);
    this.material.specular.copy(this._scratchColor).lerp(this._whiteColor, 0.75);
  }

  private startColorBlend(target: RGB, duration: number): void {
    this.colorTween = {
      start: { ...this.currentRgb },
      target: { ...target },
      elapsed: 0,
      duration,
    };
  }

  onJellyAbsorbed(type: JellyColorType): void {
    this.data.absorbedJellyCount++;
    this.data.currentScore += this.data.scorePerJelly;

    this.audio.playSfx('colorMix');
    this.squashVel += 5.5;

    if (type === 'White') {
      const white: RGB = { r: 255, g: 255, b: 255 };
      this.data.currentColor = { ...white };
      this.data.systemCurrentColor = { ...white };
      this.startColorBlend(white, 0.5);
      this.callbacks.onTargetColorReached(false);
    } else {
      const delta = this.data.getJellyEffect(type);
      const nextSystem = addRGB(this.data.systemCurrentColor, delta);
      this.data.systemCurrentColor = nextSystem;

      const determined = this.data.determineCurrentColor(nextSystem);
      let visualTarget = nextSystem;
      if (determined !== 'None') {
        visualTarget = { ...JELLY_PURE_RGB[determined] };
      }
      this.data.currentColor = { ...visualTarget };
      this.startColorBlend(visualTarget, 0.5);

      const matched = determined === this.data.thisGameRangeRule.resultType;
      this.callbacks.onTargetColorReached(matched);
      if (matched) {
        this.callbacks.onToast('목표 색상 달성!', '#7ef59b');
      }
    }

    // Check Scale Level Up
    if (this.data.absorbedJellyCount >= this.data.scaleLevelUpExp) {
      this.data.absorbedJellyCount = 0;
      this.queueScaleUp();
    }

    this.callbacks.onHudUpdate();
  }

  private queueScaleUp(): void {
    this.scaleQueue.push(() => {
      if (this.data.playerCurrentScaleLevel >= this.data.maxScaleLevel) return;
      this.data.playerCurrentScaleLevel++;
      this.audio.playSfx('scaleUp');
      this.callbacks.onToast(`크기 UP! Lv.${this.data.playerCurrentScaleLevel}`, '#ffd166');
      this.cameraCtrl.queueScaleZoom(this.data.scaleChangedPlusSize, this.data.scaleIncreaseTime);

      const idx = this.data.playerCurrentScaleLevel - 1;
      const targetScale = this.data.scalePerLevel[idx];
      this.squashVel += 7.0;
      this.scaleTween = {
        start: this.currentScaleValue,
        target: targetScale,
        elapsed: 0,
        duration: this.data.scaleIncreaseTime,
        onDone: () => {
          this.moveSpeed *= 1.2;
          this.jumpForce =
            this.data.playerCurrentScaleLevel >= 3
              ? this.originalJumpForce + this.data.increaseJumpForceValue
              : this.originalJumpForce;
          this.callbacks.onHudUpdate();
        },
      };
    });
  }

  private queueScaleDown(): void {
    this.scaleQueue.push(() => {
      if (this.data.playerCurrentScaleLevel <= 1) return;
      this.data.playerCurrentScaleLevel--;
      this.callbacks.onToast(`우유! 크기 DOWN Lv.${this.data.playerCurrentScaleLevel}`, '#72efdd');
      this.cameraCtrl.queueScaleZoom(-this.data.scaleChangedPlusSize, this.data.scaleDecreaseTime);

      const idx = this.data.playerCurrentScaleLevel - 1;
      const targetScale = this.data.scalePerLevel[idx];
      this.squashVel -= 5.0;
      this.scaleTween = {
        start: this.currentScaleValue,
        target: targetScale,
        elapsed: 0,
        duration: this.data.scaleDecreaseTime,
        onDone: () => {
          this.moveSpeed /= 1.2;
          this.jumpForce =
            this.data.playerCurrentScaleLevel >= 3
              ? this.originalJumpForce + this.data.increaseJumpForceValue
              : this.originalJumpForce;
          this.callbacks.onHudUpdate();
        },
      };
    });
  }

  private setScaleLevelDirect(targetLevel: number): void {
    const clamped = Math.max(1, Math.min(this.data.maxScaleLevel, targetLevel));
    if (this.data.playerCurrentScaleLevel === clamped) return;

    const prev = this.data.playerCurrentScaleLevel;
    this.data.playerCurrentScaleLevel = clamped;
    const targetScale = this.data.scalePerLevel[clamped - 1];
    this.moveSpeed *= Math.pow(1.2, clamped - prev);
    this.jumpForce =
      clamped >= 3
        ? this.originalJumpForce + this.data.increaseJumpForceValue
        : this.originalJumpForce;
    this.cameraCtrl.setImmediateZoomToLevel(clamped, this.data.scaleChangedPlusSize, 0.8);

    this.scaleTween = {
      start: this.currentScaleValue,
      target: targetScale,
      elapsed: 0,
      duration: 0.6,
    };
    this.callbacks.onHudUpdate();
  }

  private handleReset(): void {
    const white: RGB = { r: 255, g: 255, b: 255 };
    this.data.absorbedJellyCount = 0;
    this.data.currentColor = { ...white };
    this.data.systemCurrentColor = { ...white };
    this.startColorBlend(white, 0.25);
    this.callbacks.onTargetColorReached(false);

    this.scaleQueue = [];
    this.setScaleLevelDirect(1);
    this.callbacks.onToast('색상 & 크기 초기화 (R)', '#ffffff');
    this.callbacks.onHudUpdate();
  }

  update(dt: number, unscaledDt: number, elapsed: number): void {
    // Always advance animation mixer even on GameFail (UnscaledTime in Unity)
    this.mixer.update(this.state === 'fail' ? unscaledDt : dt);

    // Update color blend
    if (this.colorTween) {
      this.colorTween.elapsed += dt;
      const t = Math.min(1, this.colorTween.elapsed / Math.max(0.01, this.colorTween.duration));
      this.currentRgb = {
        r: THREE.MathUtils.lerp(this.colorTween.start.r, this.colorTween.target.r, t),
        g: THREE.MathUtils.lerp(this.colorTween.start.g, this.colorTween.target.g, t),
        b: THREE.MathUtils.lerp(this.colorTween.start.b, this.colorTween.target.b, t),
      };
      this.applyMaterialColor(this.currentRgb);
      if (t >= 1) {
        this.currentRgb = { ...this.colorTween.target };
        this.colorTween = null;
      }
    }

    // Update scale queue
    if (!this.scaleTween && this.scaleQueue.length > 0) {
      const next = this.scaleQueue.shift()!;
      next();
    }
    if (this.scaleTween) {
      this.scaleTween.elapsed += dt;
      const t = Math.min(1, this.scaleTween.elapsed / Math.max(0.01, this.scaleTween.duration));
      this.currentScaleValue = THREE.MathUtils.lerp(this.scaleTween.start, this.scaleTween.target, t);
      this.root.scale.setScalar(this.currentScaleValue);
      if (t >= 1) {
        this.currentScaleValue = this.scaleTween.target;
        this.root.scale.setScalar(this.currentScaleValue);
        const done = this.scaleTween.onDone;
        this.scaleTween = null;
        done?.();
      }
    }

    // Squash & stretch spring (SoftBody3D jelly feel)
    const springK = 140;
    const damping = 10;
    const force = (1 - this.squashY) * springK - this.squashVel * damping;
    this.squashVel += force * dt;
    this.squashY = THREE.MathUtils.clamp(this.squashY + this.squashVel * dt, 0.72, 1.32);

    const invXZ = 1 / Math.sqrt(this.squashY);
    if (this.state === 'move') {
      this.wobblePhase += dt * 11;
      const w = Math.sin(this.wobblePhase) * 0.04;
      this.visualPivot.scale.set(invXZ + w, this.squashY - w, invXZ + w);
    } else {
      this.visualPivot.scale.set(invXZ, this.squashY, invXZ);
    }

    if (!this.enabled || dt <= 0) return;

    // Input direction relative to camera
    const h =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const v =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);

    const { forward, right } = this.cameraCtrl.getPlanarBasis();
    const moveDir = this._moveDir
      .set(0, 0, 0)
      .addScaledVector(forward, v)
      .addScaledVector(right, h);
    const hasMove = moveDir.lengthSq() > 0.001;
    if (hasMove) moveDir.normalize();

    // Chocolate fluid zone check
    const chocZone = this.physics.getChocolateZone(this.root.position);
    let speedMultiplier = 1.0;

    if (chocZone) {
      speedMultiplier = 0.55; // Viscosity slowdown
      this.chocDirTimer -= dt;
      if (this.chocDirTimer <= 0) {
        this.chocDirTimer = 3.0;
        this.chocDir.set(Math.random() * 2 - 1, 0, Math.random() * 2 - 1).normalize();
      }
      // Buoyancy + sine wave drift
      if (this.root.position.y < chocZone.surfaceY - 0.5) {
        this.verticalVelocity += chocZone.buoyancyForce * dt;
      }
      const waveY = Math.sin(elapsed * chocZone.waveSpeed) * chocZone.waveForce;
      this.verticalVelocity += waveY * dt;
      this.verticalVelocity *= Math.max(0, 1 - chocZone.viscosity * 0.35 * dt);

      this.root.position.addScaledVector(this.chocDir, chocZone.flowForce * 0.35 * dt);
    }

    // Jump trigger
    if (this.jumpQueued && (this.isGrounded || chocZone)) {
      this.jumpQueued = false;
      this.isGrounded = false;
      this.verticalVelocity = this.jumpForce;
      this.squashVel += 4.5;
      this.state = 'jump';
      this.playAnim('jump');
      this.audio.stopWalking();
      this.audio.playSfx('jump');
    }
    this.jumpQueued = false;

    // Gravity
    if (!chocZone) {
      if (this.isGrounded && this.verticalVelocity < 0) {
        this.verticalVelocity = -2;
      }
      this.verticalVelocity = Math.max(
        this.terminalVelocity,
        this.verticalVelocity + this.gravity * dt
      );
    }

    // Horizontal motion + obstacle resolution
    if (hasMove) {
      const step = this.moveSpeed * speedMultiplier * dt;
      this.root.position.addScaledVector(moveDir, step);

      const targetYaw = Math.atan2(moveDir.x, moveDir.z);
      this._targetQ.setFromAxisAngle(this._upAxis, targetYaw);
      const slerpAlpha = 1 - Math.exp(-this.rotateSpeed * dt);
      this.root.quaternion.slerp(this._targetQ, slerpAlpha);
    }

    this.physics.resolveHorizontalObstacles(
      this.root.position,
      this.getCollisionRadius(),
      this.getHeight()
    );

    // Vertical integration + ground raycast
    const prevGrounded = this.isGrounded;
    this.root.position.y += this.verticalVelocity * dt;
    const ground = this.physics.sampleGround(
      this.root.position.x,
      this.root.position.y + 1.0,
      this.root.position.z,
      Math.max(4.5, this.currentScaleValue * 0.9)
    );

    if (ground.hit && this.root.position.y <= ground.y + 0.08 && this.verticalVelocity <= 0.5) {
      this.root.position.y = ground.y;
      this.lastGroundY = ground.y;
      this.verticalVelocity = 0;
      this.isGrounded = true;
      if (!prevGrounded) {
        this.squashVel -= 6.0; // Landing squish
      }
    } else if (chocZone && this.root.position.y <= chocZone.surfaceY - 0.8) {
      this.root.position.y = chocZone.surfaceY - 0.8;
      this.lastGroundY = this.root.position.y;
      this.isGrounded = true;
    } else {
      if (ground.hit) this.lastGroundY = ground.y;
      this.isGrounded = false;
    }

    // Safety respawn if fallen far below chocolate sea
    if (this.root.position.y < -85) {
      const safe = this.physics.sampleNearestSafePoint(
        this.root.position.x,
        this.root.position.z
      );
      this.root.position.copy(safe);
      this.lastGroundY = safe.y;
      this.verticalVelocity = 0;
      this.isGrounded = true;
    }

    this.updateBlobShadow(this.lastGroundY);

    // FSM Animation + Walking Audio
    if (this.isGrounded) {
      if (hasMove) {
        if (this.state !== 'move') {
          this.state = 'move';
          this.playAnim('walk');
        }
        this.audio.startWalking();
      } else {
        if (this.state !== 'idle') {
          this.state = 'idle';
          this.playAnim('idle');
        }
        this.audio.stopWalking();
      }
    } else {
      this.audio.stopWalking();
    }

    // Milk puddles check
    let touchingMilk = false;
    const pRadius = this.getCollisionRadius();
    for (const mp of this.world.milkPuddles) {
      if (!mp.active) continue;
      const dx = this.root.position.x - mp.position.x;
      const dz = this.root.position.z - mp.position.z;
      const dy = Math.abs(this.root.position.y - mp.position.y);
      const rSum = pRadius + mp.radius;
      if (dy < 6 && dx * dx + dz * dz < rSum * rSum) {
        touchingMilk = true;
        if (this.data.playerCurrentScaleLevel > 1) {
          mp.active = false;
          mp.mesh.visible = false;
          mp.respawnTimer = mp.respawnTime;
          this.queueScaleDown();
        }
      }
    }
    this.audio.setSteppingMilk(touchingMilk);

    // Pudding wiggle trigger
    for (const pd of this.world.puddings) {
      const dx = this.root.position.x - pd.position.x;
      const dz = this.root.position.z - pd.position.z;
      const dy = Math.abs(this.root.position.y - pd.position.y);
      const rSum = pRadius + pd.radius + 1.0;
      if (dy < 8 && dx * dx + dz * dz < rSum * rSum && pd.wiggleTime <= 0.1) {
        pd.wiggleTime = 0.8;
      }
    }
  }
}
