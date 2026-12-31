import { TEX, type Bird, type Place, type Win } from './types';

/** 圖層上代表體長的像素數；展翅的照片最長邊是翼展，要打折 */
export const span = (b: Bird) => Math.max(b.w, b.h) * (b.len ?? 1);

/** 可用來擺鳥的區域（世界單位） */
export interface Area {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface GroupLabel {
  text: string;
  x: number;
  y: number;
}

export interface Layout {
  places: Place[];
  labels: GroupLabel[];
}

const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
};

/** 鳥名的尺寸（世界單位）。排列時替每個名字留位置，名字才不會互相蓋住或放不下 */
export interface Text {
  char: number;
  line: number;
}
const NO_TEXT: Text = { char: 0, line: 0 };
/** 名字的寬度，兩側各留四分之一個字 */
const nameWidth = (b: Bird, t: Text) => (b.name.split(',')[0].length + 0.5) * t.char;

/** 把鳥放進以 (cx, cy) 為中心、寬 cw 高 ch 的格子 */
function inCell(b: Bird, cx: number, cy: number, cw: number, ch: number, fill: number): Place {
  const scale = fill * TEX * Math.min(cw / b.w, ch / b.h, Math.min(cw, ch) * 1.25 / Math.max(b.w, b.h));
  return { x: cx, y: cy - (b.h / TEX) * scale * 0.5, z: 0, scale, yaw: 0, dim: 0 };
}

/** 依面積選出能放下 n 個方格的最大格子 */
export function bestGrid(n: number, w: number, h: number, minW = 0, line = 0): { cols: number; rows: number; cell: number } {
  let best = { cols: 1, rows: n, cell: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    if (w / cols < minW && cols > 1) break;
    const cell = Math.min(w / cols, h / rows - line);
    if (cell > best.cell) best = { cols, rows, cell };
  }
  return best;
}

/** 相似排列：t-SNE 座標逐列排進格子，相像的鳥會相鄰 */
export function similarLayout(birds: Bird[], a: Area, t: Text = NO_TEXT): Layout {
  const w = a.x1 - a.x0;
  const h = a.y1 - a.y0;
  const { cols, rows } = bestGrid(birds.length, w, h, Math.max(...birds.map((b) => nameWidth(b, t))), t.line);
  const cw = w / cols;
  const ch = h / rows;
  const places: Place[] = new Array(birds.length);
  const byY = [...birds].sort((p, q) => q.map[1] - p.map[1]);
  for (let r = 0; r < rows; r++) {
    const row = byY.slice(r * cols, (r + 1) * cols).sort((p, q) => p.map[0] - q.map[0]);
    const offset = (cols - row.length) / 2;
    row.forEach((b, c) => {
      const jx = (hash(b.id) - 0.5) * Math.min(0.16, 1 - nameWidth(b, t) / cw);
      const jy = (hash(b.id + 99) - 0.5) * 0.12;
      const cell = Math.min(cw, ch - t.line);
      places[b.id] = inCell(b, a.x0 + (c + offset + 0.5 + jx) * cw, a.y1 - (r + 0.5) * ch + t.line / 2 + jy * cell, cell, cell, 0.84);
    });
  }
  return { places, labels: [] };
}

/** 體長排列：所有鳥共用同一把尺，由小到大逐列排 */
export function lengthLayout(birds: Bird[], a: Area, t: Text = NO_TEXT): Layout {
  const sorted = [...birds].sort((p, q) => p.cm - q.cm || p.id - q.id);
  const w = a.x1 - a.x0;
  const h = a.y1 - a.y0;
  const size = (b: Bird, u: number) => {
    const s = (b.cm * u) / span(b);
    return { bw: b.w * s, bh: b.h * s };
  };
  /** 每隻鳥佔的寬度：鳥和名字取較寬的 */
  const slot = (b: Bird, u: number) => Math.max(size(b, u).bw, nameWidth(b, t));
  const gap = Math.min(w, h) * (t.line ? 0.008 : 0.022);
  const pack = (u: number) => {
    const rows: Bird[][] = [[]];
    let x = 0;
    for (const b of sorted) {
      const bw = slot(b, u);
      if (x > 0 && x + bw > w) {
        rows.push([]);
        x = 0;
      }
      rows[rows.length - 1].push(b);
      x += bw + gap;
    }
    const heights = rows.map((r) => Math.max(...r.map((b) => size(b, u).bh)) + t.line);
    const widest = Math.max(...sorted.map((b) => slot(b, u)));
    return { rows, heights, total: heights.reduce((s, v) => s + v + gap * 1.6, 0), widest };
  };
  let lo = 0;
  let hi = h / 20;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const p = pack(mid);
    if (p.total <= h && p.widest <= w) lo = mid;
    else hi = mid;
  }
  const { rows, heights, total } = pack(lo);
  const spare = (h - total) / rows.length;
  const places: Place[] = new Array(birds.length);
  let y = a.y1;
  rows.forEach((row, r) => {
    y -= heights[r] + gap * 1.6 + spare;
    const used = row.reduce((s, b) => s + slot(b, lo), 0);
    const g = row.length > 1 ? Math.min((w - used) / (row.length - 1), gap * 4) : 0;
    let x = (a.x0 + a.x1) / 2 - (used + g * (row.length - 1)) / 2;
    for (const b of row) {
      const bw = slot(b, lo);
      places[b.id] = { x: x + bw / 2, y: y + t.line, z: 0, scale: (b.cm * lo * TEX) / span(b), yaw: 0, dim: 0 };
      x += bw + g;
    }
  });
  return { places, labels: [] };
}

/** 棲地排列：寬畫面分欄，窄畫面分列，全部用同樣大小的格子 */
export function habitatLayout(birds: Bird[], a: Area, order: string[], t: Text = NO_TEXT): Layout {
  const groups = order.map((name) => ({ name, list: birds.filter((b) => b.habitat === name) })).filter((g) => g.list.length);
  const w = a.x1 - a.x0;
  const h = a.y1 - a.y0;
  const wide = w > h;
  const head = 0.5;
  const main = wide ? w : h;
  const crossRoom = wide ? h - head : w;
  // 寬畫面的格子要放得下最長的名字，下方多留一行字
  const minW = wide ? Math.max(...birds.map((b) => nameWidth(b, t))) : 0;
  const line = wide ? t.line : 0;
  const cellW = (c: number) => (wide ? Math.max(c, minW) : c);
  const counts = (cell: number) => {
    const lanes = Math.max(1, Math.floor(crossRoom / (cell + line)));
    return groups.map((g) => Math.ceil(g.list.length / lanes));
  };
  const pad = wide ? 0.35 : 0.1 + head;
  let cell = 0.05;
  for (let c = 0.05; c < crossRoom; c += 0.01) {
    if (counts(c).reduce((s, v) => s + v * cellW(c) + pad, 0) <= main) cell = c;
  }
  const spans = counts(cell);
  const along = cellW(cell);
  const lanes = Math.max(1, Math.floor(crossRoom / (cell + line)));
  const slack = (main - spans.reduce((s, v) => s + v * along + pad, 0)) / groups.length;
  const places: Place[] = new Array(birds.length);
  const labels: GroupLabel[] = [];
  let at = 0;
  groups.forEach((g, gi) => {
    const len = spans[gi] * along;
    if (wide) {
      const x0 = a.x0 + at + (pad + slack) / 2;
      labels.push({ text: `${g.name} ${g.list.length}`, x: x0 + len / 2, y: a.y1 });
      g.list.forEach((b, i) => {
        const col = i % spans[gi];
        const row = Math.floor(i / spans[gi]);
        places[b.id] = inCell(b, x0 + (col + 0.5) * along, a.y1 - head - row * (cell + line) - cell / 2, along, cell, 0.84);
      });
    } else {
      const y0 = a.y1 - at;
      labels.push({ text: `${g.name} ${g.list.length}`, x: (a.x0 + a.x1) / 2, y: y0 });
      g.list.forEach((b, i) => {
        const row = Math.floor(i / lanes);
        const n = Math.min(lanes, g.list.length - row * lanes);
        const x0 = (a.x0 + a.x1) / 2 - (n * cell) / 2;
        places[b.id] = inCell(b, x0 + ((i % lanes) + 0.5) * cell, y0 - head - (row + 0.5) * cell, cell, cell, 0.84);
      });
    }
    at += len + pad + slack;
  });
  return { places, labels };
}

/** 搜尋結果：前幾名站到水邊，其餘退到遠方霧裡 */
export function resultLayout(birds: Bird[], ranked: number[], a: Area, base: Place[]): Layout {
  const w = a.x1 - a.x0;
  const h = a.y1 - a.y0;
  const wide = w > h;
  const top = ranked.slice(0, 5);
  const places = base.map((p, i) => recede(p, i));
  const boxes: [number, number, number, number][] = wide
    ? [[0.17, 0, 0.34, 0.8], [0.44, 0, 0.19, 0.5], [0.62, 0, 0.16, 0.42], [0.77, 0, 0.14, 0.36], [0.91, 0, 0.13, 0.32]]
    : [[0.5, 0.47, 0.9, 0.5], [0.26, 0.24, 0.42, 0.18], [0.74, 0.24, 0.42, 0.18], [0.26, 0, 0.42, 0.18], [0.74, 0, 0.42, 0.18]];
  top.forEach((id, i) => {
    const b = birds[id];
    const [cx, fy, bw, bh] = boxes[i];
    const scale = 0.9 * Math.min((bw * w * TEX) / b.w, (bh * h * TEX) / b.h);
    places[id] = { x: a.x0 + cx * w, y: a.y0 + fy * h, z: 0, scale, yaw: 0, dim: 0 };
  });
  return { places, labels: [] };
}

/** 退到遠景：變小、變淡、升高 */
export function recede(p: Place, i: number, dim = 0.62): Place {
  const z = -20 - hash(i) * 10;
  return { x: p.x * 2.1, y: 2.4 + p.y * 1.55, z, scale: p.scale * 1.15, yaw: 0, dim };
}

/** 單隻或同比例比較 */
export function focusLayout(birds: Bird[], ids: number[], a: Area, base: Place[]): Layout {
  const places = base.map((p, i) => recede(p, i, 0.84));
  const w = a.x1 - a.x0;
  const h = a.y1 - a.y0;
  const dims = ids.map((id) => {
    const b = birds[id];
    const k = ids.length > 1 ? b.cm / span(b) : 1 / Math.max(b.w, b.h);
    return { id, k, bw: b.w * k, bh: b.h * k };
  });
  const gap = ids.length > 1 ? w * 0.06 : 0;
  const u = Math.min((w - gap) / dims.reduce((s, d) => s + d.bw, 0), h / Math.max(...dims.map((d) => d.bh)));
  let x = (a.x0 + a.x1) / 2 - (dims.reduce((s, d) => s + d.bw * u, 0) + gap) / 2;
  for (const d of dims) {
    places[d.id] = { x: x + (d.bw * u) / 2, y: a.y0, z: 0, scale: d.k * u * TEX, yaw: 0, dim: 0 };
    x += d.bw * u + gap;
  }
  return { places, labels: [] };
}

/** 只讓指定的鳥站出來，其餘退到遠方 */
export function crowdLayout(birds: Bird[], ids: number[], a: Area, base: Place[]): Layout {
  const places = base.map((p, i) => recede(p, i, 0.9));
  const near = similarLayout(ids.map((i) => birds[i]), a).places;
  for (const i of ids) places[i] = near[i];
  return { places, labels: [] };
}

/** 排大小：先一樣大，揭曉後變成真實比例 */
export function orderLayout(birds: Bird[], ids: number[], real: boolean, a: Area, base: Place[]): Layout {
  const places = base.map((p, i) => recede(p, i, 0.9));
  const w = a.x1 - a.x0;
  const h = a.y1 - a.y0;
  const cell = w / ids.length;
  const size = (b: Bird, u: number) => ({ bw: (b.w * b.cm * u) / span(b), bh: (b.h * b.cm * u) / span(b) });
  const u = Math.min((w * 0.88) / ids.reduce((s, i) => s + size(birds[i], 1).bw, 0), (h * 0.9) / Math.max(...ids.map((i) => size(birds[i], 1).bh)));
  const gap = (w - ids.reduce((s, i) => s + size(birds[i], u).bw, 0)) / (ids.length + 1);
  let x = a.x0 + gap;
  ids.forEach((id, i) => {
    const b = birds[id];
    if (real) {
      const { bw } = size(b, u);
      places[id] = { x: x + bw / 2, y: a.y0, z: 0, scale: (b.cm * u * TEX) / span(b), yaw: 0, dim: 0 };
      x += bw + gap;
    } else {
      const scale = (Math.min(cell, h) * 0.78 * TEX) / Math.max(b.w, b.h);
      places[id] = { x: a.x0 + (i + 0.5) * cell, y: a.y0, z: 0, scale, yaw: 0, dim: 0 };
    }
  });
  return { places, labels: [] };
}

/** 盤旋的鳥群：沿著互相交錯的橢圓飛，整群一起收放 */
export function flight(i: number, t: number, a: Area, base: Place): Place {
  const w = a.x1 - a.x0;
  const h = a.y1 - a.y0;
  const u = hash(i);
  const v = hash(i + 311);
  const s = t * (0.16 + u * 0.05) + u * 6.283;
  const breathe = 0.72 + 0.28 * Math.sin(t * 0.21 + v * 2);
  const x = (a.x0 + a.x1) / 2 + Math.cos(s) * w * 0.46 * breathe + Math.sin(s * 2.1 + v * 6) * w * 0.05;
  const y = a.y0 + h * (0.56 + 0.3 * Math.sin(s * 1.37 + v * 1.9) * breathe + 0.07 * Math.sin(t * 0.7 + v * 9));
  const z = -3.5 + 4 * Math.sin(s);
  return { x, y, z, scale: base.scale * 0.92, yaw: Math.max(-0.8, Math.min(0.8, Math.cos(s) * 0.7)), dim: 0 };
}

/** 圖鑑：認識的鳥分到上方的天空，還沒認識的在水邊站成剪影 */
export function skyLayout(birds: Bird[], met: (b: Bird) => boolean, a: Area, head: number): Layout & { sky: Area } {
  const known = birds.filter(met);
  const rest = birds.filter((b) => !met(b));
  const h = a.y1 - a.y0;
  const share = !rest.length ? 0 : !known.length ? 1 : 0.24 + 0.36 * (rest.length / birds.length);
  const shore = { ...a, y1: a.y0 + h * share };
  const sky = { ...a, y0: shore.y1 + (known.length && rest.length ? head * 0.9 : 0), y1: a.y1 - head };
  const places: Place[] = new Array(birds.length);
  if (rest.length) {
    const l = similarLayout(rest, { ...shore, y1: shore.y1 - head * (known.length ? 1 : 2) });
    for (const b of rest) places[b.id] = { ...l.places[b.id], dim: 2 };
  }
  if (known.length) {
    // 只認識一兩隻時，不讓牠大到塞滿天空
    const l = similarLayout(known, sky);
    const most = Math.min(sky.y1 - sky.y0, (sky.x1 - sky.x0) * 0.5) * 0.36 * TEX;
    for (const b of known) places[b.id] = { ...l.places[b.id], scale: Math.min(l.places[b.id].scale, most / Math.max(b.w, b.h)) };
  }
  const x = (a.x0 + a.x1) / 2;
  const labels = [{ text: '', x, y: a.y1 }, ...(rest.length ? [{ text: '', x, y: known.length ? shore.y1 : a.y1 - head }] : [])];
  return { places, labels, sky };
}

/** 圖鑑裡的鳥各自飛，整隻都留在天空的範圍內。lure 大於 0 往 to 聚過去，小於 0 被驚飛 */
export function roam(b: Bird, t: number, sky: Area, base: Place, to: { x: number; y: number }, lure: number): Place {
  const u = hash(b.id);
  const v = hash(b.id + 311);
  const bw = (b.w / TEX) * base.scale;
  const bh = (b.h / TEX) * base.scale;
  const s = t * (0.13 + u * 0.09) + u * 6.283;
  let x = (sky.x0 + sky.x1) / 2 + (sky.x1 - sky.x0) * (0.4 * Math.cos(s) + 0.1 * Math.sin(s * 2.3 + v * 6));
  let y = sky.y0 + (sky.y1 - sky.y0 - bh) * (0.5 + 0.38 * Math.sin(s * 1.7 + v * 6.283) + 0.12 * Math.sin(t * 0.8 + v * 9));
  if (lure > 0) {
    // 聚成一圈慢慢轉，不會全部疊在同一點
    const turn = v * 6.283 + t * (0.35 + u * 0.3);
    const ring = 0.6 + u * 1.7;
    const k = lure * (0.45 + 0.5 * v);
    x += (to.x + Math.cos(turn) * ring - x) * k;
    y += (to.y - bh / 2 + Math.sin(turn) * ring * 0.6 - y) * k;
  } else if (lure < 0) {
    const d = Math.hypot(x - to.x, y - to.y) || 1;
    const k = (-lure * 2.6) / (1 + d * 0.35);
    x += ((x - to.x) / d) * k;
    y += ((y - to.y) / d) * k;
  }
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(Math.max(lo, hi), n));
  return {
    x: clamp(x, sky.x0 + bw / 2, sky.x1 - bw / 2),
    y: clamp(y, sky.y0, sky.y1 - bh),
    z: -0.6 + 1.1 * Math.sin(s * 1.3 + v * 4),
    scale: base.scale,
    yaw: Math.max(-0.7, Math.min(0.7, Math.sin(s) * 0.8)),
    dim: 0,
    fly: true,
  };
}

export interface Camera {
  win: Win;
  ex: number;
  ey: number;
  d: number;
}

/** 離軸投影：z=0 的平面固定在螢幕上，前後景隨視點移動產生視差 */
export function project(cam: Camera, x: number, y: number, z: number, vw: number, vh: number): [number, number, number] {
  const t = cam.d / (cam.d - z);
  const sx = cam.ex + (x - cam.ex) * t;
  const sy = cam.ey + (y - cam.ey) * t;
  const { l, r, b, t: top } = cam.win;
  return [((sx - l) / (r - l)) * vw, (1 - (sy - b) / (top - b)) * vh, t];
}
