import * as THREE from 'three';
import levelDataJson from '../data/levelData.json';
import type { LoadedAssets } from './AssetLoader';
import { AudioManager } from './AudioManager';
import { CameraController } from './CameraController';
import { DataManager } from './DataManager';
import { JellyManager } from './JellyManager';
import { MinimapRenderer } from './MinimapRenderer';
import { Player } from './Player';
import { Profiler } from './Profiler';
import type { LevelData } from './types';
import type { BuiltWorld } from './WorldBuilder';
import { buildWorld } from './WorldBuilder';
import { WorldPhysics } from './WorldPhysics';

export interface EngineCallbacks {
  onHudUpdate: () => void;
  onToast: (message: string, color?: string) => void;
  onTargetColorReached: (reached: boolean) => void;
  onGameClear: (stars: number) => void;
  onGameFail: () => void;
}

export class GameEngine {
  readonly data = new DataManager();
  readonly audio: AudioManager;

  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private cameraCtrl: CameraController;
  private world: BuiltWorld;
  private physics: WorldPhysics;
  private player: Player;
  private jellyManager: JellyManager;
  private minimap: MinimapRenderer;
  private profiler: Profiler;
  private callbacks: EngineCallbacks;
  private levelData: LevelData;

  private rafId = 0;
  private lastTime = 0;
  private lastPerfNow = performance.now();
  private elapsed = 0;
  private paused = true;
  private failWaitTimer = -1;
  private dirLight: THREE.DirectionalLight;
  private readonly dirOffset = new THREE.Vector3(60, 120, 50);
  private minimapTimer = 0.08;

  constructor(
    container: HTMLElement,
    minimapCanvas: HTMLCanvasElement,
    profilerContainer: HTMLElement,
    assets: LoadedAssets,
    audio: AudioManager,
    callbacks: EngineCallbacks
  ) {
    this.container = container;
    this.audio = audio;
    this.callbacks = callbacks;
    this.levelData = levelDataJson as unknown as LevelData;

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = false;
    this.renderer.shadowMap.type = THREE.BasicShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xffe6cc);
    this.scene.fog = new THREE.FogExp2(0xffe6cc, 0.0018);

    // Bright pastel dessert lighting
    const hemi = new THREE.HemisphereLight(0xfff8f0, 0x9c6b4e, 1.35);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xfff4e0, 2.0);
    dir.position.copy(this.dirOffset);
    dir.castShadow = false;
    dir.shadow.mapSize.set(512, 512);
    dir.shadow.camera.near = 10;
    dir.shadow.camera.far = 320;
    const d = 75;
    dir.shadow.camera.left = -d;
    dir.shadow.camera.right = d;
    dir.shadow.camera.top = d;
    dir.shadow.camera.bottom = -d;
    dir.shadow.bias = -0.0005;
    this.scene.add(dir);
    this.scene.add(dir.target);
    this.dirLight = dir;

    this.cameraCtrl = new CameraController(w / Math.max(1, h));
    this.applyRenderSize();
    this.world = buildWorld(this.scene, assets, this.levelData);
    this.physics = new WorldPhysics(this.world);

    this.player = new Player(
      this.scene,
      assets,
      this.levelData,
      this.data,
      this.audio,
      this.cameraCtrl,
      this.physics,
      this.world,
      {
        onHudUpdate: callbacks.onHudUpdate,
        onToast: callbacks.onToast,
        onTargetColorReached: callbacks.onTargetColorReached,
      }
    );

    this.jellyManager = new JellyManager(
      this.scene,
      assets,
      this.levelData,
      this.world,
      this.physics,
      this.audio
    );

    this.minimap = new MinimapRenderer(minimapCanvas);
    this.profiler = new Profiler(
      profilerContainer,
      this.renderer,
      this.scene,
      this.cameraCtrl.camera,
      this.dirLight,
      (enabled) => {
        this.jellyManager.distanceCullingEnabled = enabled;
      }
    );

    window.addEventListener('resize', this.onResize);
    this.lastTime = performance.now();
    this.lastPerfNow = this.lastTime;
    this.loop(this.lastTime);
  }

  private applyRenderSize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const maxPixels = 1280 * 720;
    const scale = Math.min(1, Math.sqrt(maxPixels / Math.max(1, w * h)));
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(
      Math.max(1, Math.round(w * scale)),
      Math.max(1, Math.round(h * scale)),
      false
    );
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${h}px`;
    this.cameraCtrl.updateAspect(w / Math.max(1, h));
  }

  private onResize = (): void => {
    this.applyRenderSize();
  };

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.audio.stopWalking();
    }
  }

  toggleMinimapSize(): boolean {
    return this.minimap.toggleSize();
  }

  toggleProfiler(): boolean {
    const next = !this.profiler.isVisible();
    this.profiler.setVisible(next);
    return next;
  }

  setProfilerVisible(visible: boolean): void {
    this.profiler.setVisible(visible);
  }

  startNewGame(): void {
    this.data.resetForNewGame();
    this.failWaitTimer = -1;
    this.world.scaleTopMesh.position.y = this.world.scaleTopOriginalY;
    this.player.resetPositionAndState(this.levelData);
    this.jellyManager.reset(this.levelData);
    this.paused = false;
    this.callbacks.onTargetColorReached(false);
    this.callbacks.onHudUpdate();
  }

  private updateScaleJudge(dt: number): void {
    if (this.data.isCleared || this.data.isGameFailed) return;

    const p = this.player.root.position;
    const dx = p.x - this.world.scaleBasePos.x;
    const dz = p.z - this.world.scaleBasePos.z;
    const onScale =
      dx * dx + dz * dz < this.world.scaleRadius * this.world.scaleRadius &&
      p.y >= this.world.scaleBasePos.y - 4 &&
      p.y <= this.world.scaleBasePos.y + 12;

    const targetY = onScale
      ? this.world.scaleTopPressedY
      : this.world.scaleTopOriginalY;
    const speed = 1.5 / Math.max(0.001, this.world.scaleTopMesh.parent?.scale.y ?? 0.028);
    const curY = this.world.scaleTopMesh.position.y;
    const diff = targetY - curY;
    const step = Math.sign(diff) * Math.min(Math.abs(diff), speed * dt);
    this.world.scaleTopMesh.position.y = curY + step;

    const pressed =
      onScale && Math.abs(this.world.scaleTopMesh.position.y - this.world.scaleTopPressedY) < 1.2;

    if (pressed && !this.data.isScaleDepressed) {
      this.data.isScaleDepressed = true;
      if (!this.data.isClearConditionMet()) {
        this.callbacks.onToast('목표 색상과 크기 레벨을 모두 달성한 뒤 올라가세요!', '#ff8fa3');
      }
    } else if (!onScale) {
      this.data.isScaleDepressed = false;
    }

    if (pressed && this.data.isClearConditionMet()) {
      this.data.isCleared = true;
      this.player.enabled = false;
      this.audio.stopWalking();
      const stars = this.data.isTimeBonusMet() ? 3 : 2;
      this.callbacks.onGameClear(stars);
    }
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    const perfStart = performance.now();
    const totalFrameMs = Math.max(0.1, perfStart - this.lastPerfNow);
    this.lastPerfNow = perfStart;

    const rawDt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;

    this.physics.resetFrameStats();

    const dt =
      this.paused || this.data.isCleared || this.data.isGameFailed ? 0 : rawDt;

    let worldMs = 0;
    let jellyMs = 0;

    if (dt > 0) {
      this.elapsed += dt;

      // Countdown timer (GameTimer.cs)
      const prevSec = Math.floor(this.data.currentTime);
      this.data.currentTime = Math.max(0, this.data.currentTime - dt);
      const curSec = Math.floor(this.data.currentTime);
      if (curSec !== prevSec) {
        this.callbacks.onHudUpdate();
      }

      if (this.data.currentTime <= 0 && !this.data.isCleared && !this.data.isGameFailed) {
        this.data.isGameFailed = true;
        this.player.triggerFailAnimation();
        this.cameraCtrl.triggerGameFailZoom();
        this.audio.playSfx('fail');
        this.failWaitTimer = 1.6;
      }

      const tWorld0 = performance.now();
      this.world.update(dt, this.elapsed);
      this.updateScaleJudge(dt);
      const tWorld1 = performance.now();
      worldMs = tWorld1 - tWorld0;

      this.jellyManager.update(dt, this.elapsed, this.player, this.cameraCtrl.getCurrentOrthoSize());
      jellyMs = performance.now() - tWorld1;
    }

    if (this.failWaitTimer > 0) {
      this.failWaitTimer -= rawDt;
      if (this.failWaitTimer <= 0) {
        this.failWaitTimer = -1;
        this.callbacks.onGameFail();
      }
    }

    const tPlayer0 = performance.now();
    this.player.update(dt, rawDt, this.elapsed);

    // Keep shadow frustum centered on player only when real-time shadows are enabled
    if (this.dirLight.castShadow) {
      this.dirLight.target.position.copy(this.player.root.position);
      this.dirLight.position.copy(this.player.root.position).add(this.dirOffset);
    }

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.cameraCtrl.update(this.player.root.position, rawDt, w / Math.max(1, h));
    const tRender0 = performance.now();
    const playerMs = tRender0 - tPlayer0;

    this.profiler.beginGpuQuery();
    this.renderer.render(this.scene, this.cameraCtrl.camera);
    this.profiler.endGpuQuery();
    const tUi0 = performance.now();
    const renderMs = tUi0 - tRender0;

    this.minimapTimer += rawDt;
    if (this.minimapTimer >= 0.08) {
      this.minimapTimer = 0;
      this.minimap.render(this.world, this.player, this.jellyManager, this.data, this.elapsed);
    }
    const uiMs = performance.now() - tUi0;

    this.profiler.endFrame(
      {
        worldMs,
        jellyMs,
        playerMs,
        renderMs,
        uiMs,
        totalFrameMs,
        groundQueries: this.physics.frameStats.groundQueries,
        flatFastHits: this.physics.frameStats.flatFastHits,
        slopeRaycasts: this.physics.frameStats.slopeRaycasts,
        jellyTotal: this.jellyManager.cullingStats.total,
        jellyVisible: this.jellyManager.cullingStats.visible,
        jellyDistanceCulled: this.jellyManager.cullingStats.distanceCulled,
        jellyAnimActive: this.jellyManager.cullingStats.animActive,
      },
      tUi0
    );
  };

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    this.player.dispose();
    this.world.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
