/* 配置持久化到 %APPDATA%/转图坊/config.json */
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DEFAULTS = {
  settings: {
    lang: 'zh',
    theme: 'dark',
    outDir: '', /* 空 = 每个源目录内的「转图坊输出」 */
    keepStructure: true,
    numberDup: true,
    jobs: 2,
    threads: 3,
  },
  params: {
    target: 'auto', quality: null, level: 'std', keepIcc: true,
    outW: 0, outH: 0, lock: true, fitMode: 'contain', noUpscale: true, matte: '#ffffff',
  },
};

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function merge(base, patch) {
  const out = { ...base };
  for (const k of Object.keys(patch || {})) {
    out[k] = isObj(patch[k]) && isObj(base[k]) ? merge(base[k], patch[k]) : patch[k];
  }
  return out;
}

const pathOf = () => path.join(app.getPath('userData'), 'config.json');

function load() {
  try {
    return merge(DEFAULTS, JSON.parse(fs.readFileSync(pathOf(), 'utf8')));
  } catch {
    return { ...DEFAULTS };
  }
}

function save(patch) {
  const next = merge(load(), patch);
  try {
    fs.mkdirSync(path.dirname(pathOf()), { recursive: true });
    fs.writeFileSync(pathOf(), JSON.stringify(next, null, 2), 'utf8');
  } catch {
    /* 写不进去也不该影响转换，只是下次不记忆 */
  }
  return next;
}

module.exports = { load, save, merge, DEFAULTS };
