import * as THREE from 'three';
import levelDataJson from '../data/levelData.json';
import type { LoadedAssets } from './AssetLoader';
import { AudioManager } from './AudioManager';
import { CameraController } from './CameraController';
import { DataManager } from './DataManager';
import { JellyManager } from './JellyManager';
import { MinimapRenderer } from './MinimapRenderer';
import { Player } from './Player';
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
  private callbacks: EngineCallbacks;
  private levelData: LevelData;

  private rafId = 0;
  private lastTime = 0;
  private elapsed = 0;
  private paused = true;
  private failWaitTimer = -1;
  private dirLight: THREE.DirectionalLight;
  private readonly dirOffset = new THREE.Vector3(60, 120, 50);
  private minimapTimer = 0.08;

  constructor(
    container: HTMLElement,
    minimapCanvas: HTMLCanvasElement,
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

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xffe6cc);
    this.scene.fog = new THREE.FogExp2(0xffe6cc, 0.0018);

    // Bright pastel dessert lighting
    const hemi = new THREE.HemisphereLight(0xfff8f0, 0x9c6b4e, 1.35);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xfff4e0, 2.0);
    dir.position.copy(this.dirOffset);
    dir.castShadow = true;
    dir.shadow.mapSize.set(1024, 1024);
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

    window.addEventListener('resize', this.onResize);
    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private onResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.cameraCtrl.updateAspect(w / Math.max(1, h));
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

    const rawDt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;

    const dt =
      this.paused || this.data.isCleared || this.data.isGameFailed ? 0 : rawDt;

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

      this.world.update(dt, this.elapsed);
      this.jellyManager.update(dt, this.elapsed, this.player);
      this.updateScaleJudge(dt);
    }

    if (this.failWaitTimer > 0) {
      this.failWaitTimer -= rawDt;
      if (this.failWaitTimer <= 0) {
        this.failWaitTimer = -1;
        this.callbacks.onGameFail();
      }
    }

    this.player.update(dt, rawDt, this.elapsed);

    // Keep shadow frustum centered on player
    this.dirLight.target.position.copy(this.player.root.position);
    this.dirLight.position.copy(this.player.root.position).add(this.dirOffset);

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.cameraCtrl.update(this.player.root.position, rawDt, w / Math.max(1, h));

    this.renderer.render(this.scene, this.cameraCtrl.camera);

    this.minimapTimer += rawDt;
    if (this.minimapTimer >= 0.08) {
      this.minimapTimer = 0;
      this.minimap.render(this.world, this.player, this.jellyManager, this.data, this.elapsed);
    }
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
