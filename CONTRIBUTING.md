# 參與方式

需要 Node.js 22 以上，以及支援 WebGPU 的 Chrome 或 Edge。

```bash
npm ci
npm run dev     # http://localhost:5177
npm test
npm run build
```

## 新增一種鳥

1. 只使用 CC0、CC BY 或自己拍的照片。
2. 在 `tools/data/more-birds.tsv` 加一列，線索寫進 `tools/data/clues.txt`。
3. 依序執行 `upscale.py`、`matte.swift`、`depth.py`、`merge.py`、`layers.py`、`embed.mjs`、`similarity.py`。
4. 確認 `CREDITS.md` 已列出攝影者、授權與原始連結。

## 新增一種玩法

題型定義在 `src/bank.ts`，出題在 `src/modes.ts`，畫面與操作在 `src/quizUi.ts`，鳥的位置在 `src/main.ts` 的 `quizLayout`。新題型要能用滑鼠、觸控、鍵盤和手勢完成，並補上 `test/` 的測試。
