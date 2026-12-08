/* 主进程 IPC：只暴露界面真正需要的动作，不做通用 RPC。 */
const { ipcMain, dialog, shell } = require('electron');
const path = require('path');
const { Worker } = require('worker_threads');
const { scan } = require('./scan');
const { makePlanner, OUT_DIR_NAME } = require('./outpath');
const { Queue } = require('./queue');
const config = require('./config');

const WORKER_FILE = path.join(__dirname, '..', 'worker', 'worker.js');
const IMG_FILTER = [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'heif'] }];

let queue = null;
let previewWorker = null;
let previewSeq = 0;
const previewWaiters = new Map();

/* 预览单独用一个 worker，避免排在几百张批量任务后面 */
function ensurePreviewWorker(threads) {
  if (previewWorker) return previewWorker;
  previewWorker = new Worker(WORKER_FILE, { env: { BENCH_THREADS: String(threads || 2) } });
  previewWorker.on('message', (msg) => {
    if (!msg || msg.ready) return;
    const settle = previewWaiters.get(msg.id);
    if (!settle) return;
    previewWaiters.delete(msg.id);
    settle(msg);
  });
  previewWorker.on('error', () => {
    for (const settle of previewWaiters.values()) settle({ ok: false, code: 'WORKER_CRASH', message: '预览进程异常' });
    previewWaiters.clear();
    previewWorker = null;
  });
  return previewWorker;
}

function requestPreview(params, timeoutMs = 20000) {
  const worker = ensurePreviewWorker(params.threads);
  const id = `p${++previewSeq}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      previewWaiters.delete(id);
      resolve({ ok: false, code: 'TIMEOUT', message: '预览超时' });
    }, timeoutMs);
    previewWaiters.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
    worker.postMessage({ ...params, id, kind: 'preview' });
  });
}

/* 逐张事件按 60ms 合并发送，几百张小图也不会刷爆渲染进程 */
function makeEmitter(win) {
  let buf = [];
  let timer = null;
  const flush = () => {
    timer = null;
    if (!buf.length || win.isDestroyed()) return;
    const items = buf;
    buf = [];
    win.webContents.send('bench:events', items);
  };
  return (ev) => {
    if (ev.type === 'begin' || ev.type === 'finish' || ev.type === 'cancel') {
      if (timer) { clearTimeout(timer); flush(); }
      if (!win.isDestroyed()) win.webContents.send('bench:events', [ev]);
      return;
    }
    buf.push(ev);
    if (!timer) timer = setTimeout(flush, 60);
  };
}

function register(win) {
  /* 无边框窗口的控件：最小化 / 最大化切换 / 关闭 */
  ipcMain.on('win:minimize', () => win.minimize());
  ipcMain.on('win:toggleMaximize', () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
  ipcMain.on('win:close', () => win.close());
  ipcMain.handle('win:isMaximized', () => win.isMaximized());

  ipcMain.handle('bench:pick', async (event, kind) => {
    const options = kind === 'dir'
      ? { title: '选择文件夹', properties: ['openDirectory'] }
      : { title: '选择图片', properties: ['openFile', 'multiSelections'], filters: IMG_FILTER };
    const { canceled, filePaths } = await dialog.showOpenDialog(win, options);
    return canceled ? [] : filePaths;
  });

  ipcMain.handle('bench:pickOutDir', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: '选择输出目录', properties: ['openDirectory', 'createDirectory'] });
    return canceled ? '' : filePaths[0];
  });

  ipcMain.handle('bench:scan', (event, paths) => scan(paths, { excludeDirNames: [OUT_DIR_NAME] }));

  ipcMain.handle('bench:configGet', () => config.load());
  ipcMain.handle('bench:configSet', (event, patch) => config.save(patch));

  ipcMain.handle('bench:info', () => {
    const sharp = require('sharp');
    return { vips: sharp.versions.vips, sharp: require('sharp/package.json').version, cpus: require('os').cpus().length };
  });

  ipcMain.handle('fx:loadMark', async (event, file) => {
    try {
      const { loadImageMark } = require('../worker/watermark');
      const mark = await loadImageMark(file);
      return { ok: true, ...mark };
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  ipcMain.handle('bench:preview', (event, { entry, params }) => requestPreview({ ...params, input: entry.path }));

  ipcMain.handle('bench:start', async (event, { entries, params, settings }) => {
    if (queue) return { ok: false, code: 'BUSY', message: '已有任务在跑' };
    const emit = makeEmitter(win);
    const plan = makePlanner({
      outDir: settings.outDir || undefined,
      target: params.target,
      keepStructure: settings.keepStructure,
      numberDup: settings.numberDup,
    });
    queue = new Queue({
      entries,
      params,
      plan,
      jobs: settings.jobs,
      threads: settings.threads,
      onEvent: emit,
    });
    try {
      const totals = await queue.start();
      return { ok: true, ...totals };
    } finally {
      queue = null;
    }
  });

  ipcMain.handle('bench:cancel', () => {
    if (queue) queue.cancel();
    return true;
  });

  ipcMain.handle('bench:reveal', (event, p) => {
    if (p) shell.showItemInFolder(p);
    return true;
  });
}

module.exports = { register };
