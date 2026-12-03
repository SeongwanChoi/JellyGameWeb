import type { ColorRangeRule, JellyColorType, RGB } from './types';

export const JELLY_EFFECTS: Record<Exclude<JellyColorType, 'None'>, RGB> = {
  Red: { r: 60, g: -30, b: -30 },
  Green: { r: -30, g: 60, b: -30 },
  Blue: { r: -30, g: -30, b: 60 },
  Cyan: { r: -40, g: 40, b: 40 },
  Magenta: { r: 40, g: -40, b: 40 },
  Yellow: { r: 40, g: 40, b: -40 },
  White: { r: 255, g: 255, b: 255 },
};

export const JELLY_PURE_RGB: Record<Exclude<JellyColorType, 'None'>, RGB> = {
  Red: { r: 255, g: 45, b: 60 },
  Green: { r: 45, g: 230, b: 95 },
  Blue: { r: 50, g: 120, b: 255 },
  Cyan: { r: 30, g: 235, b: 245 },
  Magenta: { r: 245, g: 55, b: 225 },
  Yellow: { r: 255, g: 225, b: 40 },
  White: { r: 255, g: 255, b: 255 },
};

export const RANGE_RULES: ColorRangeRule[] = [
  {
    colorName: 'Red',
    color: { r: 255, g: 0, b: 0 },
    resultType: 'Red',
    minPrimary: 90,
    maxOthers: 120,
    primaryMinDifference: 25,
    isComposite: false,
    minComposite: 0,
    compositeMaxDifference: 0,
    maxOther: 0,
  },
  {
    colorName: 'Green',
    color: { r: 0, g: 255, b: 0 },
    resultType: 'Green',
    minPrimary: 170,
    maxOthers: 120,
    primaryMinDifference: 25,
    isComposite: false,
    minComposite: 0,
    compositeMaxDifference: 0,
    maxOther: 0,
  },
  {
    colorName: 'Blue',
    color: { r: 0, g: 0, b: 255 },
    resultType: 'Blue',
    minPrimary: 170,
    maxOthers: 120,
    primaryMinDifference: 25,
    isComposite: false,
    minComposite: 0,
    compositeMaxDifference: 0,
    maxOther: 0,
  },
  {
    colorName: 'Cyan',
    color: { r: 0, g: 255, b: 255 },
    resultType: 'Cyan',
    minPrimary: 0,
    maxOthers: 0,
    primaryMinDifference: 0,
    isComposite: true,
    minComposite: 80,
    compositeMaxDifference: 60,
    maxOther: 130,
  },
  {
    colorName: 'Magenta',
    color: { r: 255, g: 0, b: 255 },
    resultType: 'Magenta',
    minPrimary: 0,
    maxOthers: 0,
    primaryMinDifference: 0,
    isComposite: false,
    minComposite: 70,
    compositeMaxDifference: 60,
    maxOther: 130,
  },
  {
    colorName: 'Yellow',
    color: { r: 255, g: 255, b: 0 },
    resultType: 'Yellow',
    minPrimary: 0,
    maxOthers: 0,
    primaryMinDifference: 0,
    isComposite: true,
    minComposite: 80,
    compositeMaxDifference: 60,
    maxOther: 130,
  },
];

export function addRGB(c: RGB, delta: RGB): RGB {
  return {
    r: Math.max(0, Math.min(255, Math.round(c.r + delta.r))),
    g: Math.max(0, Math.min(255, Math.round(c.g + delta.g))),
    b: Math.max(0, Math.min(255, Math.round(c.b + delta.b))),
  };
}

export function koreanColorName(type: JellyColorType): string {
  switch (type) {
    case 'Red': return '빨강';
    case 'Green': return '초록';
    case 'Blue': return '파랑';
    case 'Cyan': return '청록';
    case 'Magenta': return '자홍';
    case 'Yellow': return '노랑';
    case 'White': return '하양';
    default: return '알 수 없는';
  }
}

export function rgbToCss(c: RGB): string {
  return `rgb(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)})`;
}

export class DataManager {
  // Exact parameters from Unity Game.unity DataManager
  readonly maxImpurity = 120;
  readonly maxDifference = 80;
  readonly spawnCoolTime = 10;

  readonly scaleLevelUpExp = 5;
  readonly scalePerLevel = [2, 6, 10, 14, 18];
  readonly maxScaleLevel = 5;
  readonly scaleIncreaseTime = 1.5;
  readonly scaleDecreaseTime = 2.0;
  readonly increaseJumpForceValue = 5;
  readonly scaleChangedPlusSize = 7;

  readonly limitTime = 150;
  readonly targetTime = 120;
  readonly targetScore = 1000;
  readonly scorePerJelly = 100;

  readonly initialViewColor: RGB = { r: 255, g: 255, b: 255 };

  playerCurrentScaleLevel = 1;
  absorbedJellyCount = 0;
  currentScore = 0;
  targetScaleLevel = 4;

  currentColor: RGB = { r: 255, g: 255, b: 255 };
  systemCurrentColor: RGB = { r: 255, g: 255, b: 255 };
  thisGameRangeRule: ColorRangeRule = RANGE_RULES[0];

  currentTime = 150;
  isCleared = false;
  isGameFailed = false;
  isScaleDepressed = false;

  constructor() {
    this.resetForNewGame();
  }

  resetForNewGame(): void {
    const idx = Math.floor(Math.random() * RANGE_RULES.length);
    this.thisGameRangeRule = RANGE_RULES[idx];
    this.targetScaleLevel = Math.random() < 0.5 ? 4 : 5;

    this.playerCurrentScaleLevel = 1;
    this.absorbedJellyCount = 0;
    this.currentScore = 0;

    this.currentColor = { ...this.initialViewColor };
    this.systemCurrentColor = { ...this.initialViewColor };

    this.currentTime = this.limitTime;
    this.isCleared = false;
    this.isGameFailed = false;
    this.isScaleDepressed = false;
  }

  getJellyEffect(type: JellyColorType): RGB {
    if (type === 'None') return { r: 0, g: 0, b: 0 };
    return JELLY_EFFECTS[type];
  }

  determineCurrentColor(c: RGB): JellyColorType {
    const [redRule, greenRule, blueRule, cyanRule, magentaRule, yellowRule] = RANGE_RULES;

    if (
      c.r >= redRule.minPrimary &&
      c.r - Math.max(c.g, c.b) >= redRule.primaryMinDifference &&
      c.g <= this.maxImpurity &&
      c.b <= this.maxImpurity
    ) {
      return 'Red';
    }
    if (
      c.g >= greenRule.minPrimary &&
      c.g - Math.max(c.r, c.b) >= greenRule.primaryMinDifference &&
      c.r <= this.maxImpurity &&
      c.b <= this.maxImpurity
    ) {
      return 'Green';
    }
    if (
      c.b >= blueRule.minPrimary &&
      c.b - Math.max(c.r, c.g) >= blueRule.primaryMinDifference &&
      c.r <= this.maxImpurity &&
      c.g <= this.maxImpurity
    ) {
      return 'Blue';
    }
    if (
      c.g >= cyanRule.minComposite &&
      c.b >= cyanRule.minComposite &&
      Math.abs(c.g - c.b) <= this.maxDifference &&
      c.r <= this.maxImpurity
    ) {
      return 'Cyan';
    }
    if (
      c.r >= magentaRule.minComposite &&
      c.b >= magentaRule.minComposite &&
      Math.abs(c.r - c.b) <= this.maxDifference &&
      c.g <= this.maxImpurity
    ) {
      return 'Magenta';
    }
    if (
      c.r >= yellowRule.minComposite &&
      c.g >= yellowRule.minComposite &&
      Math.abs(c.r - c.g) <= this.maxDifference &&
      c.b <= this.maxImpurity
    ) {
      return 'Yellow';
    }

    return 'None';
  }

  isColorConditionMet(): boolean {
    return (
      this.determineCurrentColor(this.systemCurrentColor) === this.thisGameRangeRule.resultType ||
      this.determineCurrentColor(this.currentColor) === this.thisGameRangeRule.resultType
    );
  }

  isScaleConditionMet(): boolean {
    return this.playerCurrentScaleLevel === this.targetScaleLevel;
  }

  isTimeBonusMet(): boolean {
    return this.limitTime - this.currentTime <= this.targetTime;
  }

  isClearConditionMet(): boolean {
    return this.isColorConditionMet() && this.isScaleConditionMet();
  }
}
