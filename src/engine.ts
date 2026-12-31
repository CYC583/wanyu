import shaderSource from './shaders.wgsl?raw';
import type { Camera } from './layout';
import { css, hazeAt, skyAt } from './sky';
import { BIRDS, type Force, type Scene } from './types';

export interface ShapeMap {
  data: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
}

export interface BirdLayers {
  /** 每隻鳥的 RGBA，正方形；桌機 768px、手機 384px */
  color: ImageBitmap[];
  /** 每像素兩個位元組：深度、遮罩 */
  shape: ShapeMap[];
  sprites: ImageBitmap[];
}

export interface Renderer {
  readonly kind: 'webgpu' | 'canvas';
  readonly particles: number;
  render(scene: Scene, cam: Camera, forces: Force[], time: number, dt: number, calm: boolean): void;
  resize(w: number, h: number): void;
  setParticles(n: number): void;
}

/** 200 萬、500 萬、1000 萬；1000 萬顆約需 320 MB 顯示記憶體 */
export const QUALITY = { standard: BIRDS * 16000, high: BIRDS * 40000, ultra: BIRDS * 80000 } as const;

const FULL_POINTS = 131072;
const PARTICLE_BYTES = 32;

/** 每隻鳥遮罩內像素的隨機排列；任何長度的前綴都是均勻取樣 */
export function samplePoints(shape: ShapeMap, count: number, seed: number): { points: Uint32Array; area: number } {
  const inside: number[] = [];
  for (let y = 0; y < shape.height; y++) {
    for (let x = 0; x < shape.width; x++) {
      if (shape.data[(y * shape.width + x) * 2 + 1] > 110) inside.push(x | (y << 16));
    }
  }
  if (!inside.length) throw new Error('遮罩是空的，無法產生粒子');
  let s = seed * 2654435761 + 1;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = inside.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [inside[i], inside[j]] = [inside[j], inside[i]];
  }
  const points = new Uint32Array(count);
  for (let i = 0; i < count; i++) points[i] = inside[i % inside.length];
  return { points, area: inside.length };
}

/** 遮罩最下緣（0–1），鳥以此為腳底站立 */
export function footOf(shape: ShapeMap): number {
  for (let y = shape.height - 1; y >= 0; y--) {
    for (let x = 0; x < shape.width; x++) if (shape.data[(y * shape.width + x) * 2 + 1] > 110) return (y + 1) / shape.height;
  }
  return 1;
}

export async function requestDevice(): Promise<GPUDevice | null> {
  if (!('gpu' in navigator)) return null;
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return null;
  const want = QUALITY.ultra * PARTICLE_BYTES;
  return adapter.requestDevice({
    requiredLimits: {
      maxBufferSize: Math.max(268435456, Math.min(adapter.limits.maxBufferSize, want)),
      maxStorageBufferBindingSize: Math.max(1342112528, Math.min(adapter.limits.maxStorageBufferBindingSize, want)),
    },
  });
}

export class GpuRenderer implements Renderer {
  readonly kind = 'webgpu';
  particles: number;
  private ctx: GPUCanvasContext;
  private uniforms = new Float32Array(280);
  private birdData = new Float32Array(BIRDS * 12);
  private uBuf: GPUBuffer;
  private bBuf: GPUBuffer;
  private pBuf!: GPUBuffer;
  private groups!: { sim: GPUBindGroup; draw: GPUBindGroup };
  private depth: GPUTexture | null = null;
  private lastKey = '';
  private since = 10;

  private constructor(
    private device: GPUDevice,
    private canvas: HTMLCanvasElement,
    private capacity: number,
    private areas: number[],
    private feet: number[],
    private pipes: { sim: GPUComputePipeline; bg: GPURenderPipeline; bird: GPURenderPipeline; mirror: GPURenderPipeline },
    private g0: GPUBindGroup,
    private layouts: { sim: GPUBindGroupLayout; draw: GPUBindGroupLayout },
    private simResources: GPUBindGroupEntry[],
    private res: number,
    private points: number,
    buffers: { u: GPUBuffer; b: GPUBuffer },
  ) {
    this.particles = capacity;
    this.allocate(capacity);
    this.uBuf = buffers.u;
    this.bBuf = buffers.b;
    this.ctx = canvas.getContext('webgpu') as GPUCanvasContext;
    this.ctx.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: 'opaque' });
  }

  static async create(device: GPUDevice, canvas: HTMLCanvasElement, layers: BirdLayers, capacity: number): Promise<GpuRenderer> {
    const module = device.createShaderModule({ code: shaderSource });
    const problems = (await module.getCompilationInfo()).messages.filter((m) => m.type === 'error');
    if (problems.length) throw new Error(`WGSL 編譯失敗：${problems.map((m) => `${m.lineNum}: ${m.message}`).join('\n')}`);

    const res = layers.color[0].width;
    const points = res >= 768 ? FULL_POINTS : FULL_POINTS / 4;
    const texture = (format: GPUTextureFormat, usage: number, fill: (t: GPUTexture, i: number) => void) => {
      const t = device.createTexture({ size: [res, res, BIRDS], format, usage: usage | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      for (let i = 0; i < BIRDS; i++) fill(t, i);
      return t.createView({ dimension: '2d-array' });
    };
    const colorView = texture('rgba8unorm', GPUTextureUsage.RENDER_ATTACHMENT, (t, i) =>
      device.queue.copyExternalImageToTexture({ source: layers.color[i] }, { texture: t, origin: [0, 0, i] }, [res, res]));
    const shapeView = texture('rg8unorm', 0, (t, i) =>
      device.queue.writeTexture({ texture: t, origin: [0, 0, i] }, layers.shape[i].data, { bytesPerRow: res * 2 }, [res, res]));
    const storage = (size: number) => device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });

    const ptsBuf = storage(BIRDS * points * 4);
    const areas: number[] = [];
    const feet: number[] = [];
    layers.shape.forEach((s, i) => {
      const { points: list, area } = samplePoints(s, points, i + 1);
      device.queue.writeBuffer(ptsBuf, i * points * 4, list);
      areas.push(area);
      feet.push(footOf(s));
    });

    const uBuf = device.createBuffer({ size: 1120, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const bBuf = storage(BIRDS * 48);
    const { VERTEX: V, FRAGMENT: F, COMPUTE: C } = GPUShaderStage;
    const l0 = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: V | F | C, buffer: { type: 'uniform' } },
        { binding: 1, visibility: V | C, buffer: { type: 'read-only-storage' } },
      ],
    });
    const lSim = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: C, buffer: { type: 'storage' } },
        { binding: 1, visibility: C, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: C, texture: { viewDimension: '2d-array' } },
        { binding: 3, visibility: C, texture: { viewDimension: '2d-array' } },
        { binding: 4, visibility: C, sampler: {} },
      ],
    });
    const lDraw = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: V, buffer: { type: 'read-only-storage' } }] });
    const plDraw = device.createPipelineLayout({ bindGroupLayouts: [l0, lDraw] });
    const format = navigator.gpu.getPreferredCanvasFormat();
    const drawPipe = (vertex: string, fragment: string, write: boolean) =>
      device.createRenderPipelineAsync({
        layout: plDraw,
        vertex: { module, entryPoint: vertex },
        fragment: { module, entryPoint: fragment, targets: [{ format }] },
        depthStencil: { format: 'depth24plus', depthWriteEnabled: write, depthCompare: write ? 'less' : 'always' },
      });
    const [sim, bg, bird, mirror] = await Promise.all([
      device.createComputePipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [l0, lSim] }),
        compute: { module, entryPoint: 'simulate' },
      }),
      drawPipe('bgVert', 'bgFrag', false),
      drawPipe('birdVert', 'birdFrag', true),
      drawPipe('mirrorVert', 'birdFrag', true),
    ]);
    const g0 = device.createBindGroup({ layout: l0, entries: [{ binding: 0, resource: { buffer: uBuf } }, { binding: 1, resource: { buffer: bBuf } }] });
    const simResources: GPUBindGroupEntry[] = [
      { binding: 1, resource: { buffer: ptsBuf } },
      { binding: 2, resource: colorView },
      { binding: 3, resource: shapeView },
      { binding: 4, resource: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }) },
    ];
    return new GpuRenderer(device, canvas, capacity, areas, feet, { sim, bg, bird, mirror }, g0, { sim: lSim, draw: lDraw }, simResources, res, points, { u: uBuf, b: bBuf });
  }

  get maxCapacity() {
    const { maxBufferSize, maxStorageBufferBindingSize } = this.device.limits;
    return Math.floor(Math.min(maxBufferSize, maxStorageBufferBindingSize) / PARTICLE_BYTES);
  }

  /** 換一組粒子緩衝區；粒子從水面重新起飛 */
  allocate(n: number) {
    const capacity = Math.min(n, this.maxCapacity);
    this.pBuf?.destroy();
    this.pBuf = this.device.createBuffer({ size: capacity * PARTICLE_BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const chunk = 500_000;
    const init = new ArrayBuffer(Math.min(chunk, capacity) * PARTICLE_BYTES);
    const f = new Float32Array(init);
    const u = new Uint32Array(init);
    for (let start = 0; start < capacity; start += chunk) {
      const count = Math.min(chunk, capacity - start);
      for (let i = 0; i < count; i++) {
        const o = i * 12;
        f[o] = (Math.random() - 0.5) * 46;
        f[o + 1] = Math.random() * 0.12;
        f[o + 2] = 4 - Math.random() * 34;
        u[o + 3] = (start + i) % BIRDS;
        u[o + 7] = 0xff8a9aa0;
      }
      this.device.queue.writeBuffer(this.pBuf, start * PARTICLE_BYTES, init, 0, count * PARTICLE_BYTES);
    }
    this.groups = {
      sim: this.device.createBindGroup({ layout: this.layouts.sim, entries: [{ binding: 0, resource: { buffer: this.pBuf } }, ...this.simResources] }),
      draw: this.device.createBindGroup({ layout: this.layouts.draw, entries: [{ binding: 0, resource: { buffer: this.pBuf } }] }),
    };
    this.capacity = capacity;
    this.particles = capacity;
  }

  setParticles(n: number) {
    this.particles = Math.max(BIRDS * 1000, Math.min(this.capacity, Math.floor(n)));
  }

  resize(w: number, h: number) {
    this.canvas.width = w;
    this.canvas.height = h;
    this.depth?.destroy();
    this.depth = this.device.createTexture({ size: [w, h], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
  }

  /** 倒影有波紋與霧化，不需要全部粒子 */
  private get mirrored() {
    return Math.floor(Math.min(this.particles / 4, 700_000));
  }

  private upload(scene: Scene, cam: Camera, forces: Force[], time: number, dt: number, calm: boolean) {
    const key = scene.featured.map((f) => `${f.id}:${f.share}`).join();
    this.since = key === this.lastKey ? this.since + dt : 0;
    this.lastKey = key;
    const rest = 1 - scene.featured.reduce((v, f) => v + f.share, 0);
    const shares = new Map(scene.featured.map((f) => [f.id, f.share]));
    for (let i = 0; i < BIRDS; i++) {
      const p = scene.places[i];
      const o = i * 12;
      const n = this.particles * (shares.get(i) ?? 0) + (this.particles / BIRDS) * rest;
      const spacing = Math.sqrt(this.areas[i] / Math.max(1, n));
      const radius = Math.max(0.95, spacing * 1.45);
      const d = [p.x - this.birdData[o], p.y - this.birdData[o + 1], p.z - this.birdData[o + 2]];
      const go = p.fly && Math.hypot(...d) < 0.4 ? d : [0, 0, 0];
      this.birdData.set([p.x, p.y, p.z, p.scale, p.yaw, p.dim, (radius / this.res) * p.scale, this.feet[i], ...go, 0], o);
    }
    const f = (k: number) => forces[k] ?? { x: 0, y: 0, vx: 0, vy: 0, radius: 1, strength: 0 };
    const [a, b] = [f(0), f(1)];
    const w = cam.win;
    this.uniforms.set([
      w.l, w.r, w.b, w.t,
      cam.ex, cam.ey, cam.d, time,
      dt, scene.mist > 0 ? scene.featured[0].id : -1, this.res >= 768 ? 1.7 : 1.1, 1 / Math.sqrt(this.mirrored / this.particles),
      this.since, BIRDS, this.points, scene.mist,
      a.x, a.y, a.radius, a.strength, a.vx, a.vy, 0, 0,
      b.x, b.y, b.radius, b.strength, b.vx, b.vy, 0, 0,
      this.canvas.width, this.canvas.height, 1, calm ? 1 : 0,
    ]);
    let sum = 0;
    for (let j = 0; j < 5; j++) {
      const hero = scene.featured[j];
      sum += hero?.share ?? 0;
      this.uniforms.set([hero ? hero.id : -1, sum, 0, 0], 36 + j * 4);
    }
    this.uniforms.set(scene.wipe, 56);
    const sky = skyAt(scene.hour);
    // 提燈時一定是黑夜，月亮收起來才不會透光
    const dark = scene.lamp?.power ?? 0;
    this.uniforms.set([
      ...sky.zenith, sky.stars, ...sky.mid, sky.stars * sky.stars * (1 - dark), ...sky.glow, 0,
      ...hazeAt(sky, 0.1), 0, ...hazeAt(sky, 0.16), 0, ...sky.light, 0,
      scene.lamp?.x ?? 0, scene.lamp?.y ?? 0, scene.lamp?.radius ?? 1, dark,
      scene.burst.x, scene.burst.y, scene.burst.age, scene.burst.age < 3 ? scene.burst.power : 0,
    ], 248);
    this.device.queue.writeBuffer(this.uBuf, 0, this.uniforms);
    this.device.queue.writeBuffer(this.bBuf, 0, this.birdData);
  }

  render(scene: Scene, cam: Camera, forces: Force[], time: number, dt: number, calm: boolean) {
    if (!this.depth) return;
    this.upload(scene, cam, forces, time, dt, calm);
    const enc = this.device.createCommandEncoder();
    this.encodeSim(enc);
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: this.ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }],
      depthStencilAttachment: { view: this.depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' },
    });
    pass.setBindGroup(0, this.g0);
    pass.setBindGroup(1, this.groups.draw);
    pass.setPipeline(this.pipes.bg);
    pass.draw(3);
    pass.setPipeline(this.pipes.mirror);
    pass.draw(3, this.mirrored);
    pass.setPipeline(this.pipes.bird);
    pass.draw(3, this.particles);
    pass.end();
    this.device.queue.submit([enc.finish()]);
  }

  private encodeSim(enc: GPUCommandEncoder) {
    const c = enc.beginComputePass();
    c.setPipeline(this.pipes.sim);
    c.setBindGroup(0, this.g0);
    c.setBindGroup(1, this.groups.sim);
    c.dispatchWorkgroups(Math.ceil(this.particles / 256));
    c.end();
  }

  /** 連續跑 steps 次模擬並等 GPU 完成，回傳每步毫秒 */
  async benchmark(steps: number): Promise<number> {
    await this.device.queue.onSubmittedWorkDone();
    const t0 = performance.now();
    const enc = this.device.createCommandEncoder();
    for (let i = 0; i < steps; i++) this.encodeSim(enc);
    this.device.queue.submit([enc.finish()]);
    await this.device.queue.onSubmittedWorkDone();
    return (performance.now() - t0) / steps;
  }
}

/** 沒有 WebGPU 時的替代畫面：同樣的排列與操作，改畫去背照片 */
export class CanvasRenderer implements Renderer {
  readonly kind = 'canvas';
  readonly particles = 0;
  private g: CanvasRenderingContext2D;
  private now: { x: number; y: number; z: number; s: number; a: number }[] = [];
  private feet: number[];

  constructor(private canvas: HTMLCanvasElement, private layers: BirdLayers) {
    const g = canvas.getContext('2d');
    if (!g) throw new Error('瀏覽器無法建立 2D 畫布');
    this.g = g;
    this.feet = layers.shape.map(footOf);
  }

  setParticles() {}

  resize(w: number, h: number) {
    this.canvas.width = w;
    this.canvas.height = h;
  }

  render(scene: Scene, cam: Camera, _forces: Force[], _time: number, dt: number, calm: boolean) {
    const { width: W, height: H } = this.canvas;
    const g = this.g;
    const { l, r, b, t } = cam.win;
    const hy = (1 - (cam.ey - b) / (t - b)) * H;
    const tone = skyAt(scene.hour);
    const sky = g.createLinearGradient(0, 0, 0, hy);
    sky.addColorStop(0, css(tone.zenith));
    sky.addColorStop(0.72, css(tone.mid));
    sky.addColorStop(1, css(tone.glow));
    g.fillStyle = sky;
    g.fillRect(0, 0, W, hy);
    const sea = g.createLinearGradient(0, hy, 0, H);
    sea.addColorStop(0, css(tone.glow));
    sea.addColorStop(0.3, css(tone.mid));
    sea.addColorStop(1, css(tone.zenith));
    g.fillStyle = sea;
    g.fillRect(0, hy, W, H - hy);
    const k = calm ? 1 : 1 - Math.exp(-dt * 6);
    const order = scene.places.map((_, i) => i).sort((p, q) => scene.places[p].z - scene.places[q].z);
    for (const i of order) {
      const p = scene.places[i];
      const c = (this.now[i] ??= { x: p.x, y: 0, z: p.z, s: p.scale, a: 0 });
      c.x += (p.x - c.x) * k;
      c.y += (p.y - c.y) * k;
      c.z += (p.z - c.z) * k;
      c.s += (p.scale - c.s) * k;
      c.a += ((p.dim > 1.5 ? 1 : 1 - p.dim) - c.a) * k;
      const q = cam.d / (cam.d - c.z);
      const sx = cam.ex + (c.x - cam.ex) * q;
      const sy = cam.ey + (c.y - cam.ey) * q;
      const size = ((c.s * q) / (r - l)) * W;
      const mist = i === scene.featured[0]?.id ? scene.mist : 0;
      g.globalAlpha = c.a;
      g.filter = mist > 0.01 ? `blur(${(mist * size * 0.12).toFixed(1)}px) grayscale(${Math.min(1, mist * 1.6)})` : p.dim > 1.5 ? 'brightness(0.16) saturate(0.4)' : 'none';
      g.drawImage(this.layers.sprites[i], ((sx - l) / (r - l)) * W - size / 2, (1 - (sy - b) / (t - b)) * H - size * this.feet[i], size, size);
    }
    g.globalAlpha = 1;
    g.filter = 'none';
    if (scene.lamp && scene.lamp.power > 0.01) {
      const x = ((scene.lamp.x - l) / (r - l)) * W;
      const y = (1 - (scene.lamp.y - b) / (t - b)) * H;
      const light = g.createRadialGradient(x, y, 0, x, y, (scene.lamp.radius / (r - l)) * W * 1.5);
      light.addColorStop(0, 'rgb(6 11 20 / 0)');
      light.addColorStop(1, `rgb(6 11 20 / ${0.95 * scene.lamp.power})`);
      g.fillStyle = light;
      g.fillRect(0, 0, W, H);
    }
  }
}
