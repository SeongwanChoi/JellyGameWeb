import './style.css';
import type { LoadedAssets } from './game/AssetLoader';
import { loadAllAssets } from './game/AssetLoader';
import { AudioManager } from './game/AudioManager';
import { GameEngine } from './game/GameEngine';
import { GameUI } from './ui/GameUI';

const app = document.querySelector<HTMLDivElement>('#app')!;
const audio = new AudioManager();

let cachedAssets: LoadedAssets | null = null;
let engine: GameEngine | null = null;
let isLoading = false;

const ui = new GameUI(app, audio, {
  onStartPrologue: () => {
    audio.tryPlayBgm();
    ui.startPrologue();
  },
  onFinishPrologue: () => {
    void enterGame();
  },
  onOpenSettings: () => {
    engine?.setPaused(true);
  },
  onCloseSettings: () => {
    engine?.setPaused(false);
  },
  onRestartGame: () => {
    if (!engine) return;
    ui.showInGame();
    engine.startNewGame();
  },
  onReturnTitle: () => {
    engine?.setPaused(true);
    ui.showTitle();
  },
  onToggleMinimap: () => {
    return engine ? engine.toggleMinimapSize() : false;
  },
  onToggleProfiler: () => {
    return engine ? engine.toggleProfiler() : false;
  },
});

async function enterGame(): Promise<void> {
  if (isLoading) return;
  isLoading = true;

  try {
    if (!cachedAssets) {
      ui.showLoading(0, '에셋 불러오는 중...');
      cachedAssets = await loadAllAssets((progress, label) => {
        ui.showLoading(progress, label);
      });
    }

    if (!engine) {
      engine = new GameEngine(
        ui.canvasContainer,
        ui.minimapCanvas,
        ui.profilerContainer,
        cachedAssets,
        audio,
        {
          onHudUpdate: () => {
            if (engine) ui.updateHud(engine.data);
          },
          onToast: (msg, color) => ui.showToast(msg, color),
          onTargetColorReached: (reached) => ui.setTargetColorReached(reached),
          onGameClear: (stars) => {
            if (engine) void ui.playClearSequence(stars, engine.data);
          },
          onGameFail: () => {
            if (engine) ui.showResult(false, 0, engine.data);
          },
        }
      );
    }

    ui.showInGame();
    engine.startNewGame();
  } finally {
    isLoading = false;
  }
}

ui.showTitle();
