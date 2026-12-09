# Image Bench

Offline desktop batch image converter: format conversion, solid-background cutout, watermarking and a cancellable job queue.

**English | [中文](README.zh-CN.md)**

## What it does

- Converts JPEG / PNG / WebP / AVIF / TIFF in batches to a target format, quality and maximum size.
- Removes solid studio backgrounds without AI: samples the four corners for the key colour, floods from the image edges so same-coloured product areas are not punched out, then feathers the edge.
- Draws text or image watermarks as SVG overlays (nine anchors, rotation, opacity, multi-line) using the librsvg build already inside `sharp`.
- Previews and writes through the same `compose()` function, so the preview cannot drift from the output.
- Runs jobs in `worker_threads` with per-file cancellation; reports unsupported format, corrupt file and pixel-limit overflow as separate errors.

## Tech stack

| Layer | Choice |
|---|---|
| Shell | Electron 33.4.11, borderless window |
| UI | Vanilla JS + CSS, no framework, zh/en + light/dark |
| Imaging | `sharp` 0.33 (libvips), N-API, no rebuild needed |
| Concurrency | `worker_threads` pool |
| Tests | Node scripts, no test framework |

## Project structure

```
main/        window, IPC, config, scan, queue, output path
renderer/    UI (app.js, i18n.js, index.html, styles.css, demo assets)
worker/      sharp pipelines: convert.js, cutout.js, watermark.js, worker.js
shared/      rules.js — format/label rules shared by UI and worker
scripts/     engine, queue, cutout, watermark tests; screenshot harness; packaging
screenshots/ UI captures used in this README
```

## Usage

```bash
npm install
npm start          # run the app
npm test           # engine / queue / cutout / watermark assertions
npm run shot       # render UI states to build/shots and run 4 UI assertions
npm run dist       # package a Windows build into dist2/
```

Drop images or folders onto the window, pick output format and options, press start. Output defaults to a `转图坊输出` folder inside each source directory.

## Configuration

Settings persist to `%APPDATA%/转图坊/config.json` and are edited from the UI:

| Key | Default | Meaning |
|---|---|---|
| `settings.lang` | `zh` | UI language (`zh` / `en`) |
| `settings.theme` | `dark` | `dark` / `light` |
| `settings.outDir` | `""` | Output root; empty = per-source folder |
| `settings.keepStructure` | `true` | Mirror sub-directory structure |
| `settings.numberDup` | `true` | Add a suffix instead of overwriting |
| `settings.jobs` | `2` | Files processed in parallel |
| `settings.threads` | `3` | sharp threads per job |
| `params.target` | `auto` | Target format; `auto` keeps the source format |
| `params.quality` | `null` | Encoder quality, `null` = encoder default |
| `params.outW` / `outH` | `0` | Bounding box; `0` = keep size |
| `params.fitMode` | `contain` | `contain` / `cover` / `inside` |
| `params.lock` | `true` | Lock aspect ratio when resizing |
| `params.noUpscale` | `true` | Never enlarge beyond the source |
| `params.matte` | `#ffffff` | Matte colour for transparent inputs |
| `params.level` | `std` | Compression effort preset |
| `params.keepIcc` | `true` | Preserve embedded ICC profile |

## Screenshots

| Main window (dark) | Compare view |
|---|---|
| ![ready](screenshots/ready-dark-zh.png) | ![compare](screenshots/compare-dark-en.png) |

| Light theme | Effects panel |
|---|---|
| ![light](screenshots/ready-light-en.png) | ![fx](screenshots/fx-dark-zh.png) |

All captures come from the app rendering itself (`npm run shot` → `capturePage()`), not mock-ups.

## Limits

- Windows is the only packaged target.
- Cutout expects a solid, roughly uniform background; it does not segment complex scenes.
- EXIF orientation 5–8 rotates the canvas, so reported dimensions swap.
