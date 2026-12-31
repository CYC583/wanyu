// 離線建索引：句子向量（bge-small-zh）、剪影與照片向量（DINOv2）、t-SNE 用的特徵。
// 用法：node tools/embed.mjs <暫存輸出 features.json>
import { readFile, writeFile } from 'node:fs/promises';
import { AutoModel, RawImage, Tensor, env, pipeline } from '@huggingface/transformers';
import { habitatOf } from '../src/habitat.ts';
import { toTensor } from '../src/silhouette.ts';

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = 'public/models/';
const D = 'public/data';
const raw = JSON.parse(await readFile(`${D}/birds.raw.json`, 'utf8'));

const embed = await pipeline('feature-extraction', 'bge-small-zh', { dtype: 'q8' });
const texts = [];
const owner = [];
const sentencesOf = (d) => d.split('。').map((s) => s.trim()).filter(Boolean);
raw.forEach((b, bird) => {
  texts.push(b.name);
  owner.push([bird, -1]);
  sentencesOf(b.desc).forEach((s, i) => {
    texts.push(s);
    owner.push([bird, i]);
  });
});
const tv = await embed(texts, { pooling: 'cls', normalize: true });

const dino = await AutoModel.from_pretrained('dinov2-small', { dtype: 'q8' });
async function vision(pixels) {
  const { last_hidden_state: h } = await dino({ pixel_values: new Tensor('float32', pixels, [1, 3, 224, 224]) });
  const v = Float32Array.from(h.data.subarray(0, h.dims[2]));
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
}
const shapes = [];
const photos = [];
for (const b of raw) {
  const s = await RawImage.read(`${D}/${b.no}_s.webp`);
  const c = (await RawImage.read(`${D}/${b.no}.webp`)).rgb();
  const data = new Uint8Array(s.width * s.height);
  for (let i = 0; i < data.length; i++) data[i] = s.data[i * s.channels + 1];
  const mask = { data, w: s.width, h: s.height };
  shapes.push(await vision(toTensor(mask)), await vision(toTensor(mask, true)));
  const g = await c.resize(224, 224);
  const px = new Float32Array(3 * 224 * 224);
  for (let i = 0; i < 224 * 224; i++) for (let k = 0; k < 3; k++) px[k * 224 * 224 + i] = (g.data[i * 3 + k] / 255 - [0.485, 0.456, 0.406][k]) / [0.229, 0.224, 0.225][k];
  photos.push(await vision(px));
}
const flat = (a) => { const o = new Float32Array(a.length * a[0].length); a.forEach((v, i) => o.set(v, i * v.length)); return o; };
await writeFile(`${D}/text.f32`, Buffer.from(Float32Array.from(tv.data).buffer));
await writeFile(`${D}/shape.f32`, Buffer.from(flat(shapes).buffer));
await writeFile(process.argv[2], JSON.stringify({ photos: photos.map((v) => [...v]), shapes: shapes.map((v) => [...v]) }));
await writeFile(`${D}/index.json`, JSON.stringify({ textDim: tv.dims[1], shapeDim: shapes[0].length, owner, texts }));
await writeFile(`${D}/birds.raw.json`, JSON.stringify(raw.map((b) => ({ ...b, sentences: sentencesOf(b.desc), habitat: b.habitat || habitatOf(b.desc) })), null, 1));
console.log('texts', tv.dims, 'shapes', shapes.length, shapes[0].length);
