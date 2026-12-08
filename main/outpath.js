/* 输出路径规划：默认落到源目录内的子文件夹、可选保留子目录结构、同名自动加序号。 */
const fs = require('fs');
const path = require('path');
const R = require('../shared/rules');

/* 固定用这一个名字。若随界面语言变化，切换语言会造出第二个输出目录。 */
const OUT_DIR_NAME = '转图坊输出';

/**
 * @param {object} opts { outDir?, target, keepStructure, numberDup }
 * @returns {(entry) => string} 为一条任务分配最终写入路径
 */
function makePlanner(opts) {
  const { outDir, target, keepStructure = true, numberDup = true } = opts;
  const taken = new Set(); /* 一批之内也要防冲突：不同子目录的同名文件会撞到一处 */

  return function plan(entry) {
    const ext = R.outputExt(entry.srcFormat, target);
    const base = outDir || path.join(entry.root, OUT_DIR_NAME);
    const sub = keepStructure ? path.dirname(entry.relPath) : '';
    const dir = sub && sub !== '.' ? path.join(base, sub) : base;
    const stem = path.basename(entry.name, path.extname(entry.name));

    let file = path.join(dir, `${stem}.${ext}`);
    if (numberDup) {
      for (let n = 2; taken.has(file.toLowerCase()) || fs.existsSync(file); n += 1) {
        file = path.join(dir, `${stem} (${n}).${ext}`);
      }
    } else if (sameFile(file, entry.path)) {
      /* 关掉「同名加序号」允许覆盖已有产物，但绝不覆盖源文件本身 */
      file = path.join(dir, `${stem} (2).${ext}`);
    }
    taken.add(file.toLowerCase());
    return file;
  };
}

/* 大小写不敏感 + 分隔符归一，Windows 路径必须这样比 */
const sameFile = (a, b) => {
  const norm = (p) => path.resolve(p).replace(/[\\/]+/g, '\\').toLowerCase();
  return norm(a) === norm(b);
};

module.exports = { makePlanner, OUT_DIR_NAME };
