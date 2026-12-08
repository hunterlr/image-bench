/* 水印引擎：用 SVG 叠加实现文字与图片水印。
 * 选 SVG 而不是逐像素绘制的原因：librsvg 已经在 sharp 里，中文/旋转/透明度/多行都是它的基本能力，
 * 不需要引新依赖，也不需要自己做字体排版。
 */
const fs = require('fs');
const sharp = require('sharp');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const POSITIONS = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'];

function anchor(position, w, h, margin) {
  const p = POSITIONS.includes(position) ? position : 'br';
  const col = p[1];
  const row = p[0];
  return {
    x: col === 'l' ? margin : col === 'r' ? w - margin : w / 2,
    y: row === 't' ? margin : row === 'b' ? h - margin : h / 2,
    col,
    row,
  };
}

/** @returns {string|null} 与底图同尺寸的 SVG 叠加层；没有任何水印时返回 null */
function buildSvg(w, h, cfg = {}) {
  const parts = [];
  const text = cfg.text || {};
  const img = cfg.image || {};

  if (text.on) {
    const lines = (Array.isArray(text.lines) ? text.lines : String(text.lines || '').split('\n'))
      .map((l) => String(l))
      .filter((l) => l.length > 0);
    if (lines.length) {
      const size = Math.max(1, Number(text.size) || 32);
      const lh = Math.round(size * 1.35);
      const margin = Math.max(0, Number(text.margin) || 24);
      const angle = Number(text.angle) || 0;
      const a = anchor(text.position, w, h, margin);
      const textAnchor = a.col === 'l' ? 'start' : a.col === 'r' ? 'end' : 'middle';
      /* 多行以锚点为中心展开，旋转也绕锚点，位置才不会因为行数而漂移 */
      const startY = a.row === 't' ? margin + size : a.row === 'b' ? h - margin - (lines.length - 1) * lh : a.y - ((lines.length - 1) * lh) / 2 + size / 3;
      const fill = text.color || '#ffffff';
      const opacity = Math.max(0, Math.min(1, text.opacity ?? 0.5));
      const weight = text.weight || 600;
      const family = esc(text.font || 'Microsoft YaHei');

      const one = lines
        .map((line, i) => `<text x="${a.x}" y="${Math.round(startY + i * lh)}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${esc(fill)}" text-anchor="${textAnchor}">${esc(line)}</text>`)
        .join('');

      if (text.tile && text.tile.on) {
        /* 平铺：按画布真实坐标 0..w / 0..h 外扩一圈来铺，
         * 并以图面中心为旋转原点——早期版本按 -w/2..w/2 铺，一半水印跑到画面外 */
        const gx = Math.max(size * 2, Number(text.tile.gapX) || 260);
        const gy = Math.max(lh * 2, Number(text.tile.gapY) || 160);
        const cell = [];
        let row = 0;
        for (let cy = -gy; cy <= h + gy; cy += gy, row += 1) {
          const offset = row % 2 ? gx / 2 : 0;
          for (let cx = -gx + offset; cx <= w + gx; cx += gx) {
            lines.forEach((line, i) => {
              cell.push(`<text x="${Math.round(cx)}" y="${Math.round(cy + i * lh)}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${esc(fill)}" text-anchor="middle">${esc(line)}</text>`);
            });
          }
        }
        parts.push(`<g opacity="${opacity}" transform="rotate(${angle} ${w / 2} ${h / 2})">${cell.join('')}</g>`);
      } else {
        parts.push(`<g opacity="${opacity}" transform="rotate(${angle} ${Math.round(a.x)} ${Math.round(startY)})">${one}</g>`);
      }
    }
  }

  if (img.on && img.dataUrl) {
    const scale = Math.max(0.01, Math.min(1, Number(img.scale) || 0.2));
    const targetW = Math.max(1, Math.round(w * scale));
    const margin = Math.max(0, Number(img.margin) || 24);
    const angle = Number(img.angle) || 0;
    const opacity = Math.max(0, Math.min(1, img.opacity ?? 0.85));
    const a = anchor(img.position, w, h, margin);
    /* 图片用 x/y 定位左上角，所以锚点要按对齐方式回推 */
    const x = a.col === 'l' ? a.x : a.col === 'r' ? a.x - targetW : a.x - targetW / 2;
    const ratio = img.ratio && img.ratio > 0 ? img.ratio : 1;
    const targetH = Math.max(1, Math.round(targetW * ratio));
    const y = a.row === 't' ? a.y : a.row === 'b' ? a.y - targetH : a.y - targetH / 2;
    parts.push(
      `<image href="${img.dataUrl}" x="${Math.round(x)}" y="${Math.round(y)}" width="${targetW}" height="${targetH}" opacity="${opacity}" transform="rotate(${angle} ${Math.round(x + targetW / 2)} ${Math.round(y + targetH / 2)})"/>`
    );
  }

  if (!parts.length) return null;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join('')}</svg>`;
}

/** 读图片水印文件，返回 data URL 与宽高比（SVG 需要显式高度才不会变形） */
async function loadImageMark(file) {
  const buf = fs.readFileSync(file);
  const meta = await sharp(buf).metadata();
  const mime = meta.format === 'png' ? 'image/png' : meta.format === 'webp' ? 'image/webp' : 'image/jpeg';
  return {
    dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    ratio: meta.width ? meta.height / meta.width : 1,
  };
}

/**
 * 把水印叠到 sharp 实例上。
 * @param {import('sharp').Sharp} pipeline 已解码、已缩放（可选已去底）的实例
 */
async function apply(pipeline, w, h, cfg) {
  const svg = buildSvg(w, h, cfg);
  if (!svg) return { pipeline, marks: 0 };
  const overlay = await sharp(Buffer.from(svg)).png().toBuffer();
  return { pipeline: pipeline.composite([{ input: overlay, blend: 'over' }]), marks: 1 };
}

module.exports = { buildSvg, apply, loadImageMark, POSITIONS };
