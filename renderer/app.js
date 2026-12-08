/* 转图坊渲染层：只做状态与界面，图像处理全在 worker 里。 */
(() => {
'use strict';

const { t, applyLang } = window.i18n;
const R = window.Rules;
const $ = (id) => document.getElementById(id);

const state = {
  entries: [],
  byPath: new Map(),
  rows: new Map(),
  selected: null,
  running: false,
  seq: 0,
  previewUrl: '',
  previewTimer: 0,
  previewToken: 0,
  split: 0.5,
  ratio: 0,
  meterText: null,
  saveTimer: 0,
  qualityByFormat: { jpeg: 82, png: 100, webp: 80, avif: 50 },
  settings: { outDir: '', keepStructure: true, numberDup: true, jobs: 2, threads: 3, lang: 'zh', theme: 'dark' },
};

/* ── 小工具 ───────────────────────────────────────────── */
const fmtBytes = (n) => {
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;
};
/* 再小也不是 0 字节，所以不四舍五入成 -100%，那是在夸大效果 */
const pct = (a, b) => {
  if (!(a > 0 && b > 0)) return '—';
  const v = Math.round((b / a - 1) * 100);
  const clamped = v <= -100 ? -99 : v;
  return `${clamped > 0 ? '+' : ''}${clamped}%`;
};
const segVal = (id) => $(id).querySelector('button.on').dataset.v;
const segSet = (id, v) => $(id).querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
const fileUrl = (p) => `file:///${String(p).replace(/\\/g, '/').replace(/^\/+/, '').replace(/ /g, '%20')}`;

/* 解码失败的缩略图不该露出浏览器的碎图标 */
const BROKEN_TH = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="none" stroke="#8a8f99" stroke-opacity=".45"/><path d="M11.5 11.5l9 9M20.5 11.5l-9 9" stroke="#8a8f99" stroke-opacity=".7" stroke-width="2" stroke-linecap="round"/></svg>'
);

let toastTimer = 0;
function toast(msg) {
  let el = $('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 3600);
}

/* ── 参数读写 ─────────────────────────────────────────── */
function readParams() {
  return {
    target: segVal('fmtSeg'),
    quality: Number($('quality').value) || null,
    level: segVal('webSeg'),
    keepIcc: $('keepIcc').checked,
    outW: Number($('outW').value) || 0,
    outH: Number($('outH').value) || 0,
    ratio: state.ratio,
    lock: $('btnLock').classList.contains('on'),
    fitMode: $('fitMode').value,
    noUpscale: $('noUpscale').checked,
    matte: $('matte').value,
    threads: state.settings.threads,
  };
}

/* 交给引擎的完整任务参数 = 三轴 + 效果（fx 在下方声明，这里只在运行时取） */
function jobParams() {
  return { ...readParams(), ...fxEngineParams(fx) };
}

function writeParams(p) {
  segSet('fmtSeg', p.target || 'auto');
  if (p.quality) $('quality').value = p.quality;
  $('qualityOut').textContent = $('quality').value;
  segSet('webSeg', p.level || 'std');
  $('keepIcc').checked = p.keepIcc !== false;
  $('outW').value = p.outW || '';
  $('outH').value = p.outH || '';
  $('btnLock').classList.toggle('on', p.lock !== false);
  $('fitMode').value = p.fitMode || 'contain';
  $('noUpscale').checked = p.noUpscale !== false;
  state.ratio = Number(p.ratio) || 0;
  $('ratioChips').querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.r) === state.ratio));
  syncLock();
  if (p.matte) $('matte').value = p.matte;
}

/* ── 比例 ↔ 宽高联动 ───────────────────────────────────── */
const ratioChips = () => [...$('ratioChips').querySelectorAll('button')];
const currentRatioLabel = () => (ratioChips().find((b) => b.classList.contains('on')) || {}).textContent || '自由';

function setRatio(v) {
  state.ratio = v;
  ratioChips().forEach((b) => b.classList.toggle('on', Number(b.dataset.r) === v));
  syncLock();
}

/* 只在 change（失焦/回车）时联动，不在 input 时联动：
 * 否则用户敲「1000」的过程中会被逐位反算成 1→2、10→18 这种乱跳 */
function syncDimsRatio(source) {
  const wEl = $('outW');
  const hEl = $('outH');
  const w = Number(wEl.value) || 0;
  const h = Number(hEl.value) || 0;

  if (state.ratio > 0) {
    /* 以刚改的那一边为准算另一边；都没填就留给 rules 按原图推 */
    if (source === 'h' && h) wEl.value = Math.max(1, Math.round(h * state.ratio));
    else if (w) hEl.value = Math.max(1, Math.round(w / state.ratio));
    else if (h) wEl.value = Math.max(1, Math.round(h * state.ratio));
    return;
  }

  /* 自由态：手写的宽高若命中某个预设比例（误差 1% 内），自动选中它 */
  if (w > 0 && h > 0) {
    const r = w / h;
    const hit = ratioChips()
      .map((b) => Number(b.dataset.r))
      .filter((v) => v > 0)
      .find((v) => Math.abs(r - v) / v < 0.01);
    setRatio(hit || 0);
  } else {
    setRatio(0);
  }
}

/* 比例开启时画布比例已被锁死，「锁定比例」按钮没有作用对象，禁用而不是让它假装生效 */
function syncLock() {
  const dim = state.ratio > 0;
  $('btnLock').classList.toggle('dim', dim);
  $('fitMode').disabled = dim ? false : !(Number($('outW').value) && Number($('outH').value));
}

const schedulePersist = () => {
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => {
    window.bench.configSet({ params: readParams(), settings: { ...state.settings }, fx: fxForConfig(fx) });
  }, 400);
};

/* ── 生效参数列表（与引擎共用 rules.js，杜绝界面与实现不一致）── */
/* rules.js 只给 token，翻译在这里 */
const TOKEN = {
  lossless: () => t('v.lossless'),
  default: () => t('v.default'),
  keep: () => t('f3.keep'),
  strip: () => t('f3.strip'),
  stripIcc: () => t('v.stripIcc'),
};
const showVal = (v) => {
  const palette = /^(\d+)c$/.exec(v);
  if (palette) return t('v.colors', { n: palette[1] });
  return TOKEN[v] ? TOKEN[v]() : v;
};

function renderEff() {
  const p = readParams();
  const e = byId(state.selected);
  /* resolveEncode 要的是已解析格式：'auto' 必须先用选中项的真实源格式换算 */
  const format = R.resolveFormat(p.target, e ? e.srcFormat : 'jpeg');
  const rows = R.describeEncode(R.resolveEncode({ ...p, format }));
  $('effList').innerHTML = rows
    .map(([k, v], i) => {
      const isMeta = i === rows.length - 1;
      const cls = isMeta ? `wide ${v === 'keep' ? 'off' : 'diff'}` : '';
      return `<li class="${cls}"><span>${t(k)}</span><b>${showVal(v)}</b></li>`;
    })
    .join('');
  $('fmtHint').textContent = p.target === 'auto' ? t('f1.hintAuto') : t('f1.hintForce');
  $('quality').disabled = p.target === 'png';
}

/* ── 队列行 ───────────────────────────────────────────── */
function makeRow(e) {
  const li = document.createElement('li');
  li.className = 'item wait';
  li.dataset.id = e.id;
  li.innerHTML =
    `<img class="th" loading="lazy" decoding="async" alt="">` +
    `<span class="txt"><b></b><i></i></span><span class="badge"></span>` +
    `<button class="del" type="button">×</button><span class="pbar"><i></i></span>`;
  const th = li.querySelector('.th');
  th.addEventListener('error', () => { th.src = BROKEN_TH; }, { once: true });
  th.src = fileUrl(e.path);
  li.querySelector('b').textContent = e.name;
  li.querySelector('.del').addEventListener('click', (ev) => { ev.stopPropagation(); removeEntry(e.id); });
  li.addEventListener('click', () => select(e.id));
  return li;
}

function paintRow(e) {
  const li = state.rows.get(e.id);
  if (!li) return;
  li.className = `item ${e.status || 'wait'}${state.selected === e.id ? ' on' : ''}`;
  li.querySelector('.del').title = t('item.remove');
  const info = li.querySelector('.txt i');
  const badge = li.querySelector('.badge');

  const base = `${fmtBytes(e.size)} · ${(e.srcFormat || '').toUpperCase()}`;
  if (e.status === 'done') {
    info.innerHTML = `${base} → <s>${fmtBytes(e.outBytes)}</s>`;
    badge.textContent = e.copied ? t('item.copied') : t('item.done');
    badge.className = 'badge ok';
  } else if (e.status === 'fail') {
    info.textContent = e.message || t('item.failed');
    badge.textContent = t('item.failed');
    badge.className = 'badge err';
  } else if (e.status === 'running') {
    info.textContent = t('item.compressing');
    badge.textContent = '';
    badge.className = 'badge';
  } else if (e.status === 'cancelled') {
    info.textContent = base;
    badge.textContent = t('item.cancelled');
    badge.className = 'badge';
  } else {
    info.textContent = e.extMismatch ? `${base} · ${t('item.extMismatch')}` : base;
    badge.textContent = t('item.waiting');
    badge.className = 'badge';
  }
}

function addEntries(list) {
  let added = 0;
  for (const raw of list) {
    if (state.byPath.has(raw.path)) continue;
    const e = { ...raw, id: `e${++state.seq}`, status: 'idle' };
    state.entries.push(e);
    state.byPath.set(e.path, e);
    const li = makeRow(e);
    state.rows.set(e.id, li);
    $('list').appendChild(li);
    paintRow(e);
    added += 1;
  }
  if (added && !state.selected) select(state.entries[0].id);
  refresh();
  return added;
}

function clearQueue() {
  state.entries = []; state.byPath.clear(); state.rows.clear(); state.selected = null;
  state.meterText = null;
  clearTimeout(state.previewTimer);
  $('list').innerHTML = '';
  $('imgBefore').removeAttribute('src');
  $('imgAfter').removeAttribute('src');
  $('afterLayer').style.opacity = '0';
  $('handle').style.opacity = '0';
  $('pending').hidden = false;
  $('beforeLayer').style.clipPath = 'none';
  if (state.previewUrl) { URL.revokeObjectURL(state.previewUrl); state.previewUrl = ''; }
  for (const id of ['vFrom', 'vTo', 'vDelta', 'tagBefore', 'tagAfter', 'vName', 'vSub']) $(id).textContent = '—';
  $('sizeHint').textContent = t('f2.hint');
  refresh();
}
function removeEntry(id) {
  const e = state.byId(id);
  if (!e || state.running) return;
  const idx = state.entries.indexOf(e);
  state.entries.splice(idx, 1);
  state.byPath.delete(e.path);
  state.rows.get(e.id)?.remove();
  state.rows.delete(e.id);
  if (state.selected === id) {
    state.selected = null;
    const next = state.entries[idx] || state.entries[idx - 1];
    if (next) { select(next.id); return; }
  }
  refresh();
}

const byId = (id) => state.entries.find((e) => e.id === id);
state.byId = byId;

function refresh() {
  const n = state.entries.length;
  $('stThreads').textContent = t('sb.threads', { jobs: state.settings.jobs, threads: state.settings.threads });
  $('list').classList.toggle('off', !n);
  $('listEmpty').classList.toggle('on', !n);
  $('queueCount').textContent = n;
  $('dropzone').hidden = !!state.selected;
  $('viewer').hidden = !state.selected;

  const pending = state.entries.filter((e) => e.status !== 'done');
  const failed = state.entries.filter((e) => e.status === 'fail');
  const run = $('btnRun');
  run.disabled = state.running || !pending.length;
  run.querySelector('span').textContent = !state.running && pending.length === 0 && failed.length ? t('top.retry') : t('top.run');
  $('runCount').textContent = failed.length && !pending.length ? failed.length : pending.length;

  const inBytes = state.entries.reduce((s, e) => s + (e.size || 0), 0);
  const outBytes = state.entries.reduce((s, e) => s + (e.outBytes || 0), 0);
  const doneAny = state.entries.some((e) => e.status === 'done');
  $('stCount').textContent = t('sb.images', { n });
  $('stIn').textContent = t('sb.source', { size: fmtBytes(inBytes) });
  const est = $('stEst');
  est.textContent = !n ? t('sb.estEmpty') : doneAny ? t('sb.out', { size: fmtBytes(outBytes), pct: pct(inBytes, outBytes) }) : t('sb.pending', { size: fmtBytes(inBytes) });
  est.classList.toggle('muted', !doneAny);

  if (!state.running) {
    const done = state.entries.filter((e) => e.status === 'done').length;
    $('meter').style.visibility = done || failed.length ? 'visible' : 'hidden';
    $('meterFill').style.width = n ? `${Math.round((done / n) * 100)}%` : '0';
    /* 收尾文案优先，否则会被下面的「未开始」覆盖掉 */
    $('meterLabel').textContent = state.meterText || t('meter.idle', { n });
    $('btnStop').style.display = 'none';
  }
  state.entries.forEach(paintRow);
}

/* ── 选中与预览 ───────────────────────────────────────── */
async function select(id) {
  state.selected = id;
  refresh();
  const e = byId(id);
  if (!e) return;
  $('imgBefore').src = fileUrl(e.path);
  $('vName').textContent = e.name;
  $('vSub').textContent = `${fmtBytes(e.size)} · ${(e.srcFormat || '').toUpperCase()}`;
  $('vFrom').textContent = fmtBytes(e.size);
  $('tagBefore').textContent = fmtBytes(e.size);
  schedulePreview(0);
}

function schedulePreview(delay = 320) {
  clearTimeout(state.previewTimer);
  state.previewTimer = setTimeout(runPreview, delay);
}

async function runPreview() {
  const e = byId(state.selected);
  if (!e) return;
  const params = jobParams();
  const token = ++state.previewToken;
  $('pending').hidden = false;
  $('afterLayer').style.opacity = '0';
  $('handle').style.opacity = '0';
  $('beforeLayer').style.clipPath = 'none';
  $('vSub').textContent = t('v.previewing');

  const res = await window.bench.preview(e, params);
  if (token !== state.previewToken) return;

  if (!res.ok) {
    $('vSub').textContent = res.message || t('err.unknown');
    $('vTo').textContent = '—';
    $('vDelta').textContent = '—';
    $('tagAfter').textContent = '—';
    return;
  }

  if (res.copied) {
    $('imgAfter').src = $('imgBefore').src;
    showAfter();
  } else {
    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = URL.createObjectURL(new Blob([new Uint8Array(res.buffer)], { type: `image/${res.format}` }));
    $('imgAfter').src = state.previewUrl;
    showAfter();
  }

  $('vFrom').textContent = fmtBytes(res.inBytes);
  $('vTo').textContent = fmtBytes(res.outBytes);
  $('vDelta').textContent = pct(res.inBytes, res.outBytes);
  $('tagBefore').textContent = fmtBytes(res.inBytes);
  $('tagAfter').textContent = fmtBytes(res.outBytes);
  $('vSub').textContent = `${res.srcW}×${res.srcH} → ${res.width}×${res.height} · ${res.format.toUpperCase()} · ${res.ms}ms`;
  $('sizeHint').textContent = `${res.width}×${res.height}`;
}

const showAfter = () => {
  $('pending').hidden = true;
  $('afterLayer').style.opacity = '1';
  $('handle').style.opacity = '1';
  syncAfterSize();
  applySplit();
};

/* ── 对比滑块：两层各自裁切，绝不叠加 ─────────────────── */

/* 两层用同一个缩放比：原图在舞台上缩到多少，结果图就按同样比例缩。
 * 不能把结果图拉成和原图一样大——500px 撑到 900px 的糊是放大造成的，不是压缩质量。 */
function syncAfterSize() {
  const b = $('imgBefore');
  const a = $('imgAfter');
  if (!b.clientWidth || !b.naturalWidth || !a.naturalWidth) return;
  const s = b.clientWidth / b.naturalWidth;
  a.style.width = `${Math.round(a.naturalWidth * s)}px`;
  a.style.height = `${Math.round(a.naturalHeight * s)}px`;
  a.style.objectFit = 'contain';
}

function applySplit() {
  const r = state.split;
  $('beforeLayer').style.clipPath = `inset(0 ${(1 - r) * 100}% 0 0)`;
  $('afterLayer').style.clipPath = `inset(0 0 0 ${r * 100}%)`;
  $('handle').style.left = `${r * 100}%`;
}

function bindCompare() {
  const box = $('compare');
  /* 拖分隔条时不能把图片本身拖走：draggable=false 之外再拦一层 dragstart */
  box.addEventListener('dragstart', (ev) => ev.preventDefault());
  $('imgBefore').addEventListener('load', syncAfterSize);
  /* 结果图要等自己解码完才知道 naturalWidth，两边都得挂 */
  $('imgAfter').addEventListener('load', syncAfterSize);
  window.addEventListener('resize', () => { syncAfterSize(); applySplit(); });
  applySplit();
  let down = false;
  const fromEvent = (ev) => {
    const rect = box.getBoundingClientRect();
    state.split = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    applySplit();
  };
  box.addEventListener('pointerdown', (ev) => { down = true; box.setPointerCapture(ev.pointerId); fromEvent(ev); });
  box.addEventListener('pointermove', (ev) => { if (down) fromEvent(ev); });
  box.addEventListener('pointerup', () => { down = false; });
  box.addEventListener('pointercancel', () => { down = false; });
}

/* ── 批量执行 ─────────────────────────────────────────── */
function applyEvents(items) {
  for (const ev of items) {
    if (ev.type === 'begin') {
      state.running = true;
      $('meter').style.visibility = 'visible';
      $('btnStop').style.display = 'block';
      $('meterLabel').textContent = t('meter.begin', { n: ev.total });
    } else if (ev.type === 'start' || ev.type === 'done' || ev.type === 'fail') {
      const e = byId(ev.id);
      if (e) {
        if (ev.type === 'start') e.status = 'running';
        else if (ev.type === 'done') Object.assign(e, { status: 'done', outBytes: ev.result.outBytes, outPath: ev.result.output, copied: !!ev.result.copied, width: ev.result.width, height: ev.result.height });
        else Object.assign(e, { status: 'fail', message: ev.result.message });
        paintRow(e);
      }
      if (ev.type !== 'start') {
        $('meterFill').style.width = `${Math.round((ev.completed / ev.total) * 100)}%`;
        $('meterLabel').textContent = t('meter.running', { done: ev.done, n: ev.total, sec: Math.max(1, Math.round(ev.etaMs / 1000)) });
        const est = $('stEst');
        est.textContent = t('sb.out', { size: fmtBytes(ev.outBytes), pct: pct(ev.inBytes, ev.outBytes) });
        est.classList.remove('muted');
      }
    } else if (ev.type === 'cancel') {
      state.entries.forEach((e) => { if (e.status === 'running' || e.status === 'idle' || e.status === 'wait') e.status = 'cancelled'; });
      state.meterText = t('meter.cancelled', { done: ev.done, cancelled: ev.cancelled });
      $('meterLabel').textContent = state.meterText;
    } else if (ev.type === 'finish') {
      state.running = false;
      state.meterText = t('meter.finish', { done: ev.done, failed: ev.failed });
      $('btnStop').style.display = 'none';
      $('meterFill').style.width = '100%';
      $('meterLabel').textContent = state.meterText;
      refresh();
      return;
    }
    if (ev.type === 'finish') return;
  }
  const run = $('btnRun');
  run.disabled = true;
  run.querySelector('span').textContent = t('top.running');
}

async function run(list) {
  if (state.running || !list.length) return;
  state.running = true;
  list.forEach((e) => { e.status = 'wait'; e.outBytes = 0; paintRow(e); });
  refresh();
  const res = await window.bench.start({
    entries: list.map(({ path, name, relPath, root, size, srcFormat, extMismatch, id }) => ({ path, name, relPath, root, size, srcFormat, extMismatch, id })),
    params: jobParams(),
    settings: { outDir: state.settings.outDir, keepStructure: $('keepStructure').checked, numberDup: $('numberDup').checked, jobs: state.settings.jobs, threads: state.settings.threads },
  });
  if (res && res.ok === false) { toast(res.message); state.running = false; refresh(); }
}

const pendingEntries = () => state.entries.filter((e) => e.status !== 'done');
const failedEntries = () => state.entries.filter((e) => e.status === 'fail');

/* ── 输入：按钮 / 拖拽 ────────────────────────────────── */
async function importPaths(paths) {
  if (!paths.length) return;
  const { entries, skipped } = await window.bench.scan(paths);
  const added = addEntries(entries);
  const skippedTotal = skipped.notImage + skipped.junk + skipped.empty;
  toast(t('toast.added', { added, dup: skipped.duplicate, skipped: skippedTotal }));
}

/* 只有真正的文件拖入才算：选中文本、拖动页面内元素都会触发 dragenter */
const isFileDrag = (dt) => !!dt && Array.from(dt.types || []).includes('Files');

function bindDrop() {
  let depth = 0;
  const hide = () => { depth = 0; $('veil').classList.remove('on'); };

  /* 必须 preventDefault dragover，否则 Chromium 判定为不可放置，光标变禁止符号、drop 根本不触发 */
  window.addEventListener('dragover', (ev) => {
    if (!isFileDrag(ev.dataTransfer)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragenter', (ev) => {
    if (!isFileDrag(ev.dataTransfer)) return;
    ev.preventDefault();
    depth += 1;
    $('veil').classList.add('on');
  });
  window.addEventListener('dragleave', (ev) => {
    if (!isFileDrag(ev.dataTransfer)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) $('veil').classList.remove('on');
  });
  /* 拖到一半取消、或窗口失焦时，遮罩不能留在屏幕上 */
  window.addEventListener('dragend', hide);
  window.addEventListener('blur', hide);

  window.addEventListener('drop', async (ev) => {
    if (!isFileDrag(ev.dataTransfer)) return;
    ev.preventDefault();
    hide();
    const paths = [];
    let lost = 0;
    /* dataTransfer 在 await 之后就失效，必须同步取完路径 */
    for (const item of Array.from(ev.dataTransfer.items || [])) {
      if (item.kind !== 'file') continue;
      const f = item.getAsFile();
      const p = f ? window.bench.pathOf(f) : '';
      if (p) paths.push(p); else lost += 1;
    }
    if (!paths.length) { toast(lost ? t('toast.noPath') : t('toast.nothing')); return; }
    await importPaths(paths);
  });
}

/* ── 控件绑定 ─────────────────────────────────────────── */
function bindControls() {
  $('btnFiles').addEventListener('click', async () => importPaths(await window.bench.pick('files')));
  $('btnFolder').addEventListener('click', async () => importPaths(await window.bench.pick('dir')));
  $('btnClear').addEventListener('click', () => { if (!state.running) clearQueue(); });
  $('btnRun').addEventListener('click', () => {
    const pending = pendingEntries();
    run(pending.length ? pending : failedEntries());
  });
  $('btnStop').addEventListener('click', () => window.bench.cancel());
  $('btnPreview').addEventListener('click', () => runPreview());
  $('btnSaveOne').addEventListener('click', () => {
    const e = byId(state.selected);
    if (e) run([e]);
  });

  $('btnLang').addEventListener('click', () => {
    const next = window.i18n.lang === 'zh' ? 'en' : 'zh';
    applyLang(next);
    state.settings.lang = next;
    schedulePersist();
    refresh();
    renderEff();
  });
  $('btnTheme').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    state.settings.theme = next;
    schedulePersist();
  });

  for (const id of ['fmtSeg', 'webSeg']) {
    $(id).addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      segSet(id, b.dataset.v);
      if (id === 'fmtSeg') {
        const f = b.dataset.v;
        if (f !== 'auto' && state.qualityByFormat[f]) $('quality').value = state.qualityByFormat[f];
      }
      onParamsChanged();
    });
  }
  $('quality').addEventListener('input', (ev) => {
    $('qualityOut').textContent = ev.target.value;
    const f = segVal('fmtSeg');
    if (f !== 'auto') state.qualityByFormat[f] = Number(ev.target.value);
    onParamsChanged();
  });
  $('matte').addEventListener('input', onParamsChanged);
  $('keepIcc').addEventListener('change', onParamsChanged);
  $('fitMode').addEventListener('change', onParamsChanged);
  $('noUpscale').addEventListener('change', onParamsChanged);
  $('keepStructure').addEventListener('change', schedulePersist);
  $('numberDup').addEventListener('change', schedulePersist);
  for (const [id, side] of [['outW', 'w'], ['outH', 'h']]) {
    $(id).addEventListener('input', () => {
      $('sizeChips').querySelectorAll('button').forEach((b) => b.classList.remove('on'));
      onParamsChanged();
    });
    /* 失焦/回车才联动，避免敲数字的过程中另一边逐位乱跳 */
    $(id).addEventListener('change', () => {
      syncDimsRatio(side);
      onParamsChanged();
    });
  }
  $('btnLock').addEventListener('click', () => { $('btnLock').classList.toggle('on'); onParamsChanged(); });
  $('ratioChips').addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    const v = Number(b.dataset.r) || 0;
    setRatio(v);
    /* 选「自由」时不做自动匹配：否则当前宽高正好等于某个预设会被立刻选回去，永远切不到自由 */
    if (v > 0) syncDimsRatio('w');
    onParamsChanged();
  });
  $('sizeChips').addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    $('sizeChips').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    if (b.dataset.pct) {
      const e = byId(state.selected);
      if (e && e.srcW) { $('outW').value = Math.round(e.srcW * Number(b.dataset.pct) / 100); $('outH').value = ''; }
      else { $('outW').value = ''; $('outH').value = ''; toast(t('toast.needPreview')); }
    } else {
      const n = Number(b.dataset.long);
      const e = byId(state.selected);
      /* 只填长边：哪个方向更长就限制哪个，另一个留空由等比规则自动算 */
      if (e && e.srcW && e.srcH && e.srcH > e.srcW) { $('outW').value = ''; $('outH').value = n; }
      else { $('outW').value = n; $('outH').value = ''; }
    }
    onParamsChanged();
  });

  $('btnOutDir').addEventListener('click', async () => {
    const dir = await window.bench.pickOutDir();
    if (!dir) return;
    state.settings.outDir = dir;
    paintOutDir();
    schedulePersist();
  });

  $('wMin').addEventListener('click', () => window.bench.winMin());
  $('wMax').addEventListener('click', () => window.bench.winToggleMax());
  $('wClose').addEventListener('click', () => window.bench.winClose());

  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      /* 弹窗开着时 Esc 丢弃草稿并关闭；否则才是「停止转换」 */
      if (draft !== null) closeFx(false);
      else if (state.running) window.bench.cancel();
      return;
    }
    /* 弹窗开着时不吃全局快捷键：Draft 还没应用，此时删行/开跑都是在动另一套参数 */
    if (draft !== null) return;
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(ev.target.tagName)) return;
    if (ev.key === 'Delete') removeEntry(state.selected);
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && !$('btnRun').disabled) $('btnRun').click();
  });
}

const onParamsChanged = () => { renderEff(); schedulePersist(); schedulePreview(); };

function paintOutDir() {
  const el = $('outDirText');
  if (state.settings.outDir) {
    el.innerHTML = `<b></b>`;
    el.querySelector('b').textContent = state.settings.outDir;
  } else {
    el.textContent = t('f4.unset');
  }
}

/* ── 效果弹窗：去底色 / 水印 ───────────────────────────── */
const FX_DEFAULT = {
  cut: { on: false, mode: 'transparent', color: '#ffffff', tolerance: 24, feather: 24, despill: 75 },
  wm: {
    text: { on: false, lines: '', size: 36, margin: 30, color: '#ffffff', opacity: 55, angle: 0, position: 'br', tile: false, gap: 240 },
    image: { on: false, file: '', dataUrl: '', ratio: 1, scale: 18, margin: 30, angle: 0, opacity: 85, position: 'br' },
  },
};
const clone = (o) => JSON.parse(JSON.stringify(o));
const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(String(h).slice(i, i + 2), 16));
let fx = clone(FX_DEFAULT);
let draft = null;

/* 只存路径不存 base64，否则 config.json 会被一张 logo 撑大 */
const fxForConfig = (f) => {
  const c = clone(f);
  c.wm.image.dataUrl = '';
  return c;
};

function fxEngineParams(f) {
  const out = {};
  if (f.cut.on) {
    out.cutout = {
      on: true,
      tolerance: f.cut.tolerance,
      feather: f.cut.feather,
      despill: f.cut.despill / 100,
      replaceColor: f.cut.mode === 'replace' ? hexToRgb(f.cut.color) : null,
    };
  }
  const wm = {};
  const tx = f.wm.text;
  if (tx.on && String(tx.lines).trim()) {
    wm.text = {
      on: true,
      lines: String(tx.lines).split('\n').filter((l) => l.length),
      size: tx.size, margin: tx.margin, color: tx.color,
      opacity: tx.opacity / 100, angle: tx.angle, position: tx.position,
      tile: { on: tx.tile, gapX: tx.gap, gapY: Math.round(tx.gap * 0.62) },
    };
  }
  const im = f.wm.image;
  if (im.on && im.dataUrl) {
    wm.image = { on: true, dataUrl: im.dataUrl, ratio: im.ratio, scale: im.scale / 100, margin: im.margin, angle: im.angle, opacity: im.opacity / 100, position: im.position };
  }
  if (Object.keys(wm).length) out.watermark = wm;
  return out;
}

const POS_LABEL = { tl: 'pos.tl', tc: 'pos.tc', tr: 'pos.tr', ml: 'pos.ml', mc: 'pos.mc', mr: 'pos.mr', bl: 'pos.bl', bc: 'pos.bc', br: 'pos.br' };
const posText = (p) => t(POS_LABEL[p] || 'pos.mc');

function fxSummary(f) {
  const bits = [];
  if (f.cut.on) bits.push(f.cut.mode === 'replace' ? `${t('fx.cutReplace')} ${f.cut.color}` : t('fx.cutTransparent'));
  const tx = f.wm.text;
  if (tx.on && String(tx.lines).trim()) {
    bits.push(t('fx.sumText', { n: String(tx.lines).split('\n').filter((l) => l.length).length, p: posText(tx.position) }));
  }
  if (f.wm.image.on && f.wm.image.file) bits.push(t('fx.sumImg', { p: posText(f.wm.image.position) }));
  return bits.length ? bits.join(' · ') : t('fx.off');
}

/* 顶部入口条只有 22px 高、面板宽也有限，塞完整摘要会顶出边框。
 * 这里只报「开了哪几项」，完整摘要放 title 与弹窗页脚。 */
function fxShort(f) {
  const bits = [];
  if (f.cut.on) bits.push(f.cut.mode === 'replace' ? t('fx.shortReplace') : t('fx.shortCut'));
  if (f.wm.text.on && String(f.wm.text.lines).trim()) bits.push(t('fx.shortText'));
  if (f.wm.image.on && f.wm.image.file) bits.push(t('fx.shortImg'));
  return bits.length ? bits.join('+') : t('fx.off');
}

function syncPosGrid(id, value) {
  $(id).querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.p === value));
}
const readPosGrid = (id) => ($(id).querySelector('button.on') || {}).dataset?.p || 'br';

function fillFxControls(f) {
  $('cutOn').checked = f.cut.on;
  segSet('cutMode', f.cut.mode);
  $('cutSwatches').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.c.toLowerCase() === f.cut.color.toLowerCase()));
  $('cutCustom').value = f.cut.color;
  $('cutTol').value = f.cut.tolerance;
  $('cutFeather').value = f.cut.feather;
  $('cutDespill').value = f.cut.despill;
  for (const id of ['cutTol', 'cutFeather', 'cutDespill']) $(id).nextElementSibling.textContent = $(id).value;

  $('wmTextOn').checked = f.wm.text.on;
  $('wmText').value = f.wm.text.lines;
  $('wmSize').value = f.wm.text.size;
  $('wmMargin').value = f.wm.text.margin;
  $('wmColor').value = f.wm.text.color;
  $('wmOpacity').value = f.wm.text.opacity;
  $('wmAngle').value = f.wm.text.angle;
  $('wmTile').checked = f.wm.text.tile;
  $('wmGap').value = f.wm.text.gap;
  syncPosGrid('wmPos', f.wm.text.position);
  for (const id of ['wmOpacity', 'wmAngle']) $(id).nextElementSibling.textContent = $(id).value;

  $('wmImgOn').checked = f.wm.image.on;
  $('wmImgText').textContent = f.wm.image.file ? f.wm.image.file.split(/[\\/]/).pop() : t('fx.pickImg');
  $('wmScale').value = f.wm.image.scale;
  $('wmImgMargin').value = f.wm.image.margin;
  $('wmImgAngle').value = f.wm.image.angle;
  $('wmImgOpacity').value = f.wm.image.opacity;
  $('wmImgOpacity').nextElementSibling.textContent = $('wmImgOpacity').value;
  syncPosGrid('wmImgPos', f.wm.image.position);
}

function readFxControls() {
  const f = clone(draft);
  f.cut.on = $('cutOn').checked;
  f.cut.mode = segVal('cutMode');
  f.cut.color = $('cutCustom').value.toLowerCase();
  f.cut.tolerance = Number($('cutTol').value);
  f.cut.feather = Number($('cutFeather').value);
  f.cut.despill = Number($('cutDespill').value);
  f.wm.text.on = $('wmTextOn').checked;
  f.wm.text.lines = $('wmText').value;
  f.wm.text.size = Number($('wmSize').value) || 36;
  f.wm.text.margin = Number($('wmMargin').value) || 0;
  f.wm.text.color = $('wmColor').value;
  f.wm.text.opacity = Number($('wmOpacity').value);
  f.wm.text.angle = Number($('wmAngle').value) || 0;
  f.wm.text.tile = $('wmTile').checked;
  f.wm.text.gap = Number($('wmGap').value) || 240;
  f.wm.text.position = readPosGrid('wmPos');
  f.wm.image.on = $('wmImgOn').checked;
  f.wm.image.scale = Number($('wmScale').value) || 18;
  f.wm.image.margin = Number($('wmImgMargin').value) || 0;
  f.wm.image.angle = Number($('wmImgAngle').value) || 0;
  f.wm.image.opacity = Number($('wmImgOpacity').value);
  f.wm.image.position = readPosGrid('wmImgPos');
  return f;
}

let fxPreviewTimer = 0;
let fxToken = 0;
async function renderFxPreview() {
  const e = byId(state.selected);
  const f = draft;
  $('fxSummary').textContent = fxSummary(f);
  if (!e) { $('fxMeta').textContent = t('fx.pickOne'); return; }
  $('fxBefore').src = fileUrl(e.path);
  const params = { ...readParams(), ...fxEngineParams(f) };
  const token = ++fxToken;
  $('fxMeta').textContent = t('fx.previewing');
  const res = await window.bench.preview(e, params);
  if (token !== fxToken) return;
  if (!res.ok) { $('fxMeta').textContent = res.message || t('err.unknown'); return; }
  const url = URL.createObjectURL(new Blob([new Uint8Array(res.buffer)], { type: `image/${res.format}` }));
  if ($('fxAfter').dataset.url) URL.revokeObjectURL($('fxAfter').dataset.url);
  $('fxAfter').dataset.url = url;
  $('fxAfter').src = url;
  const extra = res.stats && res.stats.cutRemoved != null ? ` · ${t('fx.cutRate')} ${(res.stats.cutRemoved * 100).toFixed(0)}%` : '';
  $('fxMeta').textContent = `${res.width}×${res.height} · ${fmtBytes(res.outBytes)} · ${res.ms}ms${extra}`;
}

function openFx() {
  draft = clone(fx);
  fillFxControls(draft);
  $('scrim').hidden = false;
  const hasText = draft.wm.text.on;
  document.querySelector('#fxTabs button[data-tab="wm"]').classList.toggle('on', hasText || !draft.cut.on);
  document.querySelector('#fxTabs button[data-tab="cut"]').classList.toggle('on', !hasText && draft.cut.on);
  document.querySelectorAll('.fx-pane').forEach((p) => {
    p.hidden = p.dataset.pane !== (document.querySelector('#fxTabs button.on').dataset.tab);
  });
  clearTimeout(fxPreviewTimer);
  fxPreviewTimer = setTimeout(renderFxPreview, 60);
}

function closeFx(apply) {
  if (apply) {
    fx = readFxControls();
    onParamsChanged();
  }
  draft = null;
  $('scrim').hidden = true;
  paintFxButton();
}

function paintFxButton() {
  const full = fxSummary(fx);
  $('fxState').textContent = fxShort(fx);
  $('btnFx').title = full;
  $('btnFx').classList.toggle('active', full !== t('fx.off'));
}

function bindFx() {
  $('btnFx').addEventListener('click', openFx);
  $('fxCancel').addEventListener('click', () => closeFx(false));
  $('fxCancel2').addEventListener('click', () => closeFx(false));
  $('fxApply').addEventListener('click', () => closeFx(true));
  $('scrim').addEventListener('click', (ev) => { if (ev.target === $('scrim')) closeFx(false); });
  $('fxTabs').addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    $('fxTabs').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('.fx-pane').forEach((p) => { p.hidden = p.dataset.pane !== b.dataset.tab; });
  });

  /* 弹窗内任何改动：更新摘要 + 重新预览 */
  const touch = () => {
    clearTimeout(fxPreviewTimer);
    $('fxSummary').textContent = fxSummary(readFxControls());
    fxPreviewTimer = setTimeout(renderFxPreview, 320);
  };
  for (const id of ['cutOn', 'cutMode', 'cutSwatches', 'cutCustom', 'cutTol', 'cutFeather', 'cutDespill',
                    'wmTextOn', 'wmText', 'wmSize', 'wmMargin', 'wmColor', 'wmOpacity', 'wmAngle', 'wmTile', 'wmGap',
                    'wmPos', 'wmImgOn', 'wmScale', 'wmImgMargin', 'wmImgAngle', 'wmImgOpacity', 'wmImgPos']) {
    const el = $(id);
    const evt = el.tagName === 'DIV' || el.tagName === 'TEXTAREA' ? null : 'change';
    el.addEventListener('input', (ev) => {
      if (ev.target.type === 'range') ev.target.nextElementSibling.textContent = ev.target.value;
      if (id === 'cutCustom') $('cutSwatches').querySelectorAll('button').forEach((b) => b.classList.remove('on'));
      touch();
    });
    if (evt === 'change') el.addEventListener('change', touch);
    if (el.tagName === 'DIV') el.addEventListener('click', touch);
  }
  $('cutMode').addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (b) segSet('cutMode', b.dataset.v);
  });
  $('cutSwatches').addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    $('cutSwatches').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    $('cutCustom').value = b.dataset.c;
  });

  $('btnWmImg').addEventListener('click', async () => {
    const paths = await window.bench.pick('files');
    if (!paths.length) return;
    const mark = await window.bench.loadMark(paths[0]);
    if (!mark || !mark.ok) { toast(t('fx.imgFail')); return; }
    draft.wm.image = { ...draft.wm.image, on: true, file: paths[0], dataUrl: mark.dataUrl, ratio: mark.ratio };
    fillFxControls(draft);
    touch();
  });

  /* 按住看原图：不切走就能对比 */
  const btn = document.createElement('button');
  btn.className = 'hold-btn';
  btn.id = 'fxHold';
  btn.dataset.i18n = 'fx.hold';
  btn.textContent = t('fx.hold');
  btn.addEventListener('pointerdown', () => $('fxStage').classList.add('hold'));
  window.addEventListener('pointerup', () => $('fxStage').classList.remove('hold'));
  $('fxStage').after(btn);
}

function mergeFx(saved) {
  const d = clone(FX_DEFAULT);
  if (!saved) return d;
  return {
    cut: { ...d.cut, ...(saved.cut || {}) },
    wm: {
      text: { ...d.wm.text, ...((saved.wm || {}).text || {}) },
      image: { ...d.wm.image, ...((saved.wm || {}).image || {}) },
    },
  };
}

/* ── 启动 ─────────────────────────────────────────────── */
async function boot() {
  const cfg = await window.bench.configGet();
  Object.assign(state.settings, cfg.settings || {});
  document.documentElement.dataset.theme = state.settings.theme || 'dark';
  applyLang(state.settings.lang || 'zh');
  writeParams(cfg.params || {});
  fx = mergeFx(cfg.fx);
  $('keepStructure').checked = state.settings.keepStructure !== false;
  $('numberDup').checked = state.settings.numberDup !== false;
  bindControls();
  bindCompare();
  bindDrop();
  bindFx();
  renderEff();
  refresh();
  paintOutDir();

  /* 配置里只存 logo 的路径，这里把图重新读回来；文件被删了就明确关掉该效果而不是静默失效 */
  if (fx.wm.image.file) {
    const mark = await window.bench.loadMark(fx.wm.image.file);
    if (mark && mark.ok) fx.wm.image.dataUrl = mark.dataUrl;
    else {
      fx.wm.image.on = false;
      fx.wm.image.file = '';
      toast(t('fx.imgGone'));
    }
  }
  paintFxButton();

  window.bench.onEvents(applyEvents);
  const info = await window.bench.info();
  if (info) $('stEngine').textContent = `libvips ${info.vips} · sharp ${info.sharp}`;

  const setMax = (v) => { $('winCtl').classList.toggle('maxed', !!v); syncWinTitles(!!v); };
  window.bench.onWinMaximized(setMax);
  setMax(await window.bench.winIsMaximized());
}

/* 截图 / 自检入口：驱动真实代码路径，不另写一份假界面。
 * 依赖 scripts/test-queue.mjs 生成的 build/testtree 素材。 */
window.benchDemo = async (which, theme, lang) => {
  if (theme) { document.documentElement.dataset.theme = theme; state.settings.theme = theme; }
  if (lang) applyLang(lang);
  /* 每个状态都从干净开始：弹窗可能还开着 */
  if (draft !== null) closeFx(false);
  clearQueue();
  if (which === 'empty') return true;

  const { entries } = await window.bench.scan(['build/testtree']);
  if (!entries.length) { toast('缺少测试素材，请先运行 npm run test:queue'); return false; }
  addEntries(entries.slice(0, 8));
  select(state.entries[0].id);
  clearTimeout(state.previewTimer);

  if (which === 'compare') await runPreview();
  if (which === 'error') await run(state.entries);
  if (which === 'fx') {
    fx.wm.text = { ...fx.wm.text, on: true, lines: '转图坊 样图确认\nshoppetlane.com', size: 46, color: '#5b6472', opacity: 45, angle: -18, position: 'mc' };
    fx.cut = { ...fx.cut, on: true, mode: 'replace', color: '#ffffff' };
    openFx();
    await new Promise((r) => setTimeout(r, 1400));
  }
  return true;
};

const syncWinTitles = (maxed) => { $('wMax').title = t(maxed ? 'win.restore' : 'win.max'); };

document.addEventListener('langchange', () => {
  renderEff();
  refresh();
  paintOutDir();
  syncWinTitles($('winCtl').classList.contains('maxed'));
});
document.addEventListener('DOMContentLoaded', boot);
})();
