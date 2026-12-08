/* 水印与换底色引擎实测。用法：node scripts/test-watermark.mjs
 * 产物在 build/wmtest/，可以直接打开看图核对效果。 */
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { convert, preview } = require('../worker/convert.js');
const { buildSvg } = require('../worker/watermark.js');
const { cutout } = require('../worker/cutout.js');

const OUT = 'build/wmtest';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

let pass = 0;
let fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  \x1b[32m✓\x1b[0m ${name}`); }
  else { fail++; console.log(`  \x1b[31m✗ ${name}\x1b[0m ${detail}`); }
};

const W = 1000;
const H = 700;
const mk = (w, h, ch = 3) => {
  const b = Buffer.alloc(w * h * ch);
  for (let i = 0; i < b.length; i += ch) {
    const g = 120 + (i % 89);
    b[i] = g; b[i + 1] = g * 0.75; b[i + 2] = g * 0.6;
    if (ch === 4) b[i + 3] = 255;
  }
  return b;
};

const BASE = path.join(OUT, 'base.png');
await sharp(mk(W, H), { raw: { width: W, height: H, channels: 3 } }).png().toFile(BASE);

const rawOf = async (file) => (await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true }));
const px = (d, w, x, y) => { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
const diffCount = (a, b) => { let c = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) c += 1; return c; };

console.log('\n\x1b[1m[1] 文字水印\x1b[0m');
{
  const base = await rawOf(BASE);
  const run = async (name, text) => {
    const out = path.join(OUT, `${name}.png`);
    const r = await convert({ input: BASE, output: out, target: 'png', level: 'off', watermark: { text: { on: true, ...text } } });
    return { r, d: await rawOf(out) };
  };

  const plain = await run('无水印', { on: false, lines: 'x' });
  check('不开水印时像素完全不变', diffCount(base.data, plain.d.data) === 0);

  const br = await run('右下', { lines: '转图坊 水印测试', size: 40, position: 'br', margin: 30, opacity: 0.8, angle: 0, color: '#ff6b3d' });
  const corner = px(br.d.data, W, 900, 640);
  const center = px(br.d.data, W, 500, 350);
  check(`右下角有中文水印（该点像素 ${corner.slice(0, 3).join(',')} 已改变）`, Math.abs(corner[0] - px(base.data, W, 900, 640)[0]) > 20);
  check('画面中心未被波及', Math.abs(center[0] - px(base.data, W, 500, 350)[0]) < 8);

  const rot = await run('旋转', { lines: '斜向水印 -18°', size: 46, position: 'mc', angle: -18, opacity: 0.9, color: '#ffffff' });
  check('旋转不改变输出尺寸', rot.r.width === W && rot.r.height === H);
  check('旋转后中心区确实画上去了', diffCount(base.data, rot.d.data) > 3000);

  const multi = await run('多行', { lines: ['第一行', '第二行', '第三行'], size: 34, position: 'ml', margin: 24, opacity: 1, color: '#ffffff' });
  const rowHits = [];
  for (let y = 0; y < H; y += 1) {
    let c = 0;
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      if (Math.abs(multi.d.data[i] - base.data[i]) > 24) c += 1;
    }
    if (c > 20) rowHits.push(y);
  }
  check(`三行文字生成 ${countBands(rowHits)} 个独立笔段带（期望 3）`, countBands(rowHits) === 3, `实际 ${countBands(rowHits)}，命中行 ${rowHits[0]}..${rowHits.at(-1)}`);

  const tile = await run('平铺', { lines: '样本确认样', size: 30, opacity: 0.35, color: '#ffffff', tile: { on: true, gapX: 240, gapY: 150 } });
  /* 抽样点会正好落在字缝里导致误判，改成数四个象限各自的改动像素 */
  const quad = [0, 0, 0, 0];
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      if (Math.abs(tile.d.data[i] - base.data[i]) > 6) quad[(y >= H / 2 ? 2 : 0) + (x >= W / 2 ? 1 : 0)] += 1;
    }
  }
  check(`平铺真的铺满四个象限（改动像素 ${quad.join(' / ')}，每块应 > 500）`, quad.every((c) => c > 500));

  const evil = await run('转义', { lines: '<script>alert("x")</script> & \'引号\'', size: 26, position: 'mc', opacity: 0.9, color: '#ffffff' });
  check('文字里的 XML 特殊字符不会撑破 SVG', evil.r.ok === true, evil.r.message);
  fs.writeFileSync(path.join(OUT, 'svg-转义.svg'), buildSvg(400, 100, { text: { on: true, lines: '<b>&amp;</b> "q"', size: 20, position: 'mc' } }));
}

console.log('\n\x1b[1m[2] 图片水印\x1b[0m');
{
  const logo = path.join(OUT, 'logo.png');
  await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" rx="18" fill="#12b76a"/></svg>')).png().toFile(logo);
  const { loadImageMark } = require('../worker/watermark.js');
  const mark = await loadImageMark(logo);
  check(`读图得到 data URL 与宽高比 ratio=${mark.ratio.toFixed(2)}（应 0.50）`, Math.abs(mark.ratio - 0.5) < 0.01);

  const base = await rawOf(BASE);
  const r = await convert({
    input: BASE, output: path.join(OUT, '图片水印.png'), target: 'png', level: 'off',
    watermark: { image: { on: true, ...mark, scale: 0.2, position: 'tl', margin: 40, opacity: 1, angle: 0 } },
  });
  const d = await rawOf(path.join(OUT, '图片水印.png'));
  const inside = px(d.data, W, 120, 90);
  check(`左上角贴上绿色 logo（该点 ${inside.slice(0, 3).join(',')}）`, inside[1] > 120 && inside[0] < 90);
  const far = px(d.data, W, 900, 620);
  check('右下角未受影响', Math.abs(far[0] - base.data[(620 * W + 900) * 4]) < 6);
  /* 用绿色像素的实际包围盒验证 scale 与 ratio 是否真的按预期落位，而不是只看"没报错" */
  let minX = W;
  let maxX = -1;
  let minY = H;
  let maxY = -1;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      if (d.data[i + 1] > 140 && d.data[i] < 90) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const gotW = maxX - minX + 1;
  const gotH = maxY - minY + 1;
  check(`logo 实际落位 ${minX},${minY} 起、${gotW}×${gotH}（期望 40,40 起、200×100）`,
    gotW === 200 && gotH === 100 && minX === 40 && minY === 40);
}

console.log('\n\x1b[1m[3] 证件照换底色（蓝底 → 白底）\x1b[0m');
{
  /* 衣服用中性灰 #6b6b6b（R=G=B），这样测到的蓝边只可能来自背景反射，不会和衣服本色混在一起。
   * 再往肩膀上缘叠一层高斯模糊的蓝，模拟真实棚拍里的色溢。 */
  const id = path.join(OUT, '蓝底证件照.jpg');
  await sharp(Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800">
       <defs><filter id="b" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="16"/></filter></defs>
       <rect width="600" height="800" fill="#438edb"/>
       <path d="M120 800 Q140 560 300 540 Q460 560 480 800 Z" fill="#6b6b6b"/>
       <path d="M150 600 Q300 520 450 600" fill="none" stroke="#438edb" stroke-width="46" opacity=".6" filter="url(#b)"/>
       <ellipse cx="300" cy="300" rx="120" ry="150" fill="#e8c8a8"/>
       <path d="M180 250 Q300 120 420 250 Q420 180 300 150 Q180 180 180 250 Z" fill="#241d18"/>
     </svg>`
  )).jpeg({ quality: 92 }).toFile(id);

  const run = (name, despill) => convert({
    input: id, output: path.join(OUT, `${name}.png`), target: 'png', level: 'off',
    cutout: { on: true, tolerance: 26, feather: 26, replaceColor: [255, 255, 255], despill },
  });
  const r = await run('换白底', 0.75);
  const d = await rawOf(path.join(OUT, '换白底.png'));
  console.log(`  · 引擎报告：去底 ${(r.stats.cutRemoved * 100).toFixed(1)}%，处理色溢像素 ${r.stats.spillFixed}`);
  const corner = px(d.data, 600, 20, 20);
  const face = px(d.data, 600, 300, 320);
  check(`四角变成纯白（${corner.slice(0, 3).join(',')}）`, corner[0] > 248 && corner[1] > 248 && corner[2] > 248);
  check(`脸部肤色保住（${face.slice(0, 3).join(',')}，红通道应高于蓝）`, face[0] > face[2]);
  check('换底后是实底（alpha=255），证件照不能留透明', corner[3] === 255);

  await run('换白底-未去溢', 0);
  const dn = await rawOf(path.join(OUT, '换白底-未去溢.png'));
  /* 肩膀上的蓝溢：在中性灰衣服区域内找 B 明显高于 R 的点 */
  /* despill 是把蓝溢出量压小而不是清零，所以数"超标像素个数"几乎不变——
   * 正确的指标是这条带上的平均溢出量与最坏值。 */
  const spillLevel = (src) => {
    let sum = 0;
    let worst = 0;
    let hits = 0;
    let n = 0;
    let chroma = 0;
    for (let y = 560; y < 760; y += 1) {
      for (let x = 180; x < 420; x += 1) {
        const p = px(src, 600, x, y);
        const excess = p[2] - p[0];
        n += 1;
        sum += Math.max(0, excess);
        chroma += Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2]);
        if (excess > 10) hits += 1;
        worst = Math.max(worst, excess);
      }
    }
    return { mean: sum / n, worst, hits, chroma: chroma / n };
  };
  const before = spillLevel(dn.data);
  const after = spillLevel(d.data);
  console.log(`  · 平均蓝溢 ${before.mean.toFixed(1)} → ${after.mean.toFixed(1)}，最严重 ${before.worst} → ${after.worst}，色度(最大通道差) ${before.chroma.toFixed(1)} → ${after.chroma.toFixed(1)}`);
  check(`去色溢把平均蓝溢出量降下来了（${before.mean.toFixed(1)} → ${after.mean.toFixed(1)}，需降 ≥25%）`, after.mean < before.mean * 0.75);
  /* 只砍蓝通道会留下青绿色，所以必须验整体色度而不是单看蓝 */
  check(`去色溢后整体色度也降下来了（${before.chroma.toFixed(1)} → ${after.chroma.toFixed(1)}，需降 ≥25%）`, after.chroma < before.chroma * 0.75);
  check('去色溢后衣服仍是中性灰，没有被洗成别的颜色', (() => { const p = px(d.data, 600, 300, 700); return Math.abs(p[0] - p[2]) < 14 && Math.abs(p[0] - p[1]) < 14; })());
}

console.log('\n\x1b[1m[4] 预览与成品必须一致\x1b[0m');
{
  const cfg = { target: 'jpeg', level: 'std', outW: 600, outH: 600, lock: true, watermark: { text: { on: true, lines: '一致性检查', size: 30, position: 'mc', opacity: 0.7, color: '#ffffff' } } };
  const p = await preview({ input: BASE, ...cfg });
  const c = await convert({ input: BASE, output: path.join(OUT, '成品.jpg'), ...cfg });
  check(`预览成功返回（失败原因：${p.ok ? '无' : p.message}）`, !!p.ok);
  if (p.ok) {
    const pd = await sharp(p.buffer).ensureAlpha().raw().toBuffer();
    const cd = (await rawOf(path.join(OUT, '成品.jpg'))).data;
    check('预览与写盘尺寸一致', p.width === c.width && p.height === c.height);
    check('预览与写盘像素基本一致（同一管线）', diffCount(pd, cd) < 2000, `差异像素 ${diffCount(pd, cd)}`);
  }
}

function countBands(ys) {
  let bands = 0;
  for (let i = 0; i < ys.length; i += 1) if (i === 0 || ys[i] - ys[i - 1] > 3) bands += 1;
  return bands;
}

console.log(`\n\x1b[1m结果：${pass} 项通过，${fail} 项失败\x1b[0m\n`);
process.exit(fail ? 1 : 0);
