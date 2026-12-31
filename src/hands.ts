import { Follower, poseOf, type Point, type Pose } from './gestures';
import type { HandAnswer, HandAsk } from './hand.worker';

export interface Hand {
  /** 0–1 畫面座標（已鏡像，像照鏡子） */
  x: number;
  y: number;
  vx: number;
  vy: number;
  pose: Pose;
  points: Point[];
}

interface Track {
  follow: Follower;
  pose: Pose;
  /** 最近一次辨識的骨架與指標（未推估） */
  points: Point[];
  at: Point;
}

/** 只取鏡頭中央 76% 對應整個畫面，手不必伸到鏡頭邊緣 */
const REACH = 0.12;
const spread = (v: number) => (v - REACH) / (1 - 2 * REACH);

export type Stage = 'camera' | 'model' | 'video';

type Listener = (a: Extract<HandAnswer, { type: 'hands' }> | null) => void;

/** 在獨立執行緒辨識，鳥群的畫面不必等它 */
class Model {
  private worker = new Worker(new URL('./hand.worker.ts', import.meta.url), { type: 'module' });
  listener: Listener | null = null;
  readonly ready: Promise<void>;

  constructor() {
    this.ready = new Promise((resolve, reject) => {
      this.worker.onmessage = ({ data }: MessageEvent<HandAnswer>) => {
        if (data.type === 'ready') resolve();
        else if (data.type === 'hands') this.listener?.(data);
        else if (data.fatal) reject(new Error(`手部模型載入失敗：${data.message}`));
        else {
          console.error(data.message);
          this.listener?.(null);
        }
      };
      this.worker.onerror = (e) => reject(new Error(`手部辨識無法啟動：${e.message ?? ''}`));
    });
    this.post({ type: 'load', base: new URL(import.meta.env.BASE_URL, location.href).href });
  }

  post(a: HandAsk, move: Transferable[] = []) {
    this.worker.postMessage(a, move);
  }

  close() {
    this.worker.terminate();
  }
}

let model: Model | null = null;

/** 載入一次就留著，關掉手勢再開不用重等 */
export async function loadModel(): Promise<Model> {
  const m = (model ??= new Model());
  try {
    await m.ready;
  } catch (e) {
    m.close();
    if (model === m) model = null;
    throw e;
  }
  return m;
}

function within<T>(job: Promise<T>, ms: number, message: string): Promise<T> {
  let timer = 0;
  const late = new Promise<never>((_, reject) => (timer = window.setTimeout(() => reject(new Error(message)), ms)));
  return Promise.race([job, late]).finally(() => clearTimeout(timer));
}

export class HandTracker {
  readonly video = document.createElement('video');
  hands: Hand[] = [];
  private tracks = new Map<string, Track>();
  private stream: MediaStream | null = null;
  private model: Model | null = null;
  private stopped = false;
  private busy = false;
  private lastFrame = -1;
  /** 辨識一張要多久、每秒幾張，給說明頁與效能測試看 */
  stats = { ms: 0, lag: 0, count: 0 };

  /** 逐段回報進度；中途呼叫 stop() 就取消 */
  async start(stage: (s: Stage) => void) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('這個瀏覽器不支援鏡頭，或網址不是 localhost／HTTPS。');
    stage('camera');
    // 等使用者允許鏡頭時，模型同時在背景載入
    const ready = loadModel();
    ready.catch(() => {});
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 }, facingMode: 'user' }, audio: false });
    } catch (e) {
      const name = e instanceof DOMException ? e.name : '';
      if (name === 'NotAllowedError') throw new Error('鏡頭權限被拒絕。到網址列的網站設定允許鏡頭，再按一次「手勢」。');
      if (name === 'NotFoundError') throw new Error('找不到鏡頭。接上鏡頭後再試，或繼續用滑鼠操作。');
      if (name === 'NotReadableError') throw new Error('鏡頭正被其他程式使用。關閉該程式後再試。');
      throw e;
    }
    try {
      if (this.stopped) return this.stop();
      stage('model');
      const model = await within(ready, 60_000, '手部模型載入超過一分鐘。電腦可能太忙，關掉一些程式後再試。');
      if (this.stopped) return this.stop();
      stage('video');
      this.video.srcObject = this.stream;
      this.video.muted = true;
      this.video.playsInline = true;
      await within(this.video.play(), 12_000, '鏡頭開了，但沒有傳來畫面。請關閉其他使用鏡頭的程式，或在網址列的鏡頭圖示換一個鏡頭。');
      this.model = model;
      model.listener = (a) => this.receive(a);
      this.pump();
    } catch (e) {
      this.stop();
      throw e;
    }
  }

  stop() {
    this.stopped = true;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.model) this.model.listener = null;
    this.model = null;
    this.video.srcObject = null;
    this.hands = [];
    this.tracks.clear();
  }

  /** 鏡頭一有新影格就送去辨識；上一張還沒好就跳過，永遠只處理最新的 */
  private pump() {
    const { video } = this;
    if (this.stopped) return;
    const next = () => this.pump();
    if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(next);
    else requestAnimationFrame(next);
    if (this.busy || video.readyState < 2 || video.currentTime === this.lastFrame) return;
    this.lastFrame = video.currentTime;
    this.busy = true;
    const t = performance.now();
    createImageBitmap(video).then(
      (image) => (this.model ? this.model.post({ type: 'frame', image, t }, [image]) : image.close()),
      () => (this.busy = false),
    );
  }

  private receive(a: Extract<HandAnswer, { type: 'hands' }> | null) {
    this.busy = false;
    if (!a || this.stopped) return;
    this.stats = { ms: a.ms, lag: performance.now() - a.t, count: this.stats.count + 1 };
    const aspect = this.video.videoWidth / this.video.videoHeight || 4 / 3;
    const seen = new Set<string>();
    a.landmarks.forEach((lm, i) => {
      let key = a.sides[i] || String(i);
      // 只有一隻手時沿用原本的紀錄，左右手判斷偶爾跳動也不會中斷捏合
      if (a.landmarks.length === 1 && this.tracks.size === 1) [key] = this.tracks.keys();
      if (seen.has(key)) key += i;
      seen.add(key);
      const t = this.tracks.get(key) ?? { follow: new Follower(), pose: 'other' as Pose, points: [], at: { x: 0, y: 0 } };
      this.tracks.set(key, t);
      t.pose = poseOf(lm, t.pose, aspect);
      t.points = lm.map((p) => ({ x: spread(1 - p.x), y: spread(p.y) }));
      // 指標固定在拇指與食指之間，捏合時才不會跳走；握拳時用掌心
      const [m, n] = t.pose === 'fist' ? [t.points[9], t.points[9]] : [t.points[4], t.points[8]];
      t.at = { x: (m.x + n.x) / 2, y: (m.y + n.y) / 2 };
      t.follow.measure(t.at.x, t.at.y, a.t);
    });
    for (const k of this.tracks.keys()) if (!seen.has(k)) this.tracks.delete(k);
  }

  /** 每次重畫都呼叫：回傳手在這一刻的位置 */
  update(now: number): Hand[] {
    this.hands = [...this.tracks.values()].map(({ follow, pose, points, at }) => {
      const p = follow.predict(now);
      const dx = p.x - at.x;
      const dy = p.y - at.y;
      return { ...p, vx: follow.vx, vy: follow.vy, pose, points: points.map((q) => ({ x: q.x + dx, y: q.y + dy })) };
    });
    return this.hands;
  }
}
