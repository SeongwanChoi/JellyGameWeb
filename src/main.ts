import './style.css';
import { AudioEngine } from './engine/AudioEngine.ts';
import { ContentLoader } from './engine/ContentLoader.ts';
import { createEmptyInput, Game, type PlaySceneGameJson } from './engine/Game.ts';
import type { JellyJson, PlayMapJson } from './engine/PhysicsWorld.ts';
import {
  mat4Identity,
  mat4Invert,
  mat4Mul,
  mat4Ortho,
  mat4Perspective,
  mat4Translate,
  srgbToLinear3,
  type Mat4,
  type Vec2,
  type Vec3,
} from './engine/Math3D.ts';
import { PlayerVisual, type MotionClipJson, type VisualMotionConfig } from './engine/PlayerVisual.ts';
import { MoveMode, Outcome } from './engine/Rules.ts';
import { Command, Screen, UiFlow, type PresentationJson, type ScreenInput } from './engine/UiFlow.ts';
import { convertMatrix, convertRotation, makeTransform, readRotation, worldVector } from './engine/UnitySpace.ts';
import {
  canvasViewportFit,
  MeshBuffer,
  surfacePointToCanvas,
  WebGLRenderer,
  type DrawSourceJson,
  type RenderItem,
  type VisualSettingsJson,
} from './engine/WebGLRenderer.ts';

interface WorldEntryJson {
  draw: DrawSourceJson;
  scale: boolean;
  bodyId: string;
}

interface JellyRenderJson extends JellyJson {
  draw: DrawSourceJson;
  agent: JellyJson['agent'] & { motion?: MotionClipJson | null };
}

interface PlayFullJson extends Omit<PlaySceneGameJson, 'jellies' | 'map'> {
  cameraNear: number;
  cameraFar: number;
  visual: VisualSettingsJson & VisualMotionConfig;
  world: WorldEntryJson[];
  player: DrawSourceJson;
  jellies: JellyRenderJson[];
  map: Omit<PlayMapJson, 'templates' | 'pudding'> & {
    templates: JellyRenderJson[];
    pudding: Array<PlayMapJson['pudding'][number] & { motion: MotionClipJson }>;
  };
}

interface JellyDraw {
  source: DrawSourceJson;
  baseModel: Mat4;
  baseMesh: MeshBuffer;
  start: Vec3;
  motion: MotionClipJson | null;
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('gl-canvas') as HTMLCanvasElement;
  const bootOverlay = document.getElementById('boot-overlay') as HTMLDivElement;
  const bootStatus = document.getElementById('boot-status') as HTMLDivElement;
  const bootBar = document.getElementById('boot-bar') as HTMLDivElement;
  const perfHud = document.getElementById('perf-hud') as HTMLDivElement;

  const content = new ContentLoader();
  bootStatus.textContent = '매니페스트 불러오는 중...';

  const [scene, presentation] = await Promise.all([
    content.loadJson<PlayFullJson>('play.json'),
    content.loadJson<PresentationJson>('presentation.json'),
  ]);

  // Preload initial UI textures, clips, meshes & material JSONs cleanly in parallel
  const uiFiles = presentation.layers.map((l) => l.file).filter(Boolean);
  const meshFiles = new Set<string>();
  meshFiles.add(scene.player.meshFile);
  for (const w of scene.world) meshFiles.add(w.draw.meshFile);
  for (const j of scene.jellies) {
    meshFiles.add(j.draw.meshFile);
    if (j.agent?.motion) for (const f of j.agent.motion.frames) meshFiles.add(f);
  }
  for (const t of scene.map.templates) {
    meshFiles.add(t.draw.meshFile);
    if (t.agent?.motion) for (const f of t.agent.motion.frames) meshFiles.add(f);
  }
  for (const p of scene.map.pudding) {
    for (const f of p.motion.frames) meshFiles.add(f);
  }
  for (const f of scene.failure.frames) meshFiles.add(f);
  for (const c of scene.colliders) {
    if (c.type === 'MeshCollider' && c.meshFile) meshFiles.add(c.meshFile);
  }
  for (const clip of [scene.visual.idle, scene.visual.walk, scene.visual.jump]) {
    for (const f of clip.frames) meshFiles.add(f);
  }

  const preloadTasks: Array<{ kind: 'json' | 'geom' | 'bin' | 'image'; path: string }> = [
    ...Array.from(meshFiles).map((path) => ({ kind: 'geom' as const, path })),
    ...uiFiles.map((path) => ({ kind: 'image' as const, path })),
  ];
  if (scene.visual.sky?.file) {
    preloadTasks.push({ kind: 'bin', path: scene.visual.sky.file });
  }

  await content.preloadBatch(preloadTasks, (done, total) => {
    const pct = Math.round((done / Math.max(1, total)) * 85);
    bootBar.style.width = `${pct}%`;
    bootStatus.textContent = `에셋 로딩 중... (${done} / ${total})`;
  });

  bootStatus.textContent = 'WebGL2 셰이더 및 물리 초기화 중...';
  bootBar.style.width = '92%';

  const resizeCanvas = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.floor(window.innerWidth * dpr));
    const h = Math.max(1, Math.floor(window.innerHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  };
  resizeCanvas();

  const renderer = await WebGLRenderer.create(canvas, content, scene.visual);
  await Promise.all(uiFiles.map((f) => renderer.preloadUiTexture(content, f)));

  const surfaceLookup = new Map<DrawSourceJson, Awaited<ReturnType<WebGLRenderer['prepareMaterials']>>>();
  const registerSource = async (src: DrawSourceJson) => {
    if (!surfaceLookup.has(src)) {
      surfaceLookup.set(src, await renderer.prepareMaterials(content, src));
    }
  };

  await Promise.all([
    registerSource(scene.player),
    ...scene.world.map((w) => registerSource(w.draw)),
    ...scene.jellies.map((j) => registerSource(j.draw)),
    ...scene.map.templates.map((t) => registerSource(t.draw)),
  ]);

  const terrain = await Promise.all(
    scene.world.map(async (item) => ({
      source: item.draw,
      baseModel: convertMatrix(item.draw.localToWorld),
      baseMesh: await renderer.getMesh(content, item.draw.meshFile),
      scale: item.scale,
      id: item.draw.id,
      bodyId: item.bodyId,
    }))
  );

  const loadJellyDraw = async (item: JellyRenderJson): Promise<JellyDraw> => ({
    source: item.draw,
    baseModel: convertMatrix(item.draw.localToWorld),
    baseMesh: await renderer.getMesh(content, item.draw.meshFile),
    start: worldVector(item.position),
    motion: item.agent?.motion ?? null,
  });

  const jellyDraws = await Promise.all(scene.jellies.map(loadJellyDraw));
  const spawnedDraws = await Promise.all(scene.map.templates.map(loadJellyDraw));
  const puddingMotions = new Map<string, MotionClipJson>();
  for (const p of scene.map.pudding) {
    puddingMotions.set(p.rendererId, p.motion);
  }

  const playerVisual = await PlayerVisual.create(content, scene.player.meshFile, scene.visual);
  const playerDynamicMesh = new MeshBuffer(renderer.gl, playerVisual.rest, true);
  const spawnPos = worldVector(scene.spawn);
  const spawnRot = convertRotation(readRotation(scene.playerRotation));
  const playerBaseModel = convertMatrix(scene.player.localToWorld);
  const spawnTransform = makeTransform(spawnPos, spawnRot, {
    x: scene.playerScale,
    y: scene.playerScale,
    z: scene.playerScale,
  });
  const childModel = mat4Mul(mat4Invert(spawnTransform), playerBaseModel);
  const gravity = worldVector(scene.gravity);

  let seed = (Date.now() ^ 0x9e3779b9) >>> 0;
  const audio = new AudioEngine(presentation.clips);
  let ui: UiFlow;
  const game = await Game.create(content, scene, seed, (event) => {
    ui?.handleEvent(event);
  });
  ui = new UiFlow(presentation, audio);
  void audio.preloadAll();

  const animatedMesh = async (clip: MotionClipJson, time: number, loop: boolean): Promise<MeshBuffer | null> => {
    if (clip.frames.length === 0 || clip.seconds <= 0) return null;
    const elapsed = loop ? ((time % clip.seconds) + clip.seconds) % clip.seconds : time;
    const idx = Math.min(clip.frames.length - 1, Math.floor(elapsed * clip.frequency));
    return renderer.getMesh(content, clip.frames[idx]);
  };
  // Animated meshes were already preloaded into content.geomCache; keep synchronous lookup map for hot frame loop!
  const syncMeshCache = new Map<string, MeshBuffer>();
  for (const path of meshFiles) {
    syncMeshCache.set(path, await renderer.getMesh(content, path));
  }
  const getAnimatedMeshSync = (clip: MotionClipJson, time: number, loop: boolean): MeshBuffer | null => {
    if (clip.frames.length === 0 || clip.seconds <= 0) return null;
    const elapsed = loop ? ((time % clip.seconds) + clip.seconds) % clip.seconds : time;
    const idx = Math.min(clip.frames.length - 1, Math.floor(elapsed * clip.frequency));
    return syncMeshCache.get(clip.frames[idx]) ?? null;
  };
  void animatedMesh;

  bootBar.style.width = '100%';
  bootOverlay.classList.add('hidden');

  // Input state
  const heldKeys = new Set<string>();
  const pressedKeys = new Set<string>();
  let pointerDown = false;
  let pointerJustPressed = false;
  let pointerPosSurface: Vec2 = { x: 0, y: 0 };
  let showPerfHud = false;

  window.addEventListener('resize', resizeCanvas);

  const updatePointerSurface = (e: MouseEvent | PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width;
    const sy = ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height;
    pointerPosSurface = { x: sx, y: sy };
  };

  window.addEventListener('keydown', (e) => {
    audio.unlock();
    if (!e.repeat) pressedKeys.add(e.code);
    heldKeys.add(e.code);
    if (e.code === 'Tab' || e.code === 'Space' || e.code === 'Escape' || e.code.startsWith('Arrow')) {
      e.preventDefault();
    }
    if (e.code === 'F3' && !e.repeat) {
      showPerfHud = !showPerfHud;
      perfHud.classList.toggle('hidden', !showPerfHud);
    }
  });

  window.addEventListener('keyup', (e) => {
    heldKeys.delete(e.code);
  });

  canvas.addEventListener('pointerdown', (e) => {
    audio.unlock();
    updatePointerSurface(e);
    if (e.button === 0) {
      pointerDown = true;
      pointerJustPressed = true;
    } else {
      pointerJustPressed = true;
    }
  });

  window.addEventListener('pointermove', (e) => {
    updatePointerSurface(e);
  });

  window.addEventListener('pointerup', (e) => {
    updatePointerSurface(e);
    if (e.button === 0) pointerDown = false;
  });

  const handleSuspend = () => {
    const hidden = document.hidden;
    if (hidden) {
      heldKeys.clear();
      pressedKeys.clear();
      pointerDown = false;
      ui.resetInput();
    }
    audio.setSuspended(hidden);
  };
  document.addEventListener('visibilitychange', handleSuspend);
  window.addEventListener('blur', () => {
    heldKeys.clear();
    pressedKeys.clear();
    pointerDown = false;
    ui.resetInput();
  });

  let sceneTime = 0;
  let orthographic = scene.visual.orthographic ?? true;
  let previewLens = false;
  let restarting = false;
  let prevTimestamp = performance.now();
  let fpsTimer = 0;
  let fpsFrames = 0;
  let currentFps = 60;

  const frameLoop = (now: number) => {
    const rawSeconds = Math.min(0.1, Math.max(0, (now - prevTimestamp) / 1000));
    prevTimestamp = now;

    resizeCanvas();
    const width = canvas.width;
    const height = canvas.height;
    const canvasPoint = surfacePointToCanvas(width, height, pointerPosSurface.x, pointerPosSurface.y);

    const anyKeyJustPressed = pressedKeys.size > 0;
    const screenInput: ScreenInput = {
      point: canvasPoint,
      anyPressed: anyKeyJustPressed || pointerJustPressed,
      backPressed: pressedKeys.has('Escape'),
      menuPressed: pressedKeys.has('Tab'),
      pointerDown,
      focused: document.hasFocus(),
    };

    const gState = game.getSession().getState();
    const command = ui.update(screenInput, rawSeconds, gState.outcome === Outcome.Failing);

    if (command === Command.Restart && !restarting) {
      restarting = true;
      seed = (seed + 1) >>> 0;
      void game.restart(seed).then(() => {
        renderer.resetCamera();
        const resetVerts = playerVisual.reset();
        playerDynamicMesh.updateVertices(resetVerts);
        sceneTime = 0;
        orthographic = scene.visual.orthographic ?? true;
        previewLens = false;
        restarting = false;
      });
    } else if (command === Command.Title) {
      renderer.resetCamera();
      const resetVerts = playerVisual.reset();
      playerDynamicMesh.updateVertices(resetVerts);
    }

    // Cursor feedback for interactive UI
    canvas.style.cursor = !ui.hasWorld() || ui.getScreen() !== Screen.Game
      ? ui.isHoveringClickable(canvasPoint)
        ? 'pointer'
        : 'default'
      : 'default';

    if (pressedKeys.has('F6')) orthographic = !orthographic;
    if (pressedKeys.has('F8')) previewLens = !previewLens;

    const input = createEmptyInput();
    const helpOpen = ui.getScreen() === Screen.Help;
    if (ui.acceptsGameInput()) {
      const right = heldKeys.has('KeyD') || heldKeys.has('ArrowRight') ? 1 : 0;
      const left = heldKeys.has('KeyA') || heldKeys.has('ArrowLeft') ? 1 : 0;
      const up = heldKeys.has('KeyW') || heldKeys.has('ArrowUp') ? 1 : 0;
      const down = heldKeys.has('KeyS') || heldKeys.has('ArrowDown') ? 1 : 0;
      input.axes = { x: right - left, y: up - down };
      input.jump = pressedKeys.has('Space');
      input.commands.setTarget = pressedKeys.has('KeyO');
      input.commands.reset = pressedKeys.has('KeyR');
      for (let lv = 1; lv <= 5; lv++) {
        if (pressedKeys.has(`Digit${lv}`)) {
          input.commands.directLevel = lv;
        }
      }
    }

    pressedKeys.clear();
    pointerJustPressed = false;

    game.setPaused(!ui.playsGame() && !helpOpen);
    if (ui.hasWorld() && !restarting) {
      game.advance(command === Command.Restart ? 0 : rawSeconds, input, helpOpen);
    }

    const status = game.getSession().getState();
    if ((ui.playsGame() || helpOpen) && (status.outcome === Outcome.Success || status.outcome === Outcome.Failure)) {
      ui.showResult(status.stars);
    }
    audio.setFootsteps(
      ui.playsGame() && status.outcome === Outcome.Playing && game.getPlayer().getMode() === MoveMode.Move,
      game.getPhysics().isSteppingMilk()
    );

    const delta =
      game.isPaused() || status.outcome !== Outcome.Playing ? 0 : Math.min(rawSeconds, 1 / 15);
    sceneTime += delta;

    const fit = canvasViewportFit(width, height);
    const canvasScale: Vec2 = { x: fit.size.x / width, y: fit.size.y / height };

    if (!ui.hasWorld()) {
      renderer.clearScreen(width, height);
      const sprites = ui.draw(status, false, mat4Identity(), { x: 0, y: 0, z: 0 }, canvasScale);
      renderer.drawSprites(sprites, canvasScale, width, height);
    } else {
      const aspect = width / height;
      const size = status.cameraSize;
      const playerPos = game.getPlayer().getPosition();
      const cameraPos = game.getCameraPosition();
      const playerRot = game.getPlayer().getRotation();
      const camRot = convertRotation(game.getCameraRotation());
      const view = mat4Invert(makeTransform(cameraPos, camRot, { x: 1, y: 1, z: 1 }));
      const nearPlane = scene.cameraNear;
      const farPlane = scene.cameraFar;
      const projection = orthographic
        ? mat4Ortho(-size * aspect, size * aspect, -size, size, nearPlane, farPlane)
        : mat4Perspective((scene.visual.perspectiveFov * Math.PI) / 180, aspect, nearPlane, farPlane);
      const viewProjection = mat4Mul(projection, view);

      const items: RenderItem[] = [];
      const physics = game.getPhysics();

      for (const item of terrain) {
        if (physics.rendererHidden(item.id)) continue;
        let model: Mat4 = new Float32Array(item.baseModel);
        let mesh = item.baseMesh;
        if (item.bodyId) {
          const off = physics.bodyOffset(item.bodyId);
          model[12] += off.x;
          model[13] += off.y;
          model[14] += off.z;
        }
        if (item.scale) {
          model[13] -= status.scaleDepth;
        }
        const pt = physics.puddingTime(item.id);
        if (pt !== null) {
          const clip = puddingMotions.get(item.id);
          if (clip) {
            const anim = getAnimatedMeshSync(clip, pt, false);
            if (anim) mesh = anim;
          }
        }
        model = mat4Mul(physics.rotorTransform(item.id), model);
        items.push({ source: item.source, mesh, model, isPlayer: false });
      }

      const jellies = physics.getJellies();
      for (let i = 0; i < jellies.length; i++) {
        const jelly = jellies[i];
        if (jelly.isConsumed()) continue;
        const visual = jelly.visualTemplate >= 0 ? spawnedDraws[jelly.visualTemplate] : jellyDraws[i];
        const jTrans = makeTransform(jelly.position, jelly.rotation, { x: 1, y: 1, z: 1 });
        const negStart = mat4Translate({ x: -visual.start.x, y: -visual.start.y, z: -visual.start.z });
        const model = mat4Mul(jTrans, mat4Mul(negStart, visual.baseModel));
        let mesh = visual.baseMesh;
        if (jelly.walking && visual.motion) {
          const anim = getAnimatedMeshSync(visual.motion, jelly.walkTime, true);
          if (anim) mesh = anim;
        }
        items.push({ source: visual.source, mesh, model, isPlayer: false });
      }

      const pTransform = makeTransform(playerPos, playerRot, {
        x: status.modelScale,
        y: status.modelScale,
        z: status.modelScale,
      });
      const pModel = mat4Mul(pTransform, childModel);
      let activePlayerMesh = playerDynamicMesh;
      if (status.outcome === Outcome.Failing || status.outcome === Outcome.Failure) {
        playerVisual.disableCloth();
        const frames = scene.failure.frames;
        const idx = Math.min(frames.length - 1, Math.floor(status.failAnimationTime * scene.failure.samplesPerSecond));
        activePlayerMesh = syncMeshCache.get(frames[idx]) ?? playerDynamicMesh;
      } else {
        const verts = playerVisual.update(
          game.getPlayer().getMode(),
          delta,
          pModel,
          gravity,
          game.getSession().isScaleBlending(),
          game.isPaused()
        );
        if (verts) playerDynamicMesh.updateVertices(verts);
      }

      const playerColor: Vec3 = {
        x: status.renderedColor.r / 255,
        y: status.renderedColor.g / 255,
        z: status.renderedColor.b / 255,
      };
      items.push({ source: scene.player, mesh: activePlayerMesh, model: pModel, isPlayer: true });

      renderer.renderWorld(
        items,
        surfaceLookup,
        {
          view,
          projection,
          camera: cameraPos,
          player: playerPos,
          rotation: playerRot,
          playerColor,
          time: sceneTime,
          delta,
          orthographic,
          previewLens,
          hideMinimap: !ui.showsMinimap(),
        },
        width,
        height
      );

      const goalReached =
        game.getSession().classify(status.systemColor) === status.targetType &&
        status.level === status.targetLevel;
      const sprites = ui.draw(status, goalReached, viewProjection, playerPos, canvasScale);
      renderer.drawSprites(sprites, canvasScale, width, height);
    }

    if (showPerfHud) {
      fpsFrames++;
      fpsTimer += rawSeconds;
      if (fpsTimer >= 0.4) {
        currentFps = Math.round(fpsFrames / fpsTimer);
        fpsFrames = 0;
        fpsTimer = 0;
      }
      const st = renderer.getStats();
      const playerPos = game.getPlayer().getPosition();
      perfHud.textContent =
        `FPS: ${currentFps} | ${st.hdrEnabled ? 'HDR RGBA16F' : 'LDR RGBA8'} | Calls: ${st.drawCalls} (Shadow: ${st.shadowCalls}, Map: ${st.minimapCalls}) | Tris: ${st.triangles} | Pos: ${playerPos.x.toFixed(1)}, ${playerPos.y.toFixed(1)}, ${playerPos.z.toFixed(1)}`;
    }

    requestAnimationFrame(frameLoop);
  };

  // Expose minimal read-only debug handle on window without polluting production behavior
  (window as unknown as Record<string, unknown>).__jellyDebug = {
    getScreen: () => ui.getScreen(),
    getStatus: () => game.getSession().getState(),
    getPlayerPos: () => game.getPlayer().getPosition(),
    getStats: () => renderer.getStats(),
  };

  requestAnimationFrame(frameLoop);
}

void srgbToLinear3;
bootstrap().catch((err) => {
  console.error(err);
  const bootStatus = document.getElementById('boot-status');
  if (bootStatus) {
    bootStatus.textContent = `초기화 오류: ${err instanceof Error ? err.message : String(err)}`;
  }
});
