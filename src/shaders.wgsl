struct U {
  win: vec4f,      // l r b t
  eye: vec4f,      // x y d time
  step: vec4f,     // dt mistBird jitter mirrorScale
  misc: vec4f,     // sinceChange nBirds ptsPerBird mist
  f0: vec4f, f0v: vec4f,
  f1: vec4f, f1v: vec4f,
  view: vec4f,     // resX resY pointScale calm
  feat: array<vec4f, 5>, // id, 累積比例：粒子依序分給主角
  wipe: array<vec4f, 48>, // 16×12，撥霧測驗中各區域被擦開的程度
  zenith: vec4f,   // 天頂色、星星亮度
  mid: vec4f,      // 中段色、月亮亮度
  glow: vec4f,     // 天際色、未用
  haze: vec4f, mirrorHaze: vec4f, light: vec4f,
  lamp: vec4f,     // 提燈 x y 半徑 強度
  burst: vec4f,    // 衝擊波 x y 經過秒數 強度
};
struct Bird { pos: vec3f, scale: f32, yaw: f32, dim: f32, dot: f32, foot: f32, carry: vec3f, pad: f32 };
struct P { pos: vec3f, bird: u32, vel: vec3f, col: u32 };

@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> birds: array<Bird>;

fn h1(n: u32) -> f32 {
  var x = n * 747796405u + 2891336453u;
  x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
  return f32((x >> 22u) ^ x) / 4294967295.0;
}

// ---------- 模擬 ----------
@group(1) @binding(0) var<storage, read_write> ps: array<P>;
@group(1) @binding(1) var<storage, read> pts: array<u32>;
@group(1) @binding(2) var colorTex: texture_2d_array<f32>;
@group(1) @binding(3) var shapeTex: texture_2d_array<f32>;
@group(1) @binding(4) var samp: sampler;

fn flow(p: vec3f, t: f32) -> vec3f {
  let q = p * 0.55;
  return vec3f(
    sin(q.y * 1.7 + t * 0.7) + cos(q.z * 1.3 - t * 0.5),
    sin(q.z * 1.5 + t * 0.6) + cos(q.x * 1.9 + t * 0.4),
    sin(q.x * 1.4 - t * 0.8) + cos(q.y * 1.6 + t * 0.3)) * 0.6
    + vec3f(sin(q.y * 4.1 - t), cos(q.x * 3.7 + t), sin(q.x * 3.9 + q.y * 2.0)) * 0.3;
}

fn push(pos: vec3f, f: vec4f, fv: vec4f, r: f32) -> vec3f {
  if (f.w <= 0.0) { return vec3f(0.0); }
  let d = pos.xy - f.xy;
  let fall = exp(-dot(d, d) / (f.z * f.z)) * f.w;
  let n = d / (length(d) + 0.05);
  return vec3f(n * 0.55 + vec2f(-n.y, n.x) * 0.45 + fv.xy * 0.16, (r - 0.35) * 1.2) * fall;
}

/** 從答對的鳥往外擴散的環：0–1，愈靠近環愈大 */
fn shock(p: vec2f) -> f32 {
  if (u.burst.w <= 0.0) { return 0.0; }
  let d = distance(p, u.burst.xy) - u.burst.z * 7.5;
  return exp(-d * d * 3.2) * exp(-u.burst.z * 1.5) * u.burst.w;
}

fn cellAt(x: i32, y: i32) -> f32 {
  let k = u32(clamp(y, 0, 11) * 16 + clamp(x, 0, 15));
  return u.wipe[k / 4u][k % 4u];
}
fn wiped(uv: vec2f) -> f32 {
  let g = uv * vec2f(16.0, 12.0) - 0.5;
  let c = vec2i(floor(g));
  let f = g - floor(g);
  return mix(mix(cellAt(c.x, c.y), cellAt(c.x + 1, c.y), f.x), mix(cellAt(c.x, c.y + 1), cellAt(c.x + 1, c.y + 1), f.x), f.y);
}

@compute @workgroup_size(256)
fn simulate(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= arrayLength(&ps)) { return; }
  var p = ps[i];
  let r = h1(i);
  let r2 = h1(i + 7919u);
  let r3 = h1(i + 104729u);
  let dt = u.step.x;
  let time = u.eye.w;
  let n = u32(u.misc.y);
  let k = u32(u.misc.z);

  var want = i % n;
  for (var j = 4; j >= 0; j--) {
    if (u.feat[j].x >= 0.0 && r < u.feat[j].y) { want = u32(u.feat[j].x); }
  }
  if (want != p.bird && u.misc.x > r3 * 0.75 * (1.0 - u.view.w)) {
    p.bird = want;
    p.vel += (flow(p.pos * 1.3, time) + vec3f(0.0, 0.7, 0.0)) * (2.0 + 3.5 * r2) * (1.0 - u.view.w);
  }

  let b = birds[p.bird];
  let slot = select(i / n, i, p.bird != i % n);
  let packed = pts[p.bird * k + (slot % k)];
  let jitter = (vec2f(h1(i + 15485863u), h1(i + 32452843u)) - 0.5) * 2.0 * u.step.z;
  let texel = vec2f(f32(packed & 0xffffu), f32(packed >> 16u)) + 0.5 + jitter;
  let uv = texel / f32(textureDimensions(shapeTex).x);
  let shape = textureSampleLevel(shapeTex, samp, uv, p.bird, 0.0).rg;
  var rgb = textureSampleLevel(colorTex, samp, uv, p.bird, 0.0).rgb;

  let breathe = 1.0 + 0.006 * sin(time * 1.7 + f32(p.bird) * 2.4) * (1.0 - u.view.w);
  var q = vec3f(uv.x - 0.5, (b.foot - uv.y) * breathe, (shape.r - 0.5) * 0.2 + (r - 0.5) * 0.008);
  let c = cos(b.yaw);
  let s = sin(b.yaw);
  q = vec3f(q.x * c + q.z * s, q.y, q.z * c - q.x * s);
  var goal = b.pos + q * b.scale;

  if (u.misc.w > 0.0 && f32(p.bird) == u.step.y) {
    let mist = u.misc.w * (1.0 - wiped(uv));
    let a = r * 6.283 + time * (0.2 + 0.3 * r2);
    let cloud = vec3f(cos(a) * sqrt(r2) * 1.25, sin(a) * sqrt(r3) * 0.95, -0.4 - r3 * 1.4);
    goal += (cloud + flow(goal + cloud, time) * 0.32) * mist;
    rgb = mix(rgb, mix(vec3f(dot(rgb, vec3f(0.3, 0.59, 0.11))), vec3f(0.62, 0.67, 0.68), 0.55), min(1.0, mist * 1.3));
  }

  // 飛行中的鳥整隻一起移動，粒子才不會落後而散形
  p.pos += b.carry;
  let to = goal - p.pos;
  let dist = length(to);
  let stiff = mix(16.0, 42.0, r2 * r2);
  let damp = 2.0 * sqrt(stiff) * 0.82;
  var acc = to * stiff - p.vel * damp;
  acc += flow(p.pos, time) * min(dist, 3.0) * 7.0 * (1.0 - u.view.w);
  acc += (push(p.pos, u.f0, u.f0v, r3) + push(p.pos, u.f1, u.f1v, r3)) * 190.0;
  let ring = shock(p.pos.xy);
  if (ring > 0.002) {
    let away = p.pos.xy - u.burst.xy;
    let n = away / (length(away) + 0.05);
    acc += vec3f(n * 0.8 + vec2f(-n.y, n.x) * (r3 - 0.3), (r2 - 0.4) * 1.6) * ring * 95.0 * (1.0 - u.view.w);
  }
  p.vel += acc * dt;
  p.pos += p.vel * dt;
  p.pos.y = max(p.pos.y, 0.0);

  let was = unpack4x8unorm(p.col).rgb;
  rgb = mix(was, rgb, 1.0 - exp(-dt * 5.0));
  p.col = pack4x8unorm(vec4f(rgb, select(0.0, 1.0, shape.g > 0.5)));
  ps[i] = p;
}

// ---------- 天空與鹽田 ----------
fn sky(e: f32, x: f32) -> vec3f {
  let zenith = u.zenith.rgb;
  let mid = u.mid.rgb;
  let glow = u.glow.rgb;
  let up = clamp(e, 0.0, 1.0);
  var c = mix(mid, zenith, smoothstep(0.08, 0.5, up));
  let band = exp(-up * 15.0) * (0.72 + 0.28 * exp(-pow((x - 0.18) * 2.2, 2.0)));
  return mix(c, glow, band);
}

fn clipOf(p: vec3f) -> vec4f {
  let d = u.eye.z - p.z;
  let w = d / u.eye.z;
  let sx = u.eye.x * w + (p.x - u.eye.x);
  let sy = u.eye.y * w + (p.y - u.eye.y);
  let size = vec2f(u.win.y - u.win.x, u.win.w - u.win.z);
  let near = 1.0;
  let far = 90.0;
  let z = far * (d - near) / (d * (far - near));
  return vec4f(2.0 * (sx - u.win.x * w) / size.x - w, 2.0 * (sy - u.win.z * w) / size.y - w, z * w, w);
}

@vertex fn bgVert(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 1.0, 1.0);
}

fn ripple(q: vec2f, t: f32) -> vec2f {
  return vec2f(
    sin(q.x * 1.9 + q.y * 0.7 + t * 0.8) + sin(q.x * 4.3 - q.y * 1.9 - t * 1.1) * 0.5,
    sin(q.y * 2.3 - q.x * 0.6 + t * 0.9) + sin(q.y * 5.1 + q.x * 1.3 + t * 1.4) * 0.5);
}

/** 星星固定在天空的格子裡，各自閃爍 */
fn starsAt(dir: vec2f) -> f32 {
  let g = dir * 46.0;
  let c = floor(g);
  let n = fract(sin(vec2f(dot(c, vec2f(127.1, 311.7)), dot(c, vec2f(269.5, 183.3)))) * 43758.5453);
  let d = length(fract(g) - 0.2 - n * 0.6);
  let on = step(0.86, fract(n.x * 17.0 + n.y * 5.0));
  let tw = 0.62 + 0.38 * sin(u.eye.w * (1.0 + n.x * 2.0) + n.y * 40.0) * (1.0 - u.view.w);
  return on * smoothstep(0.09, 0.0, d) * tw;
}

fn moonAt(dir: vec2f) -> vec3f {
  let d = length(dir - vec2f(0.34, 0.27));
  let disc = smoothstep(0.034, 0.0325, d);
  let crater = 0.9 + 0.1 * sin(dir.x * 190.0) * cos(dir.y * 230.0);
  return vec3f(0.93, 0.9, 0.82) * disc * crater + vec3f(0.20, 0.24, 0.32) * exp(-d * 9.0);
}

@fragment fn bgFrag(@builtin(position) frag: vec4f) -> @location(0) vec4f {
  let uv = vec2f(frag.x / u.view.x, 1.0 - frag.y / u.view.y);
  let q = vec3f(mix(u.win.x, u.win.y, uv.x), mix(u.win.z, u.win.w, uv.y), 0.0);
  let eye = vec3f(u.eye.xy, u.eye.z);
  let ray = q - eye;
  let slope = ray.y / u.eye.z;
  let azim = ray.x / u.eye.z;
  var up = sky(slope * 1.35, azim);
  up += (vec3f(0.92, 0.95, 1.0) * starsAt(vec2f(azim, slope)) * smoothstep(0.03, 0.16, slope)) * u.zenith.w;
  up += moonAt(vec2f(azim, slope)) * u.mid.w;
  let t = -eye.y / min(ray.y, -1e-4);
  let hit = eye + ray * t;
  let far = clamp(t / 7.0, 0.0, 1.0);
  let rip = ripple(hit.xz * 0.9, u.eye.w) * 0.012 * (1.0 - far) * (1.0 - far);
  var water = sky(-slope * 1.35 + abs(rip.y) * 2.2, azim + rip.x) * vec3f(0.80, 0.86, 0.90);
  water += moonAt(vec2f(azim + rip.x * 1.6, -slope + rip.y * 2.4)) * u.mid.w * 0.6;
  water += u.glow.rgb * 0.3 * pow(max(rip.x * 42.0, 0.0), 3.0) * 0.45 * exp(slope * 14.0);
  // 鹽田田埂
  let cell = vec2f(9.0, 7.0);
  let g = abs(fract(hit.xz / cell + vec2f(0.5, 0.2)) - 0.5) * cell;
  let aa = fwidth(hit.xz) + 0.01;
  let ridge = max(1.0 - smoothstep(vec2f(0.05), vec2f(0.05) + aa, g).x, 1.0 - smoothstep(vec2f(0.07), vec2f(0.07) + aa, g).y);
  water = mix(water, u.mid.rgb * 0.54, ridge * 0.62 * (1.0 - smoothstep(0.35, 1.0, far)));
  // 答對時，水面跟著盪出一圈圈漣漪
  if (u.burst.w > 0.0) {
    let off = length(hit.xz - vec2f(u.burst.x, 0.0)) - u.burst.z * 5.0;
    let rings = sin(off * 6.0) * exp(-off * off * 0.45) * exp(-u.burst.z * 1.1) * u.burst.w;
    water += (u.glow.rgb * 0.5 + 0.1) * max(rings, 0.0) * (1.0 - far) - 0.05 * max(-rings, 0.0) * (1.0 - far);
  }
  let edge = smoothstep(-fwidth(slope), fwidth(slope), slope);
  var c = mix(water, up, edge);
  if (u.lamp.w > 0.0) {
    let ld = distance(q.xy, u.lamp.xy) / u.lamp.z;
    c = c * mix(1.0, 0.42, u.lamp.w) + vec3f(0.20, 0.135, 0.06) * exp(-ld * ld * 1.1) * u.lamp.w;
  }
  c += (fract(sin(dot(frag.xy, vec2f(12.9898, 78.233))) * 43758.5453) - 0.5) / 200.0;
  return vec4f(c, 1.0);
}

// ---------- 粒子 ----------
@group(1) @binding(0) var<storage, read> rps: array<P>;
struct V { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) col: vec3f };

fn emit(vi: u32, ii: u32, mirror: bool) -> V {
  var o: V;
  let p = rps[ii];
  let c = unpack4x8unorm(p.col);
  let b = birds[p.bird];
  var w = p.pos;
  let speed = length(p.vel);
  var size = b.dot * u.view.z * (1.0 - 0.45 * smoothstep(0.6, 6.0, speed));
  if (c.a < 0.5) { size = 0.0; }
  let dist = clamp(-w.z / 34.0, 0.0, 1.0);
  var lit = c.rgb * u.light.rgb;
  if (u.lamp.w > 0.0) {
    let ld = distance(p.pos.xy, u.lamp.xy) / u.lamp.z;
    let warm = vec3f(1.16, 1.02, 0.82) * exp(-ld * ld * ld);
    lit = mix(lit, c.rgb * (vec3f(0.035, 0.05, 0.085) + warm), u.lamp.w);
  }
  var col = mix(lit, u.haze.rgb * mix(1.0, 0.3, u.lamp.w), clamp(b.dim * smoothstep(-2.0, -14.0, w.z) + dist * 0.12, 0.0, 0.92));
  col = mix(col, u.haze.rgb * 0.3 + vec3f(0.012, 0.02, 0.026), 0.95 * step(1.5, b.dim));
  col += vec3f(1.0, 0.76, 0.42) * shock(p.pos.xy) * 0.75;
  if (mirror) {
    let depth = w.y;
    w.x += sin(depth * 9.0 + w.z * 2.0 + u.eye.w * 1.6) * (0.012 + depth * 0.012);
    w.y = -w.y * 0.97;
    size *= u.step.w;
    col = mix(col * vec3f(0.84, 0.90, 0.93), u.mirrorHaze.rgb * mix(1.0, 0.42, u.lamp.w), clamp(0.34 + depth * 0.16, 0.0, 0.93));
    if (depth > 4.6 || size == 0.0) { size = 0.0; }
  }
  var corner = array<vec2f, 3>(vec2f(-1.732, -1.0), vec2f(1.732, -1.0), vec2f(0.0, 2.0))[vi];
  if (size == 0.0) { o.pos = vec4f(2.0, 2.0, 2.0, 1.0); return o; }
  o.pos = clipOf(w + vec3f(corner * size, 0.0));
  o.uv = corner;
  o.col = col;
  return o;
}

@vertex fn birdVert(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V { return emit(vi, ii, false); }
@vertex fn mirrorVert(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V { return emit(vi, ii, true); }
@fragment fn birdFrag(v: V) -> @location(0) vec4f {
  if (dot(v.uv, v.uv) > 1.0) { discard; }
  return vec4f(v.col, 1.0);
}
