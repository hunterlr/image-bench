# Image Bench（转图坊）

**中文 | [English](README.md)**

完全离线的桌面图片批处理工具：格式转换、纯色去底、加水印、可取消的任务队列。

## 做什么

- 批量把 JPEG / PNG / WebP / AVIF / TIFF 转成目标格式，可设质量与最长边。
- 不用 AI 的纯色去底：取四角中位色作为背景键色，从图片四边做连通洪水填充，避免主体同色区域被打洞，最后边缘羽化。
- 文字/图片水印以 SVG 叠加实现，九个锚点、旋转、透明度、多行，复用 `sharp` 内置 librsvg，不引额外依赖。
- 预览与导出共用 `compose()`，所见即所得。
- 任务跑在 `worker_threads`，按文件取消；格式不支持、文件损坏、像素超限分别报错。

## 技术栈

- 外壳：Electron 33.4.11，无边框窗口
- 界面：原生 JS + CSS，无框架，中英双语、明暗双主题
- 图像：`sharp` 0.33（libvips），N-API，无需 rebuild
- 并发：`worker_threads` 线程池
- 测试：纯 Node 脚本

## 目录结构

```
main/        窗口、IPC、配置、扫描、队列、输出路径
renderer/    界面（app.js、i18n.js、index.html、styles.css、演示素材）
worker/      sharp 管线：convert.js、cutout.js、watermark.js、worker.js
shared/      rules.js —— 界面与 worker 共用的格式规则
scripts/     引擎/队列/去底/水印测试、截图脚本、打包脚本
screenshots/ README 用到的界面截图
```

## 使用

```bash
npm install
npm start          # 运行
npm test           # 引擎 / 队列 / 去底 / 水印断言
npm run shot       # 渲染各界面状态到 build/shots，并跑 4 项 UI 断言
npm run dist       # 打包 Windows 版到 dist2/
```

把图片或文件夹拖进窗口，选输出格式与参数后开始。输出默认落在每个源目录下的 `转图坊输出`。

## 配置项

配置持久化在 `%APPDATA%/转图坊/config.json`，界面里可改：

| 键 | 默认 | 说明 |
|---|---|---|
| `settings.lang` | `zh` | 界面语言（`zh` / `en`） |
| `settings.theme` | `dark` | `dark` / `light` |
| `settings.outDir` | `""` | 输出根目录；空 = 每个源目录内 |
| `settings.keepStructure` | `true` | 保留子目录结构 |
| `settings.numberDup` | `true` | 重名加序号，不覆盖 |
| `settings.jobs` | `2` | 并行文件数 |
| `settings.threads` | `3` | 单任务 sharp 线程数 |
| `params.target` | `auto` | 目标格式；`auto` 保持源格式 |
| `params.quality` | `null` | 编码质量，`null` 用编码器默认 |
| `params.outW` / `outH` | `0` | 限制框；`0` 表示不缩放 |
| `params.fitMode` | `contain` | `contain` / `cover` / `inside` |
| `params.lock` | `true` | 缩放时锁定比例 |
| `params.noUpscale` | `true` | 不放大 |
| `params.matte` | `#ffffff` | 透明图的衬底色 |
| `params.level` | `std` | 压缩强度预设 |
| `params.keepIcc` | `true` | 保留 ICC 色彩配置 |

## 截图

均为应用自身渲染后抓取（`npm run shot` → `capturePage()`），不是示意图。

## 限制

- 只打包 Windows。
- 去底面向纯色背景产品图，不做复杂场景分割。
- EXIF 方向 5–8 会交换宽高，输出尺寸按旋转后计算。
