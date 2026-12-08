/* 图像转换管线。可在 worker_threads 里跑，也可被测试脚本直接 require。
 * 只认 shared/rules.js 的规则，界面显示什么这里就输出什么。
 * convert（写盘）与 preview（界面预览）共用同一个 compose()，杜绝预览与成品不一致。 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const R = require('../shared/rules');
const { cutout } = require('./cutout');
const watermark = require('./watermark');

const MAX_PIXELS = 268402688; // 与 sharp 默认上限一致，超出即报错而不是静默降质

/* EXIF orientation 5–8 表示需要旋转 90/270°，宽高互换 */
const orientedDims = (meta) =>
  meta.orientation >= 5 && meta.orientation <= 8
    ? { width: meta.height, height: meta.width }
    : { width: meta.width, height: meta.height };

const classify = (err, srcFormat) => {
  const msg = String((err && err.message) || err);
  if (/Unsupported input image format|Unsupported image type|not a valid/i.test(msg)) return { code: 'UNSUPPORTED', message: `不支持的格式：${srcFormat || '未知'}` };
  if (/VipsJpeg|corrupt|premature|truncated/i.test(msg)) return { code: 'CORRUPT', message: '文件已损坏或不完整' };
  if (/pixel|too large|memory|unable to read/i.test(msg)) return { code: 'TOO_LARGE', message: '像素数超出处理上限' };
  return { code: 'FAILED', message: msg.split('\n')[0] };
};

async function analyze(job) {
  const {
    input, target = 'auto', quality = null, level = 'std', keepIcc = true,
    outW = 0, outH = 0, lock = true, fitMode = 'contain', noUpscale = true, ratio = 0,
  } = job;

  const meta = await sharp(input, { failOn: 'error', limitInputPixels: MAX_PIXELS }).metadata();
  const srcFormat = meta.format;
  const { width: srcW, height: srcH } = orientedDims(meta);
  const format = R.resolveFormat(target, srcFormat);
  const enc = R.resolveEncode({ format, quality, level, keepIcc });
  const resize = R.resolveResize({ outW, outH, lock, fitMode, noUpscale, ratio, srcW, srcH });
  return { meta, srcFormat, srcW, srcH, format, enc, resize, predicted: R.predictDims(srcW, srcH, resize) };
}

const hasEffect = (job) => !!(job.cutout && job.cutout.on) || !!(job.watermark && ((job.watermark.text && job.watermark.text.on) || (job.watermark.image && job.watermark.image.on)));

/** 解码 → 缩放 → 去底 → 铺底 → 水印 → 编码参数，返回一个 sharp 实例与统计 */
async function compose(job, a) {
  /* rotate() 不带参数 = 按 EXIF 自动转正，之后所有尺寸都以转正后为准 */
  let p = sharp(job.input, { failOn: 'error', limitInputPixels: MAX_PIXELS }).rotate();
  if (a.resize) p = p.resize(a.resize);

  const stats = {};
  /* 叠加层必须和最终画布同尺寸。不能用 p.metadata()——它返回的是输入图尺寸，
   * 底图缩放后就会比画布大而让 composite 直接报错。 */
  let canvasW = a.predicted.width;
  let canvasH = a.predicted.height;

  /* 去底需要逐像素，先落到 raw；顺带把尺寸确定下来 */
  if (job.cutout && job.cutout.on) {
    const { data, info } = await p.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    canvasW = info.width;
    canvasH = info.height;
    const opt = { ...job.cutout };
    if (opt.autoKey !== false && !opt.key) opt.key = undefined;
    const r = cutout(data, info.width, info.height, opt);
    stats.cutRemoved = r.removed;
    stats.spillFixed = r.spillFixed;
    stats.keyColor = r.key;
    p = sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } });
  }

  /* JPEG 不支持透明，且 sharp 的 flatten 默认底色是黑色——必须显式铺底。
   * 其余格式的 contain 留白由 resize 的 background 参数直接产出透明，不需要再 flatten。 */
  if (a.format === 'jpeg') p = p.flatten({ background: job.matte || '#ffffff' });

  if (job.watermark) {
    const wm = await watermark.apply(p, canvasW, canvasH, job.watermark);
    p = wm.pipeline;
    stats.watermarked = wm.marks;
  }

  p = p.toFormat(a.format, a.enc.options);
  if (a.enc.keepAllMetadata) p = p.withMetadata();
  else if (a.enc.keepIcc) p = p.keepIccProfile();
  return { p, stats };
}

/** 转换并写盘。 @returns {Promise<object>} 永远 resolve，失败以 ok:false 表达 */
async function convert(job) {
  const startedAt = Date.now();
  const { input, output } = job;
  let inBytes = 0;
  try { inBytes = fs.statSync(input).size; } catch {
    return { ok: false, input, code: 'MISSING', message: `源文件读不到：${path.basename(input)}`, ms: Date.now() - startedAt };
  }

  let a;
  try {
    a = await analyze(job);
  } catch (err) {
    return { ok: false, input, ...classify(err), ms: Date.now() - startedAt };
  }

  /* GIF 原样复制：绝不动画转静图。带任何效果时例外——那时用户明确要的是效果 */
  if (R.isPassthrough(a.srcFormat) && !hasEffect(job)) {
    try {
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.copyFileSync(input, output);
    } catch (err) {
      return { ok: false, input, ...classify(err, a.srcFormat), ms: Date.now() - startedAt };
    }
    return { ok: true, copied: true, input, output, srcFormat: a.srcFormat, format: 'gif', srcW: a.srcW, srcH: a.srcH, width: a.srcW, height: a.srcH, predicted: a.predicted, level: job.level, inBytes, outBytes: inBytes, ms: Date.now() - startedAt };
  }

  try {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const { p, stats } = await compose(job, a);
    const info = await p.toFile(output);
    return {
      ok: true, input, output, srcFormat: a.srcFormat, format: a.format,
      srcW: a.srcW, srcH: a.srcH, width: info.width, height: info.height,
      predicted: a.predicted, level: job.level, stats,
      inBytes, outBytes: fs.statSync(output).size, ms: Date.now() - startedAt,
    };
  } catch (err) {
    return { ok: false, input, ...classify(err, a.srcFormat), ms: Date.now() - startedAt };
  }
}

/** 只算不写：给界面的前后对比预览用 */
async function preview(job) {
  const startedAt = Date.now();
  const { input } = job;
  let a;
  try {
    a = await analyze(job);
  } catch (err) {
    return { ok: false, input, ...classify(err), ms: Date.now() - startedAt };
  }
  const inBytes = fs.statSync(input).size;

  if (R.isPassthrough(a.srcFormat) && !hasEffect(job)) {
    return { ok: true, copied: true, input, srcFormat: a.srcFormat, format: 'gif', srcW: a.srcW, srcH: a.srcH, width: a.srcW, height: a.srcH, inBytes, outBytes: inBytes, ms: Date.now() - startedAt };
  }

  try {
    const { p, stats } = await compose(job, a);
    const { data, info } = await p.toBuffer({ resolveWithObject: true });
    return {
      ok: true, input, srcFormat: a.srcFormat, format: a.format,
      srcW: a.srcW, srcH: a.srcH, width: info.width, height: info.height,
      predicted: a.predicted, stats, buffer: data, inBytes, outBytes: data.length, ms: Date.now() - startedAt,
    };
  } catch (err) {
    return { ok: false, input, ...classify(err, a.srcFormat), ms: Date.now() - startedAt };
  }
}

module.exports = { convert, preview, analyze, compose, MAX_PIXELS };
