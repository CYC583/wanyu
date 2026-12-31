import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

// 跨來源隔離讓 ONNX Runtime 能用多執行緒 WASM；serve.mjs 送出同樣的標頭
const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

// 執行時固定讀 public/ort 的 WASM，打包器另外複製的 28 MB 用不到
const dropDuplicateWasm: Plugin = {
  name: 'drop-duplicate-wasm',
  generateBundle(_, bundle) {
    for (const f of Object.keys(bundle)) if (/ort-wasm.*\.wasm$/.test(f)) delete bundle[f];
  },
};

// GitHub Pages 不能自訂標頭，把安全政策寫進頁面；本機伺服器仍以 launcher/headers.txt 為準
const embedPolicy: Plugin = {
  name: 'embed-policy',
  apply: 'build',
  transformIndexHtml() {
    const csp = readFileSync('launcher/headers.txt', 'utf8').match(/Content-Security-Policy: (.*)/)![1].replace(/; frame-ancestors [^;]*/, '');
    return [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' },
      { tag: 'meta', attrs: { name: 'referrer', content: 'no-referrer' }, injectTo: 'head-prepend' },
    ];
  },
};

export default defineConfig({
  // 放在子路徑時用 BASE_PATH 指定，例如 GitHub Pages 的 /wanyu/
  base: process.env.BASE_PATH ?? '/',
  worker: { format: 'es', plugins: () => [dropDuplicateWasm] },
  plugins: [dropDuplicateWasm, embedPolicy],
  optimizeDeps: { exclude: ['@huggingface/transformers'] },
  server: { port: 5177, headers },
  preview: { port: 5177, headers },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
