/** 全部即時合成，不需要音檔。第一次操作後才會出聲，符合瀏覽器規定 */
const KEY = 'wanyu.sound.v1';
const SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98, 1760];

class Sound {
  on = true;
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;

  constructor() {
    try {
      this.on = localStorage.getItem(KEY) !== '0';
    } catch { /* 讀不到就維持開啟 */ }
  }

  toggle(): boolean {
    this.on = !this.on;
    try {
      localStorage.setItem(KEY, this.on ? '1' : '0');
    } catch { /* 只影響下次開啟的預設值 */ }
    if (this.on) this.pick(3);
    return this.on;
  }

  private tone(freq: number, at: number, len: number, gain: number, type: OscillatorType = 'sine', slide = 1) {
    if (!this.on || typeof AudioContext === 'undefined') return;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.out = this.ctx.createGain();
      this.out.gain.value = 0.5;
      this.out.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    const t = this.ctx.currentTime + at;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide !== 1) o.frequency.exponentialRampToValueAtTime(freq * slide, t + len);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(this.out!);
    o.start(t);
    o.stop(t + len + 0.02);
  }

  /** 撈字、拿起、放下 */
  pick(step = 0) {
    this.tone(SCALE[step % SCALE.length], 0, 0.22, 0.16, 'triangle');
  }

  /** 皮尺每跨一公分的刻度聲 */
  tick() {
    this.tone(1900, 0, 0.025, 0.05, 'square');
  }

  /** 答對：連對越多，音越高 */
  right(combo: number) {
    const k = Math.min(4, Math.max(0, combo - 1));
    [0, 2, 4, 5].forEach((n, i) => this.tone(SCALE[k + n], i * 0.075, 0.55, 0.15, 'triangle'));
  }

  wrong() {
    this.tone(220, 0, 0.32, 0.16, 'triangle', 0.62);
  }

  finish() {
    [0, 2, 4, 5, 7, 9].forEach((n, i) => this.tone(SCALE[n], i * 0.11, 0.9, 0.13, 'triangle'));
  }
}

export const sound = new Sound();
