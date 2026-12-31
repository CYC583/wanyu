/** 剪影前處理。瀏覽器手繪與離線建索引共用，確保兩邊特徵可比。 */
export interface Mask {
  data: Uint8Array;
  w: number;
  h: number;
}

export const INPUT = 224;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

export function boundsOf(m: Mask): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = m.w, y0 = m.h, x1 = -1, y1 = -1;
  for (let y = 0; y < m.h; y++) {
    for (let x = 0; x < m.w; x++) {
      if (m.data[y * m.w + x] > 127) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/** 從外緣往內灌水，灌不到的空洞視為鳥的身體。只描輪廓也能辨識。 */
export function fillHoles(m: Mask): Mask {
  const { w, h } = m;
  const out = new Uint8Array(w * h).fill(255);
  const stack: number[] = [];
  const visit = (i: number) => {
    if (out[i] === 255 && m.data[i] <= 127) {
      out[i] = 0;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) {
    visit(x);
    visit((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    visit(y * w);
    visit(y * w + w - 1);
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    if (x > 0) visit(i - 1);
    if (x < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < w * (h - 1)) visit(i + w);
  }
  return { data: out, w, h };
}

/** 裁到邊界框、置中縮放到 224×224，白底黑影，回傳 CHW float */
export function toTensor(m: Mask, flip = false): Float32Array | null {
  const b = boundsOf(m);
  if (!b) return null;
  const bw = b.x1 - b.x0;
  const bh = b.y1 - b.y0;
  const s = Math.max(bw, bh) / (INPUT - 32);
  const cx = (b.x0 + b.x1) / 2;
  const cy = (b.y0 + b.y1) / 2;
  const n = INPUT * INPUT;
  const out = new Float32Array(n * 3);
  const sub = 3;
  for (let y = 0; y < INPUT; y++) {
    for (let x = 0; x < INPUT; x++) {
      let sum = 0;
      for (let j = 0; j < sub; j++) {
        for (let i = 0; i < sub; i++) {
          const px = Math.floor(cx + (x + (i + 0.5) / sub - INPUT / 2) * s);
          const py = Math.floor(cy + (y + (j + 0.5) / sub - INPUT / 2) * s);
          if (px >= 0 && py >= 0 && px < m.w && py < m.h && m.data[py * m.w + px] > 127) sum++;
        }
      }
      const v = 1 - sum / (sub * sub);
      const at = y * INPUT + (flip ? INPUT - 1 - x : x);
      for (let c = 0; c < 3; c++) out[c * n + at] = (v - MEAN[c]) / STD[c];
    }
  }
  return out;
}

export const THUMB = 48;

/** 邊界框正規化後的小型覆蓋圖，用來算兩個剪影的重疊度 */
export function thumb(m: Mask, flip = false): Float32Array | null {
  const t = toTensor(m, flip);
  if (!t) return null;
  const out = new Float32Array(THUMB * THUMB);
  const s = INPUT / THUMB;
  for (let y = 0; y < THUMB; y++) {
    for (let x = 0; x < THUMB; x++) {
      const v = t[Math.floor((y + 0.5) * s) * INPUT + Math.floor((x + 0.5) * s)];
      out[y * THUMB + x] = 1 - (v * STD[0] + MEAN[0]);
    }
  }
  return out;
}

/** 0–1：交集除以聯集 */
export function overlap(a: Float32Array, b: Float32Array): number {
  let i = 0;
  let u = 0;
  for (let k = 0; k < a.length; k++) {
    i += Math.min(a[k], b[k]);
    u += Math.max(a[k], b[k]);
  }
  return u ? i / u : 0;
}
