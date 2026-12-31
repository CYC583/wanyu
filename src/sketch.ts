import type { Mask } from './silhouette';

const BRUSH = 22;

/** 手繪板：滑鼠、觸控筆、手指與隔空捏合共用同一組筆畫 */
export class SketchPad {
  private strokes: [number, number][][] = [];
  private g: CanvasRenderingContext2D;
  private drawing = false;

  constructor(readonly canvas: HTMLCanvasElement, private changed: (empty: boolean) => void) {
    this.g = canvas.getContext('2d', { willReadFrequently: true })!;
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      this.down(e.clientX, e.clientY);
    });
    canvas.addEventListener('pointermove', (e) => {
      const parts = e.getCoalescedEvents?.() ?? [];
      for (const p of parts.length ? parts : [e]) this.move(p.clientX, p.clientY);
    });
    for (const t of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(t, () => this.up());
  }

  private local(cx: number, cy: number): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [((cx - r.left) / r.width) * this.canvas.width, ((cy - r.top) / r.height) * this.canvas.height];
  }

  contains(cx: number, cy: number) {
    const r = this.canvas.getBoundingClientRect();
    return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
  }

  get empty() {
    return this.strokes.length === 0;
  }

  down(cx: number, cy: number) {
    this.drawing = true;
    this.strokes.push([this.local(cx, cy)]);
    this.paint();
  }

  move(cx: number, cy: number) {
    if (!this.drawing) return;
    this.strokes[this.strokes.length - 1].push(this.local(cx, cy));
    this.paint();
  }

  up() {
    this.drawing = false;
  }

  undo() {
    this.strokes.pop();
    this.paint();
  }

  clear() {
    this.strokes = [];
    this.drawing = false;
    this.paint();
  }

  private paint() {
    const { g, canvas } = this;
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.lineWidth = BRUSH;
    g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = '#17303a';
    for (const s of this.strokes) {
      g.beginPath();
      g.moveTo(...s[0]);
      for (const p of s) g.lineTo(...p);
      g.stroke();
    }
    this.changed(this.empty);
  }

  mask(): Mask {
    const { width: w, height: h } = this.canvas;
    const px = this.g.getImageData(0, 0, w, h).data;
    const data = new Uint8Array(w * h);
    for (let i = 0; i < data.length; i++) data[i] = px[i * 4 + 3];
    return { data, w, h };
  }
}
