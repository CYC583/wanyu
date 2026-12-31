import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { Point } from './gestures';

export type HandAsk = { type: 'load'; base: string } | { type: 'frame'; image: ImageBitmap; t: number };
export type HandAnswer =
  | { type: 'ready'; delegate: 'GPU' | 'CPU' }
  | { type: 'hands'; t: number; ms: number; delegate: 'GPU' | 'CPU'; landmarks: Point[][]; sides: string[] }
  | { type: 'error'; message: string; fatal: boolean };

type Delegate = 'GPU' | 'CPU';
const send = (a: HandAnswer) => postMessage(a);
/** 只看到一隻手時用 one，不必每張都找第二隻手，快將近一倍；每隔幾張才用 two 找一次 */
let one: HandLandmarker | null = null;
let two: HandLandmarker | null = null;
let single = 0;
const LOOK_EVERY = 6;
let delegate: Delegate = 'GPU';
let last = 0;

function detect(m: HandLandmarker, image: ImageBitmap, t: number) {
  // MediaPipe 要求時間戳遞增
  last = Math.max(last + 1, t);
  return m.detectForVideo(image, last);
}

async function load(base: string) {
  const files = await FilesetResolver.forVisionTasks(`${base}mediapipe`, true);
  // 套件每建立一個模型就會清掉這個全域變數，而 ES module 只執行一次，要自己放回去
  const { default: factory } = await import(/* @vite-ignore */ files.wasmLoaderPath);
  const blank = await createImageBitmap(new ImageData(640, 480));

  const create = (kind: Delegate, numHands: number) => {
    Object.assign(self, { ModuleFactory: factory });
    return HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: `${base}models/hand_landmarker.task`, delegate: kind },
      runningMode: 'VIDEO',
      numHands,
    });
  };
  /** 建立模型並試跑：前兩次在編譯著色器，不算 */
  const trial = async (kind: Delegate) => {
    const m = await create(kind, 2);
    const times: number[] = [];
    for (let i = 0; i < 9; i++) {
      const t0 = performance.now();
      detect(m, blank, t0);
      if (i > 1) times.push(performance.now() - t0);
      // 讓鳥群有機會同時畫，量到的才是實際使用時的速度
      await new Promise((r) => setTimeout(r, 4));
    }
    return { m, kind, ms: times.sort((x, y) => x - y)[3] };
  };

  // 顯示卡同時在畫鳥群，辨識常要排隊；哪一種快因電腦而異，直接量
  const done = [];
  let failure: unknown;
  for (const kind of ['CPU', 'GPU'] as const) {
    try {
      done.push(await trial(kind));
    } catch (e) {
      failure = e;
      console.warn(`手部模型無法用 ${kind} 執行`, e);
    }
  }
  blank.close();
  // 空白畫面只測到「找手」；真的有手時 GPU 還要多讀回幾次、每次都要排隊，所以快一倍以上才選它
  const cost = (d: { kind: Delegate; ms: number }) => d.ms * (d.kind === 'GPU' ? 2 : 1);
  done.sort((x, y) => cost(x) - cost(y));
  if (!done.length) throw failure;
  console.info(`手部辨識使用 ${done[0].kind}（${done.map((d) => `${d.kind} ${d.ms.toFixed(1)}ms`).join('、')}）`);
  two = done[0].m;
  delegate = done[0].kind;
  done.slice(1).forEach((d) => d.m.close());
  one = await create(delegate, 1);
  send({ type: 'ready', delegate });
}

onmessage = ({ data }: MessageEvent<HandAsk>) => {
  if (data.type === 'load') {
    load(data.base).catch((e) => send({ type: 'error', message: String(e?.message ?? e), fatal: true }));
    return;
  }
  const { image, t } = data;
  try {
    const t0 = performance.now();
    let r = single && single % LOOK_EVERY ? detect(one!, image, t) : null;
    // 單手模型跟丟時馬上改找一次，免得手閃一下不見、把捏著的東西掉了
    if (!r?.landmarks.length) r = detect(two!, image, t);
    single = r.landmarks.length === 1 ? single + 1 : 0;
    const ms = performance.now() - t0;
    send({ type: 'hands', t, ms, delegate, landmarks: r.landmarks.map((l) => l.map(({ x, y }) => ({ x, y }))), sides: r.handedness.map((h) => h[0]?.categoryName ?? '') });
  } catch (e) {
    send({ type: 'error', message: String(e), fatal: false });
  } finally {
    image.close();
  }
};
