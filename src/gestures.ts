export interface Point {
  x: number;
  y: number;
  z?: number;
}

export type Pose = 'open' | 'pinch' | 'fist' | 'other';

const d = (a: Point, b: Point, aspect: number) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

/** 捏合用雙門檻（遲滯），避免手在邊界抖動時連續誤觸 */
export function poseOf(lm: Point[], was: Pose, aspect: number): Pose {
  const palm = d(lm[0], lm[9], aspect) || 1e-4;
  const tips = [8, 12, 16, 20];
  const knuckles = [6, 10, 14, 18];
  const extended = tips.filter((t, i) => d(lm[t], lm[0], aspect) > d(lm[knuckles[i]], lm[0], aspect) * 1.08).length;
  const pinch = d(lm[4], lm[8], aspect) / palm;
  const curled = tips.every((t) => d(lm[t], lm[0], aspect) < palm * 1.25);
  if (curled && extended === 0) return 'fist';
  if (pinch < (was === 'pinch' ? 0.44 : 0.3)) return 'pinch';
  if (extended >= 3) return 'open';
  return 'other';
}

/** One Euro filter：慢動作時穩、快動作時跟手 */
export class OneEuro {
  private x: number | null = null;
  private dx = 0;
  constructor(private min = 1.4, private beta = 6) {}
  next(v: number, dt: number): number {
    if (this.x === null) return (this.x = v);
    const a = (fc: number) => 1 / (1 + 1 / (2 * Math.PI * fc * dt));
    this.dx += ((v - this.x) / dt - this.dx) * a(1);
    this.x += (v - this.x) * a(this.min + this.beta * Math.abs(this.dx));
    return this.x;
  }
  get speed() {
    return this.dx;
  }
}

/** 往前推估的上限（秒）：再久就容易衝過頭 */
const LEAD = 0.13;

/**
 * 手的指標。鏡頭一秒約 30 張、辨識還要時間，直接用結果會慢半拍而且一格一格跳；
 * 這裡依手的速度推估「現在」的位置，讓指標跟著螢幕更新率走。手停住時不推估，所以不會抖。
 */
export class Follower {
  private x: OneEuro;
  private y: OneEuro;
  constructor(min = 3, beta = 60, private rate = 60) {
    this.x = new OneEuro(min, beta);
    this.y = new OneEuro(min, beta);
  }
  private at = 0;
  private px = 0;
  private py = 0;
  vx = 0;
  vy = 0;

  /** 收到一筆辨識結果；t 是那張影格拍下的時間（毫秒） */
  measure(x: number, y: number, t: number) {
    const dt = this.at ? Math.min(0.2, Math.max(0.004, (t - this.at) / 1000)) : 1 / 30;
    const fx = this.x.next(x, dt);
    const fy = this.y.next(y, dt);
    if (this.at) {
      const k = 1 - Math.exp(-dt * this.rate);
      this.vx += ((fx - this.px) / dt - this.vx) * k;
      this.vy += ((fy - this.py) / dt - this.vy) * k;
    }
    this.px = fx;
    this.py = fy;
    this.at = t;
  }

  /** now 這一刻手應該在哪裡 */
  predict(now: number): { x: number; y: number } {
    const speed = Math.hypot(this.vx, this.vy);
    const sure = Math.min(1, Math.max(0, (speed - 0.08) / 0.3));
    const ahead = Math.min(LEAD, Math.max(0, (now - this.at) / 1000)) * sure;
    return { x: this.px + this.vx * ahead, y: this.py + this.vy * ahead };
  }
}
