import * as THREE from 'three';

export interface FrameTimingsInput {
  worldMs: number;
  jellyMs: number;
  playerMs: number;
  renderMs: number;
  uiMs: number;
  totalFrameMs: number;
  groundQueries: number;
  flatFastHits: number;
  slopeRaycasts: number;
  jellyTotal: number;
  jellyVisible: number;
  jellyDistanceCulled: number;
  jellyAnimActive: number;
}

interface ProfilerSample extends FrameTimingsInput {
  gpuMs: number | null;
  drawCalls: number;
  renderedTris: number;
}

interface CullingAudit {
  totalMeshes: number;
  distanceCulledMeshes: number;
  frustumCulledMeshes: number;
  inFrustumMeshes: number;
  totalSceneTris: number;
  inFrustumTris: number;
}

interface VramEstimate {
  geomMB: number;
  texMB: number;
  targetMB: number;
  totalMB: number;
}

interface ExtDisjointTimerQueryWebGL2 {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

interface PendingGpuQuery {
  query: WebGLQuery;
}

const MAX_SAMPLES = 180;
const BUDGET_MS = 16.67;

export class Profiler {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.Camera;
  private dirLight: THREE.DirectionalLight;
  private onToggleDistanceCulling: (enabled: boolean) => void;

  private gl: WebGL2RenderingContext | null = null;
  private timerExt: ExtDisjointTimerQueryWebGL2 | null = null;
  private pendingQueries: PendingGpuQuery[] = [];
  private activeQuery: WebGLQuery | null = null;
  private latestGpuMs: number | null = null;

  private gpuVendorName = 'Unknown GPU';
  private isSoftwareRenderer = false;

  private samples: ProfilerSample[] = [];
  private frozen = false;
  private selectedIndex = -1;
  private visible = true;

  private frustumCullingEnabled = true;
  private distanceCullingEnabled = true;
  private shadowsEnabled = true;

  private frustum = new THREE.Frustum();
  private projScreenMatrix = new THREE.Matrix4();
  private lastAuditTime = 0;
  private lastVramTime = 0;
  private lastDomUpdateTime = 0;

  private audit: CullingAudit = {
    totalMeshes: 0,
    distanceCulledMeshes: 0,
    frustumCulledMeshes: 0,
    inFrustumMeshes: 0,
    totalSceneTris: 0,
    inFrustumTris: 0,
  };
  private vram: VramEstimate = {
    geomMB: 0,
    texMB: 0,
    targetMB: 0,
    totalMB: 0,
  };

  // DOM Elements
  private graphCanvas!: HTMLCanvasElement;
  private graphCtx!: CanvasRenderingContext2D;
  private elFpsLine!: HTMLElement;
  private elGpuName!: HTMLElement;
  private elGpuStats!: HTMLElement;
  private elVramStats!: HTMLElement;
  private elCpuStats!: HTMLElement;
  private elCullStats!: HTMLElement;
  private elPhysicsStats!: HTMLElement;
  private elBottleneck!: HTMLElement;
  private btnFreeze!: HTMLButtonElement;
  private btnFrustum!: HTMLButtonElement;
  private btnDistCull!: HTMLButtonElement;
  private btnShadow!: HTMLButtonElement;
  private btnCopy!: HTMLButtonElement;

  constructor(
    container: HTMLElement,
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    dirLight: THREE.DirectionalLight,
    onToggleDistanceCulling: (enabled: boolean) => void
  ) {
    this.container = container;
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.dirLight = dirLight;
    this.onToggleDistanceCulling = onToggleDistanceCulling;
    this.shadowsEnabled = renderer.shadowMap.enabled;

    this.initWebGLTelemetry();
    this.buildDom();
  }

  private initWebGLTelemetry(): void {
    const rawCtx = this.renderer.getContext();
    if (typeof WebGL2RenderingContext !== 'undefined' && rawCtx instanceof WebGL2RenderingContext) {
      this.gl = rawCtx;
      const ext = rawCtx.getExtension('EXT_disjoint_timer_query_webgl2') as
        | ExtDisjointTimerQueryWebGL2
        | null;
      if (ext) {
        this.timerExt = ext;
      }
    }

    const dbg = rawCtx.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      const rendererStr = String(rawCtx.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? 'WebGL GPU');
      this.gpuVendorName = rendererStr;
      this.isSoftwareRenderer = /swiftshader|llvmpipe|software|basic render/i.test(rendererStr);
    } else {
      this.gpuVendorName = String(rawCtx.getParameter(rawCtx.RENDERER) ?? 'WebGL2 Renderer');
    }
  }

  private buildDom(): void {
    this.container.innerHTML = `
      <div class="prof-header">
        <span class="prof-title">UNITY-STYLE PROFILER</span>
        <span id="prof-fps-line" class="prof-fps">-- FPS</span>
      </div>
      <div id="prof-gpu-name" class="prof-gpu-name"></div>
      <canvas id="prof-graph" width="360" height="104"></canvas>
      <div class="prof-legend">
        <span><i style="background:#52b788"></i>World</span>
        <span><i style="background:#ffd166"></i>Jelly</span>
        <span><i style="background:#4cc9f0"></i>Player</span>
        <span><i style="background:#ff7eb3"></i>Render</span>
        <span><i style="background:#b388ff"></i>UI</span>
        <span><i style="background:#00f5d4"></i>GPU</span>
      </div>
      <div id="prof-bottleneck" class="prof-bottleneck">분석 중...</div>
      <div class="prof-grid">
        <div class="prof-box">
          <div class="prof-box-title">CPU Frame</div>
          <div id="prof-cpu-stats" class="prof-box-body">-</div>
        </div>
        <div class="prof-box">
          <div class="prof-box-title">GPU &amp; Draw Calls</div>
          <div id="prof-gpu-stats" class="prof-box-body">-</div>
        </div>
        <div class="prof-box">
          <div class="prof-box-title">Culling Audit</div>
          <div id="prof-cull-stats" class="prof-box-body">-</div>
        </div>
        <div class="prof-box">
          <div class="prof-box-title">VRAM / Heap / Physics</div>
          <div id="prof-vram-stats" class="prof-box-body">-</div>
          <div id="prof-phys-stats" class="prof-box-body" style="margin-top:2px;opacity:.85">-</div>
        </div>
      </div>
      <div class="prof-actions">
        <button id="prof-btn-freeze" class="prof-btn">일시정지</button>
        <button id="prof-btn-frustum" class="prof-btn active">Frustum: ON</button>
        <button id="prof-btn-dist" class="prof-btn active">DistCull: ON</button>
        <button id="prof-btn-shadow" class="prof-btn${this.shadowsEnabled ? ' active' : ''}">Shadow: ${this.shadowsEnabled ? 'ON' : 'OFF'}</button>
        <button id="prof-btn-copy" class="prof-btn copy">DEVLOG 복사</button>
      </div>
    `;

    this.graphCanvas = this.container.querySelector('#prof-graph')!;
    this.graphCtx = this.graphCanvas.getContext('2d')!;
    this.elFpsLine = this.container.querySelector('#prof-fps-line')!;
    this.elGpuName = this.container.querySelector('#prof-gpu-name')!;
    this.elGpuStats = this.container.querySelector('#prof-gpu-stats')!;
    this.elVramStats = this.container.querySelector('#prof-vram-stats')!;
    this.elCpuStats = this.container.querySelector('#prof-cpu-stats')!;
    this.elCullStats = this.container.querySelector('#prof-cull-stats')!;
    this.elPhysicsStats = this.container.querySelector('#prof-phys-stats')!;
    this.elBottleneck = this.container.querySelector('#prof-bottleneck')!;
    this.btnFreeze = this.container.querySelector('#prof-btn-freeze')!;
    this.btnFrustum = this.container.querySelector('#prof-btn-frustum')!;
    this.btnDistCull = this.container.querySelector('#prof-btn-dist')!;
    this.btnShadow = this.container.querySelector('#prof-btn-shadow')!;
    this.btnCopy = this.container.querySelector('#prof-btn-copy')!;

    this.elGpuName.textContent = this.isSoftwareRenderer
      ? `⚠ SW 렌더러: ${this.gpuVendorName}`
      : `GPU: ${this.gpuVendorName}`;
    if (this.isSoftwareRenderer) {
      this.elGpuName.classList.add('warn');
    }

    this.btnFreeze.addEventListener('click', () => {
      this.frozen = !this.frozen;
      if (!this.frozen) this.selectedIndex = -1;
      this.btnFreeze.textContent = this.frozen ? '재개' : '일시정지';
      this.btnFreeze.classList.toggle('active', this.frozen);
      this.renderGraph();
      this.renderDomStats();
    });

    this.btnFrustum.addEventListener('click', () => {
      this.frustumCullingEnabled = !this.frustumCullingEnabled;
      this.btnFrustum.textContent = `Frustum: ${this.frustumCullingEnabled ? 'ON' : 'OFF'}`;
      this.btnFrustum.classList.toggle('active', this.frustumCullingEnabled);
      this.scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          obj.frustumCulled = this.frustumCullingEnabled;
        }
      });
    });

    this.btnDistCull.addEventListener('click', () => {
      this.distanceCullingEnabled = !this.distanceCullingEnabled;
      this.btnDistCull.textContent = `DistCull: ${this.distanceCullingEnabled ? 'ON' : 'OFF'}`;
      this.btnDistCull.classList.toggle('active', this.distanceCullingEnabled);
      this.onToggleDistanceCulling(this.distanceCullingEnabled);
    });

    this.btnShadow.addEventListener('click', () => {
      this.shadowsEnabled = !this.shadowsEnabled;
      this.btnShadow.textContent = `Shadow: ${this.shadowsEnabled ? 'ON' : 'OFF'}`;
      this.btnShadow.classList.toggle('active', this.shadowsEnabled);
      this.renderer.shadowMap.enabled = this.shadowsEnabled;
      this.dirLight.castShadow = this.shadowsEnabled;
      this.scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mats = (obj as THREE.Mesh).material;
          if (Array.isArray(mats)) {
            for (const m of mats) m.needsUpdate = true;
          } else if (mats) {
            mats.needsUpdate = true;
          }
        }
      });
    });

    this.btnCopy.addEventListener('click', () => {
      const md = this.buildMarkdownSnapshot();
      navigator.clipboard?.writeText(md).then(() => {
        this.btnCopy.textContent = '복사됨!';
        setTimeout(() => {
          this.btnCopy.textContent = 'DEVLOG 복사';
        }, 1400);
      }).catch(() => {});
    });

    this.graphCanvas.addEventListener('click', (e) => {
      if (this.samples.length === 0) return;
      const rect = this.graphCanvas.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
      const barStart = MAX_SAMPLES - this.samples.length;
      const idx = Math.round(relX * MAX_SAMPLES) - barStart;
      if (idx >= 0 && idx < this.samples.length) {
        this.frozen = true;
        this.selectedIndex = idx;
        this.btnFreeze.textContent = '재개';
        this.btnFreeze.classList.add('active');
        this.renderGraph();
        this.renderDomStats();
      }
    });
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.container.classList.toggle('hidden', !v);
  }

  isVisible(): boolean {
    return this.visible;
  }

  beginGpuQuery(): void {
    if (!this.gl || !this.timerExt || this.activeQuery) return;
    // Cap queued pending queries to avoid unbounded growth
    if (this.pendingQueries.length > 8) return;
    const q = this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(this.timerExt.TIME_ELAPSED_EXT, q);
    this.activeQuery = q;
  }

  endGpuQuery(): void {
    if (!this.gl || !this.timerExt || !this.activeQuery) return;
    this.gl.endQuery(this.timerExt.TIME_ELAPSED_EXT);
    this.pendingQueries.push({ query: this.activeQuery });
    this.activeQuery = null;
  }

  private pollGpuQueries(): void {
    if (!this.gl || !this.timerExt || this.pendingQueries.length === 0) return;

    const disjoint = this.gl.getParameter(this.timerExt.GPU_DISJOINT_EXT);
    if (disjoint) {
      for (const pq of this.pendingQueries) {
        this.gl.deleteQuery(pq.query);
      }
      this.pendingQueries = [];
      return;
    }

    while (this.pendingQueries.length > 0) {
      const head = this.pendingQueries[0];
      const available = this.gl.getQueryParameter(head.query, this.gl.QUERY_RESULT_AVAILABLE);
      if (!available) break;
      const ns = Number(this.gl.getQueryParameter(head.query, this.gl.QUERY_RESULT));
      this.gl.deleteQuery(head.query);
      this.pendingQueries.shift();
      this.latestGpuMs = ns / 1_000_000;
    }
  }

  private runCullingAudit(): void {
    this.camera.updateMatrixWorld();
    this.projScreenMatrix.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse
    );
    this.frustum.setFromProjectionMatrix(this.projScreenMatrix);

    let totalMeshes = 0;
    let distanceCulledMeshes = 0;
    let frustumCulledMeshes = 0;
    let inFrustumMeshes = 0;
    let totalSceneTris = 0;
    let inFrustumTris = 0;

    this.scene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      totalMeshes++;

      const idx = mesh.geometry?.index;
      const pos = mesh.geometry?.attributes.position;
      const tris = idx ? idx.count / 3 : pos ? pos.count / 3 : 0;
      totalSceneTris += tris;

      // Check ancestor visibility (distance culling sets group.visible = false)
      let vis = true;
      let cur: THREE.Object3D | null = mesh;
      while (cur) {
        if (!cur.visible) {
          vis = false;
          break;
        }
        cur = cur.parent;
      }
      if (!vis) {
        distanceCulledMeshes++;
        return;
      }

      if (mesh.frustumCulled && !this.frustum.intersectsObject(mesh)) {
        frustumCulledMeshes++;
      } else {
        inFrustumMeshes++;
        inFrustumTris += tris;
      }
    });

    this.audit = {
      totalMeshes,
      distanceCulledMeshes,
      frustumCulledMeshes,
      inFrustumMeshes,
      totalSceneTris: Math.round(totalSceneTris),
      inFrustumTris: Math.round(inFrustumTris),
    };
  }

  private runVramEstimate(): void {
    const geomSet = new Set<THREE.BufferGeometry>();
    const texSet = new Set<THREE.Texture>();
    let geomBytes = 0;
    let texBytes = 0;

    this.scene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry && !geomSet.has(mesh.geometry)) {
        geomSet.add(mesh.geometry);
        for (const attr of Object.values(mesh.geometry.attributes)) {
          if (attr?.array) geomBytes += attr.array.byteLength;
        }
        if (mesh.geometry.index?.array) {
          geomBytes += mesh.geometry.index.array.byteLength;
        }
      }
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m) continue;
        for (const val of Object.values(m)) {
          if (val && (val as THREE.Texture).isTexture && !texSet.has(val as THREE.Texture)) {
            const t = val as THREE.Texture;
            texSet.add(t);
            const img = t.image as { width?: number; height?: number } | undefined;
            if (img?.width && img?.height) {
              // RGBA8 + ~33% mipmap overhead
              texBytes += img.width * img.height * 4 * 1.33;
            }
          }
        }
      }
    });

    const shadowW = this.dirLight.shadow.mapSize.width || 1024;
    const shadowH = this.dirLight.shadow.mapSize.height || 1024;
    const canvas = this.renderer.domElement;
    const targetBytes =
      (this.shadowsEnabled ? shadowW * shadowH * 4 : 0) +
      canvas.width * canvas.height * 4 * 2;

    const geomMB = geomBytes / (1024 * 1024);
    const texMB = texBytes / (1024 * 1024);
    const targetMB = targetBytes / (1024 * 1024);

    this.vram = {
      geomMB,
      texMB,
      targetMB,
      totalMB: geomMB + texMB + targetMB,
    };
  }

  endFrame(input: FrameTimingsInput, nowMs: number): void {
    this.pollGpuQueries();

    if (nowMs - this.lastAuditTime >= 250) {
      this.lastAuditTime = nowMs;
      this.runCullingAudit();
    }
    if (nowMs - this.lastVramTime >= 1000) {
      this.lastVramTime = nowMs;
      this.runVramEstimate();
    }

    if (!this.frozen) {
      const sample: ProfilerSample = {
        ...input,
        gpuMs: this.latestGpuMs,
        drawCalls: this.renderer.info.render.calls,
        renderedTris: this.renderer.info.render.triangles,
      };
      this.samples.push(sample);
      if (this.samples.length > MAX_SAMPLES) {
        this.samples.shift();
      }
    }

    if (!this.visible) return;
    if (nowMs - this.lastDomUpdateTime >= 100) {
      this.lastDomUpdateTime = nowMs;
      this.renderGraph();
      this.renderDomStats();
    }
  }

  private renderGraph(): void {
    const ctx = this.graphCtx;
    const w = this.graphCanvas.width;
    const h = this.graphCanvas.height;

    ctx.fillStyle = '#121318';
    ctx.fillRect(0, 0, w, h);

    const maxMs = 40;
    const y60 = h - (BUDGET_MS / maxMs) * h;
    const y30 = h - (33.33 / maxMs) * h;

    // Guidelines (30fps / 60fps)
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = 'rgba(110, 243, 165, 0.45)';
    ctx.beginPath();
    ctx.moveTo(0, y60);
    ctx.lineTo(w, y60);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 107, 139, 0.45)';
    ctx.beginPath();
    ctx.moveTo(0, y30);
    ctx.lineTo(w, y30);
    ctx.stroke();
    ctx.setLineDash([]);

    const barW = w / MAX_SAMPLES;
    const startOffset = MAX_SAMPLES - this.samples.length;

    for (let i = 0; i < this.samples.length; i++) {
      const s = this.samples[i];
      const x = (startOffset + i) * barW;
      let curY = h;

      const layers: Array<[number, string]> = [
        [s.worldMs, '#52b788'],
        [s.jellyMs, '#ffd166'],
        [s.playerMs, '#4cc9f0'],
        [s.renderMs, '#ff7eb3'],
        [s.uiMs, '#b388ff'],
      ];

      for (const [ms, color] of layers) {
        const segH = Math.min(curY, (ms / maxMs) * h);
        if (segH > 0.3) {
          ctx.fillStyle = color;
          ctx.fillRect(x, curY - segH, Math.max(1, barW - 0.3), segH);
          curY -= segH;
        }
      }

      if (i === this.selectedIndex) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x, 0, Math.max(2, barW), h);
      }
    }

    // GPU ms curve overlay
    ctx.strokeStyle = '#00f5d4';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < this.samples.length; i++) {
      const g = this.samples[i].gpuMs;
      if (g === null) continue;
      const x = (startOffset + i + 0.5) * barW;
      const y = Math.max(2, h - (g / maxMs) * h);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    if (started) ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.font = '10px monospace';
    ctx.fillText('16.6ms (60fps)', 4, Math.max(10, y60 - 3));
    ctx.fillText('33.3ms (30fps)', 4, Math.max(10, y30 - 3));
  }

  private renderDomStats(): void {
    if (this.samples.length === 0) return;

    const target =
      this.selectedIndex >= 0 && this.selectedIndex < this.samples.length
        ? this.samples[this.selectedIndex]
        : this.samples[this.samples.length - 1];

    // Rolling FPS & 1% low
    const frameTimes = this.samples.map((s) => Math.max(0.5, s.totalFrameMs));
    const avgFrame = frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length;
    const avgFps = Math.round(1000 / Math.max(1, avgFrame));
    const sorted = [...frameTimes].sort((a, b) => b - a);
    const p1Frame = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.01))];
    const low1Fps = Math.round(1000 / Math.max(1, p1Frame));
    const curFps = Math.round(1000 / Math.max(1, target.totalFrameMs));

    this.elFpsLine.textContent = `${curFps} FPS (평균 ${avgFps} · 1%Low ${low1Fps})`;

    const cpuWork =
      target.worldMs + target.jellyMs + target.playerMs + target.renderMs + target.uiMs;
    this.elCpuStats.innerHTML =
      `Frame ${target.totalFrameMs.toFixed(1)}ms | Work ${cpuWork.toFixed(2)}ms<br>` +
      `World ${target.worldMs.toFixed(2)} · Jelly ${target.jellyMs.toFixed(2)}<br>` +
      `Player ${target.playerMs.toFixed(2)} · Render ${target.renderMs.toFixed(2)}`;

    const gpuStr =
      target.gpuMs !== null
        ? `${target.gpuMs.toFixed(2)}ms (${Math.round((target.gpuMs / BUDGET_MS) * 100)}% / 60fps)`
        : '미지원(WebGL2 Timer 미노출)';
    this.elGpuStats.innerHTML =
      `GPU 시간: <b>${gpuStr}</b><br>` +
      `Draw Calls: <b>${target.drawCalls}</b><br>` +
      `Rendered Tris: <b>${target.renderedTris.toLocaleString()}</b>`;

    const culledTotal = this.audit.distanceCulledMeshes + this.audit.frustumCulledMeshes;
    const cullPct =
      this.audit.totalMeshes > 0
        ? Math.round((culledTotal / this.audit.totalMeshes) * 100)
        : 0;
    this.elCullStats.innerHTML =
      `Mesh: 전체 ${this.audit.totalMeshes} → 렌더 ${this.audit.inFrustumMeshes} (<b>${cullPct}% 컬링</b>)<br>` +
      `Frustum 제외: ${this.audit.frustumCulledMeshes} | 거리 제외: ${this.audit.distanceCulledMeshes}<br>` +
      `Jelly AI: ${target.jellyVisible}/${target.jellyTotal} 표시 (Anim ${target.jellyAnimActive})`;

    const perfMem = (
      performance as unknown as { memory?: { usedJSHeapSize: number } }
    ).memory;
    const heapStr = perfMem
      ? `${(perfMem.usedJSHeapSize / (1024 * 1024)).toFixed(0)}MB`
      : 'N/A';

    this.elVramStats.innerHTML =
      `추정 VRAM: <b>${this.vram.totalMB.toFixed(1)}MB</b> ` +
      `(Tex ${this.vram.texMB.toFixed(1)} / Geo ${this.vram.geomMB.toFixed(1)} / RT ${this.vram.targetMB.toFixed(1)})<br>` +
      `JS Heap: ${heapStr} | Geo ${this.renderer.info.memory.geometries} · Tex ${this.renderer.info.memory.textures}`;

    this.elPhysicsStats.textContent =
      `지형조회: ${target.groundQueries}회 (평면O(1) ${target.flatFastHits} / 경사Ray ${target.slopeRaycasts})`;

    // Automatic Root-Cause Bottleneck Classifier
    if (this.isSoftwareRenderer) {
      this.elBottleneck.textContent = '병목 진단: 소프트웨어 렌더러 동작 중 (브라우저 하드웨어 가속 확인 필요)';
      this.elBottleneck.className = 'prof-bottleneck warn';
    } else if (target.gpuMs !== null && target.gpuMs > 13 && target.gpuMs > cpuWork) {
      this.elBottleneck.textContent = `병목 진단: GPU 바운드 (${target.gpuMs.toFixed(1)}ms, Tris ${target.renderedTris.toLocaleString()})`;
      this.elBottleneck.className = 'prof-bottleneck warn';
    } else if (cpuWork > 12) {
      const stages: Array<[string, number]> = [
        ['World', target.worldMs],
        ['Jelly AI', target.jellyMs],
        ['Player', target.playerMs],
        ['Render Submit', target.renderMs],
        ['UI/Minimap', target.uiMs],
      ];
      stages.sort((a, b) => b[1] - a[1]);
      this.elBottleneck.textContent = `병목 진단: CPU 바운드 — ${stages[0][0]} (${stages[0][1].toFixed(2)}ms)`;
      this.elBottleneck.className = 'prof-bottleneck warn';
    } else {
      this.elBottleneck.textContent = `상태 양호: CPU ${cpuWork.toFixed(1)}ms / Draw ${target.drawCalls} / 컬링 ${cullPct}%`;
      this.elBottleneck.className = 'prof-bottleneck ok';
    }
  }

  private buildMarkdownSnapshot(): string {
    const s = this.samples[this.samples.length - 1];
    if (!s) return 'No profiler samples captured yet.';
    const fps = Math.round(1000 / Math.max(1, s.totalFrameMs));
    const gpuStr = s.gpuMs !== null ? `${s.gpuMs.toFixed(2)}ms` : 'N/A';
    return [
      `### Profiler Snapshot (${new Date().toISOString().slice(0, 19).replace('T', ' ')})`,
      `- **GPU**: ${this.gpuVendorName}`,
      `- **FPS / Frame**: ${fps} FPS (${s.totalFrameMs.toFixed(2)}ms) | **GPU Time**: ${gpuStr}`,
      `- **CPU Breakdown**: World ${s.worldMs.toFixed(2)}ms, Jelly ${s.jellyMs.toFixed(2)}ms, Player ${s.playerMs.toFixed(2)}ms, Render ${s.renderMs.toFixed(2)}ms, UI ${s.uiMs.toFixed(2)}ms`,
      `- **Draw Calls / Tris**: ${s.drawCalls} calls / ${s.renderedTris.toLocaleString()} tris`,
      `- **Culling**: ${this.audit.inFrustumMeshes}/${this.audit.totalMeshes} meshes rendered (Frustum culled ${this.audit.frustumCulledMeshes}, Distance culled ${this.audit.distanceCulledMeshes}; Jelly ${s.jellyVisible}/${s.jellyTotal})`,
      `- **Estimated VRAM**: ${this.vram.totalMB.toFixed(1)}MB (Tex ${this.vram.texMB.toFixed(1)}MB, Geo ${this.vram.geomMB.toFixed(1)}MB, RT ${this.vram.targetMB.toFixed(1)}MB)`,
    ].join('\n');
  }
}
