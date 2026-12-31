export const MAX_UNZIPPED = 20_000_000;
const MAX_ENTRIES = 500;
/** 題庫最多 300 題、4 欄，留足餘裕 */
const MAX_ROW = 5000;
const MAX_COL = 2;
const MAX_CELLS = 50_000;
export class TooBig extends Error {}

/**
 * 儲存格寫在很遠的位置（例如 XFD1048576）會讓解析器配置上百億格。
 * 每個 c、row 標籤都要完整看懂才放行，看不懂就拒絕，不略過。
 */
function assertCells(xml: string) {
  const strict = /<(?:[\w.-]+:)?(c|row)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*\/?>/y;
  let rows = 0;
  let cells = 0;
  for (const { index } of xml.matchAll(/<(?:[^\s<>\/:]+:)?(?:c|row)(?=[\s\/>])/g)) {
    strict.lastIndex = index;
    const tag = strict.exec(xml);
    if (!tag) throw new Error('看不懂的儲存格');
    if (tag[1] === 'row' ? ++rows > MAX_ROW : ++cells > MAX_CELLS) throw new TooBig('表格範圍太大');
    for (const [, name, a, b] of tag[2].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      if (name.split(':').pop() !== 'r') continue;
      const m = /^([A-Z]*)(\d+)$/.exec(a ?? b);
      if (!m || m[1].length > MAX_COL || Number(m[2]) > MAX_ROW) throw new TooBig('表格範圍太大');
    }
  }
}

async function inflate(data: Uint8Array<ArrayBuffer>, room: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let n = 0;
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    n += r.value.length;
    if (n > room) {
      await reader.cancel();
      throw new TooBig('解壓縮後太大');
    }
    parts.push(r.value as Uint8Array<ArrayBuffer>);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
const crc32 = (d: Uint8Array) => ~d.reduce((c, b) => TABLE[(c ^ b) & 255] ^ (c >>> 8), -1) >>> 0;

/**
 * .xlsx 是壓縮檔，小檔案也可能解出好幾 GB。檔案自己寫的大小可以造假，解析套件讀的位置也可能和目錄不同，
 * 所以自己解壓、邊解邊計數，再包成一份不壓縮的乾淨檔案。解析套件只會看到檢查過的內容。
 */
export async function cleanZip(file: Blob, max = MAX_UNZIPPED): Promise<Blob> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(buf.buffer);
  let end = buf.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('不是壓縮檔');
  const entries = view.getUint16(end + 10, true);
  if (entries > MAX_ENTRIES) throw new TooBig('壓縮檔裡的項目太多');
  let at = view.getUint32(end + 16, true);
  let total = 0;
  let offset = 0;
  const body: BlobPart[] = [];
  const dir: BlobPart[] = [];
  let dirSize = 0;
  let kept = 0;
  for (let i = 0; i < entries; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('壓縮檔損壞');
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true);
    const name = buf.slice(at + 46, at + 46 + nameLen);
    const local = view.getUint32(at + 42, true);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (method !== 0 && method !== 8) throw new Error('不支援的壓縮方式');
    const raw = buf.slice(start, start + size);
    const data = method ? await inflate(raw, max - total) : raw;
    total += data.length;
    if (total > max) throw new TooBig('解壓縮後太大');
    at += 46 + nameLen + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    // 圖片等其他內容用不到，不交給解析套件
    if (!/\.(xml|rels)$/i.test(new TextDecoder().decode(name))) continue;
    assertCells(new TextDecoder().decode(data));
    kept++;

    const head = new DataView(new ArrayBuffer(30));
    const item = new DataView(new ArrayBuffer(46));
    head.setUint32(0, 0x04034b50, true);
    item.setUint32(0, 0x02014b50, true);
    item.setUint16(4, 20, true);
    for (const [v, o] of [[head, 4], [item, 6]] as const) {
      v.setUint16(o, 20, true);
      v.setUint16(o + 2, 0x800, true);
      v.setUint32(o + 10, crc32(data), true);
      v.setUint32(o + 14, data.length, true);
      v.setUint32(o + 18, data.length, true);
      v.setUint16(o + 22, nameLen, true);
    }
    item.setUint32(42, offset, true);
    body.push(head.buffer, name, data);
    dir.push(item.buffer, name);
    offset += 30 + nameLen + data.length;
    dirSize += 46 + nameLen;
  }
  const tail = new DataView(new ArrayBuffer(22));
  tail.setUint32(0, 0x06054b50, true);
  tail.setUint16(8, kept, true);
  tail.setUint16(10, kept, true);
  tail.setUint32(12, dirSize, true);
  tail.setUint32(16, offset, true);
  return new Blob([...body, ...dir, tail.buffer]);
}
