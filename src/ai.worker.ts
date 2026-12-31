import { AutoModel, Tensor, env, pipeline } from '@huggingface/transformers';

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = import.meta.env.BASE_URL + 'models/';
env.backends.onnx.wasm!.wasmPaths = {
  mjs: new URL('ort/ort-wasm-simd-threaded.asyncify.mjs', self.location.origin + import.meta.env.BASE_URL).href,
  wasm: new URL('ort/ort-wasm-simd-threaded.asyncify.wasm', self.location.origin + import.meta.env.BASE_URL).href,
};

export type Ask = { id: number; type: 'text'; text: string } | { id: number; type: 'shape'; pixels: Float32Array } | { id: number; type: 'warm'; model: 'text' | 'shape' };
export type Answer = { id: number; vec: Float32Array | null; ms: number; error?: string };

/** bge 系列對短查詢建議的指令前綴 */
const PREFIX = '为这个句子生成表示以用于检索相关文章：';

let text: Promise<(q: string) => Promise<Float32Array>> | null = null;
let shape: Promise<(px: Float32Array) => Promise<Float32Array>> | null = null;

const textModel = () =>
  (text ??= pipeline('feature-extraction', 'bge-small-zh', { dtype: 'q8', device: 'wasm' }).then((run) => async (q: string) => {
    const out = await run(PREFIX + q, { pooling: 'cls', normalize: true });
    return Float32Array.from(out.data as Float32Array);
  }));

const shapeModel = () =>
  (shape ??= AutoModel.from_pretrained('dinov2-small', { dtype: 'q8', device: 'wasm' }).then((model) => async (px: Float32Array) => {
    const { last_hidden_state: h } = await model({ pixel_values: new Tensor('float32', px, [1, 3, 224, 224]) });
    const v = Float32Array.from((h.data as Float32Array).subarray(0, h.dims[2]));
    const n = Math.hypot(...v) || 1;
    return v.map((x) => x / n);
  }));

self.onmessage = async ({ data }: MessageEvent<Ask>) => {
  const t0 = performance.now();
  try {
    let vec: Float32Array | null = null;
    if (data.type === 'text') vec = await (await textModel())(data.text);
    else if (data.type === 'shape') vec = await (await shapeModel())(data.pixels);
    else await (data.model === 'text' ? textModel() : shapeModel());
    self.postMessage({ id: data.id, vec, ms: performance.now() - t0 } satisfies Answer);
  } catch (e) {
    self.postMessage({ id: data.id, vec: null, ms: 0, error: e instanceof Error ? e.message : String(e) } satisfies Answer);
  }
};
