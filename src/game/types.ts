export type JellyColorType =
  | 'Red'
  | 'Green'
  | 'Blue'
  | 'Cyan'
  | 'Magenta'
  | 'Yellow'
  | 'White'
  | 'None';

export type UIState =
  | 'Title'
  | 'Prologue'
  | 'Loading'
  | 'InGame'
  | 'Settings'
  | 'Epilogue'
  | 'Result';

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface ColorRangeRule {
  colorName: string;
  color: RGB;
  resultType: JellyColorType;
  minPrimary: number;
  maxOthers: number;
  primaryMinDifference: number;
  isComposite: boolean;
  minComposite: number;
  compositeMaxDifference: number;
  maxOther: number;
}

export interface TransformTRS {
  pos: [number, number, number];
  rot: [number, number, number, number];
  scale: [number, number, number];
}

export interface LevelCookie extends TransformTRS {
  name: string;
}

export interface LevelMachine extends TransformTRS {
  color: 'Red' | 'Green' | 'Blue' | 'White';
}

export interface LevelProp extends TransformTRS {
  kind: string;
}

export interface LevelJelly extends TransformTRS {
  color: JellyColorType;
  aiType: 'nonai' | 'wandering' | 'patrol';
  waypoints?: [number, number, number][];
}

export interface LevelChocolateZone extends TransformTRS {
  name: string;
}

export interface LevelData {
  plate: TransformTRS;
  addedCookies: LevelCookie[];
  playerSpawn: TransformTRS;
  scalePlatform: TransformTRS;
  chocolateZones: LevelChocolateZone[];
  milkPuddles: TransformTRS[];
  machines: LevelMachine[];
  props: LevelProp[];
  jellies: LevelJelly[];
}
