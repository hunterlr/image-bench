const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const ipc = require('./ipc');

const SHOT = process.argv.includes('--shot');
const SELFTEST = process.argv.includes('--selftest');

/* 截图模式：屏幕锁定或会话断开时 document.visibilityState 会变成 hidden，
 * Chromium 随即停止出帧，capturePage 要么返回空图要么永不 resolve。
 * 这三个开关让渲染层不管是否可见都继续绘制。 */
if (SHOT) {
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
}

/* 打包产物冒烟测试：走真实 worker_threads 路径，证明 libvips 原生模块在成品里能加载。
 * GUI 程序不接 stdout，所以结果写文件。 */
async function selftest() {
  const os = require('os');
  const { Worker } = require('worker_threads');
  const sharp = require('sharp');
  const dir = path.join(os.tmpdir(), 'image-bench-selftest');
  const report = path.join(dir, 'result.txt');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });

  const src = path.join(dir, 'in.png');
  const out = path.join(dir, 'out.webp');
  await sharp({ create: { width: 900, height: 600, channels: 4, background: '#3a7bd5' } }).png().toFile(src);

  const worker = new Worker(path.join(__dirname, '..', 'worker', 'worker.js'), { env: { BENCH_THREADS: '2' } });
  const done = (line) => {
    fs.writeFileSync(report, `${line}\nexe=${process.execPath}\nlibvips=${sharp.versions.vips} sharp=${require('sharp/package.json').version}\n`);
    worker.terminate().catch(() => {});
    app.exit(line.startsWith('ok') ? 0 : 1);
  };
  const timer = setTimeout(() => done('FAIL worker 无响应'), 30000);
  worker.on('message', (msg) => {
    if (msg.ready) {
      worker.postMessage({ id: 't', input: src, output: out, target: 'webp', level: 'std', outW: 400, outH: 400, lock: true });
      return;
    }
    clearTimeout(timer);
    done(msg.ok ? `ok ${msg.width}x${msg.height} ${msg.outBytes}B` : `FAIL ${msg.code} ${msg.message}`);
  });
  worker.on('error', (err) => { clearTimeout(timer); done(`FAIL worker error ${err.message}`); });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1320,
    height: 900,
    useContentSize: true,
    minWidth: 900,
    minHeight: 600,
    show: !SHOT,
    frame: false, /* 无系统标题栏：窗口控件画进顶栏，拖拽区由 CSS 划定 */
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    backgroundColor: '#0d0f12',
    title: '转图坊',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  const pushMax = () => {
    if (!win.isDestroyed()) win.webContents.send('win:maximized', win.isMaximized());
  };
  win.on('maximize', pushMax);
  win.on('unmaximize', pushMax);

  ipc.register(win);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.webContents.on('console-message', (event, level, message) => {
    if (level >= 2) console.log(`renderer: ${message}`);
  });
  if (SHOT) win.show();
  return win;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* 界面稿截图：让应用自己渲染并抓图，看到的即最终效果 */
async function shoot(win) {
  const dir = path.join(__dirname, '..', 'build', 'shots');
  fs.mkdirSync(dir, { recursive: true });
  /* 窗口被最小化时 capturePage 会返回 0x0 空图，先恢复再抓 */
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  await wait(1200);
  const jobs = [
    ['empty', 'dark', 'zh'],
    ['ready', 'dark', 'zh'],
    ['compare', 'dark', 'zh'],
    ['compare', 'dark', 'en'],
    ['ready', 'light', 'en'],
    ['ready', 'light', 'zh'],
    ['error', 'dark', 'zh'],
    ['fx', 'dark', 'zh'],
    ['fx', 'dark', 'en'],
    ['fx', 'light', 'zh'],
  ];
  for (const [state, theme, lang] of jobs) {
    await win.webContents.executeJavaScript(`window.benchDemo(${JSON.stringify(state)}, ${JSON.stringify(theme)}, ${JSON.stringify(lang)})`);
    await wait(600);
    /* 屏幕锁定/会话断开时 Chromium 不出帧，capturePage 会永不 resolve。
     * 加超时让截图流程降级报告，而不是整个挂死。 */
    const image = await Promise.race([
      win.webContents.capturePage(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('capture 超时（屏幕可能已锁定）')), 8000)),
    ]).catch((err) => {
      console.log(`SKIP ${state}-${theme}-${lang}: ${err.message}`);
      return null;
    });
    if (!image) continue;
    const png = image.toPNG();
    if (!png.length) {
      const vis = await win.webContents.executeJavaScript('document.visibilityState');
      console.log(`EMPTY ${state}-${theme}-${lang}: visible=${win.isVisible()} min=${win.isMinimized()} focus=${win.isFocused()} docVis=${vis}`);
    }
    const file = path.join(dir, `${state}-${theme}-${lang}.png`);
    fs.writeFileSync(file, png);
    console.log(`shot ${state}-${theme}-${lang}.png ${image.getSize().width}x${image.getSize().height} ${png.length}B`);
  }

  /* 看门狗：任何一个检查脚本抛异常都不能让截图流程挂住不退进程 */
  const watchdog = setTimeout(() => {
    console.log('看门狗触发：检查脚本未正常收尾，强制退出');
    app.quit();
  }, 40000);
  const finish = () => { clearTimeout(watchdog); app.quit(); };

  /* 配置持久化的真实往返验证：写入哨兵值、读回比对，然后还原，别把测试值留在用户配置里 */
  const roundTrip = await win.webContents.executeJavaScript(`(async () => {
    const original = await window.bench.configGet();
    await window.bench.configSet({ settings: { lang: 'en', outDir: 'Z:\\\\往返测试' } });
    const read = await window.bench.configGet();
    const ok = read.settings.lang === 'en' && read.settings.outDir === 'Z:\\\\往返测试';
    await window.bench.configSet(original);
    const restored = await window.bench.configGet();
    return ok && restored.settings.outDir === original.settings.outDir;
  })()`).catch(() => false);
  console.log(`config 持久化往返：${roundTrip ? '通过' : '失败'}`);

  /* 拖放的两类错误都要守住：文件拖入必须被接受（否则是禁止符号），
   * 非文件拖入（选中文本、拖页面内元素）必须被忽略（否则误弹「松开加入队列」遮罩） */
  const dnd = await win.webContents.executeJavaScript(`(() => {
    const veil = document.getElementById('veil');
    const fire = (type, dt) => {
      const ev = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    const mk = (fill) => { const dt = new DataTransfer(); if (fill) fill(dt); return dt; };
    const text = mk((dt) => dt.setData('text/plain', 'x'));
    const files = mk((dt) => dt.items.add(new File(['x'], 'a.png', { type: 'image/png' })));

    const textPrevented = fire('dragover', text);
    fire('dragenter', text);
    const textVeil = veil.classList.contains('on');
    veil.classList.remove('on');

    const filesPrevented = fire('dragover', files);
    fire('dragenter', files);
    const filesVeil = veil.classList.contains('on');
    fire('dragleave', files);
    return { textPrevented, textVeil, filesPrevented, filesVeil, cleared: !veil.classList.contains('on') };
  })()`).catch(() => ({}));
  const dndOk = !dnd.textPrevented && !dnd.textVeil && dnd.filesPrevented && dnd.filesVeil && dnd.cleared;
  console.log(`拖放判定：${dndOk ? '通过' : '失败'} — 文本 preventDefault=${dnd.textPrevented} 弹遮罩=${dnd.textVeil}（应均 false）；`
    + `文件 preventDefault=${dnd.filesPrevented} 弹遮罩=${dnd.filesVeil}（应均 true）；离开清除=${dnd.cleared}`);

  /* 比例 ↔ 宽高联动：选比例补另一边、手写命中预设自动选中、不命中回自由。
   * 一律按 data-r 匹配——按钮文案会随界面语言变，按文字找元素在英文态下会找不到。
   * 检查会真的改界面，而防抖持久化可能把它写进用户配置，所以先存后还。 */
  const ratioUi = await win.webContents.executeJavaScript(`(async () => {
    const snapshot = await window.bench.configGet();
    const w = document.getElementById('outW'), h = document.getElementById('outH');
    const fire = (el) => el.dispatchEvent(new Event('change', { bubbles: true }));
    const chip = (r) => [...document.querySelectorAll('#ratioChips button')].find((b) => Math.abs(Number(b.dataset.r) - r) < 1e-4);
    const on = () => Number(document.querySelector('#ratioChips button.on').dataset.r);
    const out = {};
    chip(16 / 9).click(); w.value = 1600; h.value = ''; fire(w); out.hFrom1600 = h.value;
    h.value = 1000; w.value = ''; fire(h); out.wFrom1000 = w.value;
    chip(0).click(); w.value = 1200; h.value = 900; fire(w); out.autoPick = on();
    chip(0).click(); w.value = 1234; h.value = 999; fire(w); out.noMatch = on();
    chip(0).click(); w.value = ''; h.value = ''; fire(w); out.staysFree = on();
    await window.bench.configSet(snapshot);
    return out;
  })()`).catch(() => ({}));
  const ratioOk =
    ratioUi.hFrom1600 === '900' &&
    ratioUi.wFrom1000 === '1778' &&
    Math.abs(ratioUi.autoPick - 4 / 3) < 1e-6 &&
    ratioUi.noMatch === 0 &&
    ratioUi.staysFree === 0;
  console.log(
    `比例联动：${ratioOk ? '通过' : '失败'} — 选16:9填1600→高${ratioUi.hFrom1600}(应900)；` +
      `填高1000→宽${ratioUi.wFrom1000}(应1778)；手写1200×900→自动选中${ratioUi.autoPick}(应${(4 / 3).toFixed(4)})；` +
      `1234×999→${ratioUi.noMatch}(应0)；清空→${ratioUi.staysFree}(应0)`
  );
  /* 英文态下的中文残留：静态文案由 data-i18n 覆盖，动态创建的节点容易漏（如「按住看原图」按钮）。
   * 扫描时排除用户数据（文件名、水印文字、路径）与刻意不本地化的输出目录名。 */
  await win.webContents.executeJavaScript('window.benchDemo("fx","dark","en")').catch(() => {});
  await wait(700);
  const i18nLeak = await win.webContents.executeJavaScript(`(() => {
    const skip = (el) => el.closest('textarea') || el.closest('#list') || el.closest('.toast') || el.closest('#veil');
    const bad = [];
    document.querySelectorAll('button,label,th,output,span,div,h1,h2,h3,p,a').forEach((el) => {
      if (el.id === 'btnLang') return;   /* 语言按钮本身显示的是「切过去」的语言，英文态就是「中」 */
      if (skip(el) || el.children.length) return;
      const s = (el.textContent || '').trim();
      /* 只认直接文本节点，容器元素的 textContent 会把子节点的文案也算进来 */
      if (/[\\u4e00-\\u9fff]/.test(s) && !s.includes('转图坊') && !s.includes('样图确认')) bad.push(s.slice(0, 28));
    });
    return { bad, hold: document.getElementById('fxHold')?.textContent || '' };
  })()`).catch(() => ({ bad: ['executeJavaScript 失败'], hold: '' }));
  console.log(`英文态中文残留：${i18nLeak.bad.length === 0 && i18nLeak.hold === 'Hold to compare' ? '通过' : '失败'} — `
    + `残留 ${JSON.stringify(i18nLeak.bad)}；按住按钮「${i18nLeak.hold}」(应 Hold to compare)`);
  /* Esc 的两种语义：弹窗开着＝丢弃草稿关闭，弹窗关着＝停止转换。
   * 曾经弹窗里的 Esc 会误触发「停止转换」，而打字时的 Delete 会误删队列行。 */
  const escFx = await win.webContents.executeJavaScript(`(() => {
    const before = !document.getElementById('scrim').hidden;
    document.getElementById('wmText')?.focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return { before, after: !document.getElementById('scrim').hidden };
  })()`).catch(() => ({}));
  console.log(`Esc 关闭特效弹窗：${escFx.before && !escFx.after ? '通过' : '失败'} — 开=${escFx.before} 按后=${escFx.after}（应按后 false）`);
  /* 特效开了之后入口条要报状态，文案一长就会顶出面板右边界（真实出过一次框）。
   * 断言按几何判：药丸右缘必须在 axis-note 内，且不许被挤扁。 */
  /* 弹窗关掉后的主界面也要看一眼：入口药丸就在右上角，出框就是在这里被发现的 */
  const barShot = await win.webContents.capturePage().catch(() => null);
  if (barShot && barShot.toPNG().length) {
    fs.writeFileSync(path.join(dir, 'fxbar-dark-en.png'), barShot.toPNG());
    console.log('shot fxbar-dark-en.png（特效已开、弹窗已关的主界面）');
  }
  const pill = await win.webContents.executeJavaScript(`(() => {
    const b = document.getElementById('btnFx');
    const note = b.closest('.axis-note');
    const real = { text: b.textContent.trim().replace(/\\s+/g, ' '), right: Math.round(b.getBoundingClientRect().right),
                   noteRight: Math.round(note.getBoundingClientRect().right) };
    document.getElementById('fxState').textContent = 'Replace with colour #ffffff · text 2 lines · center';
    const rb = b.getBoundingClientRect(), rn = note.getBoundingClientRect();
    return { real, right: Math.round(rb.right), noteRight: Math.round(rn.right), w: Math.round(rb.width),
             entry: Math.round(b.firstElementChild.getBoundingClientRect().width) };
  })()`).catch(() => ({}));
  const pillOk = pill.real && pill.real.right <= pill.real.noteRight && pill.right <= pill.noteRight && pill.w <= 175 && pill.entry > 0;
  console.log(`特效入口条不出框：${pillOk ? '通过' : '失败'} — 实际文案「${pill.real && pill.real.text}」右缘 ${pill.real && pill.real.right}`
    + `(须 ≤ ${pill.real && pill.real.noteRight})；硬塞长文案后药丸宽 ${pill.w}(须 ≤175) 右缘 ${pill.right}(须 ≤ ${pill.noteRight})，`
    + `「效果」二字宽 ${pill.entry}(须不被挤没)`);
  finish();
}

app.whenReady().then(async () => {
  if (process.platform === 'win32') app.setAppUserModelId('com.imagebench.app');
  if (SELFTEST) { await selftest(); return; }
  const win = createWindow();
  if (SHOT) await shoot(win);
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

app.on('window-all-closed', () => app.quit());
