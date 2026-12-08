/* M3 引擎自测：脱离界面直接验证尺寸真值表、透明铺底、元数据、GIF、CMYK、损坏文件。
 * 用法：node scripts/test-engine.mjs */
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { convert } = require('../worker/convert.js');
const R = require('../shared/rules.js');

const FIX = 'build/testfix';
const OUT = 'build/testout';
fs.rmSync(FIX, { recursive: true, force: true });
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(FIX, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

let pass = 0;
let fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  \x1b[32m✓\x1b[0m ${name}`); }
  else { fail++; console.log(`  \x1b[31m✗ ${name}\x1b[0m ${detail}`); }
};

/* libvips 把 AVIF 一律报成 heif 容器，判定格式要看文件头 brand。
 * ISO-BMFF：0-3 是 box 长度，4-7 才是 'ftyp'，8-11 是 major brand。 */
function brandOf(file) {
  const fd = fs.openSync(file, 'r');
  const b = Buffer.alloc(12);
  fs.readSync(fd, b, 0, 12, 0);
  fs.closeSync(fd);
  if (b.slice(4, 8).toString('latin1') !== 'ftyp') return null;
  return b.slice(8, 12).toString('latin1');
}
const realFormat = (file, want) => (want === 'avif' ? brandOf(file) : null) || sharp(file).metadata().then((m) => m.format);

/* sharp 0.33 的 metadata.exif 是原始 TIFF Buffer，不是解析后的对象 */
function hasExif(meta, marker = 'DO-NOT-LOSE') {
  if (!meta || !meta.exif) return false;
  const buf = Buffer.isBuffer(meta.exif) ? meta.exif : Buffer.from(meta.exif.data || []);
  return buf.includes(marker);
}

/* ── 生成测试素材 ─────────────────────────────────────── */
function noiseBuffer(w, h, channels = 3) {
  const buf = Buffer.alloc(w * h * channels);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * channels;
      const g = 120 + 90 * Math.sin(x / 23) * Math.cos(y / 31);
      const n = (Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1 * 30;
      for (let c = 0; c < Math.min(3, channels); c++) buf[i + c] = Math.max(0, Math.min(255, g * (1 - c * 0.18) + n));
      if (channels === 4) buf[i + 3] = 255;
    }
  }
  return buf;
}

const mk = (w, h, ch = 3) => sharp(noiseBuffer(w, h, ch), { raw: { width: w, height: h, channels: ch } });

const F = {};
F.photo = path.join(FIX, 'photo.jpg');
await mk(2200, 1400).jpeg({ quality: 95 }).toFile(F.photo);

/* 带透明的 PNG：左上角 1/4 完全透明 */
F.alpha = path.join(FIX, 'alpha.png');
{
  const w = 600, h = 400;
  const buf = noiseBuffer(w, h, 4);
  for (let y = 0; y < h / 2; y++) for (let x = 0; x < w / 2; x++) buf[(y * w + x) * 4 + 3] = 0;
  await sharp(buf, { raw: { width: w, height: h, channels: 4 } }).png().toFile(F.alpha);
}

F.still = path.join(FIX, 'still.gif');
await mk(400, 300).gif().toFile(F.still);

F.rotated = path.join(FIX, 'rotated.jpg');
await mk(1600, 1000).jpeg({ quality: 92 }).withMetadata({ orientation: 6 }).toFile(F.rotated);

F.exif = path.join(FIX, 'exif.jpg');
await mk(800, 600).jpeg({ quality: 92 })
  .withExif({ IFD0: { Artist: '转图坊测试', Copyright: 'DO-NOT-LOSE' } })
  .withMetadata()
  .withIccProfile('srgb')
  .toFile(F.exif);

F.webp = path.join(FIX, 'input.webp');
await mk(1200, 900).webp({ quality: 80 }).toFile(F.webp);

F.cmyk = path.join(FIX, 'cmyk.jpg');
let cmykOk = true;
try { await mk(800, 600).toColourspace('cmyk').jpeg({ quality: 90 }).toFile(F.cmyk); }
catch (e) { cmykOk = false; console.log(`  · 无法生成 CMYK 素材：${e.message.split('\n')[0]}`); }

F.corrupt = path.join(FIX, 'corrupt.jpg');
fs.writeFileSync(F.corrupt, Buffer.from('这不是图片，只是随机字节'.repeat(40)));

/* ── 1. 尺寸真值表 ────────────────────────────────────── */
console.log('\n\x1b[1m[1] 尺寸真值表（期望 / 界面预测 / 实际输出 必须三者一致）\x1b[0m');
const SIZE_CASES = [
  { name: '都不填 → 原尺寸',        src: F.photo, o: {}, expect: [2200, 1400] },
  { name: '只填宽 → 等比',          src: F.photo, o: { outW: 1000 }, expect: [1000, 636] },
  { name: '只填高 → 等比',          src: F.photo, o: { outH: 700 }, expect: [1100, 700] },
  { name: '宽高+锁比例 → 容纳',      src: F.photo, o: { outW: 1000, outH: 1000, lock: true }, expect: [1000, 636] },
  { name: '宽高+不锁+容纳 → 留白',   src: F.photo, o: { outW: 1000, outH: 1000, lock: false, fitMode: 'contain' }, expect: [1000, 1000] },
  { name: '宽高+不锁+裁剪 → 填满',   src: F.photo, o: { outW: 1000, outH: 1000, lock: false, fitMode: 'cover' }, expect: [1000, 1000] },
  { name: '宽高+不锁+拉伸 → 变形',   src: F.photo, o: { outW: 1000, outH: 1000, lock: false, fitMode: 'stretch' }, expect: [1000, 1000] },
  { name: '禁止放大（目标更大）',     src: F.photo, o: { outW: 5000, outH: 5000, lock: true, noUpscale: true }, expect: [2200, 1400] },
  { name: '允许放大',               src: F.photo, o: { outW: 5000, outH: 5000, lock: true, noUpscale: false }, expect: [5000, 3182] },
  { name: '竖长图 + 只填高',         src: F.photo, o: { outH: 300 }, expect: [471, 300] },
  { name: 'EXIF 竖图 + 只填宽',      src: F.rotated, o: { outW: 800 }, expect: [800, 1280], srcExpect: [1000, 1600] },
  { name: 'EXIF 竖图 + 宽高锁比例',  src: F.rotated, o: { outW: 600, outH: 600, lock: true }, expect: [375, 600], srcExpect: [1000, 1600] },
];

for (const c of SIZE_CASES) {
  const out = path.join(OUT, `size-${c.name.replace(/[^\w]/g, '')}.jpg`);
  const r = await convert({ input: c.src, output: out, target: 'jpeg', level: 'off', ...c.o });
  const actual = r.ok ? [r.width, r.height] : ['失败', r.message];
  const pred = r.ok ? [r.predicted.width, r.predicted.height] : ['-', '-'];
  const okSize = r.ok && actual[0] === c.expect[0] && actual[1] === c.expect[1];
  const okPred = r.ok && pred[0] === c.expect[0] && pred[1] === c.expect[1];
  const okSrc = !c.srcExpect || (r.srcW === c.srcExpect[0] && r.srcH === c.srcExpect[1]);
  check(`${c.name.padEnd(24)} 期望 ${c.expect.join('×').padEnd(10)} 预测 ${pred.join('×').padEnd(10)} 实际 ${actual.join('×')}`, okSize && okPred && okSrc);
}

/* ── 2. 格式与「原格式」判定 ──────────────────────────── */
console.log('\n\x1b[1m[2] 输出格式判定\x1b[0m');
const FMT_CASES = [
  ['原格式 ← jpeg', F.photo, 'auto', 'jpeg'],
  ['原格式 ← webp', F.webp, 'auto', 'webp'],
  ['原格式 ← png',  F.alpha, 'auto', 'png'],
  ['强转 avif',     F.photo, 'avif', 'avif'],
  ['强转 webp',     F.photo, 'webp', 'webp'],
  ['强转 png',      F.photo, 'png', 'png'],
];
for (const [i, [name, src, target, want]] of FMT_CASES.entries()) {
  const out = path.join(OUT, `fmt-${i}.${R.extOf(want)}`);
  const r = await convert({ input: src, output: out, target, level: 'std' });
  const real = r.ok ? await realFormat(r.output, want) : `err:${r.message}`;
  check(`${name.padEnd(18)} → ${String(real).padEnd(8)} 文件 ${path.basename(out)}`, real === want, `real=${real} want=${want}`);
}

/* ── 3. 透明铺底（sharp flatten 默认黑色，必须显式指定）── */
console.log('\n\x1b[1m[3] 透明图处理\x1b[0m');
{
  const r = await convert({ input: F.alpha, output: path.join(OUT, 'matte-white.jpg'), target: 'jpeg', level: 'std', matte: '#ffffff' });
  const { data, info } = await sharp(r.output).raw().toBuffer({ resolveWithObject: true });
  const i = (5 * info.width + 5) * info.channels; // 原完全透明的区域
  const px = [data[i], data[i + 1], data[i + 2]];
  check(`透明区转 JPG 铺白底：像素 ${px.join(',')}`, px.every((v) => v > 245), '若接近 0 说明踩到了 flatten 默认黑底');

  const r2 = await convert({ input: F.alpha, output: path.join(OUT, 'matte-red.jpg'), target: 'jpeg', level: 'std', matte: '#c81e1e' });
  const { data: d2, info: i2 } = await sharp(r2.output).raw().toBuffer({ resolveWithObject: true });
  const j = (5 * i2.width + 5) * i2.channels;
  check(`自定义铺底色 #c81e1e：像素 ${[d2[j], d2[j + 1], d2[j + 2]].join(',')}`, d2[j] > 170 && d2[j + 1] < 70);

  const rw = await convert({ input: F.alpha, output: path.join(OUT, 'matte-webp.webp'), target: 'webp', level: 'std' });
  const mw = await sharp(rw.output).metadata();
  check(`WebP 保留透明通道：channels ${mw.channels}`, mw.channels === 4);
}

/* ── 4. 元数据与 ICC ──────────────────────────────────── */
console.log('\n\x1b[1m[4] 元数据 / 色彩配置文件\x1b[0m');
{
  const off = await convert({ input: F.exif, output: path.join(OUT, 'meta-off.jpg'), target: 'jpeg', level: 'off' });
  const mo = await sharp(off.output).metadata();
  check(`压缩关闭 → 保留 EXIF（测试标记 ${hasExif(mo) ? '仍在' : '丢失'}）`, hasExif(mo));

  const std = await convert({ input: F.exif, output: path.join(OUT, 'meta-std.jpg'), target: 'jpeg', level: 'std', keepIcc: true });
  const ms = await sharp(std.output).metadata();
  check('标准压缩 → EXIF 已剥离', !hasExif(ms));
  check('标准压缩 → ICC 保留', !!ms.icc, 'icc 缺失');

  const lean = await convert({ input: F.exif, output: path.join(OUT, 'meta-lean.jpg'), target: 'jpeg', level: 'max', keepIcc: false });
  const ml = await sharp(lean.output).metadata();
  check('极限压缩 + 不保留 ICC → 配置文件也去掉', !ml.icc);
}

/* ── 5. GIF 原样复制 ──────────────────────────────────── */
console.log('\n\x1b[1m[5] GIF 与异常文件\x1b[0m');
{
  const r = await convert({ input: F.still, output: path.join(OUT, 'copy.gif'), target: 'webp', level: 'max' });
  const same = r.ok && r.copied === true && fs.readFileSync(r.output).equals(fs.readFileSync(F.still));
  check('GIF 强制转 WebP 仍然原样复制（不把动图变静图）', same);

  const bad = await convert({ input: F.corrupt, output: path.join(OUT, 'bad.jpg'), target: 'jpeg' });
  check(`损坏文件返回失败而不是崩进程：code=${bad.code}`, bad.ok === false && !!bad.code);

  if (cmykOk) {
    const cm = await convert({ input: F.cmyk, output: path.join(OUT, 'cmyk.jpg'), target: 'jpeg', level: 'std' });
    const m = cm.ok ? await sharp(cm.output).metadata() : null;
    check(`CMYK JPEG 能否直接处理：${cm.ok ? `可以，输出 ${m.space}` : `不行（${cm.message}）`}`, cm.ok === true);
  }
}

/* ── 6. 压缩矩阵实测表 ────────────────────────────────── */
console.log('\n\x1b[1m[6] 压缩矩阵实测（2200×1400 照片，源 ' + (fs.statSync(F.photo).size / 1024).toFixed(0) + ' KB）\x1b[0m');
console.log('   格式    档位      长边1920        原尺寸');
for (const fmt of ['jpeg', 'webp', 'avif', 'png']) {
  const series = [];
  for (const level of R.LEVELS) {
    const a = await convert({ input: F.photo, output: path.join(OUT, `m-a-${fmt}-${level}`), target: fmt, level, outW: 1920, outH: 1920, lock: true });
    const b = await convert({ input: F.photo, output: path.join(OUT, `m-b-${fmt}-${level}`), target: fmt, level });
    const kb = (n) => (n / 1024).toFixed(0).padStart(6) + ' KB';
    console.log(`   ${fmt.padEnd(7)} ${level.padEnd(7)} ${kb(a.outBytes)} ${String(a.ms).padStart(5)}ms   ${kb(b.outBytes)} ${String(b.ms).padStart(5)}ms`);
    series.push([a.outBytes, b.outBytes]);
  }
  /* 界面写着「越高越省」，就必须真的单调递减 */
  const mono = (i) => series.every((v, k) => k === 0 || v[i] < series[k - 1][i]);
  check(`   ${fmt}：档位体积单调递减（长边1920 与原尺寸两条曲线都成立）`, mono(0) && mono(1), JSON.stringify(series));
}

/* ── 7. 界面「生效参数」与实际一致 ─────────────────────── */
console.log('\n\x1b[1m[7] 界面显示 vs 实际参数\x1b[0m');
for (const fmt of ['jpeg', 'webp', 'avif', 'png']) {
  for (const level of R.LEVELS) {
    const p = R.resolveEncode({ format: fmt, quality: 82, level, keepIcc: true });
    const rows = R.describeEncode(p);
    const r = await convert({ input: F.exif, output: path.join(OUT, `d-${fmt}-${level}`), target: fmt, level });
    const real = await realFormat(r.output, fmt);
    const m = await sharp(r.output).metadata();
    const label = rows.map(([k, v]) => `${k}=${v}`).join(' ');
    const consistent = real === fmt && (level === 'off' ? hasExif(m) : !hasExif(m));
    check(`${fmt.padEnd(5)} ${level.padEnd(5)} ${label.padEnd(46)} 实测 ${real} space=${m.space} ch=${m.channels}`, consistent);
  }
}

/* ── 8. 比例轴 ────────────────────────────────────────── */
console.log('\n\x1b[1m[8] 固定比例（画布长宽比锁死）\x1b[0m');
const RATIO = { '1:1': 1, '4:3': 4 / 3, '3:4': 3 / 4, '16:9': 16 / 9, '9:16': 9 / 16, '3:2': 3 / 2, '2:3': 2 / 3 };
/* 源图 2200×1400 */
const RATIO_CASES = [
  ['1:1 不填尺寸 → 装进原图的最大正方形', { ratio: RATIO['1:1'] }, [1400, 1400]],
  ['2:3 不填尺寸 → 受高限制', { ratio: RATIO['2:3'] }, [933, 1400]],
  ['16:9 + 宽1600 → 高自动 900', { ratio: RATIO['16:9'], outW: 1600 }, [1600, 900]],
  ['3:4 + 高1200 → 宽自动 900', { ratio: RATIO['3:4'], outH: 1200 }, [900, 1200]],
  ['4:3 + 宽1200 + 容纳', { ratio: RATIO['4:3'], outW: 1200, fitMode: 'contain' }, [1200, 900]],
  ['1:1 + 宽800 + 裁剪填满', { ratio: RATIO['1:1'], outW: 800, fitMode: 'cover' }, [800, 800]],
  ['1:1 + 宽800 + 拉伸', { ratio: RATIO['1:1'], outW: 800, fitMode: 'stretch' }, [800, 800]],
  ['16:9 + 宽3840 + 禁止放大 → 画布夹到不超过原图', { ratio: RATIO['16:9'], outW: 3840 }, [2200, 1238]],
  ['16:9 + 宽3840 + 允许放大', { ratio: RATIO['16:9'], outW: 3840, noUpscale: false }, [3840, 2160]],
];
for (const [name, opts, expect] of RATIO_CASES) {
  const out = path.join(OUT, `ratio-${name.replace(/[^\w]/g, '')}.jpg`);
  const r = await convert({ input: F.photo, output: out, target: 'jpeg', level: 'off', lock: true, noUpscale: true, ...opts });
  const actual = r.ok ? [r.width, r.height] : ['失败', r.message];
  const pred = r.ok ? [r.predicted.width, r.predicted.height] : ['-', '-'];
  check(`${name.padEnd(38)} 期望 ${expect.join('×').padEnd(10)} 预测 ${pred.join('×').padEnd(10)} 实际 ${actual.join('×')}`,
    r.ok && actual.join() === expect.join() && pred.join() === expect.join());
}
{
  /* 容纳模式的留边必须是真透明，不能是黑边 */
  const out = path.join(OUT, 'ratio-pad.png');
  const r = await convert({ input: F.photo, output: out, target: 'png', level: 'off', ratio: RATIO['1:1'], outW: 1200, fitMode: 'contain' });
  const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
  const band = (1 * info.width + 600) * info.channels;      // 顶部留边区
  const body = (Math.floor(info.height / 2) * info.width + 600) * info.channels;
  check(`1:1 容纳留边：输出 ${r.width}×${r.height} channels=${info.channels} 留边 alpha=${data[band + info.channels - 1]} 图像区 alpha=${data[body + info.channels - 1]}`,
    r.width === 1200 && r.height === 1200 && info.channels === 4 && data[band + info.channels - 1] === 0 && data[body + info.channels - 1] > 200);
}

console.log(`\n\x1b[1m结果：${pass} 项通过，${fail} 项失败\x1b[0m\n`);
process.exit(fail ? 1 : 0);
