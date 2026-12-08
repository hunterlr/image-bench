/* 递归扫描输入：过滤垃圾文件、按文件头判定真实格式、自排除输出目录。 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const IMG_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'heif']);
const JUNK = /^(thumbs\.db|ehthumbs\.db|desktop\.ini|\.ds_store)$/i;

const latin = (buf, a, b) => buf.slice(a, b).toString('latin1');

/* 只读文件头就判定真实格式：扩展名会骗人，字节不会 */
const MAGIC = [
  { format: 'jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { format: 'png', test: (b) => b[0] === 0x89 && latin(b, 1, 4) === 'PNG' },
  { format: 'gif', test: (b) => latin(b, 0, 3) === 'GIF' },
  { format: 'bmp', test: (b) => latin(b, 0, 2) === 'BM' },
  { format: 'webp', test: (b) => latin(b, 0, 4) === 'RIFF' && latin(b, 8, 12) === 'WEBP' },
  { format: 'tiff', test: (b) => (latin(b, 0, 2) === 'II' && b[2] === 0x2a) || (latin(b, 0, 2) === 'MM' && b[3] === 0x2a) },
  {
    format: 'heif',
    test: (b) => latin(b, 4, 8) === 'ftyp' && ['heic', 'heix', 'heim', 'mif1', 'avif', 'msf1'].includes(latin(b, 8, 12)),
  },
];

async function sniff(file) {
  let fd;
  try {
    fd = await fsp.open(file, 'r');
    const buf = Buffer.alloc(16);
    const { bytesRead } = await fd.read(buf, 0, 16, 0);
    if (bytesRead < 12) return null;
    const hit = MAGIC.find((m) => m.test(buf));
    if (!hit) return null;
    if (hit.format === 'heif' && latin(buf, 8, 12) === 'avif') return 'avif';
    return hit.format;
  } catch {
    return null;
  } finally {
    if (fd) await fd.close().catch(() => {});
  }
}

const extOfPath = (p) => path.extname(p).slice(1).toLowerCase();
const looksLikeImage = (p) => IMG_EXT.has(extOfPath(p));

async function* walk(dir, excludeNames) {
  let handle;
  try {
    handle = await fsp.opendir(dir);
  } catch {
    return; /* 无权限或已消失：跳过而不是让整批失败 */
  }
  for await (const ent of handle) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name.startsWith('.') || excludeNames.has(ent.name.toLowerCase())) continue;
      yield* walk(full, excludeNames);
    } else if (ent.isFile()) {
      yield full;
    }
  }
}

/**
 * @param {string[]} inputs 文件或文件夹的绝对路径
 * @param {object} opts { excludeDirNames: string[] }
 * @returns {Promise<{entries: object[], skipped: object}>}
 */
async function scan(inputs, opts = {}) {
  const excludeNames = new Set((opts.excludeDirNames || []).map((n) => n.toLowerCase()));
  const seen = new Set();
  const entries = [];
  const skipped = { notImage: 0, junk: 0, empty: 0, duplicate: 0 };

  for (const raw of inputs) {
    /* 内部状态一律用绝对路径：相对路径会让 file:// 缩略图、去重、输出目录解析全部跑偏 */
    const input = path.resolve(raw);
    let st;
    try {
      st = await fsp.stat(input);
    } catch {
      continue;
    }

    const files = st.isDirectory() ? walk(input, excludeNames) : [input];
    const root = st.isDirectory() ? input : path.dirname(input);

    for await (const file of files) {
      const base = path.basename(file);
      if (JUNK.test(base)) { skipped.junk++; continue; }
      if (!looksLikeImage(file)) { skipped.notImage++; continue; }

      const key = fs.realpathSync.native ? safeRealpath(file) : file;
      if (seen.has(key)) { skipped.duplicate++; continue; }

      const stat = fs.statSync(file);
      if (!stat.size) { skipped.empty++; continue; }

      const srcFormat = await sniff(file);
      /* 去重登记放到确认合格之后：否则一个非图片文件第二次被拖进来时会算成「重复」 */
      if (!srcFormat) { skipped.notImage++; continue; }
      seen.add(key);

      entries.push({
        path: file,
        name: base,
        relPath: path.relative(root, file),
        root,
        size: stat.size,
        srcFormat,
        /* 扩展名与真实内容不符：仍然处理，但界面要说明依据的是内容 */
        extMismatch: !matchExt(srcFormat, extOfPath(file)),
      });
    }
  }

  return { entries, skipped };
}

function safeRealpath(p) {
  try { return fs.realpathSync(p); } catch { return p; }
}

const EXT_GROUPS = { jpeg: ['jpg', 'jpeg'], png: ['png'], webp: ['webp'], avif: ['avif'], gif: ['gif'], bmp: ['bmp'], tiff: ['tif', 'tiff'], heif: ['heic', 'heif'] };
const matchExt = (format, ext) => (EXT_GROUPS[format] || []).includes(ext);

module.exports = { scan, sniff, IMG_EXT };
