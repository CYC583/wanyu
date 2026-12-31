import type { Bird } from './types';

/** 題庫：一列一題，欄位與匯入檔相同。空格寫成 ＿＿ 或兩個以上底線。 */
export interface Question {
  id: string;
  /** 題目，空白代表「撥霧認鳥」 */
  text: string;
  /** 可接受多個答案，用 / 分隔 */
  answer: string;
  /** 作答時畫面上的鳥，可留空，會從題目或答案推斷 */
  bird: string;
  /** 答完顯示的解說，可留空 */
  note: string;
}

export type Kind = 'fog' | 'catch' | 'size' | 'letters' | 'order' | 'night' | 'draw' | 'describe' | 'home';
export const KIND_NAMES: Record<Kind, string> = {
  fog: '撥霧認鳥', catch: '抓鳥進空格', size: '拉皮尺量身長', letters: '撈字填空',
  order: '由小排到大', night: '點燈找鳥', draw: '默畫給 AI 看', describe: '形容給 AI 猜', home: '送鳥回家',
};
/** 題目以這些字開頭、答案是鳥名，就用對應的方式作答 */
const OPENERS: [RegExp, Kind][] = [[/^點燈/, 'night'], [/^畫/, 'draw'], [/^形容/, 'describe'], [/^送/, 'home']];
export const BLANK = /[_＿﹍]{2,}|（\s*）|\(\s*\)/;
export const COLUMNS = ['題目', '答案', '鳥', '解說'] as const;
export const MAX_QUESTIONS = 300;
const MAX_TEXT = 200;

const norm = (s: string) => s.normalize('NFKC').replace(/[\s，。、,.「」『』]/g, '').toLowerCase();
export const answersOf = (q: Question) => q.answer.split(/[/／|]/).map((s) => s.trim()).filter(Boolean);

export function findBird(birds: Bird[], name: string): Bird | undefined {
  const n = norm(name);
  return n ? birds.find((b) => b.no === n || b.name.split(',').some((x) => norm(x) === n)) : undefined;
}

/** 題目裡提到的鳥，取最長的名字（「大白鷺」優先於「白鷺」） */
function mentioned(birds: Bird[], text: string): Bird | undefined {
  return birds.filter((b) => b.name.split(',').some((n) => text.includes(n))).sort((a, b) => b.name.length - a.name.length)[0];
}

export function subjectOf(q: Question, birds: Bird[]): Bird | undefined {
  return findBird(birds, q.bird) ?? findBird(birds, answersOf(q)[0] ?? '') ?? mentioned(birds, q.text);
}

const numberOf = (s: string) => (/^\d+(\.\d+)?(公分|cm)?$/i.test(s.trim().normalize('NFKC')) ? parseFloat(s.normalize('NFKC')) : NaN);

/** 「翠鳥<夜鷺<蒼鷺」→ 由小到大的鳥；不是這種寫法或有不認得的鳥就回傳 null */
export function orderOf(q: Question, birds: Bird[]): Bird[] | null {
  const parts = q.answer.split(/[<＜]/);
  if (parts.length < 2) return null;
  const list = parts.map((n) => findBird(birds, n));
  return list.every((b): b is Bird => !!b) ? list : null;
}

/** 送鳥回家：答案裡的每一隻鳥，棲地依名錄 */
export const homeBirds = (q: Question, birds: Bird[]) => answersOf(q).map((n) => findBird(birds, n)).filter((b): b is Bird => !!b);

export function kindOf(q: Question, birds: Bird[]): Kind {
  const first = answersOf(q)[0] ?? '';
  if (!q.text.trim()) return 'fog';
  if (/[<＜]/.test(q.answer)) return 'order';
  const opener = OPENERS.find(([re]) => re.test(q.text.trim()));
  if (opener && !BLANK.test(q.text) && findBird(birds, first)) return opener[1];
  if (findBird(birds, first)) return 'catch';
  if (numberOf(first) > 0 && numberOf(first) <= 200 && subjectOf(q, birds) && /公分|cm|體長/i.test(q.text)) return 'size';
  return 'letters';
}

/** 回傳需要修正的問題；空字串代表可以使用 */
export function problemOf(q: Question, birds: Bird[]): string {
  const first = answersOf(q)[0];
  if (!first) return '還沒填答案';
  if (!q.text.trim()) return findBird(birds, first) ? '' : '題目留空時，答案要填名錄裡的鳥名';
  const kind = kindOf(q, birds);
  if (kind === 'order') {
    const list = orderOf(q, birds);
    if (!list) return '排大小的答案要像「翠鳥<夜鷺<蒼鷺」，每個都是名錄裡的鳥';
    if (list.length < 3 || list.length > 5 || new Set(list).size < list.length) return '排大小一次要放 3 到 5 種不同的鳥';
    return list.every((b, i) => !i || b.cm > list[i - 1].cm) ? '' : `名錄的體長不是這個順序：${list.map((b) => `${b.name.split(',')[0]} ${b.cm}`).join('、')} 公分`;
  }
  if (kind === 'home') {
    const list = homeBirds(q, birds);
    if (list.length < answersOf(q).length) return '送鳥回家的答案要像「翠鳥/五色鳥/野鴿」，每個都是名錄裡的鳥';
    return list.length < 2 || list.length > 6 || new Set(list).size < list.length ? '送鳥回家一次要放 2 到 6 種不同的鳥' : '';
  }
  if (kind === 'night' || kind === 'draw' || kind === 'describe') return '';
  if (!BLANK.test(q.text)) return '題目裡要有空格，請輸入 ＿＿';
  if (q.bird.trim() && !findBird(birds, q.bird)) return `名錄裡沒有「${q.bird.trim()}」`;
  if (kind === 'letters' && [...first].length > 8) return '答案最多 8 個字，才撈得完';
  return '';
}

export function isRight(q: Question, given: string, birds: Bird[]): boolean {
  const g = norm(given);
  if (!g) return false;
  const target = ['catch', 'fog', 'night'].includes(kindOf(q, birds)) ? findBird(birds, answersOf(q)[0]) : undefined;
  if (target) return findBird(birds, given)?.id === target.id;
  const bare = (s: string) => norm(s).replace(/色$/, '');
  return answersOf(q).some((a) => bare(a) === bare(g));
}

/** 拉大小的得分：誤差 10% 內滿分，30% 以上 0 分 */
export function sizeScore(given: number, answer: number): number {
  const err = Math.abs(given - answer) / answer;
  if (err <= 0.1) return 100;
  return err >= 0.3 ? 0 : Math.round((100 * (0.3 - err)) / 0.2);
}

export const sizeAnswer = (q: Question) => numberOf(answersOf(q)[0]);

export function shuffle<T>(list: T[], rnd: () => number = Math.random): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 水面上漂的字：答案的每個字，加上取自名錄的干擾字 */
export function letterPool(answer: string, birds: Bird[], count = 14, rnd: () => number = Math.random): string[] {
  const need = [...answer];
  const others = [...new Set(birds.map((b) => b.name + b.desc).join(''))].filter((c) => /\p{Script=Han}/u.test(c) && !need.includes(c));
  return shuffle([...need, ...shuffle(others, rnd).slice(0, Math.max(4, count - need.length))], rnd);
}

/** CSV（含引號、跨行）→ 列 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',' || c === '\t') {
      rows[rows.length - 1].push(cell);
      cell = '';
    } else if (c === '\n') {
      rows[rows.length - 1].push(cell);
      cell = '';
      rows.push([]);
    } else if (c !== '\r') cell += c;
  }
  rows[rows.length - 1].push(cell);
  return rows;
}

/** 開頭是 = + - @（含全形、前面有空白）的內容會被 Excel 當公式，匯出時擋掉 */
const cellOut = (s: string) => {
  const safe = /^\s*[=+\-@＝＋－＠]/.test(s) ? `'${s}` : s;
  return /[",\r\n\t]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function toCsv(list: Question[]): string {
  return `\uFEFF${[COLUMNS.join(','), ...list.map((q) => [q.text, q.answer, q.bird, q.note].map(cellOut).join(','))].join('\r\n')}\r\n`;
}

let made = 0;
export const newId = () => `${Date.now().toString(36)}-${(made++).toString(36)}`;
export const makeQuestion = (text: string, answer: string, bird = '', note = ''): Question => ({ id: newId(), text, answer, bird, note });

/** 表格 → 題目。第一列要有「答案」欄；找不到就說明怎麼改 */
export function fromTable(rows: unknown[][]): Question[] {
  const at = rows.findIndex((r) => r.some((c) => String(c ?? '').trim() === '答案'));
  if (at < 0) throw new Error('找不到「答案」欄。第一列請放欄名：題目、答案、鳥、解說。');
  const head = rows[at].map((c) => String(c ?? '').trim());
  const col = COLUMNS.map((n) => head.indexOf(n));
  const get = (r: unknown[], i: number) => (col[i] < 0 ? '' : String(r[col[i]] ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]+/g, ' ').trim().slice(0, MAX_TEXT));
  const list = rows
    .slice(at + 1)
    .map((r) => makeQuestion(get(r, 0), get(r, 1), get(r, 2), get(r, 3)))
    .filter((q) => q.text || q.answer);
  if (!list.length) throw new Error('檔案裡沒有題目。');
  if (list.length > MAX_QUESTIONS) throw new Error(`一次最多 ${MAX_QUESTIONS} 題，這個檔案有 ${list.length} 題。`);
  return list;
}

/** 排大小：看有幾對鳥的先後是對的 */
export function orderScore(given: number[], birds: Bird[]): number {
  let good = 0;
  let all = 0;
  for (let i = 0; i < given.length; i++) {
    for (let j = i + 1; j < given.length; j++) {
      all++;
      if (birds[given[i]].cm <= birds[given[j]].cm) good++;
    }
  }
  if (good === all) return 100;
  const part = good / all;
  return part <= 0.5 ? 0 : Math.round((part - 0.5) * 120);
}

export const DEFAULTS: [string, string, string?, string?][] = [
  ['＿＿的嘴長而扁，末端寬如湯匙，覓食時在水中左右掃動。', '黑面琵鷺'],
  ['點燈找到黑夜裡的領角鴞', '領角鴞'],
  ['送牠們回到常住的地方', '翠鳥/五色鳥/反嘴鴴/野鴿/環頸雉'],
  ['由小排到大', '翠鳥<白頭翁<夜鷺<蒼鷺'],
  ['琵嘴鴨的嘴寬扁，前端展開如＿＿。', '琵琶', '琵嘴鴨'],
  ['', '高蹺鴴'],
  ['畫出大杓鷸的樣子', '大杓鷸'],
  ['春天在騎樓下用泥土築碗形巢的是＿＿。', '家燕'],
  ['形容這隻鳥，讓 AI 猜出來', '翠鳥'],
  ['水雉能在＿＿和睡蓮的浮葉上行走。', '菱角', '水雉'],
  ['大冠鷲專門捕食＿＿類。', '蛇', '大冠鷲'],
  ['俯衝時速可以超過三百公里的是＿＿。', '遊隼'],
  ['', '五色鳥'],
  ['由小排到大', '綠繡眼<小環頸鴴<喜鵲<鸕鶿'],
  ['點燈找到黑夜裡的翠翼鳩', '翠翼鳩'],
  ['紅嘴黑鵯在布農族傳說中為族人取回＿＿。', '火種', '紅嘴黑鵯'],
  ['畫出高蹺鴴的樣子', '高蹺鴴'],
  ['在公園草地拉蚯蚓，外號「大笨鳥」的是＿＿。', '黑冠麻鷺'],
  ['形容這隻鳥，讓 AI 猜出來', '黑面琵鷺'],
  ['送牠們回到常住的地方', '水雉/臺灣藍鵲/裏海燕鷗/戴勝/黑冠麻鷺'],
];
export const defaultBank = () => DEFAULTS.map(([t, a, b, n]) => makeQuestion(t, a, b, n));

const KEY = 'wanyu.bank.v1';
const isQuestion = (q: unknown): q is Question =>
  !!q && typeof q === 'object' && (['id', 'text', 'answer', 'bird', 'note'] as const).every((k) => typeof (q as Record<string, unknown>)[k] === 'string');

export class BankStore {
  list: Question[];
  private listeners: (() => void)[] = [];

  constructor() {
    this.list = this.read() ?? defaultBank();
    // 另一個視窗改題，這裡立刻更新
    addEventListener('storage', (e) => {
      if (e.key !== KEY) return;
      this.list = this.read() ?? defaultBank();
      this.listeners.forEach((f) => f());
    });
  }

  private read(): Question[] | null {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
      return Array.isArray(v) && v.every(isQuestion) ? v.slice(0, MAX_QUESTIONS) : null;
    } catch {
      return null;
    }
  }

  onChange(f: () => void) {
    this.listeners.push(f);
  }

  /** 回傳 false 代表瀏覽器不讓網站存資料，改動只在這個分頁有效 */
  save(list: Question[]): boolean {
    this.list = list;
    this.listeners.forEach((f) => f());
    try {
      localStorage.setItem(KEY, JSON.stringify(list));
      return true;
    } catch {
      return false;
    }
  }
}
