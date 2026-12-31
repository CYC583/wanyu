import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULTS, defaultBank, fromTable, isRight, kindOf, letterPool, makeQuestion, orderScore, parseCsv, problemOf, sizeScore, toCsv } from '../src/bank';
import type { Bird } from '../src/types';

const birds: Bird[] = JSON.parse(readFileSync('public/data/birds.json', 'utf8')).map((b: Bird, id: number) => ({ ...b, id }));

describe('題庫', () => {
  it('預設題都能用，而且主要的八種作答方式都有', () => {
    const bank = defaultBank();
    expect(bank.map((q) => problemOf(q, birds))).toEqual(DEFAULTS.map(() => ''));
    expect(new Set(bank.map((q) => kindOf(q, birds)))).toEqual(new Set(['fog', 'catch', 'home', 'letters', 'order', 'night', 'draw', 'describe']));
  });
  it('體長題仍可放進自訂題庫，但預設題不考', () => {
    expect(kindOf(makeQuestion('麻雀的體長約＿＿公分。', '14', '麻雀'), birds)).toBe('size');
    expect(defaultBank().some((q) => kindOf(q, birds) === 'size')).toBe(false);
  });
  it('送鳥回家：2 到 6 種、不重複、都在名錄', () => {
    expect(problemOf(makeQuestion('送牠們回家', '翠鳥/野鴿'), birds)).toBe('');
    for (const bad of ['翠鳥', '翠鳥/翠鳥', '翠鳥/恐龍']) expect(problemOf(makeQuestion('送牠們回家', bad), birds)).not.toBe('');
  });
  it('接受多個答案，忽略空白與「色」字', () => {
    const q = makeQuestion('腰是＿＿', '鏽紅/紅棕');
    expect(isRight(q, ' 鏽紅色 ', birds)).toBe(true);
    expect(isRight(q, '紅棕', birds)).toBe(true);
    expect(isRight(q, '藍', birds)).toBe(false);
    expect(isRight(q, '', birds)).toBe(false);
  });
  it('指出壞題目', () => {
    expect(problemOf(makeQuestion('沒有空格', '麻雀'), birds)).toContain('空格');
    expect(problemOf(makeQuestion('', '恐龍'), birds)).toContain('名錄');
    expect(problemOf(makeQuestion('＿＿', '麻雀', '恐龍'), birds)).toContain('恐龍');
    expect(problemOf(makeQuestion('＿＿', ''), birds)).toContain('答案');
  });
  it('CSV 匯出再匯入內容不變，包含引號、逗號與換行', () => {
    const src = [makeQuestion('他說「＿＿」,"真的"', '麻雀', '麻雀', '第一行\n第二行')];
    const back = fromTable(parseCsv(toCsv(src)));
    expect(back.map(({ id: _, ...q }) => q)).toEqual(src.map(({ id: _, ...q }) => q));
  });
  it('匯出時擋掉 Excel 公式', () => {
    expect(toCsv([makeQuestion('=HYPERLINK("x")', '@a', '+1', '-1')])).toMatch(/'=HYPERLINK.*'@a,'\+1,'-1/);
  });
  it('缺欄位、空檔、超量都有說明', () => {
    expect(() => fromTable([['a'], ['b']])).toThrow('答案');
    expect(() => fromTable([['題目', '答案']])).toThrow('沒有題目');
    expect(() => fromTable([['答案'], ...Array.from({ length: 301 }, () => ['麻雀'])])).toThrow('300');
  });
  it('超長欄位截斷', () => {
    expect(fromTable([['答案'], ['字'.repeat(9999)]])[0].answer.length).toBe(200);
  });
  it('漂浮的字一定含答案', () => {
    for (const a of ['琵琶', '紅領瓣足鷸']) for (const c of a) expect(letterPool(a, birds)).toContain(c);
  });
  it('排大小：檢查寫法與順序，依對的先後給分', () => {
    const ok = makeQuestion('排', '翠鳥<夜鷺＜蒼鷺');
    expect(kindOf(ok, birds)).toBe('order');
    expect(problemOf(ok, birds)).toBe('');
    expect(problemOf(makeQuestion('排', '蒼鷺<翠鳥<夜鷺'), birds)).toContain('公分');
    expect(problemOf(makeQuestion('排', '翠鳥<恐龍<蒼鷺'), birds)).toContain('名錄');
    const ids = ['翠鳥', '夜鷺', '蒼鷺'].map((n) => birds.find((b) => b.name.split(',')[0] === n)!.id);
    expect(orderScore(ids, birds)).toBe(100);
    expect(orderScore([...ids].reverse(), birds)).toBe(0);
  });
  it('有空格的題目不會被「畫」「點燈」開頭搶走', () => {
    expect(kindOf(makeQuestion('畫眉的近親是＿＿。', '麻雀'), birds)).toBe('catch');
    expect(kindOf(makeQuestion('畫出麻雀', '麻雀'), birds)).toBe('draw');
  });
  it('大小計分', () => {
    expect(sizeScore(66, 60)).toBe(100);
    expect(sizeScore(72, 60)).toBe(50);
    expect(sizeScore(90, 60)).toBe(0);
  });
});
