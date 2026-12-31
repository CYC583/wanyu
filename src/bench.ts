import { BIRDS } from './types';

/** 與 WGSL simulate 相同的彈簧、亂流運算，用單執行緒 JavaScript 跑；省略貼圖內插，條件對 CPU 有利 */
export function cpuStep(count: number, steps: number): number {
  const p = new Float32Array(count * 6);
  const goal = new Float32Array(count * 3);
  for (let i = 0; i < p.length; i++) p[i] = Math.random() * 8;
  for (let i = 0; i < goal.length; i++) goal[i] = Math.random() * 8;
  const birds = new Float32Array(BIRDS * 8).map(() => Math.random());
  const dt = 1 / 60;
  const t0 = performance.now();
  for (let s = 0; s < steps; s++) {
    const t = s * dt;
    for (let i = 0; i < count; i++) {
      const o = i * 6;
      const g = i * 3;
      const b = (i % BIRDS) * 8;
      const c = Math.cos(birds[b + 4]);
      const n = Math.sin(birds[b + 4]);
      const x = p[o], y = p[o + 1], z = p[o + 2];
      const dx = goal[g] * c + goal[g + 2] * n + birds[b] - x;
      const dy = goal[g + 1] + birds[b + 1] - y;
      const dz = goal[g + 2] * c - goal[g] * n + birds[b + 2] - z;
      const a = Math.min(Math.sqrt(dx * dx + dy * dy + dz * dz), 3) * 7;
      const qx = x * 0.55, qy = y * 0.55, qz = z * 0.55;
      const fx = (Math.sin(qy * 1.7 + t * 0.7) + Math.cos(qz * 1.3 - t * 0.5)) * 0.6 + Math.sin(qy * 4.1 - t) * 0.3;
      const fy = (Math.sin(qz * 1.5 + t * 0.6) + Math.cos(qx * 1.9 + t * 0.4)) * 0.6 + Math.cos(qx * 3.7 + t) * 0.3;
      const fz = (Math.sin(qx * 1.4 - t * 0.8) + Math.cos(qy * 1.6 + t * 0.3)) * 0.6 + Math.sin(qx * 3.9 + qy * 2) * 0.3;
      p[o + 3] += (dx * 20 - p[o + 3] * 7.3 + fx * a) * dt;
      p[o + 4] += (dy * 20 - p[o + 4] * 7.3 + fy * a) * dt;
      p[o + 5] += (dz * 20 - p[o + 5] * 7.3 + fz * a) * dt;
      p[o] = x + p[o + 3] * dt;
      p[o + 1] = Math.max(0, y + p[o + 4] * dt);
      p[o + 2] = z + p[o + 5] * dt;
    }
  }
  return (performance.now() - t0) / steps;
}
