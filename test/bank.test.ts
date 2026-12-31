import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { readFile } from '../src/editor';
import { cleanZip } from '../src/unzipGuard';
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

describe('匯入匯出的防護', () => {
  it('儲存格寫在很遠的位置會被拒絕', async () => {
    const name = Buffer.from('xl/worksheets/sheet1.xml');
    const zip = (xml: string) => {
      const body = Buffer.from(xml);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(name.length, 26);
      const dir = Buffer.alloc(46);
      dir.writeUInt32LE(0x02014b50, 0);
      dir.writeUInt32LE(body.length, 20);
      dir.writeUInt16LE(name.length, 28);
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0);
      end.writeUInt16LE(1, 10);
      end.writeUInt32LE(30 + name.length + body.length, 16);
      return new Blob([Buffer.concat([local, name, body, dir, name, end])]);
    };
    await expect(cleanZip(zip('<row r="2"><c s="1" r="XFD1048576"/></row>'))).rejects.toThrow('範圍');
    await expect(cleanZip(zip('<x:c r="&#65;1"/>'))).rejects.toThrow('範圍');
    for (const bad of ['<c x=">" r="XFD9"/>', '<c a:r="A999999"/>', '<c s="1"r="XFD9"/>', '<c r=A1/>', '<row/>'.repeat(5001)]) await expect(cleanZip(zip(bad))).rejects.toThrow();
    await cleanZip(zip('<row r="2"><c r="B2" t="s"/></row>'));
  });
  it('檔案不能用時，說明原因與可以用的大小', async () => {
    await expect(readFile(new File([new Uint8Array(4_200_000)], '題庫.xlsx'))).rejects.toThrow(/有 4\.2 MB.*3 MB 以內，最多 300 題/);
    await expect(readFile(new File(['x'], '題庫.pdf'))).rejects.toThrow(/不支援.*3 MB 以內/);
    await expect(readFile(new File(['x'.repeat(50)], '題庫.xlsx'))).rejects.toThrow(/不是有效的 Excel.*3 MB 以內/);
  });
  it('全形、前置空白的公式與換行字元都擋得住', () => {
    expect(toCsv([makeQuestion('＝1+1', ' =1', '\t@a', 'a\r=1')])).toContain(`'＝1+1,' =1,"'\t@a","a\r=1"`);
    expect(fromTable([['題目', '答案'], ['a\r\n=1', '翠鳥']])[0].text).toBe('a\n=1');
    expect(fromTable([['題目', '答案'], ['a\t\u0000b', '翠鳥']])[0].text).toBe('a b');
  });
  it('正常的 Excel 可以通過，解壓後過大的會被拒絕，即使謊報大小', async () => {
    expect(await readFile(new File([readFileSync('examples/題庫範例.xlsx')], '題庫範例.xlsx'))).toHaveLength(9);
    const body = deflateRawSync(Buffer.alloc(40_000_000));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(body.length, 20);
    dir.writeUInt32LE(10, 24);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(30 + body.length, 16);
    await expect(cleanZip(new Blob([Buffer.concat([local, body, dir, end])]))).rejects.toThrow('太大');
  });
});
