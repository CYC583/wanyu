import { KIND_NAMES, MAX_QUESTIONS, defaultBank, fromTable, kindOf, makeQuestion, parseCsv, problemOf, toCsv, type BankStore, type Question } from './bank';
import { h } from './dom';
import { MAX_UNZIPPED, TooBig, cleanZip } from './unzipGuard';
import type { Bird } from './types';

const MAX_BYTES = 3_000_000;
const mb = (n: number) => `${Number((n / 1_000_000).toFixed(1))} MB`;
const LIMITS = `可以匯入 .xlsx 或 .csv，檔案 ${mb(MAX_BYTES)} 以內，最多 ${MAX_QUESTIONS} 題`;

export async function readFile(file: File): Promise<Question[]> {
  if (file.size > MAX_BYTES) throw new Error(`這個檔案有 ${mb(file.size)}，太大了。${LIMITS}。請刪掉圖片或分成幾個檔案。`);
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import('read-excel-file/browser');
    const rows = await cleanZip(file).then((clean) => readSheet(clean)).catch((e) => {
      console.error(e);
      throw new Error(e instanceof TooBig
        ? `檔案雖小，展開後的內容太多（上限 ${mb(MAX_UNZIPPED)}、5000 列）。${LIMITS}。請只留題目那張工作表，刪掉圖片和多餘的空白列，再另存新檔。`
        : `這不是有效的 Excel 檔。${LIMITS}。請用 Excel 另存成 .xlsx 再試。`);
    });
    return fromTable(rows as unknown[][]);
  }
  if (/\.(csv|tsv|txt)$/i.test(file.name)) return fromTable(parseCsv(await file.text()));
  throw new Error(`不支援這種檔案。${LIMITS}。`);
}

function download(name: string, text: string) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** 題庫編輯器：每次改動都立刻存檔並套用到進行中的測驗 */
export function openEditor(dialog: HTMLDialogElement, store: BankStore, birds: Bird[]) {
  const list = store.list.map((q) => ({ ...q }));
  let undo: Question[] | null = null;
  let reading = false;
  const status = h('p', { className: 'status', role: 'status' });
  const rows = h('div', { className: 'questions' });
  const names = h('datalist', { id: 'birdNames' }, ...birds.map((b) => h('option', { value: b.name.split(',')[0] })));

  const save = (text = '已儲存') => {
    const ok = store.save(list.map((q) => ({ ...q })));
    const bad = list.filter((q) => problemOf(q, birds)).length;
    status.replaceChildren(ok ? `${text}，共 ${list.length} 題${bad ? `，其中 ${bad} 題要修正才會出現` : ''}。` : '瀏覽器不允許儲存，改動只在這個分頁有效。');
    if (undo) {
      const before = undo;
      status.append(h('button', { type: 'button', className: 'link', textContent: '復原', onclick: () => {
        list.splice(0, list.length, ...before);
        undo = null;
        draw();
        save('已復原');
      } }));
    }
  };

  const row = (q: Question, i: number) => {
    const tag = h('p', { className: 'tag' });
    const check = () => {
      const p = problemOf(q, birds);
      tag.textContent = p || `作答方式：${KIND_NAMES[kindOf(q, birds)]}`;
      tag.classList.toggle('bad', !!p);
    };
    const field = (key: 'text' | 'answer' | 'bird' | 'note', label: string, placeholder: string) => {
      const input = h('input', { type: 'text', value: q[key], placeholder, maxLength: 200, aria: { label: `第 ${i + 1} 題${label}` } });
      if (key === 'bird') input.setAttribute('list', 'birdNames');
      input.oninput = () => {
        q[key] = input.value;
        undo = null;
        check();
        save();
      };
      return h('label', { className: key }, h('span', { textContent: label }), input);
    };
    check();
    return h('div', { className: 'question' },
      field('text', '題目', '留空就是撥霧認鳥；空格請輸入 ＿＿'),
      field('answer', '答案', '多個答案用 / 分開'),
      field('bird', '畫面上的鳥', '可留空'),
      field('note', '解說', '可留空'),
      tag,
      h('button', { type: 'button', className: 'link', textContent: '刪除', aria: { label: `刪除第 ${i + 1} 題` }, onclick: () => {
        undo = list.map((x) => ({ ...x }));
        list.splice(i, 1);
        draw();
        save('已刪除一題');
      } }));
  };
  const draw = () => rows.replaceChildren(...(list.length ? list.map(row) : [h('p', { textContent: '題庫是空的。新增一題，或匯入 Excel、CSV。' })]));

  const file = h('input', { type: 'file', accept: '.xlsx,.csv,.tsv,.txt', hidden: true });
  file.onchange = async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f || reading) return;
    reading = true;
    status.textContent = `正在讀取 ${f.name}`;
    try {
      const incoming = await readFile(f);
      undo = list.map((x) => ({ ...x }));
      list.splice(0, list.length, ...incoming);
      draw();
      save(`已匯入 ${f.name}`);
    } catch (e) {
      status.textContent = `匯入失敗：${e instanceof Error ? e.message : String(e)}`;
    } finally {
      reading = false;
    }
  };

  dialog.replaceChildren(
    h('h2', { id: 'aboutTitle', textContent: '題庫' }),
    h('p', { textContent: '改動會立刻生效。用另一個視窗開著測驗畫面，也會同步更新。' }),
    h('details', { className: 'recipes' },
      h('summary', { textContent: '九種作答方式怎麼寫' }),
      h('dl', {}, ...([
        ['抓鳥進空格', '題目有 ＿＿，答案是鳥名'],
        ['撈字填空', '題目有 ＿＿，答案是其他詞，最多 8 個字'],
        ['拉皮尺量身長', '題目有 ＿＿ 和「公分」，答案是數字'],
        ['撥霧認鳥', '題目留空，答案是鳥名'],
        ['送鳥回家', '題目用「送」開頭，答案寫成「翠鳥/五色鳥/野鴿」，2 到 6 種'],
        ['由小排到大', '答案寫成「翠鳥<夜鷺<蒼鷺」，3 到 5 種'],
        ['點燈找鳥', '題目用「點燈」開頭，不放空格，答案是鳥名'],
        ['默畫給 AI 看', '題目用「畫」開頭，不放空格，答案是鳥名'],
        ['形容給 AI 猜', '題目用「形容」開頭，不放空格，答案是鳥名'],
      ] as const).flatMap(([k, v]) => [h('dt', { textContent: k }), h('dd', { textContent: v })]))),
    h('div', { className: 'row tools' },
      h('button', { type: 'button', textContent: '新增一題', onclick: () => {
        list.unshift(makeQuestion('', ''));
        draw();
        rows.querySelector('input')?.focus();
        save('已新增');
      } }),
      h('button', { type: 'button', textContent: '匯入 Excel 或 CSV', onclick: () => file.click() }),
      h('button', { type: 'button', textContent: '匯出 CSV', onclick: () => download('萬羽題庫.csv', toCsv(list)) }),
      h('button', { type: 'button', textContent: '恢復預設題', onclick: () => {
        undo = list.map((x) => ({ ...x }));
        list.splice(0, list.length, ...defaultBank());
        draw();
        save('已恢復預設題');
      } }),
      h('button', { type: 'button', className: 'main', textContent: '完成', onclick: () => dialog.close() }),
      file),
    h('p', { className: 'fine', textContent: `${LIMITS}。` }),
    status, names, rows);
  draw();
  status.textContent = `共 ${list.length} 題。`;
  dialog.classList.add('wide');
  dialog.addEventListener('close', () => dialog.classList.remove('wide'), { once: true });
  dialog.showModal();
}
