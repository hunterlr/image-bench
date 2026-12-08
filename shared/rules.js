/* 尺寸真值表 + 格式判定 + 压缩参数矩阵。
 * 渲染层与 worker 共用这一份，保证「界面里写的」和「实际输出的」永远一致。
 * 纯函数，不依赖 sharp / DOM。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Rules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FORMATS = ['jpeg', 'png', 'webp', 'avif'];
  const LEVELS = ['off', 'std', 'high', 'max'];
  const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 };

  const norm = (v) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n > 0 ? n : 0;
  };

  /* ── 尺寸真值表（PLAN §3.2）──────────────────────────── */
  function resolveResize(input) {
    const { outW, outH, lock = true, fitMode = 'contain', noUpscale = true, ratio = 0, srcW = 0, srcH = 0 } = input;
    const enlarge = !noUpscale;
    let w = norm(outW);
    let h = norm(outH);

    /* 比例轴：锁死画布长宽比。此时「填满方式」决定图怎么进去，锁定比例让位给比例 */
    if (ratio > 0) {
      if (!w && !h) {
        if (!srcW || !srcH) return null;
        /* 没填尺寸：取能装进原图的最大该比例画布，天然不会放大 */
        w = Math.max(1, Math.min(srcW, Math.round(srcH * ratio)));
        h = Math.max(1, Math.round(w / ratio));
      } else if (w) {
        h = Math.max(1, Math.round(w / ratio));
      } else {
        w = Math.max(1, Math.round(h * ratio));
      }
      if (fitMode === 'stretch') return { width: w, height: h, fit: 'fill' };
      /* 禁止放大时先把画布夹到不超过原图：否则 contain 会产出一张大部分是留白的巨图 */
      if (!enlarge && srcW && srcH) {
        const s = Math.min(1, srcW / w, srcH / h);
        if (s < 1) {
          w = Math.max(1, Math.round(w * s));
          h = Math.max(1, Math.round(h * s));
        }
      }
      if (fitMode === 'cover') return { width: w, height: h, fit: 'cover', position: 'centre', withoutEnlargement: !enlarge };
      return { width: w, height: h, fit: 'contain', background: TRANSPARENT, withoutEnlargement: !enlarge };
    }

    if (!w && !h) return null;
    if (w && !h) return { width: w, fit: 'inside', withoutEnlargement: !enlarge };
    if (!w && h) return { height: h, fit: 'inside', withoutEnlargement: !enlarge };
    if (lock) return { width: w, height: h, fit: 'inside', withoutEnlargement: !enlarge };
    if (fitMode === 'stretch') return { width: w, height: h, fit: 'fill' };
    if (fitMode === 'cover') return { width: w, height: h, fit: 'cover', position: 'centre', withoutEnlargement: !enlarge };
    return { width: w, height: h, fit: 'contain', background: TRANSPARENT, withoutEnlargement: !enlarge };
  }

  /* 预测最终像素尺寸，供界面在动手前显示；必须与 libvips 实际结果一致 */
  function predictDims(srcW, srcH, resize) {
    if (!resize) return { width: srcW, height: srcH };
    const { width: w = 0, height: h = 0, fit = 'inside', withoutEnlargement = false } = resize;
    if (fit === 'fill' || fit === 'contain') return { width: w, height: h };
    if (fit === 'cover') {
      if (withoutEnlargement && srcW < w && srcH < h) return fitInside(srcW, srcH, w, h, true);
      return { width: w, height: h };
    }
    return fitInside(srcW, srcH, w, h, withoutEnlargement);
  }

  function fitInside(srcW, srcH, w, h, clamp) {
    const sx = w ? w / srcW : Infinity;
    const sy = h ? h / srcH : Infinity;
    let s = Math.min(sx, sy);
    if (clamp) s = Math.min(s, 1);
    if (!Number.isFinite(s)) s = 1;
    return { width: Math.max(1, Math.round(srcW * s)), height: Math.max(1, Math.round(srcH * s)) };
  }

  /* ── 格式判定（PLAN §3.3）────────────────────────────── */
  const SOURCE_EXT = { jpeg: 'jpg', png: 'png', webp: 'webp', avif: 'avif', gif: 'gif', tiff: 'tif', bmp: 'bmp', heif: 'heic' };

  function resolveFormat(target, srcFormat) {
    if (target && target !== 'auto') return target;
    if (FORMATS.includes(srcFormat)) return srcFormat;
    if (srcFormat === 'tiff') return 'png';
    if (srcFormat === 'bmp') return 'png';
    return 'png';
  }

  const extOf = (format) => (format === 'jpeg' ? 'jpg' : format);

  /* GIF 一律原样复制，绝不把动图变成静图 */
  const isPassthrough = (srcFormat) => srcFormat === 'gif';

  /* 输出扩展名：透传项保持 .gif，其余按最终格式 */
  function outputExt(srcFormat, target) {
    if (isPassthrough(srcFormat)) return 'gif';
    return extOf(resolveFormat(target, srcFormat));
  }

  /* ── 压缩参数矩阵（PLAN §3.4）────────────────────────── */
  const MATRIX = {
    jpeg: [
      { quality: null, mozjpeg: true, progressive: false },
      { quality: 72, mozjpeg: true, progressive: true },
      { quality: 60, mozjpeg: true, progressive: true, chromaSubsampling: '4:2:0' },
      { quality: 45, mozjpeg: true, progressive: true, chromaSubsampling: '4:2:0' },
    ],
    webp: [
      { quality: null, effort: 4 },
      { quality: 72, effort: 4 },
      { quality: 55, effort: 5 },
      { quality: 40, effort: 5 },
    ],
    avif: [
      { quality: null, effort: 4 },
      { quality: 44, effort: 4 },
      { quality: 36, effort: 4 },
      { quality: 28, effort: 4 },
    ],
    png: [
      { compressionLevel: 6 },
      { compressionLevel: 9 },
      { palette: true, colours: 256, effort: 7 },
      { palette: true, colours: 128, effort: 9 },
    ],
  };

  /* 各格式质量滑块的默认值。AVIF 的质量刻度与 JPEG 不可比：
   * 实测同一张照片 q82 的 AVIF 比 q82 的 JPEG 大 2 倍且慢 6 倍，沿用 JPEG 的 82 是陷阱。 */
  const DEFAULT_QUALITY = { jpeg: 82, png: 100, webp: 80, avif: 50 };

  function resolveEncode({ format, quality, level = 'std', keepIcc = true }) {
    const row = { ...(MATRIX[format][LEVELS.indexOf(level)] || MATRIX[format][0]) };
    if (row.quality === null) row.quality = Math.min(100, Math.max(1, Math.round(quality ?? DEFAULT_QUALITY[format])));
    return {
      format,
      options: row,
      /* 关闭 Web 压缩 → 保留全部元数据；开启 → 剥离，只按需保留色彩配置文件 */
      keepAllMetadata: level === 'off',
      keepIcc: level !== 'off' && keepIcc,
    };
  }

  /* 界面「生效参数」列表的唯一数据源。
   * 只吐 i18n 键与 token，翻译交给渲染层——规则文件不能锁死中文。 */
  function describeEncode(params) {
    const { format, options, keepAllMetadata, keepIcc } = params;
    const rows = [];
    if (format === 'png') {
      rows.push(['f3.quality', options.palette ? `${options.colours}c` : 'lossless']);
      rows.push(['f3.effort', String(options.palette ? options.effort : options.compressionLevel)]);
    } else {
      rows.push(['f3.quality', String(options.quality)]);
      rows.push(['f3.effort', options.effort === undefined ? 'default' : String(options.effort)]);
    }
    rows.push(['f3.meta', keepAllMetadata ? 'keep' : keepIcc ? 'strip' : 'stripIcc']);
    return rows;
  }

  return { FORMATS, LEVELS, DEFAULT_QUALITY, resolveResize, predictDims, resolveFormat, extOf, outputExt, isPassthrough, resolveEncode, describeEncode };
});
