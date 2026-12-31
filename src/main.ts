import '@fontsource/cactus-classical-serif/400.css';
import '@fontsource/chocolate-classical-sans/400.css';
import './style.css';
import { Ai } from './ai';
import { cpuStep } from './bench';
import { loadLibrary, makeSprites, type Library } from './data';
import { $, h } from './dom';
import { CanvasRenderer, GpuRenderer, QUALITY, requestDevice, type Renderer } from './engine';
import { HABITATS } from './habitat';
import type { Hand, HandTracker } from './hands';
import { crowdLayout, flight, focusLayout, habitatLayout, lengthLayout, orderLayout, project, recede, resultLayout, roam, similarLayout, skyLayout, span, type Area, type Camera, type Layout } from './layout';
import { BankStore } from './bank';
import { openEditor } from './editor';
import { HandGuide, type Tip } from './handGuide';
import { Quiz, type View } from './quizUi';
import { rankShape, rankText, withAliases, type Hit } from './search';
import { fillHoles, thumb, toTensor } from './silhouette';
import { SketchPad } from './sketch';
import { DUSK, HOURS, turnTo } from './sky';
import { sound } from './sound';
import { Records, nextRank, rankOf } from './modes';
import { BIRDS, TEX, type Bird, type Force, type Place, type Scene } from './types';

type Mode = 'flock' | 'results' | 'focus' | 'quiz';
type Arrangement = 'similar' | 'length' | 'habitat' | 'seen';

const HEIGHT = 10;
const EXAMPLES = ['嘴巴像湯匙', '叫聲像羊', '會在水面轉圈圈', '紅色的額頭'];
const calmQuery = matchMedia('(prefers-reduced-motion: reduce)');
const stage = $<HTMLCanvasElement>('stage');
const air = $<HTMLCanvasElement>('air');
const airCtx = air.getContext('2d')!;

let lib: Library;
let birds: Bird[];
let renderer: Renderer;
let thumbs: Float32Array[] = [];
const ai = new Ai();

const state = {
  mode: 'flock' as Mode,
  arrangement: 'similar' as Arrangement,
  hits: [] as Hit[],
  query: '',
  focus: -1,
  compare: -1,
};
let layout: Layout = { places: [], labels: [] };
let base: Layout = layout;
const scene: Scene = { places: [], featured: [], mist: 0, wipe: new Float32Array(192), hour: DUSK, lamp: null, burst: { x: 0, y: 0, age: 9, power: 0 } };
let wantHour = DUSK;
let homeHour = DUSK;
const lamp = { x: 0, y: 3, power: 0 };
let quiz: Quiz;
let held: { id: number; x: number; y: number } | null = null;
const cam: Camera = { win: { l: -8, r: 8, b: -2.3, t: 7.7 }, ex: 0, ey: 0.95, d: HEIGHT / 2 / Math.tan((18 * Math.PI) / 180) };
const zoom = { v: 1, x: 0, y: 3 };
let drop = 0;
let hover = -1;
let yaw = 0;
let yawHeld = false;

const shortName = (b: Bird) => b.name.split(',')[0];
const vw = () => innerWidth;
const vh = () => innerHeight;
const narrow = () => vw() <= 760 || vw() <= vh();
const perPx = () => HEIGHT / vh();
const sketchOpen = () => !$('sketch').hidden;

// ---------- 視窗與排列 ----------

/** 棲地線稿裡，地面線在高度的幾成 */
const GROUND = 0.9;
/** 窄畫面的文字面板在下半部，把水面往上移讓鳥站在面板上緣 */
function wantedDrop(): number {
  if (state.mode === 'quiz' && quiz.view.k === 'home') {
    // 水面對齊最下排棲地的地面線，送到家的鳥才站得住
    const r = [...document.querySelectorAll('#quiz .homeland svg')].at(-1)?.getBoundingClientRect();
    if (r) return (vh() - (r.top + r.height * GROUND)) * perPx() - 2.3;
  }
  if (!narrow()) return 0;
  if (state.mode === 'focus') return HEIGHT * 0.48 - 1.6;
  if (state.mode === 'quiz') return 1.6;
  if (sketchOpen()) return ($('sketch').offsetHeight + 140) * perPx() - 2.0;
  return 0;
}

function updateWindow() {
  const w = (HEIGHT * vw()) / vh();
  const l = -w / 2;
  const b = -2.3 - drop;
  const z = zoom.v;
  cam.win = {
    l: zoom.x + (l - zoom.x) / z,
    r: zoom.x + (l + w - zoom.x) / z,
    b: zoom.y + (b - zoom.y) / z,
    t: zoom.y + (b + HEIGHT - zoom.y) / z,
  };
}

function areaFor(mode: Mode): Area {
  const k = perPx();
  const w = (HEIGHT * vw()) / vh();
  const edge = Math.max(14, Math.min(36, vw() * 0.024)) * k;
  const top = HEIGHT - 2.3 - wantedDrop();
  const header = (narrow() ? (mode === 'focus' || mode === 'quiz' ? 66 : 112) : 82) * k;
  const a = { x0: -w / 2 + edge, x1: w / 2 - edge, y0: 0.12, y1: top - header };
  if (mode === 'focus' && !narrow()) a.x0 = -w / 2 + w * (state.compare >= 0 ? 0.42 : 0.44);
  if (mode === 'quiz') a.y1 = top - ((document.querySelector('#quiz .ask')?.getBoundingClientRect().bottom ?? 90) + 26) * k;
  if (mode === 'results' && sketchOpen() && !narrow()) a.x0 += Math.min(440, vw() * 0.4) * k + edge;
  if (mode === 'results') a.y0 = 0.55;
  return a;
}

/** 決定哪些鳥分到較多粒子 */
function featuredNow(): Scene['featured'] {
  if (state.mode === 'quiz') return quizFeatured(quiz.view);
  if (state.mode === 'focus') {
    const ids = [state.focus, state.compare].filter((i) => i >= 0);
    return ids.map((id) => ({ id, share: 0.84 / ids.length }));
  }
  if (zoom.v > 1.4) {
    // 放大時把粒子集中到畫面中央附近的鳥，近看才不會稀疏
    const { l, r, t, b } = cam.win;
    const near = layout.places
      .map((p, id) => ({ id, d: Math.hypot(p.x - (l + r) / 2, p.y + p.scale / 3 - (t + b) / 2) }))
      .filter((x) => x.d < (r - l) * 0.62)
      .sort((x, y) => x.d - y.d)
      .slice(0, 5)
      .sort((x, y) => x.id - y.id);
    return near.map(({ id }) => ({ id, share: 0.8 / near.length }));
  }
  const shares = [0.4, 0.15, 0.11, 0.09, 0.08];
  return state.mode === 'results' ? state.hits.slice(0, 5).map((x, i) => ({ id: x.bird, share: shares[i] })) : [];
}

function relayout() {
  const flock = areaFor('flock');
  // 名字 12px、行高 17px；手機放不下 125 個名字，改成點鳥看介紹
  const text = vw() < 560 ? undefined : { char: 12 * perPx(), line: 18 * perPx() };
  base =
    state.arrangement === 'length' ? lengthLayout(birds, flock, text)
    : state.arrangement === 'habitat' ? habitatLayout(birds, flock, HABITATS, text)
    : state.arrangement === 'seen' ? skyNow(flock)
    : similarLayout(birds, flock, text);
  if (state.mode === 'results') layout = resultLayout(birds, state.hits.map((x) => x.bird), areaFor('results'), base.places);
  else if (state.mode === 'focus') layout = focusLayout(birds, [state.focus, state.compare].filter((i) => i >= 0), areaFor('focus'), base.places);
  else if (state.mode === 'quiz') layout = quizLayout(quiz.view);
  else layout = base;
  scene.featured = featuredNow();
  hover = -1;
  placeLabels();
  settle();
}

// ---------- 我的圖鑑 ----------

const met = (id: number) => records.seen.has(birds[id].no);
const inSky = () => state.mode === 'flock' && state.arrangement === 'seen';
/** 圖鑑裡飛的鳥：home 是飛行的基準，lure 是鳥群被吸引或驚飛的程度 */
const roost = { sky: { x0: 0, x1: 0, y0: 0, y1: 0 }, home: [] as Place[], x: 0, y: 0, at: -1e9, scared: -1e9, lure: 0 };

function skyNow(a: Area): Layout {
  const l = skyLayout(birds, (b) => met(b.id), a, 34 * perPx());
  const n = records.seen.size;
  const next = nextRank(n);
  l.labels[0].text = n ? `${rankOf(n)}　${n} 種在飛${next ? `，再 ${next[0] - n} 種升為${next[1]}` : ''}` : '你的天空還是空的';
  if (l.labels[1]) l.labels[1].text = `還沒認識 ${BIRDS - n} 種，點剪影猜牠是誰`;
  Object.assign(roost, { sky: l.sky, home: l.places });
  return { places: [...l.places], labels: l.labels };
}

/** 滑鼠或手到了天空的這一點 */
function lureTo(x: number, y: number) {
  if (inSky()) Object.assign(roost, { x, y, at: performance.now() });
}

function flySky(now: number, dt: number) {
  const { sky, home } = roost;
  const near = roost.y > sky.y0 - 0.2 && now - roost.at < 2600;
  const want = now - roost.scared < 700 ? -1 : near ? 1 : 0;
  roost.lure += (want - roost.lure) * (1 - Math.exp(-dt * (want < 0 ? 9 : 1.6)));
  for (let i = 0; i < BIRDS; i++) {
    // 指著的那隻停下來，才點得到
    if (!met(i) || i === hover) continue;
    const p = (layout.places[i] = roam(birds[i], now / 1000, sky, home[i], roost, roost.lure));
    const r = boxOf(i, p);
    buttons[i].style.transform = `translate(${r.x}px,${r.y}px)`;
    buttons[i].style.width = `${r.w}px`;
    buttons[i].style.height = `${r.h}px`;
  }
}

function quizLayout(v: View): Layout {
  const a = areaFor('quiz');
  if (v.k === 'catch' || v.k === 'night') return crowdLayout(birds, v.crowd, { ...a, y0: a.y0 + (v.k === 'catch' ? 0.7 : 0.1) }, base.places);
  if (v.k === 'size') return sizeLayout(v);
  if (v.k === 'order') return orderLayout(birds, v.ids, v.real, orderArea(), base.places);
  if (v.k === 'home') return homeLayout(v);
  if (v.k === 'draw') return resultLayout(birds, v.ids, drawArea(), base.places);
  if (v.k === 'idle') return { places: base.places, labels: [] };
  const guess = v.k === 'focus' ? v.guess : undefined;
  return focusLayout(birds, guess === undefined ? [v.bird] : [v.bird, guess], { ...a, y0: a.y0 + (guess === undefined ? 0 : 0.5) }, base.places);
}

/** 還沒送走的鳥排在上方，到家的站進棲地的線稿裡 */
function homeLayout(v: Extract<View, { k: 'home' }>): Layout {
  const a = areaFor('quiz');
  // 用移動後的水面高度換算，不受鏡頭過場影響
  const toWorld = (x: number, y: number) => ({ x: (x - vw() / 2) * perPx(), y: HEIGHT - 2.3 - wantedDrop() - y * perPx() });
  const top = document.querySelector('#quiz .homes')?.getBoundingClientRect().top;
  const left = v.ids.filter((i) => !v.put.has(i));
  const l = orderLayout(birds, left.length ? left : v.ids, false, { ...a, y0: top === undefined ? a.y0 + 1 : Math.min(a.y1 - 1, toWorld(0, top - 52).y) }, base.places);
  for (const el of document.querySelectorAll<HTMLElement>('#quiz .homeland')) {
    const here = v.ids.filter((i) => v.put.get(i) === el.dataset.home);
    const r = el.querySelector('svg')!.getBoundingClientRect();
    here.forEach((id, i) => {
      const b = birds[id];
      const size = Math.min((r.width / here.length) * 0.8, r.height * 0.86) * perPx();
      l.places[id] = { ...toWorld(r.left + ((i + 0.5) / here.length) * r.width, r.top + r.height * GROUND), z: 0.4, scale: (size * TEX) / Math.max(b.w, b.h), yaw: 0, dim: 0 };
    });
  }
  return l;
}

const orderArea = (): Area => {
  const a = areaFor('quiz');
  return { ...a, y0: a.y0 + 0.75 };
};
/** 畫板佔左邊（窄畫面佔下方），AI 猜的鳥站在剩下的地方 */
const drawArea = (): Area => {
  const a = areaFor('quiz');
  const r = document.querySelector('#quiz .pad')?.getBoundingClientRect();
  if (!r) return a;
  if (!narrow()) return { ...a, x0: cam.win.l + (r.right + 30) * perPx() };
  return { ...a, y0: Math.min(a.y1 - 1.5, cam.win.t - (r.top - 34) * perPx()) };
};

function quizFeatured(v: View): Scene['featured'] {
  if (v.k === 'size') return [{ id: v.bird, share: 0.8 }];
  if (v.k === 'order') return [...v.ids].sort((x, y) => x - y).map((id) => ({ id, share: 0.85 / v.ids.length }));
  if (v.k === 'home') return [...v.ids].sort((x, y) => x - y).map((id) => ({ id, share: 0.8 / v.ids.length }));
  if (v.k === 'draw') return [...v.ids].sort((x, y) => x - y).map((id) => ({ id, share: 0.26 }));
  if (v.k === 'focus' && v.guess !== undefined) return [v.bird, v.guess].sort((x, y) => x - y).map((id) => ({ id, share: 0.43 }));
  return v.k === 'fog' || v.k === 'focus' ? [{ id: v.bird, share: 0.88 }] : [];
}

/** 皮尺題的比例尺：畫面寬度固定代表同樣的公分數，量之前就看得出大小 */
function tapeScale(v: SizeView): { a: Area; unit: number } {
  const full = areaFor('quiz');
  const a = { ...full, y0: full.y0 + (narrow() ? 1 : 0.85) };
  return { a, unit: Math.min((a.x1 - a.x0) / (v.max * 1.35), (a.y1 - a.y0) / (v.max * 0.72)) };
}
type SizeView = Extract<View, { k: 'size' }>;
/** 畫面 x（px）→ 皮尺上的公分 */
function tapeAt(px: number): number {
  const v = sizing()!;
  const { a, unit } = tapeScale(v);
  const w = cam.win;
  return Math.max(0, Math.min((a.x1 - a.x0) / unit, (w.l + (px / vw()) * (w.r - w.l) - a.x0) / unit));
}

function sizeLayout(v: SizeView): Layout {
  const places = base.places.map((p, i) => recede(p, i, 0.9));
  const { a, unit } = tapeScale(v);
  const b = birds[v.bird];
  places[v.bird] = { x: a.x0 + ((v.p + v.q) / 2) * unit, y: a.y0, z: 0, scale: (Math.max(2, Math.abs(v.q - v.p)) * unit * TEX) / span(b), yaw: 0, dim: 0 };
  return { places, labels: [] };
}

/** 皮尺與旁邊的日常物品，都照同一個比例 */
function drawTape() {
  const el = $('tape');
  const v = sizing();
  el.hidden = !v;
  if (!v) return;
  const { a, unit } = tapeScale(v);
  const [zero, y] = project(cam, a.x0, a.y0, 0, vw(), vh());
  const px = project(cam, a.x0 + unit, a.y0, 0, vw(), vh())[0] - zero;
  const [l, r] = [Math.min(v.p, v.q), Math.max(v.p, v.q)];
  el.style.cssText = `left:${zero + l * px}px;top:${y + 8}px;width:${(r - l) * px}px;--cm:${px}px`;
  const cm = Math.round(r - l);
  el.classList.toggle('flip', v.q < v.p);
  el.classList.toggle('told', v.guess !== undefined);
  el.classList.toggle('idle', cm <= 4 && v.guess === undefined);
  const end = $('tapeEnd');
  end.setAttribute('aria-valuenow', String(cm));
  end.setAttribute('aria-valuemax', String(v.max));
  end.setAttribute('aria-valuetext', `${cm} 公分`);
  el.querySelector('output')!.textContent = `${cm} 公分`;
  const mark = $('tapeGuess');
  mark.hidden = v.guess === undefined;
  if (v.guess !== undefined) mark.style.left = `${(v.guess - l) * px}px`;
  const props = $('props');
  if (props.dataset.max !== String(v.max) || props.dataset.px !== px.toFixed(2)) {
    Object.assign(props.dataset, { max: String(v.max), px: px.toFixed(2) });
    const things: [string, number, number, string][] = v.max <= 60 ? [['原子筆 14 公分', 1.6, 14, 'M.2 .9V.16L.5 0l.3.16V.9l-.3.1z'], ['A4 紙 30 公分', 21, 29.7, 'M0 0h1v1H0z']]
      : [['A4 紙 30 公分', 21, 29.7, 'M0 0h1v1H0z'], ['長傘 90 公分', 9, 90, 'M.5 0v.06M.5.06L.12.6Q.5.68.88.6zM.5.63V.94q0 .06.22.06t.22-.05']];
    let at = Math.max(v.max * 0.03, 44 / px);
    props.replaceChildren(...things.map(([name, w, tall, d]) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 1 1');
      svg.setAttribute('preserveAspectRatio', 'none');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d);
      svg.append(path);
      const box = h('div', { style: `left:${at * px}px;width:${w * px}px;height:${tall * px}px` }, h('span', { textContent: name }));
      box.prepend(svg);
      at += Math.max(w, 78 / px) + v.max * 0.03;
      return box;
    }));
  }
  props.style.cssText = `left:${zero}px;top:${y}px`;
}

let settleTimer = 0;
function settle() {
  const el = $('labels');
  el.classList.add('moving');
  clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => el.classList.remove('moving'), calmQuery.matches ? 0 : 750);
}

// ---------- 鳥的按鈕 ----------

let buttons: HTMLButtonElement[] = [];
let dragged = false;
let dragFrom: [number, number] = [0, 0];

function overBlank(): boolean {
  const r = quiz.blankRect;
  return !!held && !!r && held.x > r.left - 60 && held.x < r.right + 60 && held.y > r.top - 40 && held.y < r.bottom + 70;
}
/** 手上的鳥正在哪個棲地上方 */
function overHome(): HTMLElement | null {
  if (!held || quiz.view.k !== 'home') return null;
  const { x, y } = held;
  return [...document.querySelectorAll<HTMLElement>('#quiz .homeland')].find((el) => {
    const r = el.getBoundingClientRect();
    return x > r.left - 5 && x < r.right + 5 && y > r.top - 24 && y < r.bottom + 30;
  }) ?? null;
}
function markBlank() {
  const home = overHome();
  document.querySelectorAll('#quiz .homeland').forEach((el) => el.classList.toggle('near', el === home));
  document.querySelector('#quiz .blank')?.classList.toggle('near', overBlank());
}
/** 手上的鳥移動了：抓鳥題看空格，排序題讓其他鳥讓位 */
function carried() {
  if (!held) return;
  if (quiz.view.k === 'order') {
    const a = orderArea();
    const x = cam.win.l + (held.x / vw()) * (cam.win.r - cam.win.l);
    quiz.moveTo(held.id, Math.floor(((x - a.x0) / (a.x1 - a.x0)) * quiz.view.ids.length));
  } else markBlank();
}
/** 放開手上的鳥：在空格上就作答，否則讓牠飛回去 */
function dropBird() {
  const id = held?.id;
  const hit = catching() && overBlank();
  const home = overHome()?.dataset.home;
  held = null;
  markBlank();
  if (hit && id !== undefined) quiz.caught(id);
  if (home && id !== undefined) quiz.settleIn(id, home);
}

function buildLabels() {
  buttons = birds.map((b) => {
    const el = h('button', { type: 'button', data: { bird: String(b.id) } }, h('span', { textContent: shortName(b) }));
    el.addEventListener('click', () => {
      if (dragged) return;
      if (state.mode === 'quiz') quiz.caught(b.id);
      else if (inSky() && !met(b.id)) startQuiz(b.id);
      else openBird(b.id);
    });
    el.addEventListener('pointerdown', (e) => {
      dragged = false;
      if (state.mode !== 'quiz' || (quiz.view.k !== 'catch' && quiz.view.k !== 'order' && quiz.view.k !== 'home') || quiz.kind === null) return;
      el.setPointerCapture(e.pointerId);
      held = { id: b.id, x: e.clientX, y: e.clientY };
      dragFrom = [e.clientX, e.clientY];
    });
    el.addEventListener('pointermove', (e) => {
      if (held?.id !== b.id) return;
      held.x = e.clientX;
      held.y = e.clientY;
      if (Math.hypot(e.clientX - dragFrom[0], e.clientY - dragFrom[1]) > 8) dragged = true;
      carried();
    });
    for (const t of ['pointerup', 'pointercancel'] as const) el.addEventListener(t, () => {
      if (held?.id === b.id && dragged) dropBird();
      else held = null;
    });
    el.addEventListener('pointerenter', () => setHover(b.id));
    el.addEventListener('pointerleave', () => hover === b.id && setHover(-1));
    el.addEventListener('focus', () => {
      setHover(b.id);
      // 用鍵盤找鳥時，燈跟著焦點走
      if (el.matches(':focus-visible')) Object.assign(lamp, { x: layout.places[b.id].x, y: layout.places[b.id].y + 0.4 });
    });
    el.addEventListener('keydown', (e) => {
      const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!by || state.mode !== 'quiz' || quiz.view.k !== 'order') return;
      e.preventDefault();
      quiz.shift(b.id, by);
      el.focus();
    });
    el.addEventListener('blur', () => hover === b.id && setHover(-1));
    return el;
  });
  $('labels').append(...buttons);
}

const catching = () => state.mode === 'quiz' && quiz.view.k === 'catch';
/** 這一題要從畫面上的鳥作答 */
const picking = (): number[] | null => {
  const v = quiz.view;
  if (state.mode !== 'quiz') return null;
  return v.k === 'catch' || v.k === 'night' ? v.crowd : v.k === 'order' ? v.ids : v.k === 'home' ? v.ids.filter((i) => !v.put.has(i)) : null;
};

function setHover(id: number) {
  hover = state.mode === 'flock' || state.mode === 'results' || catching() || (state.mode === 'quiz' && quiz.view.k === 'night') ? id : -1;
}

/** 鳥在螢幕上的外框（px） */
function boxOf(id: number, p: Place): { x: number; y: number; w: number; h: number } {
  const b = birds[id];
  const bw = (b.w / TEX) * p.scale;
  const bh = (b.h / TEX) * p.scale;
  const [x0, y0] = project(cam, p.x - bw / 2, p.y + bh, p.z, vw(), vh());
  const [x1, y1] = project(cam, p.x + bw / 2, p.y, p.z, vw(), vh());
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function placeLabels() {
  const top = state.mode === 'results' ? state.hits.slice(0, 5).map((x) => x.bird) : [];
  const crowd = picking();
  const v = quiz.view;
  const flock = state.mode === 'flock';
  buttons.forEach((el, id) => {
    const rank = top.indexOf(id);
    const on = flock || rank >= 0 || !!crowd?.includes(id);
    el.hidden = !on;
    if (!on) return;
    const r = boxOf(id, layout.places[id]);
    const w = Math.max(24, r.w);
    const hh = Math.max(24, r.h);
    el.style.cssText = `transform:translate(${r.x - (w - r.w) / 2}px,${r.y - (hh - r.h)}px);width:${w}px;height:${hh}px`;
    const unknown = flock && state.arrangement === 'seen' && !met(id);
    const name = unknown ? '這是誰？' : shortName(birds[id]);
    const ordering = !!crowd && (v.k === 'order' || v.k === 'home');
    el.setAttribute('aria-pressed', String(v.k === 'home' && v.sel === id));
    // 夜裡找鳥時不能洩漏名字，讀屏改用外觀描述
    const secret = !!crowd && v.k === 'night';
    el.className = ordering ? 'hit' : secret ? 'secret' : crowd || state.arrangement === 'seen' ? 'quiet' : rank >= 0 ? `hit${rank === 0 ? ' first' : ''}` : vw() < 560 ? 'quiet' : '';
    const span = el.firstElementChild as HTMLElement;
    const hit = rank >= 0 ? state.hits[rank] : null;
    const why = hit && hit.sentence >= 0 && (rank === 0 || !narrow()) && rank < 3 ? birds[id].sentences[hit.sentence] : '';
    span.replaceChildren(name, ...(ordering && v.k === 'order' && v.real ? [h('small', { textContent: `${birds[id].cm} 公分` })] : []), ...(why ? [h('small', { textContent: why })] : []));
    if (crowd) {
      el.setAttribute('aria-label', secret ? birds[id].clue : v.k === 'order' ? `${name}，第 ${v.ids.indexOf(id) + 1} 個，左右鍵移動` : v.k === 'home' ? `${name}，按一下選起來` : name);
      return;
    }
    el.setAttribute('aria-label', unknown ? '還沒認識的鳥，按下去猜牠是誰' : `${name}，體長約 ${birds[id].cm} 公分${why ? `，${why}` : ''}`);
  });
  // 結果依名次排進 Tab 順序
  if (top.length) $('labels').append(...top.map((id) => buttons[id]));
  else if (crowd && v.k === 'order') $('labels').append(...v.ids.map((id) => buttons[id]));
  else if (flock) $('labels').append(...buttons);

  $('groups').replaceChildren(
    ...(flock ? layout.labels : []).map((g) => {
      const [x, y] = project(cam, g.x, g.y, 0, vw(), vh());
      return h('span', { textContent: g.text, style: `left:${x}px;top:${y}px` });
    }),
  );

  const ruler = $('ruler');
  const sameScale = (state.mode === 'flock' && state.arrangement === 'length') || (state.mode === 'focus' && state.compare >= 0);
  drawTape();
  ruler.hidden = !sameScale;
  if (sameScale) {
    const id = state.mode === 'focus' ? state.focus : 0;
    const b = birds[id];
    const units = (layout.places[id].scale * span(b)) / TEX / b.cm;
    const [x0] = project(cam, 0, 0, 0, vw(), vh());
    const [x1] = project(cam, units * 10, 0, 0, vw(), vh());
    const a = areaFor(state.mode);
    const [x, y] = project(cam, state.mode === 'focus' ? a.x0 : (a.x0 + a.x1) / 2 - units * 5, 0, 0, vw(), vh());
    ruler.firstElementChild!.textContent = '10 公分';
    ruler.style.cssText = `left:${x}px;top:${y + (state.mode === 'flock' ? 30 : 14)}px;width:${x1 - x0}px`;
  }
}

// ---------- 模式切換 ----------

function setMode(mode: Mode) {
  state.mode = mode;
  document.body.dataset.mode = mode;
  $('detail').hidden = mode !== 'focus';
  $('quiz').hidden = mode !== 'quiz';
  $('quizOpen').textContent = mode === 'quiz' ? '離開遊戲' : '來玩';
  if (mode !== 'quiz') {
    quiz.stop();
    quiz.view = { k: 'idle' };
    wantHour = homeHour;
  }
  if (mode !== 'focus') state.compare = -1;
  held = null;
  zoom.v = 1;
  yaw = 0;
  updateWindow();
}

function note(text: string) {
  $('note').textContent = text;
}

function toFlock() {
  setMode('flock');
  state.hits = [];
  state.query = '';
  $<HTMLInputElement>('q').value = '';
  $('clear').hidden = true;
  pad.clear();
  note('');
  relayout();
}

/** 返回上一層：比較 → 單隻 → 搜尋結果 → 鳥群 */
function back() {
  if (state.mode === 'focus' && state.compare >= 0) {
    state.compare = -1;
    renderDetail();
    relayout();
  } else if (state.mode === 'focus' && location.hash) history.back();
  else if (state.mode === 'quiz') endQuiz();
  else if (sketchOpen()) toggleSketch(false);
  else toFlock();
}

function openBird(id: number, push = true) {
  if (push) history.pushState(null, '', `#${birds[id].no}`);
  const from = document.activeElement as HTMLElement | null;
  if (sketchOpen()) $('sketch').hidden = true;
  $('draw').setAttribute('aria-pressed', 'false');
  state.focus = id;
  state.compare = -1;
  setMode('focus');
  renderDetail();
  relayout();
  if (from?.closest('#labels, #detail')) $('detail').querySelector<HTMLElement>('.solid')?.focus({ preventScroll: true });
}

function route() {
  const b = birds.find((x) => `#${x.no}` === location.hash);
  if (b) return openBird(b.id, false);
  if (state.hits.length) {
    setMode('results');
    relayout();
  } else toFlock();
}

function describe(b: Bird): HTMLElement {
  const hit = state.hits.find((x) => x.bird === b.id);
  const strong = hit && state.hits.indexOf(hit) < 5 ? hit.sentence : -1;
  // 第一句是體長，介紹另外以大字呈現
  const parts = b.sentences.map((s, i) => ({ s, i })).filter(({ s }) => !/^體長約 [\d.]+ 公分$/.test(s));
  return h('p', { className: 'desc' }, ...parts.flatMap(({ s, i }) => [i === strong ? h('mark', { textContent: `${s}。` }) : `${s}。`]));
}

function renderDetail() {
  const b = birds[state.focus];
  const el = $('detail');
  const other = state.compare >= 0 ? birds[state.compare] : null;
  el.classList.toggle('pair', !!other);
  const source = b.credit ? h('p', { className: 'source' }, `${b.habitat}。攝影：${b.credit.by}，`, h('a', { href: b.credit.url, target: '_blank', rel: 'noopener noreferrer', textContent: b.credit.license }))
    : h('p', { className: 'source', textContent: `${b.habitat}${b.habitatAdded ? '（名錄未寫，依一般習性補充）' : ''}。` });
  const near = h('div', { className: 'near' }, ...b.near.slice(0, 5).map((id) => {
    const on = id === state.compare;
    return h('button', {
      type: 'button', className: 'chip', textContent: shortName(birds[id]), aria: { pressed: String(on) },
      onclick: () => {
        state.compare = on ? -1 : id;
        renderDetail();
        relayout();
        $('detail').querySelectorAll<HTMLElement>('.chip')[b.near.indexOf(id)]?.focus({ preventScroll: true });
      },
    });
  }));
  const done = h('button', { type: 'button', className: 'solid', textContent: state.hits.length ? '回搜尋結果' : '回鳥群', onclick: () => { state.compare = -1; back(); } });
  const photo = (x: Bird) => h('button', {
    type: 'button', className: 'photo', aria: { label: `放大${shortName(x)}的原始照片` }, onclick: () => showPhoto(x),
  }, h('img', { src: `${import.meta.env.BASE_URL}photos/${x.no}.jpg`, alt: '', loading: 'lazy' }));

  if (other) {
    el.replaceChildren(
      ...[b, other].map((x) => h('div', { className: 'body' }, h('h2', { textContent: shortName(x) }), h('p', { className: 'cm', textContent: `約 ${x.cm} 公分` }), describe(x))),
      h('div', { className: 'body' }, h('h3', { textContent: `換一隻和${shortName(b)}比` }), near, h('div', { className: 'foot' }, photo(b), photo(other), done)),
    );
    return;
  }
  const alias = b.name.split(',')[1];
  el.replaceChildren(
    h('h2', { textContent: shortName(b) }),
    h('div', { className: 'body' },
      h('p', { className: 'cm' }, `體長約 ${b.cm} 公分`, alias ? h('span', { className: 'alias', textContent: `　又名${alias}` }) : null),
      describe(b),
      source,
      h('h3', { textContent: '和長得像的鳥同比例比較' }), near,
      h('div', { className: 'foot' }, photo(b), done)),
  );
}

function showPhoto(b: Bird) {
  const d = $<HTMLDialogElement>('about');
  d.replaceChildren(
    h('h2', { id: 'aboutTitle', textContent: `${shortName(b)}的原始照片` }),
    h('img', { src: `${import.meta.env.BASE_URL}photos/${b.no}.jpg`, alt: `${shortName(b)}。${b.desc}` }),
    h('div', { className: 'row' }, h('button', { type: 'button', textContent: '關閉', onclick: () => d.close() })),
  );
  d.showModal();
}

// ---------- 搜尋 ----------

let searchId = 0;
async function search(raw: string) {
  const q = raw.trim();
  const id = ++searchId;
  $('clear').hidden = !raw;
  if (!q) {
    if (state.mode === 'results') toFlock();
    return;
  }
  state.query = q;
  const text = withAliases(q);
  const show = (vec: Float32Array | null) => {
    if (id !== searchId) return;
    state.hits = rankText(text, vec, lib.text, birds.length);
    if (state.mode !== 'results') setMode('results');
    relayout();
    const best = state.hits[0];
    note(vec && best.score < 0.62 ? '名錄裡沒有很接近的描述，以下是最像的幾種' : `最像的是${shortName(birds[best.bird])}`);
  };
  if (!ai.ready.text) {
    show(null);
    note('語意模型還在載入，先用字面比對');
  }
  try {
    show(await ai.text(text));
  } catch (e) {
    if (id !== searchId) return;
    console.error(e);
    show(null);
    note('語意模型無法載入，目前只用字面比對');
  }
}

let typing = 0;
function wireSearch() {
  const q = $<HTMLInputElement>('q');
  let composing = false;
  const later = () => {
    clearTimeout(typing);
    typing = window.setTimeout(() => search(q.value), 320);
  };
  q.addEventListener('compositionstart', () => (composing = true));
  q.addEventListener('compositionend', () => {
    composing = false;
    later();
  });
  q.addEventListener('input', () => !composing && later());
  $('ask').addEventListener('submit', (e) => {
    e.preventDefault();
    if (composing) return;
    clearTimeout(typing);
    void search(q.value);
  });
  $('clear').addEventListener('click', () => {
    searchId++;
    toFlock();
    q.focus();
  });
  $('tries').append(...EXAMPLES.map((t) => h('button', { type: 'button', textContent: t, onclick: () => {
    q.value = t;
    void search(t);
  } })));
}

// ---------- 畫剪影 ----------

const pad = new SketchPad($<HTMLCanvasElement>('pad'), (empty) => {
  $('padHint').hidden = !empty;
  if (!empty) queueSketch();
});
let sketchBusy = false;
let sketchAgain = false;
async function queueSketch() {
  if (sketchBusy) {
    sketchAgain = true;
    return;
  }
  sketchBusy = true;
  await new Promise((r) => setTimeout(r, 130));
  sketchAgain = false;
  try {
    const mask = fillHoles(pad.mask());
    const px = toTensor(mask);
    const small = thumb(mask);
    if (px && small && sketchOpen()) {
      let vec: Float32Array | null = null;
      try {
        vec = await ai.shape(px);
      } catch (e) {
        console.error(e);
      }
      if (sketchOpen() && !pad.empty) {
        const before = state.hits.slice(0, 5).map((x) => x.bird).join();
        state.hits = rankShape(vec, lib.shape.vectors, lib.shape.dim, small, thumbs);
        const fresh = state.mode !== 'results';
        if (fresh) setMode('results');
        if (fresh || before !== state.hits.slice(0, 5).map((x) => x.bird).join()) relayout();
        note(vec ? `輪廓最像${shortName(birds[state.hits[0].bird])}` : '外形模型無法載入，目前只比對輪廓重疊度');
      }
    }
  } finally {
    sketchBusy = false;
    if (sketchAgain && !pad.empty) void queueSketch();
  }
}

function toggleSketch(on: boolean) {
  if (on && state.mode !== 'flock') toFlock();
  $('sketch').hidden = !on;
  $('draw').setAttribute('aria-pressed', String(on));
  if (on) {
    note('');
    ai.warm('shape').catch((e) => console.error(e));
    relayout();
  } else toFlock();
}

// ---------- 測驗 ----------

const bank = new BankStore();
/** 隱私模式可能連讀取 localStorage 都會丟錯，那就只記在這個分頁 */
const records = new Records((() => {
  try {
    return localStorage;
  } catch {
    return { getItem: () => null, setItem: () => {} };
  }
})());
function editBank() {
  openEditor($<HTMLDialogElement>('about'), bank, birds);
}

function makeQuiz() {
  quiz = new Quiz({
    birds, bank, records, root: $('quiz'),
    show: () => {
      zoom.v = 1;
      yaw = 0;
      held = null;
      updateWindow();
      relayout();
    },
    adjust: (v) => {
      layout = quizLayout(v);
      placeLabels();
    },
    hour: (x) => (wantHour = x),
    burst: (id) => {
      const p = layout.places[id];
      scene.burst = { x: p.x, y: p.y + ((birds[id].h / TEX) * p.scale) / 2, age: 0, power: calmQuery.matches ? 0 : 1 };
    },
    rankSketch: async (mask) => {
      const full = fillHoles(mask);
      const px = toTensor(full);
      const small = thumb(full);
      if (!px || !small) return null;
      const vec = await ai.shape(px).catch((e) => {
        console.error(e);
        return null;
      });
      return rankShape(vec, lib.shape.vectors, lib.shape.dim, small, thumbs).map((x) => x.bird);
    },
    rankText: async (text) => rankText(withAliases(text), await ai.text(withAliases(text)), lib.text, birds.length).map((x) => x.bird),
    edit: editBank,
    leave: (id) => endQuiz(id),
    hands: () => void toggleHands(),
    handsOn: () => !!tracker,
    openBird: (id) => openBird(id),
  });
}

function startQuiz(target = -1) {
  if (sketchOpen()) toggleSketch(false);
  history.replaceState(null, '', location.pathname);
  state.hits = [];
  setMode('quiz');
  if (target >= 0) quiz.challenge(target);
  else quiz.intro();
  ai.warm('shape').catch((e) => console.error(e));
}

function endQuiz(id = -1) {
  toFlock();
  if (id < 0) return $('quizOpen').focus({ preventScroll: true });
  // 剛認識的鳥從天空中央綻開，加入鳥群
  const { sky } = roost;
  scene.burst = { x: (sky.x0 + sky.x1) / 2, y: (sky.y0 + sky.y1) / 2, age: 0, power: calmQuery.matches ? 0 : 1 };
  Object.assign(roost, { x: scene.burst.x, y: scene.burst.y, at: performance.now() });
  sound.finish();
  note(`${shortName(birds[id])}加入你的鳥群了`);
  buttons[id].focus({ preventScroll: true });
  setHover(-1);
}

/** 把畫面座標換成鳥圖層座標，擦掉那裡的霧 */
function rubFog(cx: number, cy: number, amount: number) {
  if (quiz.view.k !== 'fog') return;
  const p = layout.places[quiz.view.bird];
  const b = birds[quiz.view.bird];
  const w = cam.win;
  const x = w.l + (cx / vw()) * (w.r - w.l);
  const y = w.t - (cy / vh()) * (w.t - w.b);
  const foot = 0.5 + b.h / TEX / 2;
  quiz.rub((x - p.x) / p.scale + 0.5, foot - (y - p.y) / p.scale, amount);
}

// ---------- 說明與效能實測 ----------

let fps = 0;
let chosen = 0;
function setQuality(n: number) {
  if (!(renderer instanceof GpuRenderer)) return;
  chosen = n;
  renderer.allocate(n);
  frames = frameTime = 0;
}
function openAbout() {
  const d = $<HTMLDialogElement>('about');
  const out = h('output', {});
  const run = h('button', { type: 'button', textContent: '實測這台電腦' });
  run.onclick = async () => {
    if (!(renderer instanceof GpuRenderer)) {
      out.textContent = '這個瀏覽器沒有 WebGPU，正在使用照片模式，無法比較。';
      return;
    }
    run.disabled = true;
    out.textContent = '測量中，約 3 秒';
    await new Promise((r) => setTimeout(r, 60));
    try {
      const n = renderer.particles;
      cpuStep(20000, 20);
      const cpu = cpuStep(n, 6);
      await renderer.benchmark(30);
      const gpu = await renderer.benchmark(120);
      out.textContent = `${n.toLocaleString('zh-TW')} 顆粒子更新一次：單執行緒 JavaScript 要 ${cpu.toFixed(1)} 毫秒，這裡的 GPU 運算要 ${gpu.toFixed(2)} 毫秒，快 ${Math.round(cpu / gpu)} 倍。`;
    } catch (e) {
      out.textContent = `測量失敗：${e instanceof Error ? e.message : String(e)}`;
    } finally {
      run.disabled = false;
    }
  };
  const count = h('p', {});
  const tellCount = () => (count.textContent = renderer.kind === 'webgpu' ? `目前 ${renderer.particles.toLocaleString('zh-TW')} 顆粒子，每秒 ${Math.round(fps)} 張。` : '目前使用照片模式，因為這個瀏覽器沒有 WebGPU。改用新版 Chrome、Edge 或 Safari 可以看到粒子鳥群。');
  tellCount();
  const timer = setInterval(tellCount, 1000);
  d.addEventListener('close', () => clearInterval(timer), { once: true });
  const gpu = renderer instanceof GpuRenderer ? renderer : null;
  const tiers: [string, number][] = [['200 萬', QUALITY.standard], ['500 萬', QUALITY.high], ['1000 萬', QUALITY.ultra]];
  const quality = h('div', { className: 'row', role: 'group', ariaLabel: '粒子數' }, ...(gpu ? tiers : []).map(([label, n]) =>
    h('button', { type: 'button', textContent: label, disabled: n > gpu!.maxCapacity, aria: { pressed: String(chosen === n) }, onclick: (e: Event) => {
      setQuality(n);
      quality.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === e.currentTarget)));
    } })));
  const item = (t: string, v: string) => [h('dt', { textContent: t }), h('dd', { textContent: v })];
  d.replaceChildren(
    h('h2', { id: 'aboutTitle', textContent: '怎麼找到一隻鳥' }),
    h('dl', {},
      ...item('描述', '用平常說話的方式輸入，例如「嘴巴像湯匙」。畫紅底的句子是比對到的理由。'),
      ...item('畫剪影', '描輪廓或塗滿都可以，畫的同時就會更新結果。'),
      ...item('手勢', '張開手掌撥動鳥群，拇指碰食指就是點選，捏住左右拖可以轉動，雙手捏合拉開可以放大，握拳回上一層。'),
      ...item('滑鼠', '拖曳可以轉動單隻鳥，滾輪放大細節。'),
      ...item('鍵盤', '斜線鍵搜尋，左右鍵換下一種鳥，Esc 回上一層。')),
    h('h3', { textContent: '資料與 AI' }),
    h('p', { textContent: '前 77 種的照片與文字來自課程提供的〈台南地區常見鳥類〉，後 48 種的照片來自 iNaturalist 的創用授權，攝影者寫在每種鳥的介紹裡。棲息環境依描述歸類，名錄沒寫到的 28 種依一般習性補上，介紹裡有註明。畫面上的鳥經過 AI 超解析放大，細部紋理可能和實物不同，辨識時請對照介紹頁的原始照片。去背、深度、相似度與語意比對也由 AI 模型計算；瀏覽時的搜尋、剪影和手勢都在這台裝置上執行，鏡頭畫面不會上傳或儲存。體長比例以照片中鳥的長度換算，姿勢不同會有誤差。' }),
    h('p', {}, h('a', { href: 'https://cyc583.github.io/wanyu/', target: '_blank', rel: 'noopener', textContent: '線上版' }), '　', h('a', { href: 'https://github.com/CYC583/wanyu', target: '_blank', rel: 'noopener', textContent: 'GitHub 原始碼與素材出處' })),
    h('h3', { textContent: '效能' }),
    count,
    quality,
    h('p', { className: 'fine', textContent: '選了粒子數就固定不變；沒有選的時候，掉到每秒 42 張以下會自動減量。' }),
    out,
    h('div', { className: 'row' }, run, h('button', { type: 'button', textContent: '關閉', onclick: () => d.close() })),
  );
  d.showModal();
}

// ---------- 手勢 ----------

let tracker: HandTracker | null = null;
let handBusy = false;
const grab = { on: false, done: false, x: 0, y: 0, moved: 0, target: null as HTMLButtonElement | null, pen: false };
const twoHands = { start: 0, zoom: 1 };
let fistSince = 0;
let handAt = 0;
const guide = new HandGuide($('lesson'), $('tips'));
$('teach').addEventListener('click', () => guide.teach());

async function toggleHands() {
  const btn = { setAttribute: (_: string, v: string) => document.querySelectorAll('#hand, [data-hand]').forEach((x) => x.setAttribute('aria-pressed', v)) };
  if (handBusy) return;
  if (tracker) {
    tracker.stop();
    tracker = null;
    btn.setAttribute('aria-pressed', 'false');
    $('cam').hidden = true;
    guide.close();
    document.querySelectorAll('.air').forEach((x) => x.classList.remove('air'));
    airCtx.clearRect(0, 0, air.width, air.height);
    note('');
    return;
  }
  handBusy = true;
  btn.setAttribute('aria-pressed', 'true');
  let cancelled = false;
  let t: HandTracker | null = null;
  const cancel = () => {
    cancelled = true;
    handBusy = false;
    t?.stop();
    btn.setAttribute('aria-pressed', 'false');
    guide.close();
  };
  guide.waiting('camera', cancel);
  try {
    const { HandTracker } = await import('./hands');
    if (cancelled) return;
    t = new HandTracker();
    await t.start((s) => !cancelled && guide.waiting(s, cancel));
    if (cancelled) return;
    tracker = t;
    $('cam').querySelector('.view')!.replaceChildren(t.video);
    $('cam').hidden = false;
    guide.ready();
  } catch (e) {
    if (cancelled) return;
    console.error(e);
    btn.setAttribute('aria-pressed', 'false');
    guide.failed(e instanceof Error ? e.message : '手勢無法啟動，請改用滑鼠或觸控。');
  } finally {
    if (!cancelled) handBusy = false;
  }
}

// 滑鼠移到按鈕上就先載入模型，按下去時多半已經好了
const once = { once: true };
$('hand').addEventListener('pointerenter', () => void import('./hands').then((m) => m.loadModel()).catch((e) => console.error(e)), once);
$('draw').addEventListener('pointerenter', () => void ai.warm('shape').catch((e) => console.error(e)), once);

/** 手比滑鼠抖，附近有按鈕就吸過去 */
function buttonAt(x: number, y: number): HTMLButtonElement | null {
  for (const r of [0, 16, 32]) {
    for (let k = 0; k < (r ? 8 : 1); k++) {
      const el = document.elementFromPoint(x + Math.cos((k * Math.PI) / 4) * r, y + Math.sin((k * Math.PI) / 4) * r)?.closest<HTMLButtonElement>('button:not(:disabled)');
      if (el) return el;
    }
  }
  return null;
}

/** 目前畫面能用的手勢，隨模式與題型改變 */
function tipsNow(): Tip[] {
  if (sketchOpen()) return [{ move: 'pinch', text: '捏住移動就是畫' }, { move: 'fist', text: '握拳停一下，收起' }];
  if (state.mode === 'quiz') {
    const v = quiz.view.k;
    if (v === 'catch') return [{ move: 'pinch', text: '捏住鳥，拖進空格' }];
    if (v === 'size') return [{ move: 'two', text: '兩手捏住，拉開皮尺' }, { move: 'pinch', text: '單手也能拉一端' }];
    if (v === 'order') return [{ move: 'pinch', text: '捏住鳥，左右換位置' }];
    if (v === 'home') return [{ move: 'pinch', text: '捏住鳥，拖回牠的家' }];
    if (v === 'night') return [{ move: 'open', text: '手到哪，燈就到哪' }, { move: 'pinch', text: '捏一下，就是牠' }];
    if (v === 'draw') return [{ move: 'pinch', text: '捏住移動就是畫' }];
    if (v === 'fog') return [{ move: 'open', text: '張開手，把霧擦掉' }, { move: 'pinch', text: '捏一下，撈字' }];
    return [{ move: 'pinch', text: '捏一下，點選' }];
  }
  if (state.mode === 'focus') return [{ move: 'pinch', text: '捏住左右移，轉動' }, { move: 'two', text: '兩手拉開，放大' }, { move: 'fist', text: '握拳停一下，返回' }];
  if (inSky()) return [{ move: 'open', text: '手到哪，鳥就飛到哪' }, { move: 'pinch', text: '捏一下，選這隻鳥' }];
  return [{ move: 'open', text: '張開手，推開鳥群' }, { move: 'pinch', text: '捏一下，選這隻鳥' }, { move: 'two', text: '兩手拉開，放大' }, ...(state.mode === 'results' ? [{ move: 'fist', text: '握拳停一下，返回' } as Tip] : [])];
}

const FIST_MS = 480;

/** 捏下去的瞬間就觸發，不等放開 */
function press(el: HTMLButtonElement) {
  // 教學中只讓教學自己的按鈕有反應，免得練習時跳走
  if (guide.learning && !el.closest('#lesson')) return;
  dragged = false;
  grab.done = grab.on;
  el.click();
}

function handleHands(hands: Hand[], now: number): Force[] {
  const W = vw();
  const H = vh();
  const forces: Force[] = [];
  const [first, second] = hands;
  let hint = '';

  if (first && second && first.pose === 'pinch' && second.pose === 'pinch') {
    const dist = Math.hypot(first.x - second.x, first.y - second.y);
    if (!twoHands.start) Object.assign(twoHands, { start: dist, zoom: zoom.v });
    if (sizing()) {
      const [p, q] = [first.x, second.x].sort((m, n) => m - n);
      quiz.tapeSpan(tapeAt(p * W), tapeAt(q * W));
    } else if (state.mode !== 'quiz') setZoom((twoHands.zoom * dist) / twoHands.start, ((first.x + second.x) / 2) * W, ((first.y + second.y) / 2) * H);
    grab.on = false;
    held = null;
    hint = sizing() ? '拉開量身長' : state.mode === 'quiz' ? '' : '拉開放大';
  } else {
    twoHands.start = 0;
    const main = hands.find((x) => x.pose === 'pinch') ?? first;
    document.querySelectorAll('.air').forEach((x) => x.classList.remove('air'));
    if (main) {
      const x = main.x * W;
      const y = main.y * H;
      const over = buttonAt(x, y);
      over?.classList.add('air');
      if (over && main.pose === 'open') hint = '捏一下';
      const id = over?.dataset.bird;
      setHover(id === undefined ? -1 : Number(id));
      Object.assign(lamp, { x: cam.win.l + main.x * (cam.win.r - cam.win.l), y: cam.win.t - main.y * (cam.win.t - cam.win.b) });
      lureTo(lamp.x, lamp.y);
      if (main.pose === 'pinch' && !grab.on) {
        Object.assign(grab, { on: true, x, y, moved: 0, target: over, pen: penPad()?.contains(x, y) ?? false });
        if (grab.pen) penPad()!.down(x, y);
        else if (sizing() && !over) quiz.tapeDown(tapeAt(x), 40 * (sizing()!.max / W));
        else if (picking() && quiz.view.k !== 'night' && id !== undefined && !guide.learning) held = { id: Number(id), x, y };
        else if (over && (hands.length === 1 || id === undefined)) press(over);
      } else if (main.pose === 'pinch' && !grab.done) {
        grab.moved += Math.hypot(x - grab.x, y - grab.y);
        if (grab.pen) penPad()?.move(x, y);
        else if (held) {
          held.x = x;
          held.y = y;
          carried();
        } else if (sizing() && !grab.target) quiz.tapeMove(tapeAt(x));
        else if (state.mode === 'focus') {
          yaw = clampYaw(yaw + ((x - grab.x) / W) * 4);
          yawHeld = true;
        }
        grab.x = x;
        grab.y = y;
        hint = grab.pen ? '畫' : held ? (catching() && overBlank() || overHome() ? '放開作答' : '抓住了') : state.mode === 'focus' && !grab.target ? '轉動' : sizing() && !grab.target ? '拉皮尺' : grab.target ? '放開點選' : '';
      }
    }
    if (grab.on && main?.pose !== 'pinch') {
      grab.on = false;
      yawHeld = false;
      if (grab.done) grab.done = false;
      else if (grab.pen) penPad()?.up();
      else if (held) dropBird();
      else if (main && grab.moved < 90) {
        // 兩手都在畫面上時等放開才算，避免想放大卻點到鳥
        if (grab.target) press(grab.target);
      }
    }
    const canBack = !guide.learning && state.mode !== 'quiz' && (state.mode !== 'flock' || sketchOpen());
    if (hands.some((x) => x.pose === 'fist') && canBack) {
      fistSince ||= now;
      if (fistSince !== Infinity) hint = '返回';
      if (now - fistSince > FIST_MS && fistSince > 0) {
        fistSince = Infinity;
        back();
      }
    } else if (!hands.some((x) => x.pose === 'fist')) fistSince = 0;
  }
  const w = cam.win;
  for (const m of hands) {
    if (m.pose !== 'open') continue;
    const speed = Math.hypot(m.vx, m.vy);
    if (state.mode === 'quiz') {
      rubFog(m.x * W, m.y * H, Math.min(0.35, speed * 0.25));
      if (quiz.view.k !== 'idle') continue;
    }
    forces.push({
      x: w.l + m.x * (w.r - w.l), y: w.t - m.y * (w.t - w.b),
      vx: m.vx * (w.r - w.l) * 0.5, vy: -m.vy * (w.t - w.b) * 0.5,
      radius: Math.min(w.r - w.l, HEIGHT) * 0.13, strength: Math.min(1, 0.22 + speed * 0.9),
    });
  }
  guide.tips(tipsNow());
  guide.update(hands, now, Math.min(0.1, (now - handAt) / 1000));
  handAt = now;
  drawHands(hands, hint, fistSince && fistSince !== Infinity ? (now - fistSince) / FIST_MS : 0);
  return forces;
}

const BONES = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 13, 17, 0], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
const penPad = () => (sketchOpen() ? pad : quiz.pad);
const sizing = () => (state.mode === 'quiz' && quiz.view.k === 'size' ? quiz.view : null);

function drawHands(hands: Hand[], hint: string, fist: number) {
  const g = airCtx;
  const r = air.width / vw();
  g.setTransform(r, 0, 0, r, 0, 0);
  g.clearRect(0, 0, vw(), vh());
  for (const m of hands) {
    // 不論離鏡頭多近，畫面上都是一隻約 150px 的手，指尖對準指標
    const palm = Math.hypot((m.points[9].x - m.points[0].x) * vw(), (m.points[9].y - m.points[0].y) * vh()) || 1;
    const k = Math.min(1, 78 / palm);
    const px = (i: number): [number, number] => [(m.x + (m.points[i].x - m.x) * k) * vw(), (m.y + (m.points[i].y - m.y) * k) * vh()];
    g.strokeStyle = 'rgb(245 241 234 / 0.8)';
    g.lineCap = 'round';
    g.lineWidth = 3;
    g.lineJoin = 'round';
    for (const bone of BONES) {
      g.beginPath();
      bone.forEach((j, i) => g[i ? 'lineTo' : 'moveTo'](...px(j)));
      g.stroke();
    }
    const pinch = m.pose === 'pinch';
    g.beginPath();
    g.arc(m.x * vw(), m.y * vh(), pinch ? 10 : 16, 0, Math.PI * 2);
    g.lineWidth = 3;
    g.strokeStyle = '#f5f1ea';
    if (pinch) {
      g.fillStyle = '#d8452f';
      g.fill();
    }
    g.stroke();
    if (m.pose === 'fist' && fist > 0) {
      g.beginPath();
      g.arc(m.x * vw(), m.y * vh(), 32, -Math.PI / 2, -Math.PI / 2 + Math.min(1, fist) * Math.PI * 2);
      g.lineWidth = 6;
      g.strokeStyle = '#d8452f';
      g.stroke();
    }
  }
  const at = hands.find((m) => m.pose === 'pinch' || m.pose === 'fist') ?? hands[0];
  if (!at || !hint) return;
  // 動作名稱跟著手走，視線不用離開手
  g.font = "18px 'Chocolate Classical Sans', sans-serif";
  const tw = g.measureText(hint).width + 24;
  const x = Math.min(vw() - tw - 8, Math.max(8, at.x * vw() + 34));
  const y = Math.min(vh() - 44, Math.max(8, at.y * vh() - 18));
  g.fillStyle = '#17303a';
  g.beginPath();
  g.roundRect(x, y, tw, 36, 6);
  g.fill();
  g.fillStyle = '#f5f1ea';
  g.textBaseline = 'middle';
  g.fillText(hint, x + 12, y + 19);
}

// ---------- 指標、縮放、鍵盤 ----------

const pointer = { x: 0, y: 0, vx: 0, vy: 0, inside: false, down: false, moved: 0, px: 0, py: 0 };
const clampYaw = (v: number) => Math.max(-0.95, Math.min(0.95, v));

function setZoom(v: number, px: number, py: number) {
  const next = Math.max(1, Math.min(5, v));
  const w = cam.win;
  const x = w.l + (px / vw()) * (w.r - w.l);
  const y = w.t - (py / vh()) * (w.t - w.b);
  if (next === 1) zoom.v = 1;
  else {
    // 讓指標下的點固定不動
    const full = (HEIGHT * vw()) / vh();
    const l = x - (px / vw()) * (full / next);
    const t = y + (py / vh()) * (HEIGHT / next);
    const l0 = -full / 2;
    const t0 = HEIGHT - 2.3 - drop;
    zoom.v = next;
    zoom.x = (l - l0 / next) / (1 - 1 / next);
    zoom.y = (t - t0 / next) / (1 - 1 / next);
    zoom.x = Math.max(l0, Math.min(l0 + full, zoom.x));
    zoom.y = Math.max(t0 - HEIGHT, Math.min(t0, zoom.y));
  }
  updateWindow();
  if (state.mode === 'flock' || state.mode === 'results') scene.featured = featuredNow();
  placeLabels();
}

function wireInput() {
  addEventListener('pointermove', (e) => {
    if (pointer.down && state.mode === 'focus') {
      yaw = clampYaw(yaw + ((e.clientX - pointer.x) / vw()) * 4);
    }
    if (state.mode === 'quiz') {
      if (pointer.down && sizing()) quiz.tapeMove(tapeAt(e.clientX));
      if (e.target === stage) rubFog(e.clientX, e.clientY, Math.min(0.6, (Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) / vh()) * 11));
    }
    // 剛從別處移進來時，不把跳過的距離當成速度
    if (!pointer.inside) Object.assign(pointer, { px: e.clientX, py: e.clientY });
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.inside = e.target === stage || !!(e.target as Element)?.closest?.('#labels');
    lastInput = performance.now();
    if (pointer.inside) lureTo(cam.win.l + (e.clientX / vw()) * (cam.win.r - cam.win.l), cam.win.t - (e.clientY / vh()) * (cam.win.t - cam.win.b));
    if (quiz.view.k === 'night') Object.assign(lamp, { x: cam.win.l + (e.clientX / vw()) * (cam.win.r - cam.win.l), y: cam.win.t - (e.clientY / vh()) * (cam.win.t - cam.win.b) });
  });
  stage.addEventListener('pointerdown', (e) => {
    pointer.down = yawHeld = true;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.vx = pointer.vy = 0;
    if (inSky()) {
      lureTo(cam.win.l + (e.clientX / vw()) * (cam.win.r - cam.win.l), cam.win.t - (e.clientY / vh()) * (cam.win.t - cam.win.b));
      roost.scared = performance.now();
    }
    if (sizing()) quiz.tapeDown(tapeAt(e.clientX), tapeAt(e.clientX + 26) - tapeAt(e.clientX) || 2);
  });
  const release = () => {
    pointer.down = yawHeld = false;
  };
  addEventListener('pointerup', release);
  addEventListener('pointercancel', release);
  document.addEventListener('pointerleave', () => (pointer.inside = false));
  addEventListener('wheel', (e) => {
    if ((e.target as Element).closest('dialog, #detail, #sketch, .panel') || state.mode === 'quiz') return;
    e.preventDefault();
    setZoom(zoom.v * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), e.clientX, e.clientY);
  }, { passive: false });

  addEventListener('keydown', (e) => {
    lastInput = performance.now();
    if ($<HTMLDialogElement>('about').open || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    const typingNow = (e.target as Element).tagName === 'INPUT';
    if (e.key === 'Escape') {
      if (typingNow && !$<HTMLInputElement>('q').value) (e.target as HTMLElement).blur();
      back();
    } else if (typingNow) return;
    else if (e.key === '/' && state.mode !== 'focus' && state.mode !== 'quiz') {
      e.preventDefault();
      $('q').focus();
    } else if (state.mode === 'focus' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      const next = (state.focus + (e.key === 'ArrowRight' ? 1 : -1) + BIRDS) % BIRDS;
      history.replaceState(null, '', `#${birds[next].no}`);
      openBird(next, false);
    }
  });

  const radios = [...$('arrange').querySelectorAll<HTMLButtonElement>('button')];
  const pick = (el: HTMLButtonElement) => {
    radios.forEach((r) => {
      r.setAttribute('aria-checked', String(r === el));
      r.tabIndex = r === el ? 0 : -1;
    });
    state.arrangement = el.dataset.arr as Arrangement;
    if (state.mode !== 'flock') toFlock();
    else {
      setMode('flock');
      relayout();
    }
  };
  radios.forEach((el, i) => {
    el.tabIndex = i ? -1 : 0;
    el.addEventListener('click', () => pick(el));
    el.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const next = radios[(i + step + radios.length) % radios.length];
      next.focus();
      pick(next);
    });
  });

  $('home').addEventListener('click', () => {
    if (sketchOpen()) $('sketch').hidden = true;
    $('draw').setAttribute('aria-pressed', 'false');
    history.replaceState(null, '', location.pathname);
    toFlock();
  });
  $('draw').addEventListener('click', () => toggleSketch(!sketchOpen()));
  $('padUndo').addEventListener('click', () => pad.undo());
  $('padClear').addEventListener('click', () => {
    pad.clear();
    if (state.mode === 'results') toFlock();
  });
  $('padClose').addEventListener('click', () => toggleSketch(false));
  $('hand').addEventListener('click', () => void toggleHands());
  $('quizOpen').addEventListener('click', () => (state.mode === 'quiz' ? endQuiz() : startQuiz()));
  $('aboutOpen').addEventListener('click', openAbout);
  const skyBtn = $('sky');
  const nameSky = (i: number) => {
    skyBtn.querySelector('span')!.textContent = HOURS[i].name;
    skyBtn.setAttribute('aria-label', `天色：${HOURS[i].name}，按一下換下一個`);
  };
  skyBtn.addEventListener('click', () => {
    const i = (HOURS.findIndex((x) => x.hour === homeHour) + 1) % HOURS.length;
    homeHour = wantHour = HOURS[i].hour;
    nameSky(i);
  });
  nameSky(HOURS.findIndex((x) => x.hour === homeHour));
  const soundBtn = $('sound');
  const nameSound = () => {
    soundBtn.setAttribute('aria-pressed', String(sound.on));
    soundBtn.setAttribute('aria-label', sound.on ? '音效開著' : '音效關著');
  };
  soundBtn.addEventListener('click', () => {
    sound.toggle();
    nameSound();
  });
  nameSound();
  $('tapeEnd').addEventListener('keydown', (e) => {
    const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
    if (e.key === 'Enter') quiz.submitSize();
    else if (by) quiz.nudge(by);
    else return;
    e.preventDefault();
  });
  addEventListener('popstate', route);
  addEventListener('resize', resize);
}

function resize() {
  const dpr = Math.min(2, Math.max(1.5, devicePixelRatio || 1));
  renderer.resize(Math.max(1, Math.round(vw() * dpr)), Math.max(1, Math.round(vh() * dpr)));
  air.width = Math.round(vw() * dpr);
  air.height = Math.round(vh() * dpr);
  updateWindow();
  relayout();
}

// ---------- 主迴圈 ----------

/** 滑鼠撥動的力道：一動就有輕輕的反應，愈快愈強 */
const stir = (speed: number) => Math.min(0.78, 0.13 * Math.min(1, speed / 0.05) + speed * 0.36);

let lastInput = performance.now();
let wasResting = false;
const hands0 = () => !!tracker?.hands.length;
let last = 0;
let frames = 0;
let frameTime = 0;
function tick(now: number) {
  requestAnimationFrame(tick);
  const raw = last ? (now - last) / 1000 : 1 / 60;
  last = now;
  const dt = Math.min(raw, 1 / 30);
  const calm = calmQuery.matches;

  // 掉幀就減少粒子，讓操作永遠優先於畫面密度
  if (raw < 1 && document.visibilityState === 'visible') {
    frameTime += raw;
    // 滿 90 張或 2.5 秒就結算，很慢的電腦也能馬上調整
    if (++frames === 90 || frameTime > 2.5) {
      fps = frames / frameTime;
      if (fps < 42 && !chosen) renderer.setParticles(renderer.particles * Math.max(0.35, Math.min(0.72, fps / 50)));
      frames = frameTime = 0;
    }
  }

  const d = wantedDrop();
  if (Math.abs(d - drop) > 0.002) {
    drop = calm ? d : drop + (d - drop) * (1 - Math.exp(-dt * 7));
    updateWindow();
    placeLabels();
  }
  const ex = calm ? 0 : (pointer.x / vw() - 0.5) * 2.4;
  cam.ex += (ex - cam.ex) * (1 - Math.exp(-dt * 3));

  // 用每格實際走的距離算速度，不受滑鼠回報頻率影響
  const ease = 1 - Math.exp(-dt * 16);
  pointer.vx += ((pointer.x - pointer.px) / Math.max(raw, 1 / 240) - pointer.vx) * ease;
  pointer.vy += ((pointer.y - pointer.py) / Math.max(raw, 1 / 240) - pointer.vy) * ease;
  pointer.px = pointer.x;
  pointer.py = pointer.y;
  const forces: Force[] = [];
  const w = cam.win;
  const speed = Math.hypot(pointer.vx, pointer.vy) / vh();
  if (pointer.inside && speed > 0.004 && state.mode !== 'quiz' && !(inSky() && roost.lure > 0.05 && w.t - (pointer.y / vh()) * (w.t - w.b) > roost.sky.y0) && !(state.mode === 'focus' && pointer.down)) {
    const s = (w.t - w.b) / vh();
    forces.push({ x: w.l + pointer.x * s, y: w.t - pointer.y * s, vx: pointer.vx * s * 0.35, vy: -pointer.vy * s * 0.35, radius: 0.62 / zoom.v, strength: stir(speed) });
  }
  if (tracker) forces.push(...handleHands(tracker.update(now), now));

  scene.hour = calm ? wantHour : turnTo(scene.hour, wantHour, 1 - Math.exp(-dt * 1.3));
  scene.burst.age += dt;
  const lit = state.mode === 'quiz' && quiz.view.k === 'night' ? 1 : 0;
  lamp.power += (lit - lamp.power) * (calm ? 1 : 1 - Math.exp(-dt * 3));
  scene.lamp = lamp.power > 0.01 ? { x: lamp.x, y: lamp.y, radius: narrow() ? 1 : 1.55, power: lamp.power } : null;
  // 選玩法、看成績，或放著一陣子沒人碰時，鳥群自己盤旋
  const resting = state.mode === 'flock' && !inSky() && !sketchOpen() && !hands0() && now - lastInput > 45_000 && !$<HTMLDialogElement>('about').open;
  const flying = !calm && ((state.mode === 'quiz' && quiz.view.k === 'idle') || resting);
  if (resting !== wasResting) {
    wasResting = resting;
    $('labels').classList.toggle('resting', resting);
    $('groups').hidden = resting;
  }
  const sky = areaFor('flock');
  scene.mist = state.mode === 'quiz' && quiz.view.k === 'fog' ? 1 : 0;
  scene.wipe = quiz.wipe;
  if (inSky() && !calm) flySky(now, dt);
  if (!yawHeld) yaw *= Math.exp(-dt * 0.9);
  scene.places = layout.places.map((p, i) => {
    if (flying) return flight(i, now / 1000, sky, p);
    if (held?.id === i) {
      const scale = p.scale * 1.5;
      const wx = w.l + (held.x / vw()) * (w.r - w.l);
      const wy = w.t - (held.y / vh()) * (w.t - w.b);
      return { ...p, x: wx, y: wy - (birds[i].h / TEX) * scale * 0.5, z: 1, scale };
    }
    if ((state.mode === 'focus' || state.mode === 'quiz') && scene.featured.some((f) => f.id === i)) return { ...p, yaw: yaw + (calm ? 0 : Math.sin(now / 2600) * 0.1) };
    if (i === hover) return { ...p, scale: p.scale * 1.22, z: p.z + 0.5 };
    return p;
  });
  renderer.render(scene, cam, forces.slice(-2), now / 1000, dt, calm);
}

async function start() {
  const bar = $<HTMLProgressElement>('loadBar');
  try {
    const small = matchMedia('(pointer: coarse)').matches || Math.min(vw(), vh()) < 600;
    const res = small ? 384 : 768;
    lib = await loadLibrary(res, (v) => (bar.value = v));
    birds = lib.birds;
    thumbs = lib.layers.shape.flatMap((s) => {
      const data = new Uint8Array(s.width * s.height);
      for (let i = 0; i < data.length; i++) data[i] = s.data[i * 2 + 1];
      const m = { data, w: s.width, h: s.height };
      return [thumb(m)!, thumb(m, true)!];
    });
    const device = new URLSearchParams(location.search).has('photo') ? null : await requestDevice().catch(() => null);
    if (device) {
      renderer = await GpuRenderer.create(device, stage, lib.layers, small ? 620_000 : QUALITY.standard);
      void device.lost.then((info) => {
        if (info.reason !== 'destroyed') {
          $('loadText').textContent = '顯示卡中斷了，重新整理頁面就會恢復';
          bar.hidden = true;
          $('loading').classList.remove('done');
        }
      });
    } else {
      await makeSprites(lib.layers);
      renderer = new CanvasRenderer(stage, lib.layers);
    }
  } catch (e) {
    console.error(e);
    $('loadText').textContent = `載入失敗：${e instanceof Error ? e.message : String(e)}。請重新整理再試。`;
    bar.hidden = true;
    return;
  }
  // 像素已經上傳到顯示卡，釋放記憶體
  lib.layers.color.forEach((x) => x.close());
  lib.layers.color = [];
  lib.layers.shape = [];
  makeQuiz();
  buildLabels();
  wireSearch();
  wireInput();
  pointer.x = vw() / 2;
  document.body.dataset.mode = 'flock';
  resize();
  route();
  $('loading').classList.add('done');
  requestAnimationFrame(tick);
  ai.warm('text').then(
    () => (state.query ? search(state.query) : undefined),
    (e) => console.error('語意模型載入失敗', e),
  );
}

void start();
