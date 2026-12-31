import { existsSync, readFileSync } from 'node:fs';
import { get } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { bestGrid, focusLayout, lengthLayout, orderLayout, roam, similarLayout, skyLayout, span } from '../src/layout';
import { Follower, OneEuro, poseOf, type Point } from '../src/gestures';
import { BIRDS, type Bird } from '../src/types';
// @ts-expect-error 純 JS 模組
import { makeServer } from '../serve.mjs';

const birds: Bird[] = JSON.parse(readFileSync('public/data/birds.json', 'utf8')).map((b: Bird, id: number) => ({ ...b, id }));
const area = { x0: -1.6, x1: 1.6, y0: 0.3, y1: 1.7 };

describe('排列', () => {
  it('格子放得下全部的鳥', () => {
    const g = bestGrid(BIRDS, 3.2, 1.4);
    expect(g.cols * g.rows).toBeGreaterThanOrEqual(BIRDS);
  });
  it('每隻鳥都有有效位置', () => {
    for (const l of [similarLayout(birds, area), lengthLayout(birds, area)]) {
      expect(l.places).toHaveLength(BIRDS);
      for (const p of l.places) expect([p.x, p.y, p.z, p.scale].every(Number.isFinite) && p.scale > 0).toBe(true);
    }
  });
  it('體長排列維持真實比例', () => {
    const p = lengthLayout(birds, area).places;
    const size = (b: Bird) => (p[b.id].scale * span(b)) / b.cm;
    for (const b of birds) expect(size(b) / size(birds[0])).toBeCloseTo(1, 2);
  });
  it('排大小揭曉後是真實比例，而且由左到右不重疊', () => {
    const ids = [10, 0, 27, 80].sort((a, b) => birds[a].cm - birds[b].cm);
    const p = orderLayout(birds, ids, true, area, similarLayout(birds, area).places).places;
    const size = (i: number) => (p[i].scale * span(birds[i])) / birds[i].cm;
    for (const i of ids) expect(size(i) / size(ids[0])).toBeCloseTo(1, 5);
    for (let k = 1; k < ids.length; k++) expect(p[ids[k]].x).toBeGreaterThan(p[ids[k - 1]].x);
  });
  it('單隻介紹不影響其他鳥的數量', () => {
    const base = similarLayout(birds, area).places;
    expect(focusLayout(birds, [5], area, base).places).toHaveLength(BIRDS);
  });
});

describe('名錄', () => {
  it('125 種都有分類、線索與圖層', () => {
    expect(birds).toHaveLength(BIRDS);
    const homes = new Set(['河口鹽田', '水田與水邊', '草地農田', '樹林灌叢', '空曠高處', '城鎮公園']);
    for (const b of birds) {
      expect(homes.has(b.habitat), b.name).toBe(true);
      expect(b.clue.length, b.name).toBeGreaterThan(4);
      for (const n of b.name.split(',')) expect(b.clue.includes(n), `${b.name} 的線索洩題`).toBe(false);
      for (const f of [`data/${b.no}.webp`, `data/${b.no}_s.webp`, `photos/${b.no}.jpg`]) expect(existsSync(`public/${f}`), f).toBe(true);
    }
    expect(new Set(birds.map((b) => b.clue)).size).toBe(BIRDS);
    expect(birds.filter((b) => b.habitatAdded)).toHaveLength(28);
  });
  it('第 78 種之後都有出處', () => {
    for (const b of birds.slice(77)) expect(b.credit?.url).toMatch(/^https:\/\/www\.inaturalist\.org\/observations\/\d+$/);
  });
});

describe('手勢', () => {
  const hand = (tip: number, pinch = false): Point[] => {
    const lm: Point[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    lm[0] = { x: 0.5, y: 0.9 };
    lm[9] = { x: 0.5, y: 0.6 };
    [6, 10, 14, 18].forEach((i) => (lm[i] = { x: 0.5, y: 0.5 }));
    [8, 12, 16, 20].forEach((i) => (lm[i] = { x: 0.5, y: tip }));
    lm[4] = pinch ? { ...lm[8] } : { x: 0.2, y: 0.7 };
    return lm;
  };
  it('分辨張開、握拳、捏合', () => {
    expect(poseOf(hand(0.3), 'other', 1)).toBe('open');
    expect(poseOf(hand(0.7), 'other', 1)).toBe('fist');
    expect(poseOf(hand(0.3, true), 'other', 1)).toBe('pinch');
  });
  it('濾波會收斂', () => {
    const f = new OneEuro();
    let v = f.next(0, 1 / 60);
    for (let i = 0; i < 120; i++) v = f.next(1, 1 / 60);
    expect(v).toBeCloseTo(1, 2);
  });
});

describe('手勢反應', () => {
  // 手左右揮動，鏡頭 30fps，辨識晚 25ms，再加上關節點雜訊；螢幕 60fps
  const hand = (ms: number) => 0.5 + 0.3 * Math.sin((ms / 1000) * 4);
  const run = (still: boolean, fps = 30, lag = 25) => {
    const at = still ? () => 0.5 : hand;
    let seed = 1;
    const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.004;
    const old = new OneEuro();
    const now = new Follower();
    let was = 0;
    const err = { old: 0, now: 0, moves: new Set<number>(), frames: 0 };
    let next = 0;
    for (let ms = 0; ms < 4000; ms += 1000 / 60) {
      while (next + lag <= ms) {
        const v = at(next) + noise();
        was = old.next(v, 1 / fps);
        now.measure(v, 0.5, next);
        next += 1000 / fps;
      }
      if (ms < 500) continue;
      const p = now.predict(ms).x;
      err.old += (was - at(ms)) ** 2;
      err.now += (p - at(ms)) ** 2;
      err.moves.add(p);
      err.frames++;
    }
    return { old: Math.sqrt(err.old / err.frames), now: Math.sqrt(err.now / err.frames), fresh: err.moves.size / err.frames };
  };
  it('揮動時落後不到原本的四分之一，而且每次重畫都有新位置', () => {
    const r = run(false);
    expect(r.now).toBeLessThan(r.old / 4);
    expect(r.fresh).toBeGreaterThan(0.95);
  });
  it('電腦很忙、辨識一張要 60 毫秒時，仍比原本準一倍以上', () => {
    const r = run(false, 15, 60);
    expect(r.now).toBeLessThan(r.old / 2);
    expect(r.fresh).toBeGreaterThan(0.95);
  });
  it('手停住時不抖', () => {
    const r = run(true);
    expect(r.now).toBeLessThan(0.002);
  });
});

describe('本機伺服器', () => {
  const ask = (path: string, host?: string) =>
    new Promise<{ status: number; csp: unknown }>((done, fail) => {
      const s = makeServer('src');
      s.listen(0, '127.0.0.1', () => {
        const { port } = s.address() as AddressInfo;
        get({ host: '127.0.0.1', port, path, headers: host ? { host } : {} }, (r) => {
          r.resume();
          s.close();
          done({ status: r.statusCode!, csp: r.headers['content-security-policy'] });
        }).on('error', fail);
      });
    });
  it('送出檔案與安全標頭', async () => expect(await ask('/bank.ts')).toMatchObject({ status: 200, csp: expect.stringContaining("object-src 'none'") }));
  it.each(['/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json', '/%00', '/%zz', '/nope'])('擋下 %s', async (p) => expect((await ask(p)).status).toBe(404));
  it('擋下外部網域（DNS rebinding）', async () => expect((await ask('/bank.ts', 'evil.example')).status).toBe(403));
});

describe('我的圖鑑', () => {
  const birds = JSON.parse(readFileSync('public/data/birds.json', 'utf8')) as Bird[];
  it('認識的在天上飛且不出界，還沒認識的是剪影，兩區不重疊', () => {
    for (const area of [{ x0: -8, x1: 8, y0: 0.12, y1: 6.9 }, { x0: -2.2, x1: 2.2, y0: 0.12, y1: 6 }]) {
      for (const n of [0, 1, 12, 60, 125]) {
        const l = skyLayout(birds, (b) => b.id < n, area, 0.35);
        for (const b of birds) {
          const h = (p: { scale: number }) => (b.h / 384) * p.scale;
          const home = l.places[b.id];
          expect(home.dim).toBe(b.id < n ? 0 : 2);
          if (b.id >= n) {
            expect(home.y + h(home)).toBeLessThanOrEqual(n ? l.sky.y0 + 0.02 : area.y1);
            continue;
          }
          for (const lure of [-1, 0, 1]) for (const t of [0, 7, 31, 200]) {
            const p = roam(b, t, l.sky, home, { x: 1, y: 4 }, lure);
            expect(p.y).toBeGreaterThanOrEqual(l.sky.y0);
            expect(p.y + h(p)).toBeLessThanOrEqual(l.sky.y1 + 0.01);
          }
        }
      }
    }
  });
});
