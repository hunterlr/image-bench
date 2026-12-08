/* 去底效果实测：造四种典型电商场景，对比「全局色键」与「边缘连通」两种做法。
 * 用法：node scripts/test-cutout.mjs   产物在 build/cutout/ */
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { cutout, autoKey } = require('../worker/cutout.js');

const OUT = 'build/cutout';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

let pass = 0;
let fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  \x1b[32m✓\x1b[0m ${name}`); }
  else { fail++; console.log(`  \x1b[31m✗ ${name}\x1b[0m ${detail}`); }
};

const W = 800;
const H = 800;

/* 用 SVG 画场景：比手写字节更接近真实图片（有描边、渐变、阴影） */
const SCENES = {
  '1-白底深商品': {
    bg: '#ffffff',
    body: `<rect x="220" y="180" width="360" height="440" rx="26" fill="#3a3f4a"/>
           <rect x="250" y="210" width="300" height="120" rx="12" fill="#c9ced8"/>`,
  },
  '2-白底白商品': {
    bg: '#ffffff',
    body: `<rect x="230" y="200" width="340" height="400" rx="24" fill="#ffffff" stroke="#9aa0ab" stroke-width="6"/>
           <rect x="300" y="260" width="200" height="240" rx="10" fill="#ffffff" stroke="#9aa0ab" stroke-width="4"/>
           <circle cx="400" cy="180" r="40" fill="#d8dce3"/>`,
  },
  '3-蓝底含蓝商品': {
    bg: '#1e6fd0',
    body: `<rect x="240" y="220" width="320" height="360" rx="20" fill="#f2f4f7"/>
           <rect x="300" y="300" width="200" height="120" rx="10" fill="#1e6fd0"/>`,
  },
  '4-白底柔和阴影': {
    bg: '#ffffff',
    body: `<defs><radialGradient id="sh"><stop offset="0%" stop-color="#000" stop-opacity=".30"/><stop offset="100%" stop-color="#000" stop-opacity="0"/></radialGradient></defs>
           <ellipse cx="400" cy="640" rx="250" ry="60" fill="url(#sh)"/>
           <rect x="250" y="220" width="300" height="380" rx="18" fill="#4a5568"/>`,
  },
};

const render = async (scene) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <rect width="${W}" height="${H}" fill="${scene.bg}"/>${scene.body}</svg>`;
  return sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
};

/** 把带 alpha 的结果铺到洋红底上，透明与否一眼可见 */
const overMagenta = async (rgba, file) => {
  const img = await sharp(rgba, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
  const base = await sharp({ create: { width: W, height: H, channels: 4, background: '#ff00ff' } }).png().toBuffer();
  /* sharp 0.33 的 composite 只收 {input} 对象，传裸 Buffer 会报 Unsupported input 'undefined' */
  await sharp(base).composite([{ input: img }]).png().toFile(file);
};

const pixel = (rgba, x, y) => {
  const i = (y * W + x) * 4;
  return { r: rgba[i], g: rgba[i + 1], b: rgba[i + 2], a: rgba[i + 3] };
};

console.log('\n\x1b[1m[1] 全局色键 vs 边缘连通（关键差别：主体内的同色块会不会被打穿）\x1b[0m');
const sheets = [];
for (const [name, scene] of Object.entries(SCENES)) {
  const { data } = await render(scene);
  const key = autoKey(data, W, H);
  const label = `${name}  背景色 rgb(${key.join(',')})`;

  const global = Buffer.from(data);
  const g = cutout(global, W, H, { key, tolerance: 24, feather: 24, edgeOnly: false });

  const edge = Buffer.from(data);
  const e = cutout(edge, W, H, { key, tolerance: 24, feather: 24, edgeOnly: true });

  const fG = path.join(OUT, `${name}-全局.png`);
  const fE = path.join(OUT, `${name}-边缘.png`);
  await overMagenta(global, fG);
  await overMagenta(edge, fE);
  sheets.push(fG, fE);

  console.log(`  ${label.padEnd(34)} 全局去底 ${(g.removed * 100).toFixed(1)}%  边缘去底 ${(e.removed * 100).toFixed(1)}%`);

  if (name === '2-白底白商品') {
    /* 商品内部 (400,400) 是白色，必须活下来 */
    const insideG = pixel(global, 400, 400);
    const insideE = pixel(edge, 400, 400);
    check(`白底白商品：全局色键把商品内部打穿（alpha=${insideG.a}）`, insideG.a === 0, '预期会打穿，用来说明为什么不能只用全局');
    check(`白底白商品：边缘连通保住内部（alpha=${insideE.a}）`, insideE.a === 255);
    check('边缘连通仍去掉四角背景', pixel(edge, 5, 5).a === 0);
  }
  if (name === '3-蓝底含蓝商品') {
    const insideE = pixel(edge, 400, 360); // 商品上的蓝色块
    check(`蓝底含蓝商品：边缘连通保住商品上的蓝块（alpha=${insideE.a}）`, insideE.a === 255);
  }
  if (name === '1-白底深商品') {
    check('深色商品：背景被去掉且主体不透明', pixel(edge, 5, 5).a === 0 && pixel(edge, 400, 400).a === 255);
  }
  if (name === '4-白底柔和阴影') {
    /* 阴影核心离背景色很远，本来就该保留（电商图留投影通常更自然）；
     * 该有过渡的是外围渐变环，取椭圆边缘外侧一点验证羽化确实在起作用 */
    const core = pixel(edge, 400, 640);
    const far = pixel(edge, 30, 30);
    /* 单点取样不可靠（渐变环上恰好落在哪个区间取决于取整），改成横扫一条线数过渡像素 */
    let partial = 0;
    for (let x = 420; x <= 700; x += 1) {
      const a = pixel(edge, x, 640).a;
      if (a > 0 && a < 255) partial += 1;
    }
    check(`柔和阴影：远处背景全透明（alpha=${far.a}）`, far.a === 0);
    check(`柔和阴影：投影核心按设计保留（alpha=${core.a}）`, core.a === 255);
    check(`柔和阴影：渐变带上有 ${partial} 个部分透明像素，说明羽化真的产生过渡`, partial > 20);
  }
}

console.log('\n\x1b[1m[3] 容差在真实噪声下的作用（背景过 JPEG，不再是一片纯色）\x1b[0m');
{
  /* 把矢量场景过一遍 JPEG，背景就有了压缩噪声——这才是真实商品图的样子 */
  const noisy = await sharp(Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
       <rect width="${W}" height="${H}" fill="#ffffff"/>
       <rect x="230" y="200" width="340" height="400" rx="24" fill="#ffffff" stroke="#8b93a1" stroke-width="10"/>
       <circle cx="400" cy="185" r="34" fill="#b9bfca"/></svg>`
  )).jpeg({ quality: 88 }).toBuffer();
  const { data: raw, info } = await sharp(noisy).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const key = autoKey(raw, info.width, info.height);
  const at = (buf, x, y) => buf[((y * info.width) + x) * 4 + 3];

  console.log(`  背景取样色 rgb(${key.join(',')})；主体内部取样点 (400,400)，浅灰装饰点 (400,185)`);
  const rows = [];
  for (const tol of [4, 8, 12, 20, 32, 48]) {
    const buf = Buffer.from(raw);
    const r = cutout(buf, info.width, info.height, { key, tolerance: tol, feather: Math.max(6, tol) });
    const inside = at(buf, 400, 400);
    const deco = at(buf, 400, 185);
    rows.push({ tol, inside, deco, removed: r.removed });
    console.log(`  容差 ${String(tol).padStart(2)} → 去底 ${(r.removed * 100).toFixed(1)}%  主体内 alpha=${inside}  浅灰装饰 alpha=${deco}`);
  }
  /* 容差必须真的改变结果（纯色图上不会，那是测试素材的问题不是算法的问题） */
  check('JPEG 噪声下容差会改变去底比例', new Set(rows.map((r) => r.removed.toFixed(3))).size > 1);
  /* 找出开始渗进主体的临界容差——默认值必须留在这个临界点之下 */
  const leak = rows.find((r) => r.inside !== 255);
  check(`渗进主体的临界容差 = ${leak ? leak.tol : '未出现'}（默认值必须低于它）`, !!leak && leak.tol >= 32);
  /* 找一个既不渗进主体、又能去净背景的容差区间 */
  const safe = rows.filter((r) => r.inside === 255);
  check(`存在保住主体的容差区间（找到 ${safe.length}/6 档，最大到 ${safe.length ? Math.max(...safe.map((r) => r.tol)) : '无'}）`, safe.length >= 3);
}

console.log('\n\x1b[1m[4] 耗时\x1b[0m');
{
  const t1 = Date.now();
  const { data } = await render(SCENES['1-白底深商品']);
  const key = autoKey(data, W, H);
  console.log(`  800×800 含 SVG 渲染与取样：${Date.now() - t1}ms`);
  const t = Date.now();
  cutout(Buffer.from(data), W, H, { key, tolerance: 24, feather: 24 });
  console.log(`  800×800 纯去底：${Date.now() - t}ms`);
  const big = await sharp({ create: { width: 4000, height: 3000, channels: 4, background: '#ffffff' } }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const t2 = Date.now();
  cutout(big.data, 4000, 3000, { key: [255, 255, 255], tolerance: 24, feather: 24 });
  console.log(`  4000×3000 纯去底：${Date.now() - t2}ms（1200 万像素）`);
}

const contact = path.join(OUT, '对比总览.png');
const cols = 2;
const cell = 400;
const rows = Math.ceil(sheets.length / cols);
const canvas = Buffer.alloc(cols * cell * rows * cell * 3);
for (let i = 0; i < sheets.length; i += 1) {
  const buf = await sharp(sheets[i]).resize(cell, cell).removeAlpha().raw().toBuffer();
  const cx = (i % cols) * cell;
  const cy = Math.floor(i / cols) * cell;
  for (let y = 0; y < cell; y += 1) buf.copy(canvas, ((cy + y) * cols * cell + cx) * 3, y * cell * 3, (y + 1) * cell * 3);
}
await sharp(canvas, { raw: { width: cols * cell, height: rows * cell, channels: 3 } }).png().toFile(contact);
console.log(`\n对比总览（左列全局色键，右列边缘连通；洋红底=透明）：${contact}`);

console.log(`\n\x1b[1m结果：${pass} 项通过，${fail} 项失败\x1b[0m\n`);
process.exit(fail ? 1 : 0);
