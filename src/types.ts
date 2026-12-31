export interface Bird {
  id: number;
  no: string;
  name: string;
  desc: string;
  sentences: string[];
  /** 體長（公分），取自名錄描述 */
  cm: number;
  habitat: string;
  /** 出題用的線索，每種鳥都不同 */
  clue: string;
  /** 體長佔圖層最長邊的比例；沒有就是 1 */
  len?: number;
  /** 老師名錄沒寫棲地，依一般習性補上的 */
  habitatAdded?: boolean;
  /** 名錄以外新增的鳥：學名與照片出處 */
  sci?: string;
  credit?: { by: string; license: string; url: string };
  /** 去背圖中鳥的寬高（以 384px 圖層為單位） */
  w: number;
  h: number;
  /** 0–1 的 t-SNE 座標（照片外形 + 名錄文字） */
  map: [number, number];
  /** 依相似度排序的其他鳥 id */
  near: number[];
}

/** 畫面上一隻鳥的擺放；x、y 是腳底中心點 */
export interface Place {
  x: number;
  y: number;
  z: number;
  /** 384px 圖層邊長對應的世界單位 */
  scale: number;
  yaw: number;
  /** 0 = 原色，1 = 完全融入霧中，2 = 只剩剪影 */
  dim: number;
  /** 正在飛：粒子跟著整隻鳥移動 */
  fly?: boolean;
}

/** z=0 平面上看得到的世界範圍 */
export interface Win {
  l: number;
  r: number;
  b: number;
  t: number;
}

export interface Force {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  strength: number;
}

export interface Scene {
  places: Place[];
  /** 主角與各自分到的粒子比例，總和不超過 1，最多 5 隻 */
  featured: { id: number; share: number }[];
  mist: number;
  /** 0–24 的時刻，決定天色 */
  hour: number;
  /** 提燈：只有燈光範圍看得清楚 */
  lamp: { x: number; y: number; radius: number; power: number } | null;
  /** 答對時從鳥身上擴散的衝擊波 */
  burst: { x: number; y: number; age: number; power: number };
  /** 16×12，第一位主角各區域被擦開的程度 */
  wipe: Float32Array;
}

export const TEX = 384;
export const BIRDS = 125;
