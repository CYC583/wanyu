/** 一天的天色。每個時刻三個顏色（天頂、中段、天際）、鳥的受光，與星星亮度 */
type Rgb = [number, number, number];
interface Stop {
  hour: number;
  zenith: Rgb;
  mid: Rgb;
  glow: Rgb;
  light: Rgb;
  stars: number;
}

const STOPS: Stop[] = [
  { hour: 0, zenith: [0.018, 0.036, 0.082], mid: [0.045, 0.085, 0.145], glow: [0.13, 0.17, 0.235], light: [0.66, 0.76, 0.94], stars: 1 },
  { hour: 4.6, zenith: [0.03, 0.055, 0.12], mid: [0.1, 0.13, 0.215], glow: [0.36, 0.27, 0.32], light: [0.74, 0.79, 0.95], stars: 0.75 },
  { hour: 6, zenith: [0.17, 0.27, 0.39], mid: [0.4, 0.43, 0.5], glow: [0.86, 0.62, 0.5], light: [1.02, 0.95, 0.92], stars: 0.05 },
  { hour: 8.5, zenith: [0.11, 0.3, 0.42], mid: [0.25, 0.45, 0.53], glow: [0.62, 0.7, 0.68], light: [1.04, 1.03, 1], stars: 0 },
  { hour: 15, zenith: [0.1, 0.29, 0.4], mid: [0.24, 0.43, 0.5], glow: [0.64, 0.68, 0.62], light: [1.04, 1.02, 0.98], stars: 0 },
  // 傍晚是首頁的預設天色
  { hour: 17.5, zenith: [0.15, 0.262, 0.312], mid: [0.3, 0.42, 0.452], glow: [0.735, 0.52, 0.44], light: [1, 1, 1], stars: 0 },
  { hour: 18.8, zenith: [0.1, 0.12, 0.23], mid: [0.31, 0.24, 0.33], glow: [0.84, 0.41, 0.29], light: [1, 0.88, 0.85], stars: 0.2 },
  { hour: 20.5, zenith: [0.028, 0.05, 0.11], mid: [0.075, 0.115, 0.185], glow: [0.2, 0.2, 0.26], light: [0.72, 0.8, 0.95], stars: 0.9 },
  { hour: 24, zenith: [0.018, 0.036, 0.082], mid: [0.045, 0.085, 0.145], glow: [0.13, 0.17, 0.235], light: [0.66, 0.76, 0.94], stars: 1 },
];

export const DUSK = 17.5;
export const HOURS: { name: string; hour: number }[] = [
  { name: '清晨', hour: 6 },
  { name: '白天', hour: 11 },
  { name: '傍晚', hour: DUSK },
  { name: '深夜', hour: 23 },
];

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mix3 = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const smooth = (a: number, b: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function skyAt(hour: number): Omit<Stop, 'hour'> {
  const h = ((hour % 24) + 24) % 24;
  const i = STOPS.findIndex((s, k) => h >= s.hour && h <= STOPS[k + 1].hour);
  const [a, b] = [STOPS[i], STOPS[i + 1]];
  const t = (h - a.hour) / (b.hour - a.hour);
  return { zenith: mix3(a.zenith, b.zenith, t), mid: mix3(a.mid, b.mid, t), glow: mix3(a.glow, b.glow, t), light: mix3(a.light, b.light, t), stars: mix(a.stars, b.stars, t) };
}

/** 與 shaders.wgsl 的 sky() 相同，x = 0；用來算遠方的霧色 */
export function hazeAt(s: Omit<Stop, 'hour'>, up: number): Rgb {
  const c = mix3(s.mid, s.zenith, smooth(0.08, 0.5, up));
  return mix3(c, s.glow, Math.exp(-up * 15) * (0.72 + 0.28 * Math.exp(-((0.18 * 2.2) ** 2))));
}

/** 沿著時鐘往前轉到目標時刻，不會倒退 */
export function turnTo(now: number, want: number, k: number): number {
  const gap = (((want - now) % 24) + 24) % 24;
  // 差一點點往回時直接到位，避免整天轉一圈
  const d = gap > 23.5 ? gap - 24 : gap;
  return (now + d * k + 24) % 24;
}

export const css = (c: Rgb) => `rgb(${c.map((v) => Math.round(Math.min(1, v) * 255)).join(' ')})`;
