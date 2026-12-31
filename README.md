<div align="center">

# 萬羽

**200 萬顆粒子，組成 125 種台南的鳥。用一句話、一張剪影，或直接伸手找到牠們。**

### [▶ 線上直接玩](https://cyc583.github.io/wanyu/)

[下載離線版](https://github.com/CYC583/wanyu/releases/latest) ｜ [使用說明](docs/使用說明.md) ｜ [English](README.en.md)

[![CI](https://github.com/CYC583/wanyu/actions/workflows/ci.yml/badge.svg)](https://github.com/CYC583/wanyu/actions/workflows/ci.yml)
[![Pages](https://github.com/CYC583/wanyu/actions/workflows/pages.yml/badge.svg)](https://cyc583.github.io/wanyu/)
[![Release](https://img.shields.io/github/v/release/CYC583/wanyu?color=d8452f)](https://github.com/CYC583/wanyu/releases/latest)
[![License: MIT](https://img.shields.io/badge/code-MIT-2f6b57)](LICENSE)
![WebGPU](https://img.shields.io/badge/WebGPU-WGSL_compute-26434f)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![AI on device](https://img.shields.io/badge/AI-100%25_on_device-26434f)

<img src="docs/media/hero.webp" alt="滑鼠撥開粒子鳥群，切換體長與棲地排列，搜尋嘴巴像湯匙找到黑面琵鷺，再看臺灣藍鵲" width="960">

</div>

每隻鳥都由粒子組成，會飛散、重組、倒映在水面。不用按選項作答：把鳥抓進空格、送回棲地、提燈在黑夜裡找牠，或畫給 AI 猜。三個 AI 模型都在你的瀏覽器裡執行，**沒有後端、不用帳號，鏡頭畫面不會離開你的電腦。**

## 玩法

<table>
<tr>
<td width="50%"><img src="docs/media/homes.webp" alt="把五隻鳥拖回各自的棲地"><br><b>送鳥回家</b>　牠住在鹽田、樹林，還是城裡？把鳥拖回棲地。</td>
<td width="50%"><img src="docs/media/night.webp" alt="提燈照亮黑夜裡的鳥群"><br><b>點燈找鳥</b>　只有燈照到的地方看得見。</td>
</tr>
<tr>
<td><img src="docs/media/fog.webp" alt="霧中的鳥與漂浮的字"><br><b>撥霧認鳥</b>　把霧擦開，看出是誰就撈字作答。</td>
<td><img src="docs/media/catch.webp" alt="依線索把鳥拖進句子的空格"><br><b>抓鳥進空格</b>　看線索，從鳥群裡抓出答案。</td>
</tr>
</table>

另外還有撈字填空、由小排到大、默畫給 AI 看、形容給 AI 猜、拉皮尺量身長，共九種作答方式，**沒有選擇題**。

| 模式 | 怎麼玩 |
| --- | --- |
| 一日長旅 | 從清晨飛到深夜，八種玩法輪流來，錯三次靠岸 |
| 六十秒抓鳥 | 連對加倍，抓錯扣三秒 |
| 今日八題 | 每天一組，所有人題目相同 |
| 人考 AI | 用畫的、用說的，讓 AI 猜出你看到的鳥 |
| 輪流對戰 | 2 到 6 人用同一台電腦；可以先自己試玩 |
| 自訂題庫 | 匯入 Excel 或 CSV，邊玩邊改，另一個視窗立刻更新 |

### 我的圖鑑是一片活的天空

<img src="docs/media/sky.webp" alt="認識的鳥在天上跟著滑鼠飛，還沒認識的鳥在水邊只有剪影">

還沒認識的鳥只有剪影。點牠、撥開霧、認出牠，牠就上色起飛，加入你的鳥群。滑鼠或手移到哪，鳥群就飛到哪；點空處會把牠們驚飛。

## 四種找鳥的方法

| 說 | 畫 | 伸手 | 看 |
| --- | --- | --- | --- |
| 輸入「嘴巴像湯匙」，語意模型找到黑面琵鷺 | 畫一個剪影，視覺模型找出最像的鳥 | 揮手撥開鳥群，捏一下選取，雙手拉開放大 | 依外形、體長、棲地重新排列 |

<img src="docs/media/search.webp" alt="搜尋嘴巴像湯匙，黑面琵鷺排在第一">

## 在自己的電腦執行

**不寫程式**：到 [Releases](https://github.com/CYC583/wanyu/releases/latest) 下載 zip，解壓縮後雙擊 `Windows 開啟.bat` 或 `Mac 開啟.command`。不用安裝，也不用網路。

**從原始碼**（Node.js 22 以上）：

```bash
git clone https://github.com/CYC583/wanyu.git
cd wanyu
npm ci
npm run dev
```

建議用新版 Chrome 或 Edge。沒有 WebGPU 時會自動改成照片模式，其他功能照常。

## 怎麼做到的

```mermaid
flowchart LR
  subgraph prep["離線前處理"]
    photo["鳥類照片"] --> sr["Real-ESRGAN<br>放大 4 倍"] --> cut["Vision<br>去背"] --> depth["Depth Anything V2<br>深度"]
    depth --> layers["粒子圖層"]
    cut --> index["語意與外形索引"]
  end
  subgraph browser["瀏覽器"]
    direction TB
    main["主執行緒<br>介面與玩法"]
    gpu["WebGPU<br>compute＋render"]
    ai["AI Worker<br>bge-small-zh、DINOv2"]
    hand["手勢 Worker<br>MediaPipe"]
    main -->|排列、風、光| gpu
    main <-->|句子、剪影| ai
    hand -->|21 個關節點| main
  end
  layers --> gpu
  index --> main
```

- **粒子**：每顆粒子都有自己的位置、速度與目標，由 compute shader 模擬。預設 200 萬顆，可以切到 1000 萬顆。
- **手勢不拖慢畫面**：辨識在獨立執行緒，啟動時實測 CPU 與 GPU 後自動選擇。指標依手的速度推估目前位置，每次重畫都更新，不受鏡頭 30 fps 限制。
- **AI 是真的**：句子與剪影會轉成向量，和 125 種鳥比對。它負責理解與比對，不生成文字。
- **網路不穩也能載入**：檔案讀取失敗會自動重試。

### 實測

| 項目 | 結果 | 條件 |
| --- | --- | --- |
| 200 萬／500 萬／1000 萬顆粒子 | 約 46／21／12 fps | Apple M5，2880×1720 |
| 手勢指標的追蹤誤差 | 降到原本的 1/4 以下 | 自動化測試：30 fps 鏡頭、25 ms 辨識 |
| 開著手勢時的畫面 | 中位 16.6 ms 一格 | Apple M5，同時有其他程式在跑 |

## 專案結構

```text
src/        介面、玩法、WebGPU 引擎與兩個 Worker
public/     粒子圖層、照片、AI 模型
tools/      離線前處理：放大、去背、深度、索引
launcher/   免安裝啟動程式（Windows、Mac）
test/       題庫、出題、排列、手勢與伺服器測試
```

想加一種鳥或一種玩法，請看 [CONTRIBUTING.md](CONTRIBUTING.md)；安全設計與回報方式在 [SECURITY.md](SECURITY.md)。

## 限制

- 照片放大後的細部羽紋由 AI 補出，可能和實物不同。辨識請看介紹頁的原始照片。
- 棲地依名錄描述歸類；沒寫到的依一般習性補上，介紹頁有註明。很多鳥會跨好幾種環境。
- 體長比例由照片換算，姿勢不同會有誤差。
- 線上版第一次開啟要下載模型，之後由瀏覽器快取。

## 授權

程式碼採 [MIT](LICENSE)。**照片不在 MIT 範圍內**：078–125 為 CC0 或 CC BY 4.0，攝影者逐一列在 [CREDITS.md](CREDITS.md)；001–077 來自課程素材，沒有附攝影者與授權資訊，著作權屬原作者，請勿另行使用。如果你是著作權人並希望移除，請開 issue。
