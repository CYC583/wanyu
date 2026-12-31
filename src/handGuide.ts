import { h } from './dom';
import type { Hand } from './hands';

type Pt = [number, number];
export type Move = 'open' | 'pinch' | 'two' | 'fist';
export interface Tip {
  move: Move;
  text: string;
}

// 三個手形的 21 個關節（與 MediaPipe 同順序），中間用內插變形
export const OPEN: Pt[] = [[0.5, 0.95], [0.36, 0.86], [0.25, 0.74], [0.17, 0.64], [0.1, 0.55], [0.36, 0.56], [0.32, 0.38], [0.3, 0.27], [0.285, 0.17], [0.48, 0.53], [0.475, 0.33], [0.472, 0.2], [0.47, 0.09], [0.6, 0.56], [0.625, 0.38], [0.64, 0.26], [0.65, 0.16], [0.71, 0.62], [0.77, 0.49], [0.8, 0.4], [0.83, 0.32]];
export const PINCH: Pt[] = OPEN.map((p) => [...p] as Pt);
([[2, 0.26, 0.73], [3, 0.2, 0.62], [4, 0.17, 0.5], [6, 0.29, 0.4], [7, 0.2, 0.37], [8, 0.155, 0.46]] as const).forEach(([i, x, y]) => (PINCH[i] = [x, y]));
export const FIST: Pt[] = OPEN.map((p) => [...p] as Pt);
([[2, 0.27, 0.74], [3, 0.34, 0.68], [4, 0.47, 0.67], [6, 0.35, 0.44], [7, 0.37, 0.52], [8, 0.39, 0.6], [10, 0.48, 0.41], [11, 0.49, 0.51], [12, 0.5, 0.6], [14, 0.61, 0.44], [15, 0.6, 0.53], [16, 0.59, 0.61], [18, 0.72, 0.51], [19, 0.7, 0.59], [20, 0.68, 0.65]] as const).forEach(([i, x, y]) => (FIST[i] = [x, y]));
const mix = (a: Pt[], b: Pt[], t: number): Pt[] => a.map((p, i) => [p[0] + (b[i][0] - p[0]) * t, p[1] + (b[i][1] - p[1]) * t]);

export function drawHand(g: CanvasRenderingContext2D, pts: Pt[], x: number, y: number, size: number, flip = false, skin = '#f5f1ea', edge = '#17303a') {
  g.save();
  g.translate(x, y);
  g.scale(flip ? -size : size, size);
  g.translate(-0.48, -0.5);
  g.lineCap = g.lineJoin = 'round';
  const path = (ids: number[], close = false) => {
    g.beginPath();
    ids.forEach((i, k) => g[k ? 'lineTo' : 'moveTo'](...pts[i]));
    if (close) g.closePath();
  };
  const limb = (ids: number[], w: number, close = false) => {
    path(ids, close);
    g.lineWidth = w + 0.03;
    g.strokeStyle = edge;
    g.stroke();
    g.lineWidth = w;
    g.strokeStyle = g.fillStyle = skin;
    g.stroke();
    if (close) g.fill();
  };
  limb([0, 1, 5, 9, 13, 17], 0.13, true);
  for (const f of [[17, 18, 19, 20], [13, 14, 15, 16], [9, 10, 11, 12], [5, 6, 7, 8]]) limb(f, 0.105);
  limb([1, 2, 3, 4], 0.115);
  g.restore();
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (t: number) => t * t * (3 - 2 * t);
/** 0→1→停→0 的循環 */
const pulse = (t: number, period: number) => {
  const p = (t % period) / period;
  return p < 0.3 ? ease(p / 0.3) : p < 0.7 ? 1 : p < 0.9 ? ease((0.9 - p) / 0.2) : 0;
};

function drawMove(c: HTMLCanvasElement, move: Move, t: number) {
  const r = Math.min(2, devicePixelRatio || 1);
  const w = c.clientWidth;
  const H = c.clientHeight;
  if (!w) return;
  if (c.width !== w * r) Object.assign(c, { width: w * r, height: H * r });
  const g = c.getContext('2d')!;
  g.setTransform(r, 0, 0, r, 0, 0);
  g.clearRect(0, 0, w, H);
  const s = Math.min(w, H) * 0.92;
  if (move === 'open') drawHand(g, OPEN, w / 2 + Math.sin(t * 3.4) * (w - s * 0.8) * 0.42, H / 2, s);
  else if (move === 'fist') drawHand(g, mix(OPEN, FIST, pulse(t, 3)), w / 2, H / 2 - s * 0.06, s);
  else if (move === 'pinch') {
    const k = pulse(t, 2.2);
    drawHand(g, mix(OPEN, PINCH, k), w / 2, H / 2, s);
    if (k > 0.96) {
      g.beginPath();
      g.arc(w / 2 + (0.16 - 0.48) * s, H / 2 + (0.48 - 0.5) * s, s * 0.055, 0, 7);
      g.fillStyle = '#d8452f';
      g.fill();
    }
  } else {
    const k = pulse(t, 3);
    const half = s * 0.62;
    const gap = w * 0.03 + k * (w / 2 - half * 0.82 - w * 0.03);
    // 兩手的指尖相對，中間連線表示拉開的距離
    const tip = (dir: number) => w / 2 + dir * gap;
    g.beginPath();
    g.moveTo(tip(-1), H / 2);
    g.lineTo(tip(1), H / 2);
    g.lineWidth = 3;
    g.setLineDash([3, 7]);
    g.lineCap = 'round';
    g.strokeStyle = '#d8452f';
    g.stroke();
    g.setLineDash([]);
    drawHand(g, PINCH, tip(1) + 0.32 * half, H / 2, half);
    drawHand(g, PINCH, tip(-1) - 0.32 * half, H / 2, half, true);
  }
}

const KEY = 'wanyu.hands.v1';
const LESSON: { move: Move; title: string; text: string; need: number }[] = [
  { move: 'open', title: '張開手掌，左右揮', text: '鳥群會被你的手推開。', need: 1 },
  { move: 'pinch', title: '拇指碰食指，再放開', text: '這樣就是點選。捏住不放，可以抓著東西走。', need: 2 },
  { move: 'two', title: '兩手都捏住，往外拉開', text: '畫面會放大，靠攏就縮小。', need: 1 },
  { move: 'fist', title: '握拳，停一下', text: '回到上一層。', need: 1 },
];

/** 手勢教學與常駐圖例 */
export class HandGuide {
  private step = -1;
  private progress = 0;
  private wasPinch = false;
  private spread0 = 0;
  private passed = 0;
  private art: { c: HTMLCanvasElement; move: Move }[] = [];
  private tipsKey = '';
  private lessonArt: HTMLCanvasElement | null = null;

  constructor(private lesson: HTMLElement, private legend: HTMLElement) {}

  get learning() {
    return this.step >= 0;
  }

  private timer = 0;

  /** 說清楚現在在等什麼、等了多久，並且隨時可以取消 */
  waiting(stage: 'camera' | 'model' | 'video', cancel: () => void) {
    clearInterval(this.timer);
    const [title, text, slow] = {
      camera: ['請允許使用鏡頭', '在網址列旁跳出的視窗按「允許」。畫面只在這台電腦上辨識，不會錄影或上傳。', '還沒收到鏡頭。看看網址列左邊的圖示，或 Mac「系統設定 → 隱私權與安全性 → 相機」有沒有允許這個瀏覽器。'],
      model: ['正在準備手部辨識', '鏡頭已經開啟，正在載入模型，通常幾秒就好。', '比平常久，電腦目前可能很忙。關掉一些程式會比較快，也可以先用滑鼠。'],
      video: ['正在等鏡頭畫面', '模型已經準備好。', '鏡頭還沒傳來畫面，可能正被其他程式使用。'],
    }[stage];
    const live = h('p', { className: 'live', role: 'status', textContent: '' });
    const t0 = performance.now();
    this.timer = window.setInterval(() => {
      if (performance.now() - t0 > 8000 && live.textContent !== slow) live.textContent = slow;
    }, 500);
    this.lesson.hidden = false;
    this.lesson.replaceChildren(
      h('h2', { textContent: title }),
      h('p', { textContent: text }),
      h('progress', { ariaLabel: title }),
      live,
      h('div', { className: 'row' }, h('button', { type: 'button', textContent: '取消，改用滑鼠', onclick: cancel })),
    );
  }

  failed(text: string) {
    clearInterval(this.timer);
    this.step = -1;
    this.lesson.hidden = false;
    this.lesson.replaceChildren(h('h2', { textContent: '手勢還不能用' }), h('p', { textContent: text }), h('div', { className: 'row' }, h('button', { type: 'button', className: 'main', textContent: '知道了', onclick: () => (this.lesson.hidden = true) })));
  }

  ready() {
    clearInterval(this.timer);
    let seen = false;
    try {
      seen = localStorage.getItem(KEY) === '1';
    } catch { /* 無法讀取時當作第一次 */ }
    if (seen) this.close();
    else this.teach();
  }

  teach() {
    this.step = 0;
    this.show();
  }

  close() {
    clearInterval(this.timer);
    this.step = -1;
    this.lesson.hidden = true;
    this.lessonArt = null;
  }

  private finish() {
    try {
      localStorage.setItem(KEY, '1');
    } catch { /* 下次再教一次即可 */ }
    this.close();
  }

  private show() {
    const s = LESSON[this.step];
    this.progress = this.passed = this.spread0 = 0;
    this.wasPinch = false;
    this.lessonArt = h('canvas', { className: 'art' });
    this.lesson.hidden = false;
    this.lesson.replaceChildren(
      h('p', { className: 'count', textContent: `跟著做 ${this.step + 1}／${LESSON.length}` }),
      this.lessonArt,
      h('h2', { textContent: s.title }),
      h('p', { textContent: s.text }),
      h('progress', { max: 1, value: 0, ariaLabel: '完成度' }),
      h('p', { className: 'live', role: 'status', textContent: '把手舉到鏡頭前' }),
      h('div', { className: 'row' },
        h('button', { type: 'button', textContent: '跳過這步', onclick: () => this.next() }),
        h('button', { type: 'button', textContent: '結束教學', onclick: () => this.finish() })));
  }

  private next() {
    this.step++;
    if (this.step >= LESSON.length) this.finish();
    else this.show();
  }

  /** 每一格呼叫：判斷學會了沒，並重畫手形 */
  update(hands: Hand[], now: number, dt: number) {
    const t = still() ? 0.9 : now / 1000;
    if (this.lessonArt && this.learning) drawMove(this.lessonArt, LESSON[this.step].move, t);
    for (const a of this.art) drawMove(a.c, a.move, t);
    this.light(hands);
    if (!this.learning) return;
    const live = this.lesson.querySelector('.live')!;
    if (this.passed) {
      if (now - this.passed > 750) this.next();
      return;
    }
    const s = LESSON[this.step];
    const [a, b] = hands;
    const pinch = hands.some((x) => x.pose === 'pinch');
    let text = hands.length ? '看到你的手了' : '把手舉到鏡頭前';
    if (s.move === 'open') {
      if (a?.pose === 'open') this.progress += Math.min(0.03, Math.abs(a.vx) * dt * 0.55);
      else if (a) text = '手指再張開一點';
    } else if (s.move === 'pinch') {
      if (pinch) text = '捏住了，放開看看';
      else if (this.wasPinch && hands.length) this.progress += 1 / s.need;
      this.wasPinch = pinch;
      if (!pinch && this.progress > 0 && this.progress < 1) text = '對了，再一次';
    } else if (s.move === 'two') {
      if (!b) text = a ? '另一隻手也舉起來' : text;
      else if (a.pose === 'pinch' && b.pose === 'pinch') {
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        this.spread0 = this.spread0 ? Math.min(this.spread0, d) : d;
        this.progress = Math.max(this.progress, Math.min(1, (d - this.spread0) / 0.22));
        text = '捏住，往外拉';
      } else {
        this.spread0 = 0;
        text = '兩手都捏住';
      }
    } else if (hands.some((x) => x.pose === 'fist')) {
      this.progress += dt / 0.8;
      text = '握住…';
    } else this.progress = Math.max(0, this.progress - dt);
    if (this.progress >= 0.999) {
      this.progress = 1;
      this.passed = now;
      text = '做到了';
    }
    if (live.textContent !== text) live.textContent = text;
    this.lesson.querySelector('progress')!.value = this.progress;
  }

  /** 目前畫面能用的動作；內容沒變就不重建 */
  tips(list: Tip[]) {
    const key = JSON.stringify(list);
    if (key === this.tipsKey) return;
    this.tipsKey = key;
    this.art = [];
    this.legend.replaceChildren(...list.map(({ move, text }) => {
      const c = h('canvas');
      this.art.push({ c, move });
      return h('li', { data: { move } }, c, h('span', { textContent: text }));
    }));
  }

  private light(hands: Hand[]) {
    const pinches = hands.filter((x) => x.pose === 'pinch').length;
    const now: Move | '' = pinches > 1 ? 'two' : pinches ? 'pinch' : hands.some((x) => x.pose === 'fist') ? 'fist' : hands.some((x) => x.pose === 'open') ? 'open' : '';
    this.legend.querySelectorAll<HTMLElement>('li').forEach((li) => li.classList.toggle('on', li.dataset.move === now));
  }
}
