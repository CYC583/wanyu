import type { BirdLayers, ShapeMap } from './engine';
import type { TextIndex } from './search';
import type { Bird } from './types';

const url = (p: string) => `${import.meta.env.BASE_URL}${p}`;

/** 一次要抓兩百多個檔案，網路偶爾斷一下很正常：連線失敗或伺服器忙碌時重試，檔案不存在就直接報錯 */
async function get(path: string): Promise<Response> {
  for (let tried = 0; ; tried++) {
    let problem: string;
    try {
      const r = await fetch(url(path), { signal: AbortSignal.timeout(60_000) });
      if (r.ok) return new Response(await r.blob(), { headers: r.headers });
      problem = `讀不到 ${path}（${r.status}）`;
      if (r.status < 500 && r.status !== 429) tried = Infinity;
    } catch {
      problem = `連線中斷，讀不到 ${path}`;
    }
    if (tried >= 4) throw new Error(problem);
    await new Promise((r) => setTimeout(r, 300 * 2 ** tried + Math.random() * 300));
  }
}

async function bitmap(path: string, res: number): Promise<ImageBitmap> {
  return createImageBitmap(await (await get(path)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none', resizeWidth: res, resizeHeight: res, resizeQuality: 'high' });
}

function pixels(img: ImageBitmap): ImageData {
  const res = img.width;
  const c = new OffscreenCanvas(res, res);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, res, res);
  return g.getImageData(0, 0, res, res);
}

/** 只留深度與遮罩，記憶體減半 */
function shapeOf(img: ImageBitmap): ShapeMap {
  const { data, width, height } = pixels(img);
  const out = new Uint8Array(width * height * 2);
  for (let i = 0; i < width * height; i++) {
    out[i * 2] = data[i * 4];
    out[i * 2 + 1] = data[i * 4 + 1];
  }
  return { data: out, width, height };
}

export interface Library {
  birds: Bird[];
  layers: BirdLayers;
  text: TextIndex;
  shape: { dim: number; vectors: Float32Array };
}

export async function loadLibrary(res: number, progress: (v: number) => void): Promise<Library> {
  const [birds, index, tv, sv] = await Promise.all([
    get('data/birds.json').then((r) => r.json() as Promise<Bird[]>),
    get('data/index.json').then((r) => r.json() as Promise<{ textDim: number; shapeDim: number; owner: [number, number][]; texts: string[] }>),
    get('data/text.f32').then((r) => r.arrayBuffer()),
    get('data/shape.f32').then((r) => r.arrayBuffer()),
  ]);
  const layers: BirdLayers = { color: [], shape: [], sprites: [] };
  let done = 0;
  await Promise.all(
    birds.map(async (b, i) => {
      const [c, s] = await Promise.all([bitmap(`data/${b.no}.webp`, res), bitmap(`data/${b.no}_s.webp`, res)]);
      layers.color[i] = c;
      layers.shape[i] = shapeOf(s);
      s.close();
      progress(++done / birds.length);
    }),
  );
  return {
    birds,
    layers,
    text: {
      dim: index.textDim,
      owner: index.owner.map(([bird, sentence]) => ({ bird, sentence })),
      vectors: new Float32Array(tv),
      texts: index.texts,
    },
    shape: { dim: index.shapeDim, vectors: new Float32Array(sv) },
  };
}

/** 替代畫面用的去背圖，只有沒有 WebGPU 時才產生 */
export async function makeSprites(layers: BirdLayers): Promise<void> {
  layers.sprites = await Promise.all(
    layers.color.map((c, i) => {
      const out = pixels(c);
      for (let p = 0; p < c.width * c.height; p++) out.data[p * 4 + 3] = layers.shape[i].data[p * 2 + 1];
      return createImageBitmap(out);
    }),
  );
}
