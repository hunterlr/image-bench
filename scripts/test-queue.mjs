/* M4 批量管线自测：扫描 / 输出路径规划 / 队列调度 / 取消 / 不覆盖原图。
 * 用法：node scripts/test-queue.mjs */
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { scan } = require('../main/scan.js');
const { makePlanner, OUT_DIR_NAME } = require('../main/outpath.js');
const { Queue } = require('../main/queue.js');

const TREE = 'build/testtree';
const OUTSIDE = 'build/testout2';
fs.rmSync(TREE, { recursive: true, force: true });
fs.rmSync(OUTSIDE, { recursive: true, force: true });

let pass = 0;
let fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  \x1b[32m✓\x1b[0m ${name}`); }
  else { fail++; console.log(`  \x1b[31m✗ ${name}\x1b[0m ${detail}`); }
};

/* ── 造素材树 ─────────────────────────────────────────── */
const noise = (w, h, ch = 3) => {
  const b = Buffer.alloc(w * h * ch);
  for (let i = 0; i < b.length; i += ch) {
    const g = 100 + (i % 97);
    b[i] = g; b[i + 1] = g * 0.7; b[i + 2] = g * 0.5;
    if (ch === 4) b[i + 3] = i % 7 === 0 ? 0 : 255;
  }
  return b;
};
const raw = (w, h, ch = 3) => sharp(noise(w, h, ch), { raw: { width: w, height: h, channels: ch } });

const P = (f) => path.join(TREE, f);
fs.mkdirSync(P('sub/deep'), { recursive: true });
fs.mkdirSync(P(OUT_DIR_NAME), { recursive: true });

await raw(900, 600).jpeg({ quality: 90 }).toFile(P('a.jpg'));
await raw(700, 500, 4).png().toFile(P('sub/b.png'));
await raw(640, 480).webp({ quality: 80 }).toFile(P('sub/deep/c.webp'));
await raw(500, 500).jpeg({ quality: 88 }).toFile(P('sub/deep/a.jpg'));
await raw(300, 300).gif().toFile(P('anim.gif'));
await raw(400, 300).png().toFile(P('mislabeled.jpg')); /* 真 PNG 假 .jpg */
await raw(600, 400).jpeg({ quality: 85 }).toFile(P(OUT_DIR_NAME + '/old.jpg'));
fs.writeFileSync(P('Thumbs.db'), 'junk');
fs.writeFileSync(P('notes.txt'), 'not an image');
fs.writeFileSync(P('fake.jpg'), '这根本不是图片，只是文字内容而已，重复重复重复。'.repeat(6));
/* JPEG 文件头是真的、后面是垃圾：扫描会放行，转换会真失败——用来验证混合批次的行为 */
fs.writeFileSync(P('broken.jpg'), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(900 * 1024, 0x7f)]));

/* 记下原图的字节指纹，最后验证一个都没被改动 */
const fingerprint = () => {
  const map = new Map();
  for (const f of ['a.jpg', 'sub/b.png', 'sub/deep/c.webp', 'sub/deep/a.jpg', 'anim.gif', 'mislabeled.jpg', 'broken.jpg', OUT_DIR_NAME + '/old.jpg']) {
    map.set(f, fs.statSync(P(f)).size + ':' + fs.statSync(P(f)).mtimeMs);
  }
  return map;
};
const before = fingerprint();

/* ── 1. 扫描 ──────────────────────────────────────────── */
console.log('\n\x1b[1m[1] 递归扫描与过滤\x1b[0m');
{
  const { entries, skipped } = await scan([TREE], { excludeDirNames: [OUT_DIR_NAME] });
  check('给相对路径也归一化成绝对路径（file:// 缩略图与去重都依赖这条）',
    entries.every((e) => path.isAbsolute(e.path) && path.isAbsolute(e.root)));
  const names = entries.map((e) => e.relPath.replace(/\\/g, '/')).sort();
  check(`递归到子目录，得到 ${entries.length} 项（期望 7，排除输出目录）`,
    entries.length === 7 && !names.some((n) => n.includes(OUT_DIR_NAME)), JSON.stringify(names));
  check(`垃圾文件被跳过：junk=${skipped.junk}`, skipped.junk === 1);
  check(`非图片与假扩展名被跳过：notImage=${skipped.notImage}`, skipped.notImage === 2, 'notes.txt 与 fake.jpg');
  check('扩展名骗人的文件按内容识别为 png 并标记 extMismatch',
    entries.some((e) => e.relPath === 'mislabeled.jpg' && e.srcFormat === 'png' && e.extMismatch));
  check('GIF 识别为 gif', entries.some((e) => e.name === 'anim.gif' && e.srcFormat === 'gif'));

  const twice = await scan([TREE, TREE], { excludeDirNames: [OUT_DIR_NAME] });
  check(`重复加入同一目录自动去重：${twice.entries.length} 项，duplicate=${twice.skipped.duplicate}，notImage=${twice.skipped.notImage}`,
    twice.entries.length === 7 && twice.skipped.duplicate === 7 && twice.skipped.notImage === 4,
    '非图片文件重复拖入要算「不是图片」，不能算「重复」');

  const single = await scan([P('a.jpg')], {});
  check('直接选单个文件时 root 落到其所在目录', single.entries.length === 1 && single.entries[0].root.replace(/\\/g, '/').endsWith('build/testtree'));

  const multi = await scan([P('a.jpg'), P('sub')], {});
  check(`混合输入（文件 + 文件夹）共 ${multi.entries.length} 项`, multi.entries.length === 4);
}

/* ── 2. 输出路径规划 ──────────────────────────────────── */
console.log('\n\x1b[1m[2] 输出路径规划\x1b[0m');
{
  const { entries } = await scan([TREE], { excludeDirNames: [OUT_DIR_NAME] });

  const plan1 = makePlanner({ target: 'auto', keepStructure: true });
  const paths1 = entries.map(plan1);
  check('未选输出目录时落到源目录内的「转图坊输出」',
    paths1.every((p) => p.replace(/\\/g, '/').includes(`testtree/${OUT_DIR_NAME}/`)), paths1[0]);
  check('保留子目录结构：sub/deep/c.webp 仍在 deep 下',
    paths1.some((p) => p.replace(/\\/g, '/').endsWith(`${OUT_DIR_NAME}/sub/deep/c.webp`)));
  check('GIF 输出扩展名仍是 .gif（不被改成 png）',
    paths1.some((p) => p.endsWith('anim.gif')));

  const plan2 = makePlanner({ outDir: OUTSIDE, target: 'webp', keepStructure: false });
  const paths2 = entries.map(plan2);
  const dup = paths2.filter((p) => /a( \(\d+\))?\.webp$/.test(p));
  check(`展平结构时同名文件自动加序号：${dup.map((p) => path.basename(p)).join(' / ')}`,
    dup.length === 2 && dup[0] !== dup[1] && dup.some((p) => p.includes('(2)')));
  const nonGif = paths2.filter((p) => path.basename(p) !== 'anim.gif');
  check(`强制 WebP 时除 GIF 外全部变 .webp（${nonGif.length} 个）`,
    nonGif.length === 6 && nonGif.every((p) => p.endsWith('.webp')));

  const plan3 = makePlanner({ outDir: TREE, target: 'auto', keepStructure: false });
  const p3 = plan3(entries.find((e) => e.name === 'a.jpg'));
  check(`输出目录等于源目录时不覆盖原图：写成 ${path.basename(p3)}`, p3 !== P('a.jpg') && p3.includes('(2)'));
}

/* ── 3. 队列跑完整批 ──────────────────────────────────── */
console.log('\n\x1b[1m[3] 队列批量执行\x1b[0m');
{
  const { entries } = await scan([TREE], { excludeDirNames: [OUT_DIR_NAME] });
  const events = [];
  const q = new Queue({
    entries,
    params: { target: 'auto', level: 'std', outW: 400, outH: 400, lock: true, matte: '#ffffff' },
    plan: makePlanner({ outDir: OUTSIDE + '/batch', target: 'auto', keepStructure: true }),
    jobs: 2, threads: 2,
    onEvent: (e) => events.push(e),
  });
  const totals = await q.start();
  const written = events.filter((e) => e.type === 'done');
  const errs = events.filter((e) => e.type === 'fail');
  check(`混合批次：${entries.length} 张里 6 成功 1 失败（broken.jpg）`, totals.done === 6 && totals.failed === 1, JSON.stringify(totals));
  check('每张都被派发过（start 事件数 = 总数）', events.filter((e) => e.type === 'start').length === entries.length);
  check('失败项带可读原因', errs.length === 1 && !!errs[0].result.message, JSON.stringify(errs.map((e) => e.result.code)));
  check('所有输出文件确实落盘且非空', written.every((e) => fs.existsSync(e.result.output) && fs.statSync(e.result.output).size > 0));
  check('收到 finish 收尾事件', events.at(-1).type === 'finish');
  check(`体积统计有值：源 ${(totals.inBytes / 1024).toFixed(0)}KB → 输出 ${(totals.outBytes / 1024).toFixed(0)}KB`, totals.inBytes > 0 && totals.outBytes > 0 && totals.outBytes < totals.inBytes);
  check('缩放参数生效（长边 400）', written.every((e) => Math.max(e.result.width, e.result.height) <= 400));

  const failed = new Queue({
    entries: [{ id: 'x', name: 'fake.jpg', path: P('fake.jpg'), relPath: 'fake.jpg', root: TREE, srcFormat: 'jpeg' }],
    params: { target: 'jpeg', level: 'std' },
    plan: makePlanner({ outDir: OUTSIDE + '/bad', target: 'jpeg', keepStructure: false }),
    jobs: 1, threads: 1, onEvent: () => {},
  });
  const t2 = await failed.start();
  check('坏文件计入失败而不是卡住整批', t2.failed === 1 && t2.done === 0);
}

/* ── 4. 取消 ──────────────────────────────────────────── */
console.log('\n\x1b[1m[4] 取消与不覆盖原图\x1b[0m');
{
  const many = [];
  for (let i = 0; i < 24; i += 1) {
    const f = `bulk/img${i}.jpg`;
    fs.mkdirSync(P('bulk'), { recursive: true });
    await raw(1200, 800).jpeg({ quality: 90 }).toFile(P(f));
    many.push({ id: `b${i}`, name: `img${i}.jpg`, path: P(f), relPath: `img${i}.jpg`, root: P('bulk'), srcFormat: 'jpeg' });
  }
  const q = new Queue({
    entries: many,
    params: { target: 'jpeg', level: 'std' },
    plan: makePlanner({ outDir: OUTSIDE + '/bulk', target: 'jpeg', keepStructure: false }),
    jobs: 2, threads: 2, onEvent: () => {},
  });
  setTimeout(() => q.cancel(), 260);
  const totals = await q.start();
  check(`取消后立刻收尾：已完成 ${totals.done}，剩余 ${totals.remaining}，取消 ${totals.cancelled}`,
    totals.done + totals.failed + totals.cancelled === 24 && totals.remaining === 0 && totals.cancelled > 0, JSON.stringify(totals));

  const after = fingerprint();
  const untouched = [...after.keys()].every((k) => after.get(k) === before.get(k));
  check('整批跑完后所有原图字节与修改时间未变（绝不覆盖源文件）', untouched);
}

console.log(`\n\x1b[1m结果：${pass} 项通过，${fail} 项失败\x1b[0m\n`);
process.exit(fail ? 1 : 0);
