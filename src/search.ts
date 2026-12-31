import { overlap } from './silhouette.ts';

/** 語意 + 字面混合檢索。每隻鳥的每一句特徵各有一個向量，取最相符的那句，順便當作理由。 */
export interface TextIndex {
  dim: number;
  /** 每個向量屬於哪隻鳥、哪一句（-1 表示鳥名） */
  owner: { bird: number; sentence: number }[];
  vectors: Float32Array;
  texts: string[];
}

export interface Hit {
  bird: number;
  score: number;
  sentence: number;
}

/** 由 tools/eval 的手繪模擬測試選出 */
const SHAPE_WEIGHT = 1.5;

const FILLER = /[的是有在會像很了著呢嗎？?。，、！!「」\s]|一隻|什麼|哪種|哪隻|小鳥|鳥類|鳥兒|找出|我想找|請問|那種|比較|看起來/g;

export function grams(text: string): string[] {
  const t = text.replace(FILLER, '');
  if (t.length < 2) return t ? [t] : [];
  return Array.from({ length: t.length - 1 }, (_, i) => t.slice(i, i + 2));
}

export function dot(a: Float32Array, ao: number, b: Float32Array, bo: number, n: number): number {
  let s = 0;
  for (let i = 0; i < n; i++) s += a[ao + i] * b[bo + i];
  return s;
}

export function lexicalScores(query: string, texts: string[]): number[] {
  const q = [...new Set(grams(query))];
  if (!q.length) return texts.map(() => 0);
  const docs = texts.map((t) => t.replace(FILLER, ''));
  const weight = q.map((g) => Math.log(1 + docs.length / (1 + docs.filter((d) => d.includes(g)).length)));
  const total = weight.reduce((s, v) => s + v, 0);
  return docs.map((d) => q.reduce((s, g, i) => s + (d.includes(g) ? weight[i] : 0), 0) / total);
}

export function rankText(query: string, vec: Float32Array | null, index: TextIndex, birds: number): Hit[] {
  const lex = lexicalScores(query, index.texts);
  const best: Hit[] = Array.from({ length: birds }, (_, bird) => ({ bird, score: -1, sentence: -1 }));
  index.owner.forEach((o, i) => {
    const sem = vec ? dot(vec, 0, index.vectors, i * index.dim, index.dim) : 0;
    const s = sem + lex[i] * 0.45;
    if (s > best[o.bird].score) best[o.bird] = { bird: o.bird, score: s, sentence: o.sentence };
  });
  return best.sort((a, b) => b.score - a.score);
}

/** 剪影比對：DINOv2 特徵 + 輪廓重疊度。每隻鳥有原圖與左右翻轉兩份，取較高者 */
export function rankShape(vec: Float32Array | null, vectors: Float32Array, dim: number, sketch: Float32Array, thumbs: Float32Array[]): Hit[] {
  const birds = thumbs.length / 2;
  const hits: Hit[] = [];
  for (let b = 0; b < birds; b++) {
    let score = -1;
    for (const k of [b * 2, b * 2 + 1]) {
      const deep = vec ? dot(vec, 0, vectors, k * dim, dim) : 0;
      score = Math.max(score, deep + overlap(sketch, thumbs[k]) * SHAPE_WEIGHT);
    }
    hits.push({ bird: b, score, sentence: -1 });
  }
  return hits.sort((a, b) => b.score - a.score);
}

/** 名錄沒有寫、但大家習慣用的俗名 */
const ALIASES: [RegExp, string][] = [
  [/貓頭鷹/, '領角鴞 夜間活動 角狀羽束'],
  [/老鷹|猛禽/, '鳳頭蒼鷹 紅隼 獵物'],
  [/白鷺鷥|鷺鷥/, '小白鷺 中白鷺 大白鷺 黃頭鷺'],
  [/鴿子|斑鳩/, '野鴿 紅鳩'],
  [/鴨子/, '小水鴨 琵嘴鴨 赤頸鴨 尖尾鴨'],
  [/海鷗/, '紅嘴鷗'],
  [/烏秋/, '大卷尾'],
];

export function withAliases(q: string): string {
  const extra = ALIASES.filter(([re]) => re.test(q)).map(([, v]) => v);
  return extra.length ? extra.join(' ') : q;
}
