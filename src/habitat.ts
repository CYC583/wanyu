/** 名錄沒有棲地欄位，由特徵描述中「最先提到的環境」歸類；沒提到就回傳空字串，由 tools/merge.py 依一般習性補上並註記。 */
export const HABITATS = ['河口鹽田', '水田與水邊', '草地農田', '樹林灌叢', '空曠高處', '城鎮公園'];
const UNKNOWN = '';

const RULES: [string, RegExp][] = [
  ['草地農田', /濱海草地|草叢|草原|草地|旱田|農田/],
  ['河口鹽田', /河口|沙洲|鹽田|魚塭/],
  ['水田與水邊', /水田|沼澤|池塘|湖泊|濕地|水邊|水面|淺水|潛水|水中/],
  ['樹林灌叢', /樹林|林下|灌叢|枝|防風林|落葉/],
  ['空曠高處', /空曠|空中|電線|屋簷|高處|住家/],
];

export function habitatOf(desc: string): string {
  let best = UNKNOWN;
  let at = Infinity;
  for (const [name, re] of RULES) {
    const i = desc.search(re);
    if (i >= 0 && i < at) {
      at = i;
      best = name;
    }
  }
  return best;
}
