import { BLANK, KIND_NAMES, answersOf, findBird, homeBirds, isRight, kindOf, letterPool, makeQuestion, orderOf, orderScore, problemOf, shuffle, sizeAnswer, sizeScore, subjectOf, type BankStore, type Kind, type Question } from './bank';
import { h } from './dom';
import { HABITATS } from './habitat';
import { HOMES } from './questions';
import { MODES, Maker, comboFactor, crowdFor, dayKey, hourFor, kindFor, rankOf, seeded, type Records, type Rules } from './modes';
import type { Mask } from './silhouette';
import { SketchPad } from './sketch';
import { DUSK } from './sky';
import { sound } from './sound';
import type { Bird } from './types';

export type View =
  | { k: 'idle' }
  | { k: 'fog'; bird: number }
  | { k: 'focus'; bird: number; guess?: number }
  | { k: 'catch'; bird: number; crowd: number[] }
  | { k: 'night'; bird: number; crowd: number[] }
  /** 皮尺兩端 p、q，單位是公分，從畫面左緣算起 */
  | { k: 'size'; bird: number; p: number; q: number; max: number; guess?: number }
  | { k: 'order'; ids: number[]; real: boolean }
  /** put：已經送到家的鳥與棲地；sel：點選中的鳥 */
  | { k: 'home'; ids: number[]; put: Map<number, string>; sel: number }
  | { k: 'draw'; bird: number; ids: number[] };

export const WIPE_W = 16;
export const WIPE_H = 12;
const TRIES = 2;
const shortName = (b: Bird) => b.name.split(',')[0];
const PRACTICE: Rules = { id: 'bank', title: '單練', line: '', count: 8 };
const HOW: Record<Kind, string> = {
  catch: '看線索找到牠，拖進空格',
  size: '體長從嘴尖量到尾端。按住水面往旁邊拉，拉出牠的長度',
  home: '把鳥拖回牠常住的地方；也可以先點鳥、再點地方',
  letters: '從水面撈字，填滿空格',
  fog: '在霧上來回擦，看出來就撈字作答',
  order: '拖動鳥交換位置，左邊最小、右邊最大',
  night: '燈跟著你走。找到牠，點一下',
  draw: '憑記憶畫出外形，AI 會邊看邊猜',
  describe: '用自己的話形容牠，不能說出鳥名',
};

/** 棲地的線稿，粒子鳥會站在上面 */
const SCENES: Record<string, string> = {
  河口鹽田: 'M0 44H120M0 54H120M34 44L22 60M62 44V60M90 44l12 16M12 44l9-11 9 11M72 44l7-8 7 8',
  水田與水邊: 'M0 50q8-5 16 0t16 0 16 0 16 0 16 0 16 0 16 0 16 0M12 48V20M12 32l-6-8M12 36l7-9M20 48V28M104 48V18M104 30l-7-8M104 36l6-8M96 48V30',
  草地農田: 'M0 54H120M8 54q2-16-4-24M12 54q0-18 6-26M16 54q2-10 9-14M96 54q2-16-5-24M101 54q0-18 6-27M106 54q2-9 8-13M46 54q1-9-3-13M50 54q0-10 5-15M70 54q1-7-3-11M74 54q0-8 5-12',
  樹林灌叢: 'M0 54H120M20 54V36M20 38a14 14 0 1 1 .1 0M100 54V32M100 34a15 15 0 1 1 .1 0M48 54a11 11 0 0 1 22 0M20 46l6-5M100 44l-6-5',
  城鎮公園: 'M0 54H120M8 54V26h18v28M26 54V14h16v40M13 33h3M13 41h3M31 22h3M31 30h3M31 38h3M88 54V26h22v28M94 34h3M102 34h3M94 42h3M102 42h3M56 54v-8h20v8M53 46h26M56 38h20',
  空曠高處: 'M0 54H120M16 54V8M6 15h20M104 54V8M94 15h20M8 15Q60 32 96 15M24 15Q66 30 112 15',
};
const TOWN_ORDER = Object.keys(HOMES);

interface Player {
  name: string;
  score: number;
  combo: number;
}

interface Host {
  birds: Bird[];
  root: HTMLElement;
  bank: BankStore;
  records: Records;
  /** 擺出這一題的畫面 */
  show(view: View): void;
  /** 只更新位置，不重排 */
  adjust(view: View): void;
  /** 換天色 */
  hour(h: number): void;
  /** 從這隻鳥身上擴散衝擊波 */
  burst(bird: number): void;
  /** 由像到不像排出全部的鳥 */
  rankSketch(mask: Mask): Promise<number[] | null>;
  rankText(text: string): Promise<number[]>;
  edit(): void;
  /** met：在圖鑑裡剛答對的鳥 */
  leave(met?: number): void;
  hands(): void;
  handsOn(): boolean;
  openBird(id: number): void;
}

/** 測驗：八種作答方式、六種玩法。沒有選擇題 */
export class Quiz {
  view: View = { k: 'idle' };
  wipe = new Float32Array(WIPE_W * WIPE_H);
  pad: SketchPad | null = null;
  private rules: Rules = MODES[0];
  /** 從圖鑑點剪影進來，只考這一隻 */
  private target = -1;
  private practice: Kind | null = null;
  private maker!: Maker;
  private queue: Question[] = [];
  private at = 0;
  private players: Player[] = [];
  private lives = 0;
  private left = 0;
  private timer = 0;
  private tries = 0;
  private hinted = false;
  private done = true;
  private picked: { char: string; tile: HTMLButtonElement }[] = [];
  private missed = new Set<number>();
  private fresh = new Set<number>();
  private running = false;
  private sketchRank: number[] | null = null;
  private lastTick = 0;
  /** 試玩輪流對戰：不計分，玩完回開局頁 */
  private trial = false;
  /** 換題或離開後，晚到的 AI 結果一律作廢 */
  private turnId = 0;

  constructor(private host: Host) {
    host.bank.onChange(() => this.bankChanged());
  }

  get kind(): Kind | null {
    return this.running && !this.done && this.question ? kindOf(this.question, this.host.birds) : null;
  }

  private get question() {
    return this.queue[this.at];
  }

  private get player() {
    return this.players[this.at % this.players.length];
  }

  private usable() {
    return this.host.bank.list.filter((q) => !problemOf(q, this.host.birds));
  }

  // ---------- 選玩法 ----------

  intro() {
    this.stop();
    this.set({ k: 'idle' });
    this.host.hour(DUSK);
    const { records, root, birds } = this.host;
    const n = this.usable().length;
    const rows = MODES.map((m) => {
      const best = records.top(m.id)[0];
      const note = m.id === 'bank' ? (n ? `${n} 題` : '沒有可用的題目') : best ? `最高 ${best.score} 分` : '還沒有紀錄';
      return h('button', { type: 'button', className: 'mode', disabled: m.id === 'bank' && !n, onclick: () => (m.id === 'party' ? this.invite() : this.start(m)) },
        h('b', { textContent: m.title }), h('span', { textContent: m.line }), h('small', { textContent: note }));
    });
    const seen = records.seen.size;
    root.replaceChildren(h('div', { className: 'panel modes' },
      h('h2', { textContent: '想怎麼玩' }),
      h('p', { textContent: `你已經認識 ${seen}／${birds.length} 種鳥，現在是${rankOf(seen)}。答對就會收進圖鑑。` }),
      h('div', { className: 'list' }, ...rows),
      h('h3', { textContent: '單練一種，八題' }),
      h('div', { className: 'near' }, ...(Object.keys(KIND_NAMES) as Kind[]).map((k) => h('button', { type: 'button', className: 'chip', textContent: KIND_NAMES[k], onclick: () => this.start({ ...PRACTICE, title: KIND_NAMES[k] }, ['你'], k) }))),
      h('div', { className: 'row' },
        h('button', { type: 'button', textContent: '編輯題庫', onclick: () => this.host.edit() }),
        h('button', { type: 'button', textContent: '離開', onclick: () => this.host.leave() }))));
    root.querySelector<HTMLElement>('.mode')?.focus({ preventScroll: true });
  }

  private invite() {
    const inputs = Array.from({ length: 6 }, (_, i) => h('input', { type: 'text', maxLength: 8, autocomplete: 'off', placeholder: i < 2 ? `第 ${i + 1} 位` : '可留空', aria: { label: `第 ${i + 1} 位玩家的名字` } }));
    this.host.root.replaceChildren(h('form', { className: 'panel', onsubmit: (e: Event) => {
      e.preventDefault();
      // 前兩位沒填名字也能直接開始
      const names = inputs.map((x, i) => x.value.trim() || (i < 2 ? `第 ${i + 1} 位` : '')).filter(Boolean);
      this.start(MODES.find((m) => m.id === 'party')!, names);
    } },
      h('h2', { textContent: '誰要玩' }),
      h('p', { textContent: '二到六個人。同一輪的作答方式相同，每人四題。' }),
      h('p', { className: 'try' }, '第一次玩？', h('button', { type: 'button', className: 'chip', textContent: '先自己試玩四題，不計分', onclick: () => this.start(MODES.find((m) => m.id === 'party')!, ['試玩'], null, true) })),
      h('div', { className: 'names' }, ...inputs),
      h('div', { className: 'row' },
        h('button', { type: 'submit', className: 'main', textContent: '開始對戰' }),
        h('button', { type: 'button', textContent: '換玩法', onclick: () => this.intro() }),
        h('button', { type: 'button', textContent: '離開', onclick: () => this.host.leave() }))));
    inputs[0].focus({ preventScroll: true });
  }

  /** 圖鑑裡點剪影：撥開霧，認出牠 */
  challenge(id: number) {
    this.start({ id: 'meet', title: '認識一隻鳥', line: '', count: 1 }, ['你'], 'fog', false, id);
  }

  start(rules: Rules, names = ['你'], practice: Kind | null = null, trial = false, target = -1) {
    this.stop();
    this.target = target;
    this.trial = trial;
    this.rules = rules;
    this.practice = practice;
    this.maker = new Maker(this.host.birds, rules.id === 'daily' ? seeded(Number(dayKey())) : Math.random);
    this.players = names.map((name) => ({ name, score: 0, combo: 0 }));
    this.missed.clear();
    this.fresh.clear();
    this.at = 0;
    this.lives = rules.lives ?? 0;
    this.left = rules.seconds ?? 0;
    this.queue = this.fromBank ? this.usable() : [];
    this.running = true;
    this.host.hour(DUSK);
    if (this.left) this.runClock();
    this.next();
  }

  private get fromBank() {
    return this.rules.id === 'bank' && !this.practice;
  }

  private get total() {
    return this.fromBank ? this.queue.length : this.rules.count ? this.rules.count * this.players.length : Infinity;
  }

  stop() {
    this.running = false;
    this.done = true;
    this.turnId++;
    this.pad = null;
    clearInterval(this.timer);
  }

  private runClock() {
    let last = performance.now();
    this.timer = window.setInterval(() => {
      const now = performance.now();
      // 切到別的分頁時不倒數
      if (document.visibilityState === 'visible') this.left -= Math.min(1, (now - last) / 1000);
      last = now;
      this.drawHead();
      if (this.left <= 0) this.finish();
    }, 100);
  }

  private next() {
    if (this.at >= this.total || (this.rules.lives && this.lives <= 0)) return this.finish();
    if (!this.fromBank) {
      const seat = this.at % this.players.length;
      const round = Math.floor(this.at / this.players.length);
      const last = this.queue[this.at - 1];
      const kind = this.practice ?? kindFor(this.rules.id, round) ?? (seat && last ? kindOf(last, this.host.birds) : this.maker.nextKind());
      this.queue[this.at] = this.target < 0 ? this.maker.make(kind) : makeQuestion('', shortName(this.host.birds[this.target]));
    }
    if (this.rules.id === 'journey') this.host.hour(hourFor(this.at));
    if (this.players.length > 1) return this.handOver();
    this.ask();
  }

  private handOver() {
    const p = this.player;
    this.set({ k: 'idle' });
    const go = h('button', { type: 'button', className: 'main', textContent: '我準備好了', onclick: () => this.ask() });
    this.host.root.replaceChildren(h('div', { className: 'panel' },
      h('h2', { textContent: `換${p.name}` }),
      h('p', { textContent: `第 ${Math.floor(this.at / this.players.length) + 1} 輪，${KIND_NAMES[kindOf(this.question, this.host.birds)]}` }),
      this.standings(),
      h('div', { className: 'row' }, go, h('button', { type: 'button', textContent: '看成績', onclick: () => this.finish() }), h('button', { type: 'button', textContent: '離開', onclick: () => this.host.leave() }))));
    go.focus({ preventScroll: true });
  }

  private standings() {
    return h('ol', { className: 'ranks' }, ...[...this.players].sort((a, b) => b.score - a.score).map((p) => h('li', {}, h('span', { textContent: p.name }), h('b', { textContent: `${p.score}` }))));
  }

  // ---------- 成績 ----------

  private finish() {
    const { rules, players, practice } = this;
    const { records, birds, root } = this.host;
    this.stop();
    if (this.target >= 0) return this.host.leave(this.fresh.has(this.target) ? this.target : undefined);
    this.set({ k: 'idle' });
    sound.finish();
    const party = players.length > 1;
    if (this.trial) return this.trialOver();
    const best = [...players].sort((a, b) => b.score - a.score);
    const chips = (ids: Iterable<number>) => h('div', { className: 'near' }, ...[...ids].slice(0, 12).map((id) => h('button', { type: 'button', className: 'chip', textContent: shortName(birds[id]), onclick: () => this.host.openBird(id) })));
    const board = h('div', { className: 'board' });
    const ranked = !party && !practice && rules.id !== 'bank' && players[0].score > 0;
    const drawBoard = (mark = 0) => board.replaceChildren(
      ...(records.top(rules.id).length ? [h('h3', { textContent: rules.id === 'daily' ? '今天的排行' : '這台電腦的排行' }), h('ol', { className: 'ranks' }, ...records.top(rules.id).slice(0, 5).map((e, i) => h('li', { className: i + 1 === mark ? 'me' : '' }, h('span', { textContent: e.name }), h('b', { textContent: `${e.score}` }))))] : []));
    const name = h('input', { type: 'text', maxLength: 12, autocomplete: 'off', placeholder: '你的名字', aria: { label: '排行榜上的名字' } });
    const sign = h('form', { className: 'sign', onsubmit: (e: Event) => {
      e.preventDefault();
      const place = records.add(rules.id, name.value, players[0].score);
      sign.replaceWith(h('p', { textContent: place <= 5 ? `第 ${place} 名。` : `已記錄，目前第 ${place} 名。` }));
      drawBoard(place);
    } }, name, h('button', { type: 'submit', textContent: '登上排行榜' }));
    if (!party) drawBoard();
    const tied = best.filter((p) => p.score === best[0].score);
    root.replaceChildren(h('div', { className: 'panel' },
      h('h2', { textContent: party ? (tied.length > 1 ? `${tied.map((p) => p.name).join('、')}平手` : `${best[0].name}贏了`) : `${players[0].score} 分` }),
      party ? this.standings() : h('p', { textContent: `${rules.title}，答了 ${this.at} 題。` }),
      ranked && sign,
      board,
      this.fresh.size > 0 && h('h3', { textContent: `新收進圖鑑 ${this.fresh.size} 種，現在是${rankOf(records.seen.size)}` }),
      this.fresh.size > 0 && chips(this.fresh),
      this.missed.size > 0 && h('h3', { textContent: '這幾種再看一次' }),
      this.missed.size > 0 && chips(this.missed),
      h('div', { className: 'row' },
        h('button', { type: 'button', className: 'main', textContent: '再玩一次', onclick: () => this.start(rules, players.map((p) => p.name), practice) }),
        h('button', { type: 'button', textContent: '換玩法', onclick: () => this.intro() }),
        h('button', { type: 'button', textContent: '離開', onclick: () => this.host.leave() }))));
    root.querySelector<HTMLElement>(ranked ? '.sign input' : '.main')?.focus({ preventScroll: true });
  }

  private trialOver() {
    this.host.root.replaceChildren(h('div', { className: 'panel' },
      h('h2', { textContent: '試玩結束' }),
      h('p', { textContent: `答了 ${this.at} 題，這次不計入排行榜。準備好就找人一起玩。` }),
      h('div', { className: 'row' },
        h('button', { type: 'button', className: 'main', textContent: '邀人對戰', onclick: () => this.invite() }),
        h('button', { type: 'button', textContent: '再試玩一次', onclick: () => this.start(this.rules, ['試玩'], null, true) }),
        h('button', { type: 'button', textContent: '離開', onclick: () => this.host.leave() }))));
    this.host.root.querySelector<HTMLElement>('.main')!.focus({ preventScroll: true });
  }

  /** 題庫被改動：進行中的題目原地換成新內容 */
  private bankChanged() {
    if (!this.running) {
      if (this.host.root.querySelector('.modes')) this.intro();
      return;
    }
    if (!this.fromBank) return;
    const fresh = this.usable();
    const current = this.question;
    const past = this.queue.slice(0, this.at + (this.done ? 1 : 0));
    const seen = new Set(past.map((q) => q.id));
    const rest = fresh.filter((q) => !seen.has(q.id));
    this.queue = [...past, ...rest];
    if (this.done) return;
    const same = fresh.find((q) => q.id === current.id);
    if (same) {
      this.queue = [...past, same, ...rest.filter((q) => q.id !== same.id)];
      if (JSON.stringify(same) !== JSON.stringify(current)) this.ask();
    } else if (this.at >= this.queue.length) this.finish();
    else this.ask();
  }

  private set(view: View) {
    this.view = view;
    this.host.show(view);
  }

  // ---------- 出題 ----------

  private ask() {
    const { birds, root } = this.host;
    const q = this.question;
    const kind = kindOf(q, birds);
    this.turnId++;
    this.done = false;
    this.tries = 0;
    this.hinted = false;
    this.strays = 0;
    this.picked = [];
    this.pad = null;
    this.sketchRank = null;
    this.wipe.fill(0);
    const hasBlank = kind === 'fog' || BLANK.test(q.text);
    const [before, after] = kind === 'fog' ? ['霧裡的鳥是', '。'] : q.text.split(BLANK, 2);
    const blank = h('span', { className: `blank ${kind}`, hidden: !hasBlank });
    const act = h('div', { className: `act ${kind}` });
    const hint: HTMLButtonElement = h('button', { type: 'button', className: 'hint', textContent: '提示', hidden: kind === 'describe' || kind === 'size', onclick: () => this.hint(hint) });
    root.replaceChildren(
      h('div', { className: 'ask' },
        h('div', { className: 'head' },
          h('span', { className: 'score' }),
          hint,
          h('button', { type: 'button', textContent: '手勢', data: { hand: '' }, aria: { pressed: String(this.host.handsOn()) }, onclick: () => this.host.hands() }),
          h('button', { type: 'button', textContent: '結束', onclick: () => (this.at || this.players[0].score || this.target >= 0 ? this.finish() : this.intro()) })),
        this.rules.seconds ? h('progress', { className: 'clock', max: this.rules.seconds, value: this.left, aria: { label: '剩餘時間' } }) : null,
        h('p', { className: 'sentence' }, before ?? '', blank, after ?? ''),
        h('p', { className: 'tell', role: 'status', textContent: HOW[kind] })),
      act);
    this.drawHead();
    const subject = subjectOf(q, birds);

    if (kind === 'catch' || kind === 'night') {
      const bird = findBird(birds, answersOf(q)[0])!.id;
      if (kind === 'catch') act.append(this.typing('也可以直接輸入鳥名'));
      this.set({ k: kind, bird, crowd: this.crowd(bird) });
    } else if (kind === 'size') {
      const real = sizeAnswer(q);
      const max = real <= 25 ? 60 : real <= 55 ? 100 : 160;
      const ok = h('button', { type: 'button', className: 'solid', textContent: '量好了', disabled: true, onclick: () => this.submitSize() });
      act.append(ok);
      this.set({ k: 'size', bird: subject!.id, p: max * 0.62, q: max * 0.62 + 4, max });
      this.drawTape();
    } else if (kind === 'order') {
      const right = orderOf(q, birds)!.map((b) => b.id);
      let ids = shuffle(right);
      // 一開始就排好的話沒得玩
      if (orderScore(ids, birds) === 100) ids = [...right].reverse();
      act.append(h('button', { type: 'button', className: 'solid', textContent: '排好了', onclick: () => this.submitOrder() }));
      this.set({ k: 'order', ids, real: false });
    } else if (kind === 'home') {
      const ids = homeBirds(q, birds).map((b) => b.id);
      const need = new Set([...TOWN_ORDER, ...ids.map((i) => birds[i].habitat)]);
      act.append(h('div', { className: 'homes' }, ...HABITATS.filter((n) => need.has(n)).map((n) => {
        const pic = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        pic.setAttribute('viewBox', '0 0 120 60');
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', SCENES[n]);
        pic.append(path);
        const el = h('button', { type: 'button', className: 'homeland', data: { home: n }, onclick: () => {
          if (this.view.k === 'home' && this.view.sel >= 0) this.settleIn(this.view.sel, n);
          else this.tell('先點一隻鳥，再點牠住的地方');
        } }, h('b', { textContent: n }), h('small'));
        el.prepend(pic);
        return el;
      })));
      this.set({ k: 'home', ids, put: new Map(), sel: -1 });
    } else if (kind === 'draw') this.askDraw(act, findBird(birds, answersOf(q)[0])!.id);
    else if (kind === 'describe') {
      const input = h('input', { type: 'text', maxLength: 80, autocomplete: 'off', placeholder: '例如：嘴巴很長，腳是紅色的', aria: { label: '形容這隻鳥' } });
      const send = h('button', { type: 'submit', textContent: '讓 AI 猜' });
      act.append(h('form', { className: 'typing wide', onsubmit: (e: Event) => {
        e.preventDefault();
        if (input.value.trim()) void this.submitWords(input.value.trim(), send);
      } }, input, send));
      this.set({ k: 'focus', bird: findBird(birds, answersOf(q)[0])!.id });
      input.focus({ preventScroll: true });
    } else {
      const answer = kind === 'fog' ? shortName(findBird(birds, answersOf(q)[0])!) : answersOf(q)[0];
      const n = [...answer].length;
      blank.append(...Array.from({ length: n }, (_, i) => h('button', { type: 'button', className: 'slot', aria: { label: `第 ${i + 1} 格，空的` }, onclick: () => this.unpick(i) })));
      act.append(
        h('div', { className: 'pool', role: 'group', ariaLabel: '漂浮的字' },
          ...letterPool(answer, birds, Math.max(14, n + 9)).map((char, i) => {
            const tile = h('button', { type: 'button', className: 'tile', textContent: char, style: `--d:${(-i * 0.73).toFixed(2)}s;--y:${((i * 7919) % 17) - 8}px` });
            tile.onclick = () => this.pick(char, tile, n);
            return tile;
          })),
        this.typing('也可以直接打字'));
      this.set(kind === 'fog' ? { k: 'fog', bird: findBird(birds, answersOf(q)[0])!.id } : subject ? { k: 'focus', bird: subject.id } : { k: 'idle' });
    }
  }

  /** 正確的鳥、兩隻長得像的，加上隨機的其他鳥 */
  private crowd(bird: number): number[] {
    const { birds } = this.host;
    const like = birds[bird].near.slice(0, 2);
    const rest = shuffle(birds.map((b) => b.id).filter((i) => i !== bird && !like.includes(i)));
    return [bird, ...like, ...rest].slice(0, crowdFor(this.rules.id, this.at, birds.length));
  }

  private drawHead() {
    const el = this.host.root.querySelector('.score');
    if (!el || !this.players.length) return;
    const { score, combo, name } = this.player;
    const parts = [
      this.players.length > 1 ? name : this.rules.title,
      this.rules.seconds ? `${Math.max(0, Math.ceil(this.left))} 秒` : Number.isFinite(this.total) ? `${this.at + 1}／${this.total}` : `第 ${this.at + 1} 題`,
      `${score} 分`,
    ];
    if (this.rules.lives) parts.push(`還有 ${this.lives} 次機會`);
    const text = parts.join('　');
    if (el.firstChild?.textContent !== text || el.childNodes.length !== (combo > 1 ? 2 : 1)) {
      el.replaceChildren(h('span', { textContent: text }), ...(combo > 1 ? [h('b', { className: 'combo', textContent: `連對 ${combo}` })] : []));
    }
    const clock = this.host.root.querySelector<HTMLProgressElement>('.clock');
    if (clock) clock.value = Math.max(0, this.left);
  }

  private typing(label: string) {
    const input = h('input', { type: 'text', maxLength: 20, autocomplete: 'off', spellcheck: false, placeholder: label, aria: { label } });
    return h('form', { className: 'typing', onsubmit: (e: Event) => {
      e.preventDefault();
      if (input.value.trim()) this.judge(input.value);
    } }, input, h('button', { type: 'submit', textContent: '送出' }));
  }

  private tell(text: string) {
    const el = this.host.root.querySelector('.tell');
    if (el) el.textContent = text;
  }

  /** 提示：每題一次，分數打七折 */
  private hint(btn: HTMLButtonElement) {
    if (this.done || this.hinted) return;
    this.hinted = true;
    btn.disabled = true;
    const { birds } = this.host;
    const v = this.view;
    const q = this.question;
    const cost = '這題分數打七折。';
    if (v.k === 'catch') {
      const keep = Math.max(4, Math.ceil(v.crowd.length / 3));
      this.set({ ...v, crowd: v.crowd.slice(0, keep) });
      this.tell(`只留下 ${keep} 隻。${cost}`);
    } else if (v.k === 'order') {
      const small = Math.min(...v.ids.map((i) => birds[i].cm));
      this.tell(`最小的是${shortName(birds[v.ids.find((i) => birds[i].cm === small)!])}。${cost}`);
    } else if (v.k === 'home') {
      const id = v.ids.find((i) => !v.put.has(i))!;
      this.tell(`${shortName(birds[id])}住在${birds[id].habitat}。${cost}`);
    } else if (v.k === 'night' || v.k === 'draw' || v.k === 'fog') this.tell(`${birds[v.bird].clue}。${cost}`);
    else this.tell(`第一個字是「${[...answersOf(q)[0]][0]}」。${cost}`);
  }

  // ---------- 撈字 ----------

  private pick(char: string, tile: HTMLButtonElement, n: number) {
    if (this.done || this.picked.length >= n || this.picked.some((p) => p.tile === tile)) return;
    this.picked.push({ char, tile });
    sound.pick(this.picked.length);
    const slot = this.host.root.querySelectorAll<HTMLElement>('.slot')[this.picked.length - 1];
    const a = tile.getBoundingClientRect();
    const b = slot.getBoundingClientRect();
    this.drawSlots();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      slot.animate([{ transform: `translate(${a.x + a.width / 2 - b.x - b.width / 2}px,${a.y - b.y}px) scale(1.25)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    if (this.picked.length === n) setTimeout(() => this.picked.length === n && !this.done && this.judge(this.picked.map((p) => p.char).join('')), 480);
  }

  private unpick(i: number) {
    if (this.done || i >= this.picked.length) return;
    this.picked.splice(i, 1);
    this.drawSlots();
  }

  private drawSlots() {
    this.host.root.querySelectorAll<HTMLElement>('.slot').forEach((el, i) => {
      const c = this.picked[i]?.char ?? '';
      el.textContent = c;
      el.setAttribute('aria-label', c ? `第 ${i + 1} 格，${c}，按一下放回` : `第 ${i + 1} 格，空的`);
    });
    const used = new Set(this.picked.map((p) => p.tile));
    this.host.root.querySelectorAll<HTMLButtonElement>('.tile').forEach((t) => (t.disabled = used.has(t)));
  }

  // ---------- 皮尺 ----------

  private end: 'p' | 'q' = 'q';

  /** 按下：靠近某一端就拿起那一端，其他地方就從那裡重新拉 */
  tapeDown(c: number, reach: number) {
    const v = this.view;
    if (v.k !== 'size' || this.done) return;
    if (Math.abs(c - v.q) < reach) this.end = 'q';
    else if (Math.abs(c - v.p) < reach) this.end = 'p';
    else {
      this.end = 'q';
      v.p = c;
    }
    this.tapeMove(c);
  }

  tapeMove(c: number) {
    const v = this.view;
    if (v.k !== 'size' || this.done) return;
    v[this.end] = c;
    this.drawTape();
  }

  /** 兩手各捏一端 */
  tapeSpan(p: number, q: number) {
    const v = this.view;
    if (v.k !== 'size' || this.done) return;
    v.p = p;
    v.q = q;
    this.drawTape();
  }

  nudge(by: number) {
    const v = this.view;
    if (v.k !== 'size' || this.done) return;
    v.q = v.p + (v.q < v.p ? -1 : 1) * Math.max(1, Math.round(Math.abs(v.q - v.p)) + by);
    this.drawTape();
  }

  private drawTape() {
    const v = this.view;
    if (v.k !== 'size') return;
    const cm = Math.round(Math.abs(v.q - v.p));
    if (cm !== this.lastTick) {
      this.lastTick = cm;
      sound.tick();
    }
    const blank = this.host.root.querySelector('.blank');
    if (blank) blank.textContent = String(cm);
    const ok = this.host.root.querySelector<HTMLButtonElement>('.act .solid');
    if (ok) ok.disabled = cm < 5;
    this.host.adjust(v);
  }

  submitSize() {
    const v = this.view;
    if (v.k !== 'size' || this.done) return;
    const real = sizeAnswer(this.question);
    const given = Math.round(Math.abs(v.q - v.p));
    if (given < 5) return;
    v.guess = v.q;
    v.q = v.p + (v.q < v.p ? -real : real);
    this.settle(sizeScore(given, real), given === real ? '一公分不差。' : `你量 ${given} 公分，實際約 ${real} 公分。`, String(real));
    this.host.adjust(v);
  }

  // ---------- 排大小 ----------

  /** 拖著鳥經過別的位置時，其他鳥即時讓位 */
  moveTo(id: number, to: number) {
    const v = this.view;
    if (v.k !== 'order' || this.done) return;
    const from = v.ids.indexOf(id);
    const at = Math.max(0, Math.min(v.ids.length - 1, to));
    if (from < 0 || from === at) return;
    v.ids.splice(from, 1);
    v.ids.splice(at, 0, id);
    sound.pick(at);
    this.host.adjust(v);
  }

  shift(id: number, by: number) {
    if (this.view.k === 'order') this.moveTo(id, this.view.ids.indexOf(id) + by);
  }

  private submitOrder() {
    const v = this.view;
    if (v.k !== 'order' || this.done) return;
    const { birds } = this.host;
    const pts = orderScore(v.ids, birds);
    v.ids = [...v.ids].sort((a, b) => birds[a].cm - birds[b].cm);
    v.real = true;
    this.settle(pts, pts === 100 ? '順序全對。' : '正確順序在這裡，大小是真實比例。', '');
    this.host.show(v);
  }

  // ---------- 送鳥回家 ----------

  private strays = 0;

  choose(id: number) {
    const v = this.view;
    if (v.k !== 'home' || this.done || v.put.has(id)) return;
    v.sel = v.sel === id ? -1 : id;
    if (v.sel >= 0) this.tell(`${shortName(this.host.birds[id])}住在哪裡？`);
    this.host.adjust(v);
  }

  /** 把鳥放到一個棲地：對了就落腳，錯了飛回來 */
  settleIn(id: number, home: string) {
    const v = this.view;
    if (v.k !== 'home' || this.done || v.put.has(id)) return;
    const { birds, root, records } = this.host;
    const b = birds[id];
    const zone = [...root.querySelectorAll<HTMLElement>('.homeland')].find((x) => x.dataset.home === home);
    if (!v.put.size && v.sel === -1) this.tell('');
    v.sel = -1;
    if (b.habitat !== home) {
      this.strays++;
      this.missed.add(id);
      sound.wrong();
      zone?.animate([{ transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'none' }], 220);
      this.tell(`${shortName(b)}不常待在${home}。${b.clue}`);
      return this.host.adjust(v);
    }
    v.put.set(id, home);
    sound.right(v.put.size);
    if (zone) zone.querySelector('small')!.textContent = [...v.put].filter(([, n]) => n === home).map(([i]) => shortName(birds[i])).join('、');
    if (records.meet(b.no)) this.fresh.add(id);
    this.tell(`${shortName(b)}回到${home}了。`);
    this.host.adjust(v);
    this.host.burst(id);
    if (v.put.size < v.ids.length) return;
    const pts = Math.max(0, 100 - this.strays * 20);
    this.settle(pts, this.strays ? `全部到家，放錯 ${this.strays} 次。` : '一次都沒放錯，全部到家。', '');
  }

  // ---------- 默畫 ----------

  private askDraw(act: HTMLElement, bird: number) {
    const { birds } = this.host;
    const id = this.turnId;
    const canvas = h('canvas', { width: 560, height: 440, ariaLabel: '繪圖區' });
    const live = h('p', { className: 'live', textContent: '畫輪廓或塗滿都可以' });
    const ok = h('button', { type: 'button', className: 'main', textContent: '畫好了', disabled: true, onclick: () => this.submitDraw(bird) });
    let busy = false;
    let again = false;
    const look = async () => {
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      await new Promise((r) => setTimeout(r, 130));
      again = false;
      try {
        const rank = pad.empty ? null : await this.host.rankSketch(pad.mask());
        if (id !== this.turnId || this.done || pad.empty || !rank) return;
        this.sketchRank = rank;
        ok.disabled = false;
        live.textContent = `AI 覺得像${rank.slice(0, 3).map((i) => shortName(birds[i])).join('、')}`;
        const top = rank.slice(0, 3);
        if (this.view.k === 'draw' && this.view.ids.join() !== top.join()) this.set({ k: 'draw', bird, ids: top });
      } catch (e) {
        console.error(e);
        live.textContent = '外形模型沒有回應，再畫一筆試試';
      } finally {
        busy = false;
        if (again && id === this.turnId) void look();
      }
    };
    const pad: SketchPad = new SketchPad(canvas, (empty) => {
      if (!empty) return void look();
      this.sketchRank = null;
      ok.disabled = true;
      live.textContent = '畫輪廓或塗滿都可以';
      if (this.view.k === 'draw' && this.view.ids.length) this.set({ k: 'draw', bird, ids: [] });
    });
    this.pad = pad;
    act.append(h('div', { className: 'board pad' }, canvas, live, h('div', { className: 'row' },
      h('button', { type: 'button', textContent: '復原', onclick: () => pad.undo() }),
      h('button', { type: 'button', textContent: '清除', onclick: () => pad.clear() }), ok)));
    this.set({ k: 'draw', bird, ids: [] });
  }

  private submitDraw(bird: number) {
    if (this.done || !this.sketchRank) return;
    const place = this.sketchRank.indexOf(bird) + 1;
    const pts = place === 1 ? 100 : place <= 3 ? 80 : place <= 6 ? 60 : place <= 12 ? 40 : place <= 25 ? 20 : 0;
    const top = shortName(this.host.birds[this.sketchRank[0]]);
    this.settle(pts, place === 1 ? 'AI 第一個就猜到。' : `AI 猜${top}，你畫的鳥排第 ${place}。`, '');
  }

  // ---------- 形容 ----------

  private async submitWords(text: string, send: HTMLButtonElement) {
    const { birds } = this.host;
    const v = this.view;
    if (v.k !== 'focus' || this.done || send.disabled) return;
    if (birds.some((b) => b.name.split(',').some((n) => text.includes(n)))) return this.tell('不能說出鳥名，換個說法');
    const id = this.turnId;
    send.disabled = true;
    this.tell('AI 正在想');
    try {
      const rank = await this.host.rankText(text);
      if (id !== this.turnId || this.done) return;
      const place = rank.indexOf(v.bird) + 1;
      if (place === 1) return this.settle([100, 75, 50][this.tries], 'AI 猜到了。', '');
      this.tries++;
      const guess = shortName(birds[rank[0]]);
      if (this.tries >= 3) return this.settle(place <= 5 ? 30 : 0, `AI 猜${guess}，正確答案排第 ${place}。`, '');
      this.set({ k: 'focus', bird: v.bird, guess: rank[0] });
      this.tell(`AI 猜的是${guess}（右邊這隻）。說說哪裡不一樣，還有 ${3 - this.tries} 次`);
    } catch (e) {
      console.error(e);
      if (id === this.turnId) this.tell('語意模型沒有回應，再送一次試試');
    } finally {
      send.disabled = false;
    }
  }

  // ---------- 撥霧 ----------

  /** u、v 是鳥圖層上的 0–1 座標 */
  rub(u: number, v: number, amount: number) {
    if (this.view.k !== 'fog' || this.done) return;
    const gx = u * WIPE_W - 0.5;
    const gy = v * WIPE_H - 0.5;
    for (let y = 0; y < WIPE_H; y++) {
      for (let x = 0; x < WIPE_W; x++) {
        const d2 = ((x - gx) / 1.25) ** 2 + ((y - gy) / 1.05) ** 2;
        if (d2 < 4) this.wipe[y * WIPE_W + x] = Math.min(1, this.wipe[y * WIPE_W + x] + amount * Math.exp(-d2));
      }
    }
  }

  get cleared() {
    return this.wipe.reduce((s, v) => s + v, 0) / this.wipe.length;
  }

  // ---------- 評分 ----------

  caught(id: number) {
    if (this.view.k === 'home') return this.choose(id);
    if ((this.view.k === 'catch' || this.view.k === 'night') && !this.done) this.judge(shortName(this.host.birds[id]));
  }

  private judge(given: string) {
    if (this.done) return;
    const { birds, root } = this.host;
    const q = this.question;
    const kind = kindOf(q, birds);
    if (isRight(q, given, birds)) {
      const base = kind === 'fog' ? Math.max(20, Math.round(100 - this.cleared * 130)) : 100;
      return this.settle(this.tries ? base / 2 : base, '答對了。', kind === 'night' ? '' : answersOf(q)[0]);
    }
    this.tries++;
    sound.wrong();
    root.querySelector('.sentence')?.animate([{ transform: 'translateX(-7px)' }, { transform: 'translateX(7px)' }, { transform: 'translateX(-4px)' }, { transform: 'none' }], 260);
    if (this.rules.seconds) {
      this.left -= 3;
      this.player.combo = 0;
      this.drawHead();
      return this.tell(`不是${given.trim()}，扣 3 秒`);
    }
    if (this.tries < TRIES) {
      this.picked = [];
      this.drawSlots();
      return this.tell(`不是「${given.trim()}」，再試一次，答對得一半分數`);
    }
    this.settle(0, `正確答案是${answersOf(q)[0]}。`, kind === 'night' ? '' : answersOf(q)[0]);
  }

  private settle(raw: number, line: string, answer: string) {
    const { birds, root, records } = this.host;
    const q = this.question;
    const kind = kindOf(q, birds);
    const p = this.player;
    const good = raw >= 50;
    this.done = true;
    this.pad = null;
    p.combo = good ? p.combo + 1 : 0;
    const pts = Math.round(raw * (this.hinted ? 0.7 : 1) * comboFactor(p.combo));
    p.score += pts;
    if (this.rules.lives && !good) this.lives--;
    this.wipe.fill(1);
    const bird = kind === 'order' || kind === 'home' ? undefined : subjectOf(q, birds);
    if (bird && !good) this.missed.add(bird.id);
    let news = '';
    if (bird && good && records.meet(bird.no)) {
      this.fresh.add(bird.id);
      news = `${shortName(bird)}收進圖鑑了。`;
    }
    if (good) sound.right(p.combo);
    else sound.wrong();
    const blank = root.querySelector('.blank')!;
    if (answer) blank.replaceChildren(answer);
    blank.classList.add(good ? 'right' : 'wrong');
    root.querySelector<HTMLElement>('.hint')!.hidden = true;
    this.drawHead();
    const extra = q.note || (bird ? bird.sentences.filter((s) => !/^體長約/.test(s)).map((s) => `${s}。`).join('') : '');
    this.tell(`${line}${pts ? `加 ${pts} 分。` : ''}${news}${extra}`);
    const last = this.at + 1 >= this.total || (!!this.rules.lives && this.lives <= 0);
    const go = () => {
      this.at++;
      this.next();
    };
    const next = h('button', { type: 'button', className: 'solid', textContent: this.target >= 0 ? (good ? '放牠飛上天' : '回圖鑑') : last ? '看成績' : '下一題', onclick: go });
    // 送鳥回家的棲地留在畫面上，鳥才有地方站
    if (kind === 'home') root.querySelector('.act')!.prepend(next);
    else root.querySelector('.act')!.replaceChildren(next);
    next.focus({ preventScroll: true });
    // 文字換完才擺鳥，位置才會避開解說
    if (kind !== 'size' && kind !== 'order' && kind !== 'home') this.set(bird ? { k: 'focus', bird: bird.id } : { k: 'idle' });
    const star = bird?.id ?? (this.view.k === 'order' ? this.view.ids[0] : -1);
    if (good && star >= 0) this.host.burst(star);
    if (this.rules.seconds) {
      next.hidden = true;
      const id = this.turnId;
      setTimeout(() => id === this.turnId && this.running && go(), 850);
    }
  }

  get blankRect(): DOMRect | null {
    return this.host.root.querySelector('.blank')?.getBoundingClientRect() ?? null;
  }
}
