const STORAGE_BGM = 'jellygame_bgm_volume';
const STORAGE_SFX = 'jellygame_sfx_volume';

export type SfxKey =
  | 'jump'
  | 'colorMix'
  | 'scaleUp'
  | 'crash'
  | 'machine'
  | 'missionComplete'
  | 'fail'
  | 'btn1'
  | 'btnClick'
  | 'zoomIn'
  | 'zoomOut';

const SFX_PATHS: Record<SfxKey, string> = {
  jump: '/assets/audio/jump.mp3',
  colorMix: '/assets/audio/color_mix.mp3',
  scaleUp: '/assets/audio/scale_up.mp3',
  crash: '/assets/audio/crash.mp3',
  machine: '/assets/audio/machine.mp3',
  missionComplete: '/assets/audio/mission_complete.mp3',
  fail: '/assets/audio/fail.mp3',
  btn1: '/assets/audio/btn_1.mp3',
  btnClick: '/assets/audio/btn_click.mp3',
  zoomIn: '/assets/audio/zoom_in.mp3',
  zoomOut: '/assets/audio/zoom_out.mp3',
};

export class AudioManager {
  private bgmAudio: HTMLAudioElement;
  private walkAudio: HTMLAudioElement;
  private milkWalkAudio: HTMLAudioElement;
  private sfxTemplates: Partial<Record<SfxKey, HTMLAudioElement>> = {};

  private _bgmVolume = 0.45;
  private _sfxVolume = 0.7;
  private _isWalking = false;
  private _isSteppingMilk = false;
  private _unlocked = false;

  constructor() {
    const savedBgm = localStorage.getItem(STORAGE_BGM);
    const savedSfx = localStorage.getItem(STORAGE_SFX);
    if (savedBgm !== null && !Number.isNaN(+savedBgm)) this._bgmVolume = Math.max(0, Math.min(1, +savedBgm));
    if (savedSfx !== null && !Number.isNaN(+savedSfx)) this._sfxVolume = Math.max(0, Math.min(1, +savedSfx));

    this.bgmAudio = new Audio('/assets/audio/bgm.mp3');
    this.bgmAudio.loop = true;
    this.bgmAudio.volume = this._bgmVolume;

    this.walkAudio = new Audio('/assets/audio/walk.mp3');
    this.walkAudio.loop = true;
    this.walkAudio.volume = this._sfxVolume * 0.65;

    this.milkWalkAudio = new Audio('/assets/audio/milk_walk.wav');
    this.milkWalkAudio.loop = true;
    this.milkWalkAudio.volume = this._sfxVolume * 0.75;

    for (const [k, url] of Object.entries(SFX_PATHS) as [SfxKey, string][]) {
      const a = new Audio(url);
      a.preload = 'auto';
      this.sfxTemplates[k] = a;
    }

    const unlock = () => {
      if (this._unlocked) return;
      this._unlocked = true;
      this.tryPlayBgm();
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
  }

  get bgmVolume(): number {
    return this._bgmVolume;
  }

  get sfxVolume(): number {
    return this._sfxVolume;
  }

  setBgmVolume(v: number): void {
    this._bgmVolume = Math.max(0, Math.min(1, v));
    this.bgmAudio.volume = this._bgmVolume;
    localStorage.setItem(STORAGE_BGM, String(this._bgmVolume));
  }

  setSfxVolume(v: number): void {
    this._sfxVolume = Math.max(0, Math.min(1, v));
    this.walkAudio.volume = this._sfxVolume * 0.65;
    this.milkWalkAudio.volume = this._sfxVolume * 0.75;
    localStorage.setItem(STORAGE_SFX, String(this._sfxVolume));
  }

  tryPlayBgm(): void {
    if (this.bgmAudio.paused) {
      this.bgmAudio.play().catch(() => {});
    }
  }

  setSteppingMilk(stepping: boolean): void {
    if (this._isSteppingMilk === stepping) return;
    this._isSteppingMilk = stepping;
    if (this._isWalking) {
      this.stopWalking();
      this.startWalking();
    }
  }

  startWalking(): void {
    if (this._isWalking) return;
    this._isWalking = true;
    const active = this._isSteppingMilk ? this.milkWalkAudio : this.walkAudio;
    const inactive = this._isSteppingMilk ? this.walkAudio : this.milkWalkAudio;
    inactive.pause();
    inactive.currentTime = 0;
    active.play().catch(() => {});
  }

  stopWalking(): void {
    if (!this._isWalking) return;
    this._isWalking = false;
    this.walkAudio.pause();
    this.milkWalkAudio.pause();
  }

  playSfx(key: SfxKey, playbackRate = 1.0): void {
    if (this._sfxVolume <= 0.001) return;
    const tpl = this.sfxTemplates[key];
    if (!tpl) return;
    const clone = tpl.cloneNode() as HTMLAudioElement;
    clone.volume = this._sfxVolume;
    clone.playbackRate = playbackRate;
    clone.play().catch(() => {});
  }
}
