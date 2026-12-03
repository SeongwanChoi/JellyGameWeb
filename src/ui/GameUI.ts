import type { AudioManager } from '../game/AudioManager';
import {
  DataManager,
  koreanColorName,
  rgbToCss,
} from '../game/DataManager';

export interface GameUIHandlers {
  onStartPrologue: () => void;
  onFinishPrologue: () => void;
  onOpenSettings: () => void;
  onCloseSettings: () => void;
  onRestartGame: () => void;
  onReturnTitle: () => void;
  onToggleMinimap: () => boolean;
  onToggleProfiler: () => boolean;
}

export class GameUI {
  private root: HTMLElement;
  private audio: AudioManager;
  private handlers: GameUIHandlers;

  private titleScreen!: HTMLElement;
  private prologueScreen!: HTMLElement;
  private loadingScreen!: HTMLElement;
  private hudLayer!: HTMLElement;
  private settingsModal!: HTMLElement;
  private howToPlayModal!: HTMLElement;
  private epilogueScreen!: HTMLElement;
  private resultModal!: HTMLElement;
  private fadeCurtain!: HTMLElement;
  private toastContainer!: HTMLElement;

  readonly canvasContainer: HTMLElement;
  readonly minimapCanvas: HTMLCanvasElement;
  readonly profilerContainer: HTMLElement;

  private prologueSlides: HTMLElement[] = [];
  private prologueIndex = 0;
  private epilogueClickResolver: (() => void) | null = null;
  private targetColorCheckImg!: HTMLElement;

  constructor(
    appRoot: HTMLElement,
    audio: AudioManager,
    handlers: GameUIHandlers
  ) {
    this.root = appRoot;
    this.audio = audio;
    this.handlers = handlers;

    this.root.innerHTML = `
      <div id="game-canvas-container"></div>

      <!-- Title Screen -->
      <section id="title-screen" class="screen-layer">
        <div class="title-backdrop-glow"></div>
        <div class="title-content">
          <img class="title-bear" src="/assets/ui/char_bear.png" alt="Jelly Bear" />
          <div class="title-logo">JELLY BEAR</div>
          <div class="title-subtitle">달콤한 쿠키 세상에서 목표 젤리가 되어 저울에 올라가자!</div>
          <div class="title-buttons">
            <button id="btn-start" class="jelly-img-btn primary">게임 시작</button>
            <button id="btn-howto" class="jelly-img-btn secondary">게임 방법</button>
            <button id="btn-title-settings" class="jelly-img-btn">설정</button>
          </div>
        </div>
      </section>

      <!-- Prologue -->
      <section id="prologue-screen" class="screen-layer hidden">
        <div class="prologue-stage">
          <img class="prologue-slide" src="/assets/ui/prologue_1.png" alt="Prologue 1" />
          <img class="prologue-slide" src="/assets/ui/prologue_2.png" alt="Prologue 2" />
          <img class="prologue-slide" src="/assets/ui/prologue_3.png" alt="Prologue 3" />
        </div>
        <div class="prologue-footer">
          <span id="prologue-step-label">1 / 3 — 클릭하거나 아무 키나 눌러 다음으로</span>
          <button id="btn-skip-prologue" class="skip-btn">건너뛰기</button>
        </div>
      </section>

      <!-- Loading -->
      <section id="loading-screen" class="screen-layer hidden">
        <div class="loading-box">
          <div id="loading-label">달콤한 월드를 불러오는 중...</div>
          <div class="loading-bar-track">
            <div id="loading-fill" class="loading-bar-fill"></div>
          </div>
          <div id="loading-pct">0%</div>
        </div>
      </section>

      <!-- In-Game HUD -->
      <section id="hud-layer" class="screen-layer hidden">
        <div class="hud-card hud-top-left">
          <div class="target-header">
            <div id="hud-target-swatch" class="target-color-swatch"></div>
            <div id="hud-target-title" class="target-title">목표</div>
          </div>
          <div class="mission-list">
            <div id="mission-color" class="mission-item">
              <span class="mission-check">✓</span>
              <span id="mission-color-text">목표 색상 젤리 만들기</span>
            </div>
            <div id="mission-scale" class="mission-item">
              <span class="mission-check">✓</span>
              <span id="mission-scale-text">목표 크기 레벨 만들기</span>
            </div>
            <div id="mission-time" class="mission-item">
              <span class="mission-check">✓</span>
              <span id="mission-time-text">120초 이내 클리어하기</span>
            </div>
          </div>
        </div>

        <div id="hud-timer" class="hud-card hud-top-center">02:30</div>

        <div class="hud-top-right">
          <div class="hud-icon-row">
            <button id="btn-hud-profiler" class="hud-icon-btn">프로파일러 (F3)</button>
            <button id="btn-hud-minimap" class="hud-icon-btn">
              <img src="/assets/ui/minimap_btn.png" alt="" style="height:20px" />
              미니맵 확대
            </button>
            <button id="btn-hud-help" class="hud-icon-btn">도움말</button>
            <button id="btn-hud-settings" class="hud-icon-btn">설정 (ESC)</button>
          </div>
          <div class="hud-card minimap-frame">
            <canvas id="minimap-canvas" width="280" height="280"></canvas>
          </div>
        </div>

        <div class="hud-card hud-bottom-left">
          <div class="current-color-row">
            <div id="hud-current-swatch" class="current-color-badge">
              <img id="hud-color-check" class="color-match-check hidden" src="/assets/ui/check_icon.png" alt="달성" />
            </div>
            <div>
              <div id="hud-current-color-name" style="font-size:19px;font-weight:900;">하양 젤리</div>
              <div id="hud-current-scale" style="font-size:15px;color:#ffd166;font-weight:700;">Lv.1 (0 / 5)</div>
            </div>
          </div>
          <div class="scale-xp-track">
            <div id="hud-xp-fill" class="scale-xp-fill"></div>
          </div>
          <div id="hud-score" style="font-size:16px;font-weight:700;">점수: 0점</div>
        </div>

        <div id="profiler-panel" class="hud-card profiler-panel"></div>

        <div class="hud-card hud-controls-hint">
          WASD 이동 · Space 점프 · R 초기화 · F3 프로파일러 · ESC 설정
        </div>
      </section>

      <div id="toast-container"></div>

      <!-- How To Play Modal -->
      <div id="howto-modal" class="screen-layer modal-overlay hidden">
        <div class="modal-card">
          <h2>게임 방법</h2>
          <img class="howtoplay-img" src="/assets/ui/howtoplay_bg.png" alt="How to play" />
          <ul class="howtoplay-list">
            <li>• <b>WASD / 방향키</b>: 젤리 곰 이동</li>
            <li>• <b>Space</b>: 점프 (Lv.3 이상이면 더 높이 점프!)</li>
            <li>• <b>젤리 흡수</b>: 맵에 있는 색깔 젤리들을 먹어 목표 색상과 크기 레벨을 맞추세요. (하양 젤리 / R키로 초기화 가능)</li>
            <li>• <b>우유 웅덩이 주의</b>: 밟으면 크기가 1레벨 감소합니다!</li>
            <li>• <b>클리어</b>: 목표 색상과 크기를 맞춘 뒤 황금 화살표 아래 <b>저울</b> 위에 올라가세요.</li>
          </ul>
          <div class="modal-actions">
            <button id="btn-close-howto" class="jelly-img-btn primary">닫기</button>
          </div>
        </div>
      </div>

      <!-- Settings Modal -->
      <div id="settings-modal" class="screen-layer modal-overlay hidden">
        <div class="modal-card">
          <h2>설정</h2>
          <div class="slider-row">
            <span>배경음 (BGM)</span>
            <input id="slider-bgm" type="range" min="0" max="100" />
            <span id="val-bgm" style="width:36px;">45</span>
          </div>
          <div class="slider-row">
            <span>효과음 (SFX)</span>
            <input id="slider-sfx" type="range" min="0" max="100" />
            <span id="val-sfx" style="width:36px;">70</span>
          </div>
          <div class="modal-actions">
            <button id="btn-settings-resume" class="jelly-img-btn primary">계속하기</button>
            <button id="btn-settings-restart" class="jelly-img-btn secondary">다시 시작</button>
            <button id="btn-settings-title" class="jelly-img-btn">메인으로</button>
          </div>
        </div>
      </div>

      <!-- Epilogue -->
      <section id="epilogue-screen" class="screen-layer hidden">
        <img src="/assets/ui/epilogue.png" alt="Epilogue" />
        <div style="margin-top:16px;color:#ffe9c7;font-size:20px;">화면을 클릭하면 결과 화면으로 이동합니다</div>
      </section>

      <!-- Result Modal -->
      <div id="result-modal" class="screen-layer modal-overlay hidden">
        <div class="modal-card">
          <h2 id="result-heading">스테이지 클리어!</h2>
          <div id="result-stars" class="stars-row"></div>
          <div class="result-stats">
            <div id="result-score">최종 점수: 0점</div>
            <div id="result-time">소요 시간: 0초</div>
          </div>
          <div class="modal-actions">
            <button id="btn-result-replay" class="jelly-img-btn primary">다시 플레이</button>
            <button id="btn-result-title" class="jelly-img-btn">메인 화면</button>
          </div>
        </div>
      </div>

      <div id="fade-curtain" class="screen-layer"></div>
    `;

    this.canvasContainer = this.root.querySelector('#game-canvas-container')!;
    this.minimapCanvas = this.root.querySelector('#minimap-canvas')!;
    this.profilerContainer = this.root.querySelector('#profiler-panel')!;
    this.titleScreen = this.root.querySelector('#title-screen')!;
    this.prologueScreen = this.root.querySelector('#prologue-screen')!;
    this.loadingScreen = this.root.querySelector('#loading-screen')!;
    this.hudLayer = this.root.querySelector('#hud-layer')!;
    this.settingsModal = this.root.querySelector('#settings-modal')!;
    this.howToPlayModal = this.root.querySelector('#howto-modal')!;
    this.epilogueScreen = this.root.querySelector('#epilogue-screen')!;
    this.resultModal = this.root.querySelector('#result-modal')!;
    this.fadeCurtain = this.root.querySelector('#fade-curtain')!;
    this.toastContainer = this.root.querySelector('#toast-container')!;
    this.targetColorCheckImg = this.root.querySelector('#hud-color-check')!;
    this.prologueSlides = [...this.root.querySelectorAll<HTMLElement>('.prologue-slide')];

    this.bindEvents();
  }

  private bindEvents(): void {
    // Title buttons
    this.root.querySelector('#btn-start')!.addEventListener('click', () => {
      this.audio.playSfx('btn1');
      this.handlers.onStartPrologue();
    });
    this.root.querySelector('#btn-howto')!.addEventListener('click', () => {
      this.audio.playSfx('btnClick');
      this.howToPlayModal.classList.remove('hidden');
    });
    this.root.querySelector('#btn-title-settings')!.addEventListener('click', () => {
      this.audio.playSfx('btnClick');
      this.openSettings(false);
    });
    this.root.querySelector('#btn-close-howto')!.addEventListener('click', () => {
      this.audio.playSfx('btnClick');
      this.howToPlayModal.classList.add('hidden');
    });

    // Prologue advance
    this.prologueScreen.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).id === 'btn-skip-prologue') return;
      this.advancePrologue();
    });
    this.root.querySelector('#btn-skip-prologue')!.addEventListener('click', () => {
      this.audio.playSfx('btn1');
      this.handlers.onFinishPrologue();
    });
    window.addEventListener('keydown', (e) => {
      if (!this.prologueScreen.classList.contains('hidden')) {
        e.preventDefault();
        this.advancePrologue();
        return;
      }
      if (e.code === 'F3' && !this.hudLayer.classList.contains('hidden')) {
        e.preventDefault();
        this.handlers.onToggleProfiler();
        return;
      }
      if (e.code === 'Escape' && !this.hudLayer.classList.contains('hidden')) {
        if (this.settingsModal.classList.contains('hidden')) {
          this.openSettings(true);
        } else {
          this.closeSettings();
        }
      }
    });

    // HUD buttons
    this.root.querySelector('#btn-hud-profiler')!.addEventListener('click', () => {
      this.audio.playSfx('btnClick');
      this.handlers.onToggleProfiler();
    });
    this.root.querySelector('#btn-hud-minimap')!.addEventListener('click', () => {
      const expanded = this.handlers.onToggleMinimap();
      this.minimapCanvas.classList.toggle('expanded', expanded);
      this.audio.playSfx(expanded ? 'zoomIn' : 'zoomOut');
    });
    this.root.querySelector('#btn-hud-help')!.addEventListener('click', () => {
      this.audio.playSfx('btnClick');
      this.howToPlayModal.classList.remove('hidden');
    });
    this.root.querySelector('#btn-hud-settings')!.addEventListener('click', () => {
      this.audio.playSfx('btnClick');
      this.openSettings(true);
    });

    // Sliders
    const bgmSlider = this.root.querySelector<HTMLInputElement>('#slider-bgm')!;
    const sfxSlider = this.root.querySelector<HTMLInputElement>('#slider-sfx')!;
    const bgmVal = this.root.querySelector('#val-bgm')!;
    const sfxVal = this.root.querySelector('#val-sfx')!;
    bgmSlider.value = String(Math.round(this.audio.bgmVolume * 100));
    sfxSlider.value = String(Math.round(this.audio.sfxVolume * 100));
    bgmVal.textContent = bgmSlider.value;
    sfxVal.textContent = sfxSlider.value;

    bgmSlider.addEventListener('input', () => {
      bgmVal.textContent = bgmSlider.value;
      this.audio.setBgmVolume(Number(bgmSlider.value) / 100);
    });
    sfxSlider.addEventListener('input', () => {
      sfxVal.textContent = sfxSlider.value;
      this.audio.setSfxVolume(Number(sfxSlider.value) / 100);
    });

    this.root.querySelector('#btn-settings-resume')!.addEventListener('click', () => {
      this.audio.playSfx('btnClick');
      this.closeSettings();
    });
    this.root.querySelector('#btn-settings-restart')!.addEventListener('click', () => {
      this.audio.playSfx('btn1');
      this.settingsModal.classList.add('hidden');
      this.handlers.onRestartGame();
    });
    this.root.querySelector('#btn-settings-title')!.addEventListener('click', () => {
      this.audio.playSfx('btnClick');
      this.settingsModal.classList.add('hidden');
      this.handlers.onReturnTitle();
    });

    // Epilogue click
    this.epilogueScreen.addEventListener('click', () => {
      this.audio.playSfx('btn1');
      this.epilogueClickResolver?.();
      this.epilogueClickResolver = null;
    });

    // Result buttons
    this.root.querySelector('#btn-result-replay')!.addEventListener('click', () => {
      this.audio.playSfx('btn1');
      this.resultModal.classList.add('hidden');
      this.handlers.onRestartGame();
    });
    this.root.querySelector('#btn-result-title')!.addEventListener('click', () => {
      this.audio.playSfx('btnClick');
      this.resultModal.classList.add('hidden');
      this.handlers.onReturnTitle();
    });
  }

  private openSettings(inGame: boolean): void {
    const restartBtn = this.root.querySelector('#btn-settings-restart')!;
    const titleBtn = this.root.querySelector('#btn-settings-title')!;
    restartBtn.classList.toggle('hidden', !inGame);
    titleBtn.classList.toggle('hidden', !inGame);
    this.settingsModal.classList.remove('hidden');
    if (inGame) this.handlers.onOpenSettings();
  }

  private closeSettings(): void {
    this.settingsModal.classList.add('hidden');
    this.handlers.onCloseSettings();
  }

  showTitle(): void {
    this.titleScreen.classList.remove('hidden');
    this.prologueScreen.classList.add('hidden');
    this.loadingScreen.classList.add('hidden');
    this.hudLayer.classList.add('hidden');
    this.epilogueScreen.classList.add('hidden');
    this.resultModal.classList.add('hidden');
  }

  startPrologue(): void {
    this.titleScreen.classList.add('hidden');
    this.prologueScreen.classList.remove('hidden');
    this.prologueIndex = 0;
    this.updatePrologueSlides();
  }

  private advancePrologue(): void {
    this.audio.playSfx('btn1');
    this.prologueIndex++;
    if (this.prologueIndex >= this.prologueSlides.length) {
      this.handlers.onFinishPrologue();
      return;
    }
    this.updatePrologueSlides();
  }

  private updatePrologueSlides(): void {
    this.prologueSlides.forEach((el, idx) => {
      el.classList.toggle('active', idx === this.prologueIndex);
      el.classList.toggle('past', idx < this.prologueIndex);
    });
    this.root.querySelector('#prologue-step-label')!.textContent =
      `${this.prologueIndex + 1} / ${this.prologueSlides.length} — 클릭하거나 아무 키나 눌러 다음으로`;
  }

  showLoading(progress: number, label: string): void {
    this.prologueScreen.classList.add('hidden');
    this.loadingScreen.classList.remove('hidden');
    const pct = Math.round(progress * 100);
    this.root.querySelector<HTMLElement>('#loading-fill')!.style.width = `${pct}%`;
    this.root.querySelector('#loading-pct')!.textContent = `${pct}%`;
    this.root.querySelector('#loading-label')!.textContent = label;
  }

  showInGame(): void {
    this.titleScreen.classList.add('hidden');
    this.prologueScreen.classList.add('hidden');
    this.loadingScreen.classList.add('hidden');
    this.epilogueScreen.classList.add('hidden');
    this.resultModal.classList.add('hidden');
    this.hudLayer.classList.remove('hidden');
  }

  setTargetColorReached(reached: boolean): void {
    this.targetColorCheckImg.classList.toggle('hidden', !reached);
  }

  showToast(message: string, color = '#ffd166'): void {
    const el = document.createElement('div');
    el.className = 'toast-pill';
    el.style.color = color;
    el.textContent = message;
    this.toastContainer.appendChild(el);
    setTimeout(() => el.remove(), 1850);
  }

  updateHud(data: DataManager): void {
    const targetColor = data.thisGameRangeRule.resultType;
    const targetKo = koreanColorName(targetColor);
    const targetLvl = data.targetScaleLevel;

    this.root.querySelector<HTMLElement>('#hud-target-swatch')!.style.background =
      rgbToCss(data.thisGameRangeRule.color);
    this.root.querySelector('#hud-target-title')!.textContent =
      `${targetKo} 젤리 Lv.${targetLvl} 가 될거야!`;

    this.root.querySelector('#mission-color-text')!.textContent = `${targetKo}색 젤리 만들기`;
    this.root.querySelector('#mission-scale-text')!.textContent = `크기 Lv.${targetLvl}레벨 만들기`;
    this.root.querySelector('#mission-time-text')!.textContent = `${data.targetTime}초 이내 클리어하기`;

    this.root.querySelector('#mission-color')!.classList.toggle('done', data.isColorConditionMet());
    this.root.querySelector('#mission-scale')!.classList.toggle('done', data.isScaleConditionMet());
    this.root.querySelector('#mission-time')!.classList.toggle('done', data.isTimeBonusMet());

    // Timer
    const secLeft = Math.max(0, Math.floor(data.currentTime));
    const mm = String(Math.floor(secLeft / 60)).padStart(2, '0');
    const ss = String(secLeft % 60).padStart(2, '0');
    const timerEl = this.root.querySelector('#hud-timer')!;
    timerEl.textContent = `${mm}:${ss}`;
    timerEl.classList.toggle('urgent', secLeft <= 30);

    // Current player status
    this.root.querySelector<HTMLElement>('#hud-current-swatch')!.style.background =
      rgbToCss(data.currentColor);
    const determined = data.determineCurrentColor(data.systemCurrentColor);
    const curName =
      determined !== 'None'
        ? `${koreanColorName(determined)} 젤리`
        : data.systemCurrentColor.r > 235 && data.systemCurrentColor.g > 235 && data.systemCurrentColor.b > 235
          ? '하양 젤리'
          : '섞인 젤리';
    this.root.querySelector('#hud-current-color-name')!.textContent = curName;

    const xp = data.absorbedJellyCount;
    const maxXp = data.scaleLevelUpExp;
    const isMax = data.playerCurrentScaleLevel >= data.maxScaleLevel;
    this.root.querySelector('#hud-current-scale')!.textContent = isMax
      ? `Lv.${data.playerCurrentScaleLevel} (MAX)`
      : `Lv.${data.playerCurrentScaleLevel} (${xp} / ${maxXp})`;
    this.root.querySelector<HTMLElement>('#hud-xp-fill')!.style.width = isMax
      ? '100%'
      : `${Math.min(100, (xp / maxXp) * 100)}%`;

    this.root.querySelector('#hud-score')!.textContent = `점수: ${data.currentScore}점`;
  }

  async playClearSequence(stars: number, data: DataManager): Promise<void> {
    this.fadeCurtain.classList.add('visible');
    await this.wait(950);

    this.hudLayer.classList.add('hidden');
    this.epilogueScreen.classList.remove('hidden');
    this.fadeCurtain.classList.remove('visible');

    await new Promise<void>((resolve) => {
      this.epilogueClickResolver = resolve;
    });

    this.fadeCurtain.classList.add('visible');
    await this.wait(950);

    this.epilogueScreen.classList.add('hidden');
    this.showResult(true, stars, data);
    this.fadeCurtain.classList.remove('visible');
    this.audio.playSfx('missionComplete');
  }

  showResult(cleared: boolean, stars: number, data: DataManager): void {
    this.hudLayer.classList.add('hidden');
    this.resultModal.classList.remove('hidden');
    this.root.querySelector('#result-heading')!.textContent = cleared
      ? '스테이지 클리어!'
      : '시간 초과! 실패...';

    const starsRow = this.root.querySelector('#result-stars')!;
    starsRow.innerHTML = '';
    for (let i = 0; i < 3; i++) {
      const img = document.createElement('img');
      img.src = i < stars ? '/assets/ui/star_filled.png' : '/assets/ui/star_empty.png';
      img.alt = i < stars ? '별 획득' : '빈 별';
      starsRow.appendChild(img);
    }

    const elapsedSec = Math.round(data.limitTime - data.currentTime);
    this.root.querySelector('#result-score')!.textContent = `최종 점수: ${data.currentScore}점`;
    this.root.querySelector('#result-time')!.textContent = `소요 시간: ${elapsedSec}초`;
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
