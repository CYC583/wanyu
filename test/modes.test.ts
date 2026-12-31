import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { kindOf, problemOf, type Kind } from '../src/bank';
import { MODES, Maker, Records, comboFactor, crowdFor, hourFor, kindFor, rankOf, seeded } from '../src/modes';
import { DRAWABLE, HOMES, LETTERS, STRIKING } from '../src/questions';
import { skyAt } from '../src/sky';
import type { Bird } from '../src/types';

const birds: Bird[] = JSON.parse(readFileSync('public/data/birds.json', 'utf8')).map((b: Bird, id: number) => ({ ...b, id }));
const KINDS: Kind[] = ['catch', 'fog', 'size', 'letters', 'order', 'night', 'draw', 'describe', 'home'];
const shop = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe('出題', () => {
  it('每種作答方式連出 200 題都能用，題型也對', () => {
    for (const kind of KINDS) {
      const m = new Maker(birds, seeded(7));
      for (let i = 0; i < 200; i++) {
        const q = m.make(kind);
        expect(problemOf(q, birds), `${q.text}|${q.answer}`).toBe('');
        expect(kindOf(q, birds), `${q.text}|${q.answer}`).toBe(kind);
      }
    }
  });
  it('同一天的題目每台電腦都一樣，隔天不同', () => {
    const day = (n: number) => {
      const m = new Maker(birds, seeded(n));
      return Array.from({ length: 8 }, () => m.make(m.nextKind()).answer);
    };
    expect(day(20261231)).toEqual(day(20261231));
    expect(day(20261231)).not.toEqual(day(20270101));
  });
  it('抓鳥題在 125 題內不重複', () => {
    const m = new Maker(birds, seeded(3));
    expect(new Set(Array.from({ length: 125 }, () => m.make('catch').answer)).size).toBe(125);
  });
  it('送鳥回家的代表鳥與名錄棲地一致', () => {
    for (const [home, names] of Object.entries(HOMES)) for (const n of names) expect(birds.find((b) => b.name.split(',')[0] === n)?.habitat, n).toBe(home);
  });
  it('主要玩法不考體長數字', () => {
    const m = new Maker(birds, seeded(1));
    expect(new Set(Array.from({ length: 80 }, () => m.nextKind()))).toEqual(new Set(KINDS.filter((k) => k !== 'size')));
  });
  it('題材清單的鳥名都在名錄裡', () => {
    const names = new Set(birds.map((b) => b.name.split(',')[0]));
    for (const n of [...DRAWABLE, ...STRIKING]) expect(names.has(n), n).toBe(true);
    expect(LETTERS.length).toBeGreaterThan(40);
  });
  it('難度、加成與天色', () => {
    expect(crowdFor('journey', 0, 125)).toBeLessThan(crowdFor('journey', 9, 125));
    expect(crowdFor('journey', 999, 125)).toBe(125);
    expect([0, 1, 2, 99].map(comboFactor)).toEqual([1, 1, 1.1, 2]);
    expect(kindFor('ai', 0)).toBe('draw');
    for (let i = 0; i < 40; i++) expect(JSON.stringify(skyAt(hourFor(i)))).not.toMatch(/null|NaN/);
  });
});

describe('紀錄', () => {
  it('圖鑑只收一次，重開還在', () => {
    const s = shop();
    const a = new Records(s);
    expect(a.meet('001')).toBe(true);
    expect(a.meet('001')).toBe(false);
    expect(new Records(s).seen.has('001')).toBe(true);
    expect(rankOf(0)).not.toBe(rankOf(125));
  });
  it('排行榜由高到低，今日八題只看當天', () => {
    const r = new Records(shop());
    r.add('daily', '甲', 900, '20261230');
    expect(r.add('daily', '乙', 100, '20261231')).toBe(1);
    expect(r.add('daily', '丙', 300, '20261231')).toBe(1);
    expect(r.top('daily', '20261231').map((e) => e.name)).toEqual(['丙', '乙']);
    expect(r.add('rush', '  ', 5)).toBe(1);
    expect(r.top('rush')[0].name).toBe('無名氏');
  });
  it('儲存內容被改壞也不會當掉', () => {
    for (const bad of ['{', 'null', '[1,2]', '{"rush":5}', '{"rush":[{"name":1},null,{"name":"x","score":"9","day":"1"}]}']) {
      const r = new Records(shop({ 'wanyu.seen.v1': bad, 'wanyu.scores.v1': bad }));
      expect(r.seen.size).toBe(0);
      for (const m of MODES) expect(r.top(m.id)).toEqual([]);
    }
  });
});
