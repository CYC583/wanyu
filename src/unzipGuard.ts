const MAX_UNZIPPED = 30_000_000;
const MAX_ENTRIES = 500;

/**
 * .xlsx 是壓縮檔，小檔案也可能解出好幾 GB 讓瀏覽器當掉。
 * 檔案自己寫的大小可以造假，所以先實際解壓一次、只計數不保留，超過上限就停。
 */
export async function assertSafeZip(file: Blob, max = MAX_UNZIPPED): Promise<void> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(buf.buffer);
  let end = buf.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('不是壓縮檔');
  const entries = view.getUint16(end + 10, true);
  if (entries > MAX_ENTRIES) throw new Error('檔案內容太多');
  let at = view.getUint32(end + 16, true);
  let total = 0;
  for (let i = 0; i < entries; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('壓縮檔損壞');
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const local = view.getUint32(at + 42, true);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (method === 0) total += size;
    else if (method === 8) {
      const reader = new Blob([buf.subarray(start, start + size)]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        total += r.value.length;
        if (total > max) {
          await reader.cancel();
          break;
        }
      }
    } else throw new Error('不支援的壓縮方式');
    if (total > max) throw new Error('解壓縮後太大');
    at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
}
