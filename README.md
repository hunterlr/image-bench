# Image Bench — local batch image converter

A desktop batch image converter that runs entirely offline: format conversion, solid-background cutout, watermarking and a queue you can cancel mid-run.

**English | [中文](#中文)**

## Why

Product photos usually need the same three steps repeated: convert to the store's format, remove the studio background, stamp a logo. Cloud tools upload your source images and charge per file. Image Bench does the whole pipeline locally with `sharp`, and previews and output share one code path, so what you see is what you get.

## Features

- **Batch conversion** — JPEG / PNG / WebP / AVIF / TIFF input, configurable format, quality, resize mode (fit / cover / inside) and max dimensions.
- **Solid-background cutout without AI** — samples the four corners for the background key colour, floods from the image edges so product regions that share the colour are not punched out, then feathers the edge.
- **Watermark engine** — text and image watermarks rendered as SVG overlays (nine anchors, rotation, opacity, multi-line), using the librsvg build already inside `sharp`.
- **Shared pipeline** — `convert.js` exposes `compose()` and is used by both the preview and the writer, so preview and output cannot drift.
- **Queue with cancellation** — jobs run in `worker_threads`; cancel propagates to the running file.
- **Bilingual UI** — Chinese and English, light and dark themes, borderless window with a custom title bar.
- **Honest error classification** — unsupported format, corrupt file and pixel-limit overflow are reported as distinct errors instead of a generic failure.

## Screenshots

| Main window (dark) | Comparison view |
|---|---|
| ![ready](screenshots/ready-dark-zh.png) | ![compare](screenshots/compare-dark-en.png) |

| Light theme | Effects panel |
|---|---|
| ![light](screenshots/ready-light-en.png) | ![fx](screenshots/fx-dark-zh.png) |

All screenshots are captured by the app itself (`npm run shot` renders the real window through `capturePage()`), not mocked up.

## Getting started

```bash
npm install
npm start
```

Requirements: Node.js 18+, Windows 10/11 (the packaging scripts target Windows).

### Tests

```bash
npm test          # engine, queue, cutout and watermark assertions
npm run shot      # renders the UI states and writes screenshots/, plus four UI assertions
```

`npm run shot` also checks config round-tripping, drag-and-drop classification, aspect-ratio linkage and leftover Chinese strings in the English UI.

## Project layout

```
main/        Electron main process: window, IPC, config, queue, scanning
renderer/    UI (vanilla JS, no framework)
worker/      sharp pipelines: convert, cutout, watermark, worker entry
shared/      format rules shared by UI and worker
scripts/     engine/queue/cutout/watermark tests and screenshot harness
```

## Notes

- `sharp` is N-API, so no `electron-rebuild` is required.
- The window is designed for 1080p at 125% scaling; content height is fixed at ~816 CSS px.
- EXIF orientation 5–8 rotates the canvas, so reported dimensions swap accordingly.

## License

No license file is included yet; the source is published for portfolio review. Contact the author before commercial reuse.

---

## 中文

# Image Bench —— 本地图片批量转换工具

一个完全离线运行的桌面图片批处理工具：格式转换、纯色去底、加水印，以及可中途取消的任务队列。

**为什么做它**：商品图总是重复同样三步——转成商城要求的格式、去掉棚拍背景、压上 logo。在线工具要先把原图上传，再按张收费。Image Bench 用 `sharp` 把整条流水线放在本地，并且预览与成品共用同一个 `compose()`，所见即所得。

## 功能

- **批量转换**：支持 JPEG / PNG / WebP / AVIF / TIFF 输入，可设输出格式、质量、缩放方式（fit / cover / inside）与最长边。
- **不用 AI 的纯色去底**：取四角中位色作为背景键色，从图片四边做连通洪水填充，只把与边缘连通的区域判为背景，避免主体上出现空洞，最后做边缘羽化。
- **水印引擎**：文字与图片水印以 SVG 叠加实现，九个锚点、旋转、透明度、多行，复用 `sharp` 内已带的 librsvg，不引新依赖。
- **预览与成品同一管线**：`convert.js` 暴露 `compose()`，预览和写盘都走它，杜绝"预览好看、导出走样"。
- **可取消队列**：任务跑在 `worker_threads`，取消能传到当前文件。
- **中英双语界面**：浅色/深色主题，无边框窗口配自绘顶栏。
- **错误分类**：格式不支持、文件损坏、像素超限分别报错，不混成一个"失败"。

## 截图

全部由应用自身渲染后抓取（`npm run shot` 走 `capturePage()`），不是画的示意图。

## 运行

```bash
npm install
npm start
```

要求 Node.js 18+、Windows 10/11（打包脚本面向 Windows）。

### 测试

```bash
npm test          # 引擎、队列、去底、水印断言
npm run shot      # 渲染各界面状态写入 screenshots/，并跑四项 UI 断言
```

`npm run shot` 还会检查配置往返、拖放判定、比例联动，以及英文态是否残留中文。

## 目录

- `main/` Electron 主进程：窗口、IPC、配置、队列、扫描
- `renderer/` 界面（原生 JS，无框架）
- `worker/` sharp 管线：转换、去底、水印、线程入口
- `shared/` 界面与 worker 共用的格式规则
- `scripts/` 测试与截图脚本

## 说明

- `sharp` 是 N-API，不需要 `electron-rebuild`。
- 界面按 1080p@125% 缩放设计，内容区高度约 816 CSS px。
- EXIF 方向 5–8 会交换宽高，输出尺寸按旋转后计算。