/* electron-builder 的 --dir 产物固定叫 win-unpacked，收尾脚本把它变成能直接用的绿色文件夹：
 * 重命名为「转图坊」+ 随包附上使用说明。
 * 用法：node scripts/finalize-dist.mjs [源目录]  （默认 dist/win-unpacked；
 *       若那个目录被别的进程占着删不掉，就换 -c.directories.output=dist2 构建后传 dist2/win-unpacked） */
import fs from 'fs';
import path from 'path';

const SRC = process.argv[2] || path.join('dist', 'win-unpacked');
const DEST = path.join('dist', '转图坊');
const DOC = 'docs/使用说明.md';

if (!fs.existsSync(SRC)) {
  console.error(`找不到 ${SRC}，请先跑 npm run dist`);
  process.exit(1);
}

/* 只清 dist 下我们自己生成的旧产物，不碰别处 */
if (fs.existsSync(DEST)) fs.rmSync(DEST, { recursive: true, force: true });
try {
  fs.renameSync(SRC, DEST);
} catch (err) {
  /* 跨盘/被占用时退回复制，构建仍能手上有成品 */
  console.log(`rename 失败（${err.code}），改用复制`);
  fs.cpSync(SRC, DEST, { recursive: true });
}

if (fs.existsSync(DOC)) fs.copyFileSync(DOC, path.join(DEST, '使用说明.md'));

const exe = path.join(DEST, '转图坊.exe');
const files = fs.readdirSync(DEST, { recursive: true });
const bytes = files.reduce((sum, f) => {
  const full = path.join(DEST, f.toString());
  try { return fs.statSync(full).isFile() ? sum + fs.statSync(full).size : sum; } catch { return sum; }
}, 0);

console.log(`绿色文件夹 : ${DEST}`);
console.log(`可执行文件 : ${fs.existsSync(exe) ? exe : '缺失！'}`);
console.log(`附带文档   : ${fs.existsSync(path.join(DEST, '使用说明.md')) ? '使用说明.md' : '缺'}`);
console.log(`文件数     : ${files.length}   总大小 ${(bytes / 1048576).toFixed(0)} MB`);
