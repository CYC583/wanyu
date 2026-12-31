import { makeQuestion, shuffle, type Kind, type Question } from './bank';
import { DRAWABLE, HOMES, LETTERS, STRIKING } from './questions';
import type { Bird } from './types';

export type ModeId = 'journey' | 'daily' | 'rush' | 'ai' | 'party' | 'bank' | 'meet';

export interface Rules {
  id: ModeId;
  title: string;
  line: string;
  /** 答錯幾題就結束 */
  lives?: number;
  /** 全場秒數 */
  seconds?: number;
  /** 題數；沒寫就是一直出題 */
  count?: number;
}

export const MODES: Rules[] = [
  { id: 'journey', title: '一日長旅', line: '從清晨飛到深夜，八種玩法輪流來，越飛鳥越多。錯三次就靠岸。', lives: 3 },
  { id: 'rush', title: '六十秒抓鳥', line: '看線索，從鳥群裡抓出來。連對加倍，抓錯扣三秒。', seconds: 60 },
  { id: 'daily', title: '今日八題', line: '每天換一組，所有人題目都一樣，比誰分數高。', count: 8 },
  { id: 'ai', title: '人考 AI', line: '用畫的、用說的，讓 AI 猜出你看到的鳥。', count: 6 },
  { id: 'party', title: '輪流對戰', line: '二到六個人用同一台電腦，每人四題，最後頒獎。可以先自己試玩。', count: 4 },
  { id: 'bank', title: '自訂題庫', line: '用自己的題目。可以匯入 Excel，也可以邊玩邊改。' },
];

/** 可重現的亂數：同一天、同一個種子，出同一組題 */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const dayKey = (d = new Date()) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

/** 主要玩法輪流出的題型。量身長要記數字，不放進來，只留在單練與自訂題庫 */
const ALL: Kind[] = ['catch', 'fog', 'home', 'letters', 'order', 'night', 'draw', 'describe'];
const first = (b: Bird) => b.name.split(',')[0];

/** 依名錄即時出題；同一場不重複同一種鳥，直到用完為止 */
export class Maker {
  private used = new Set<number>();
  private usedLetters = new Set<number>();
  private bag: Kind[] = [];

  constructor(private birds: Bird[], private rnd: () => number = Math.random) {}

  private take(names?: string[]): Bird {
    const ok = this.birds.filter((b) => !names || names.includes(first(b)));
    let pool = ok.filter((b) => !this.used.has(b.id));
    if (!pool.length) {
      ok.forEach((b) => this.used.delete(b.id));
      pool = ok;
    }
    const b = pool[Math.floor(this.rnd() * pool.length)];
    this.used.add(b.id);
    return b;
  }

  /** 八種玩法洗牌後輪流，不會連續出同一種 */
  nextKind(): Kind {
    if (!this.bag.length) this.bag = shuffle(ALL, this.rnd);
    return this.bag.pop()!;
  }

  make(kind: Kind): Question {
    if (kind === 'letters') {
      if (this.usedLetters.size >= LETTERS.length) this.usedLetters.clear();
      const left = LETTERS.map((_, i) => i).filter((i) => !this.usedLetters.has(i));
      const i = left[Math.floor(this.rnd() * left.length)];
      this.usedLetters.add(i);
      return makeQuestion(...LETTERS[i]);
    }
    if (kind === 'order') {
      // 每隻至少比前一隻大兩成，肉眼與常識都分得出來
      const list: Bird[] = [];
      for (const b of shuffle(this.birds, this.rnd)) {
        if (list.every((x) => Math.max(x.cm, b.cm) / Math.min(x.cm, b.cm) >= 1.22)) list.push(b);
        if (list.length === 4) break;
      }
      return makeQuestion('由小排到大', list.sort((a, b) => a.cm - b.cm).map(first).join('<'));
    }
    if (kind === 'home') {
      // 五隻鳥至少來自三種棲地，同一種棲地最多兩隻
      const places = shuffle(Object.keys(HOMES), this.rnd);
      const list = [0, 1, 2, 3, 0].map((i, k) => this.take(HOMES[places[k === 4 && this.rnd() < 0.5 ? 4 : i]]));
      return makeQuestion('送牠們回到常住的地方', shuffle(list, this.rnd).map(first).join('/'));
    }
    const b = this.take(kind === 'draw' ? DRAWABLE : kind === 'night' || kind === 'describe' ? STRIKING : undefined);
    const name = first(b);
    if (kind === 'fog') return makeQuestion('', name);
    if (kind === 'size') return makeQuestion(`從嘴尖到尾端，${name}的體長約＿＿公分。`, String(b.cm), name);
    if (kind === 'night') return makeQuestion(`點燈找到黑夜裡的${name}`, name);
    if (kind === 'draw') return makeQuestion(`畫出${name}的樣子`, name);
    if (kind === 'describe') return makeQuestion('形容這隻鳥，讓 AI 猜出來', name);
    return makeQuestion(`${b.clue}的是＿＿。`, name);
  }
}

/** 某個模式第 i 題的題型；null 代表由洗牌決定 */
export function kindFor(mode: ModeId, i: number): Kind | null {
  if (mode === 'rush') return i % 5 === 4 ? 'night' : 'catch';
  if (mode === 'ai') return i % 2 ? 'describe' : 'draw';
  return null;
}

/** 畫面上放幾隻鳥：先少後多 */
export function crowdFor(mode: ModeId, i: number, total: number): number {
  if (mode === 'rush') return Math.min(40, 12 + Math.floor(i / 2) * 2);
  if (mode === 'journey') return Math.min(total, 18 + i * 4);
  return mode === 'bank' ? 60 : 30;
}

/** 連對加成：第二題起每題多一成，最多兩倍 */
export const comboFactor = (combo: number) => 1 + Math.min(10, Math.max(0, combo - 1)) * 0.1;

/** 天色隨旅程前進：清晨五點出發，每題過一個半小時 */
export const hourFor = (i: number) => (5.5 + i * 1.5) % 24;

// ---------- 圖鑑與排行榜 ----------

const RANKS: [number, string][] = [[0, '剛破殼'], [5, '雛鳥'], [15, '學飛中'], [35, '亞成鳥'], [65, '成鳥'], [95, '領頭鳥'], [125, '萬羽歸心']];
export const rankOf = (seen: number) => [...RANKS].reverse().find(([n]) => seen >= n)![1];
/** 下一個稱號，全部認識後沒有 */
export const nextRank = (seen: number) => RANKS.find(([n]) => n > seen);

export interface Entry {
  name: string;
  score: number;
  /** 今日八題用日期分開排 */
  day: string;
}

const SEEN = 'wanyu.seen.v1';
const SCORES = 'wanyu.scores.v1';
const KEEP = 10;

/** 存在這台電腦的紀錄；內容可能被改壞，讀取時逐筆檢查 */
export class Records {
  readonly seen = new Set<string>();
  private scores: Record<string, Entry[]> = {};

  constructor(private store: Pick<Storage, 'getItem' | 'setItem'>) {
    const seen = this.read(SEEN);
    if (Array.isArray(seen)) seen.filter((x) => typeof x === 'string' && /^\d{3}$/.test(x)).forEach((x) => this.seen.add(x));
    const scores = this.read(SCORES);
    if (scores && typeof scores === 'object') {
      for (const { id } of MODES) {
        const list = (scores as Record<string, unknown>)[id];
        if (Array.isArray(list)) this.scores[id] = list.filter((e): e is Entry => !!e && typeof e.name === 'string' && Number.isFinite(e.score) && typeof e.day === 'string').slice(0, KEEP * 8);
      }
    }
  }

  private read(key: string): unknown {
    try {
      return JSON.parse(this.store.getItem(key) ?? 'null');
    } catch {
      return null;
    }
  }

  private write(key: string, value: unknown) {
    try {
      this.store.setItem(key, JSON.stringify(value));
    } catch { /* 不允許儲存時，紀錄只留在這個分頁 */ }
  }

  meet(no: string): boolean {
    if (this.seen.has(no)) return false;
    this.seen.add(no);
    this.write(SEEN, [...this.seen]);
    return true;
  }

  top(mode: ModeId, day = dayKey()): Entry[] {
    const list = this.scores[mode] ?? [];
    return (mode === 'daily' ? list.filter((e) => e.day === day) : list).slice(0, KEEP);
  }

  /** 回傳名次，從 1 開始 */
  add(mode: ModeId, name: string, score: number, day = dayKey()): number {
    const e: Entry = { name: name.trim().slice(0, 12) || '無名氏', score, day };
    const list = [...(this.scores[mode] ?? []), e].sort((a, b) => b.score - a.score);
    this.scores[mode] = list.slice(0, KEEP * 8);
    this.write(SCORES, this.scores);
    return this.top(mode, day).indexOf(e) + 1 || KEEP + 1;
  }
}
