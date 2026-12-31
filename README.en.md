<div align="center">

# Wanyu 萬羽

**Two million particles, 125 birds of Tainan. Find them with a sentence, a sketch or your bare hands.**

### [▶ Play in your browser](https://cyc583.github.io/wanyu/)

[Download for offline use](https://github.com/CYC583/wanyu/releases/latest) | [繁體中文](README.md)

[![CI](https://github.com/CYC583/wanyu/actions/workflows/ci.yml/badge.svg)](https://github.com/CYC583/wanyu/actions/workflows/ci.yml)
[![Pages](https://github.com/CYC583/wanyu/actions/workflows/pages.yml/badge.svg)](https://cyc583.github.io/wanyu/)
[![License: MIT](https://img.shields.io/badge/code-MIT-2f6b57)](LICENSE)

<img src="docs/media/hero.webp" alt="A particle flock parts around the cursor, rearranges by size and habitat, and answers a search" width="960">

</div>

Every bird is made of simulated particles that scatter, regroup and reflect on the water. There are no multiple-choice questions: you drag a bird into the sentence, carry it home to its habitat, search the night with a lantern, or draw it for the AI to guess. The interface is in Traditional Chinese.

All three AI models run in the browser. There is no backend and no account, and camera frames never leave your device.

## How it works

| Part | Approach |
| --- | --- |
| Particles | WebGPU compute shaders, 2 million by default and up to 10 million |
| Search by sentence | bge-small-zh-v1.5 embeddings plus term matching |
| Search by sketch | DINOv2-small embeddings plus silhouette overlap |
| Hand tracking | MediaPipe Hand Landmarker in a worker, with motion prediction so the pointer updates on every frame |
| Bird images | Real-ESRGAN upscaling, macOS Vision matting, Depth Anything V2 depth |

## Run it locally

Download the zip from [Releases](https://github.com/CYC583/wanyu/releases/latest), extract it, and open `Windows 開啟.bat` or `Mac 開啟.command`. Nothing to install, no network needed.

From source, with Node.js 22 or later:

```bash
git clone https://github.com/CYC583/wanyu.git
cd wanyu
npm ci
npm run dev
```

Use a recent Chrome or Edge. Without WebGPU the app falls back to a photo mode.

## Licence

Code is [MIT](LICENSE). **Photos are not covered by it.** Birds 078–125 are CC0 or CC BY 4.0 and credited in [CREDITS.md](CREDITS.md). Birds 001–077 come from course material supplied without photographer or licence information; copyright stays with the original authors. If you own one and want it removed, please open an issue.
