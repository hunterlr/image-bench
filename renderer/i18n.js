/* 中英双语文案。渲染层唯一来源：HTML 用 data-i18n，动态串用 t()。 */
(() => {

const DICT = {
  zh: {
    'brand.name': '转图坊', 'brand.sub': 'IMAGE BENCH',
    'top.stop': '停止', 'top.run': '转换全部',
    'top.theme': '切换主题', 'top.clear': '清空队列', 'top.lang': '切换到英文',
    'win.min': '最小化', 'win.max': '最大化', 'win.restore': '还原', 'win.close': '关闭',

    'meter.ready': '就绪',
    'meter.idle': '未开始 · {n} 张排队',
    'meter.running': '{done} / {n} 已完成 · 剩约 {sec} 秒',

    'queue.title': '队列',
    'queue.pickFiles': '选文件', 'queue.pickFolder': '选文件夹',
    'queue.emptyTitle': '队列还是空的',
    'queue.emptyHint': '拖进来，或用上面的按钮选文件 / 选文件夹',

    'item.compressing': '正在压缩…', 'item.waiting': '等待', 'item.done': '完成',
    'item.failed': '失败', 'item.cmyk': 'CMYK 色彩，需手动处理', 'item.copied': '直接复制',

    'dz.title': '把图片或文件夹拖到这里',
    'dz.desc': 'JPG · PNG · WebP · AVIF · BMP · TIFF · GIF<br>也可在左侧选择文件或整个文件夹，全程本地处理不联网',
    'dz.foot': '拖入文件夹会递归读取子目录',

    'v.before': '原图', 'v.after': '结果',
    'v.pending': '未预览 · 调整右侧参数后这里显示真实压缩结果',
    'v.preview': '预览效果', 'v.saveOne': '保存单张',
    'v.from': '原图', 'v.to': '输出', 'v.saved': '节省',
    'v.sub': '1600×1600 → 1600×1600 · WebP · 质量 72 · 去元数据',

    'axis.note': '格式 · 尺寸 · 压缩 三轴独立',

    'f1.title': '输出格式', 'f1.hintAuto': '默认跟随原图', 'f1.hintForce': '强制统一为所选格式',
    'f1.quality': '质量', 'f1.backdrop': '铺底',
    'f1.backdropTip': '转 JPG 时，透明区域铺成的底色',

    'seg.auto': '原格式',

    'f2.title': '目标尺寸', 'f2.hint': '只填一边即等比缩放',
    'f2.w': '宽', 'f2.h': '高', 'f2.lock': '锁定比例', 'f2.ratioFree': '自由',
    'f2.fit': '填满', 'f2.fitContain': '等比容纳 · 不裁切', 'f2.fitCover': '等比裁剪 · 填满',
    'f2.fitStretch': '拉伸变形 · 填满', 'f2.noUpscale': '禁止放大',

    'f3.title': 'Web 压缩', 'f3.hint': '类 PS「Web 所用格式」',
    'f3.off': '关闭', 'f3.std': '标准', 'f3.high': '高强度', 'f3.max': '极限',
    'f3.quality': '质量', 'f3.effort': '编码速度档', 'f3.meta': '元数据',
    'f3.strip': '剥离 EXIF/GPS', 'f3.keep': '保留全部',
    'f3.icc': '保留色彩配置文件 ICC（关闭会偏色）',

    'f4.title': '输出位置', 'f4.hint': '未选则写到源目录内',
    'f4.keepSub': '保留子目录', 'f4.numberDup': '同名加序号',
    'f4.note': '输出目录在输入目录内部时会自动跳过',
    'f4.unset': '未选择 · 写到各源目录内的「转图坊输出」',

    'sb.images': '{n} 张', 'sb.source': '源 {size}',
    'sb.est': '预计输出 {size}（{pct}）', 'sb.out': '已输出 {size}（{pct}）',
    'sb.pending': '· 跑完后显示实际输出',
    'sb.estEmpty': '选择图片后这里显示预计体积',
    'sb.threads': '并发 {jobs} × {threads} 线程',
    'dz.veil': '松开，加入队列',

    'top.retry': '重试失败', 'top.running': '处理中…',
    'meter.begin': '开始处理 {n} 张…',
    'meter.cancelled': '已停止 · 完成 {done}，取消 {cancelled}',
    'meter.finish': '完成 {done} · 失败 {failed}',
    'meter.allFailed': '全部失败',
    'v.previewing': '正在预览…',
    'item.extMismatch': '按内容识别', 'item.remove': '移出队列',
    'toast.added': '加入 {added} 张 · 重复 {dup} · 跳过 {skipped}',
    'toast.noPath': '取不到拖入项的路径，请改用「选文件夹」',
    'toast.nothing': '没有可加入的图片',
    'toast.needPreview': '百分比需要先预览一次才能换算，请改用像素值',
    'err.unknown': '处理失败',
    'v.lossless': '无损', 'v.default': '默认', 'v.colors': '{n} 色', 'v.stripIcc': '剥离元数据 + 配置文件',

    'fx.entry': '效果', 'fx.off': '未启用', 'fx.tabCut': '去底色', 'fx.tabWm': '水印',
    'fx.cancel': '取消', 'fx.apply': '应用',
    'fx.cutOn': '启用去底色', 'fx.cutTarget': '背景处理',
    'fx.cutTransparent': '变透明', 'fx.cutReplace': '换成新底色',
    'fx.cutId': '证件照常用：白 #ffffff · 蓝 #438edb · 红 #e60012',
    'fx.tolerance': '容差', 'fx.tolWarn': '超过 32 容易从主体上颜色接近背景的部件搭桥渗进去',
    'fx.feather': '羽化', 'fx.despill': '去色溢',
    'fx.despillTip': '蓝底换白底时肩膀头发边缘会带一圈蓝，这一项沿背景色方向把它减掉',
    'fx.textWm': '文字水印', 'fx.size': '字号', 'fx.margin': '边距', 'fx.color': '颜色',
    'fx.opacity': '不透明', 'fx.angle': '角度', 'fx.position': '位置', 'fx.tile': '平铺整张', 'fx.gap': '间距',
    'fx.imgWm': '图片水印（logo）', 'fx.pickImg': '选择 logo 图片…', 'fx.scale': '占宽%',
    'fx.previewTip': '预览走真实管线，和应用后写出的文件一致',
    'fx.hold': '按住看原图', 'fx.cutRate': '去底比例', 'fx.previewing': '预览中…',
    'fx.pickOne': '先在队列里选一张图', 'fx.imgFail': '读不了这张图', 'fx.imgGone': 'logo 文件已不存在，图片水印已关闭',
    'fx.sumText': '文字 {n} 行 · {p}', 'fx.sumImg': 'logo · {p}',
    'fx.shortCut': '去底', 'fx.shortReplace': '换底', 'fx.shortText': '文字', 'fx.shortImg': 'logo',
    'pos.tl': '左上', 'pos.tc': '上中', 'pos.tr': '右上',
    'pos.ml': '左中', 'pos.mc': '居中', 'pos.mr': '右中',
    'pos.bl': '左下', 'pos.bc': '下中', 'pos.br': '右下',
  },
  en: {
    'brand.name': 'Image Bench', 'brand.sub': '转图坊',
    'top.stop': 'Stop', 'top.run': 'Convert all',
    'top.theme': 'Switch theme', 'top.clear': 'Clear queue', 'top.lang': '中文界面',
    'win.min': 'Minimize', 'win.max': 'Maximize', 'win.restore': 'Restore', 'win.close': 'Close',

    'meter.ready': 'Ready',
    'meter.idle': 'Not started · {n} queued',
    'meter.running': '{done} of {n} done · ~{sec}s left',

    'queue.title': 'Queue',
    'queue.pickFiles': 'Files', 'queue.pickFolder': 'Folder',
    'queue.emptyTitle': 'Queue is empty',
    'queue.emptyHint': 'Drop images here, or use the buttons above',

    'item.compressing': 'Compressing…', 'item.waiting': 'Waiting', 'item.done': 'Done',
    'item.failed': 'Failed', 'item.cmyk': 'CMYK colour, handle manually', 'item.copied': 'Copied',

    'dz.title': 'Drop images or folders here',
    'dz.desc': 'JPG · PNG · WebP · AVIF · BMP · TIFF · GIF<br>Or pick files and folders from the left — everything stays local',
    'dz.foot': 'Folders are read recursively',

    'v.before': 'Original', 'v.after': 'Result',
    'v.pending': 'Not previewed · tweak the settings to see the real result',
    'v.preview': 'Preview', 'v.saveOne': 'Save this one',
    'v.from': 'Source', 'v.to': 'Output', 'v.saved': 'Saved',
    'v.sub': '1600×1600 · WebP · q72 · metadata stripped',

    'axis.note': 'Format · Size · Compression',

    'f1.title': 'Output format', 'f1.hintAuto': 'Follows source by default', 'f1.hintForce': 'Forces one format',
    'f1.quality': 'Quality', 'f1.backdrop': 'Matte',
    'f1.backdropTip': 'Colour laid under transparency in JPG',

    'seg.auto': 'Auto',

    'f2.title': 'Target size', 'f2.hint': 'Fill one side to scale',
    'f2.w': 'W', 'f2.h': 'H', 'f2.lock': 'Lock ratio', 'f2.ratioFree': 'Free',
    'f2.fit': 'Fit', 'f2.fitContain': 'Contain · no crop', 'f2.fitCover': 'Cover · crop to fill',
    'f2.fitStretch': 'Stretch · fill', 'f2.noUpscale': 'No upscale',

    'f3.title': 'Web compression', 'f3.hint': 'PS “Save for Web”',
    'f3.off': 'Off', 'f3.std': 'Standard', 'f3.high': 'Aggressive', 'f3.max': 'Maximum',
    'f3.quality': 'Quality', 'f3.effort': 'Effort', 'f3.meta': 'Metadata',
    'f3.strip': 'Strip EXIF/GPS', 'f3.keep': 'Keep all',
    'f3.icc': 'Keep ICC profile (off shifts colours)',

    'f4.title': 'Output folder', 'f4.hint': 'Defaults inside the source',
    'f4.keepSub': 'Keep subfolders', 'f4.numberDup': 'Number duplicates',
    'f4.note': 'An output folder inside the input is skipped',
    'f4.unset': 'Not set · writes to “转图坊输出” inside each source',

    'sb.images': '{n} images', 'sb.source': 'Source {size}',
    'sb.est': 'Est. output {size} ({pct})', 'sb.out': 'Written {size} ({pct})',
    'sb.pending': '· actual output after a run',
    'sb.estEmpty': 'Pick images to see the estimated size',
    'sb.threads': '{jobs} jobs × {threads} threads',
    'dz.veil': 'Release to queue',

    'top.retry': 'Retry failed', 'top.running': 'Running…',
    'meter.begin': 'Processing {n} images…',
    'meter.cancelled': 'Stopped · {done} done, {cancelled} skipped',
    'meter.finish': '{done} done · {failed} failed',
    'meter.allFailed': 'Everything failed',
    'v.previewing': 'Previewing…',
    'item.extMismatch': 'read by content', 'item.remove': 'Remove from queue',
    'toast.added': 'Added {added} · {dup} duplicate · skipped {skipped}',
    'toast.noPath': 'Cannot resolve the dropped path — use “Folder”',
    'toast.nothing': 'No images to add',
    'toast.needPreview': 'Percent needs one preview first — use pixels',
    'err.unknown': 'Failed',
    'v.lossless': 'lossless', 'v.default': 'default', 'v.colors': '{n} colours', 'v.stripIcc': 'strip all + profile',

    'fx.entry': 'Effects', 'fx.off': 'none', 'fx.tabCut': 'Cut-out', 'fx.tabWm': 'Watermark',
    'fx.cancel': 'Cancel', 'fx.apply': 'Apply',
    'fx.cutOn': 'Enable cut-out', 'fx.cutTarget': 'Background',
    'fx.cutTransparent': 'Make transparent', 'fx.cutReplace': 'Replace with colour',
    'fx.cutId': 'ID-photo colours: white #ffffff · blue #438edb · red #e60012',
    'fx.tolerance': 'Tolerance', 'fx.tolWarn': 'Above 32 it can leak into the subject through similarly-coloured parts',
    'fx.feather': 'Feather', 'fx.despill': 'De-spill',
    'fx.despillTip': 'Blue backgrounds tint shoulders and hair; this subtracts the cast along the background colour',
    'fx.textWm': 'Text watermark', 'fx.size': 'Size', 'fx.margin': 'Margin', 'fx.color': 'Colour',
    'fx.opacity': 'Opacity', 'fx.angle': 'Angle', 'fx.position': 'Position', 'fx.tile': 'Tile across', 'fx.gap': 'Spacing',
    'fx.imgWm': 'Image watermark (logo)', 'fx.pickImg': 'Choose a logo image…', 'fx.scale': 'Width %',
    'fx.previewTip': 'Preview uses the real pipeline — same bytes as the saved file',
    'fx.hold': 'Hold to compare', 'fx.cutRate': 'cut', 'fx.previewing': 'Previewing…',
    'fx.pickOne': 'Pick an image in the queue first', 'fx.imgFail': 'Cannot read that image', 'fx.imgGone': 'Logo file is gone — image watermark turned off',
    'fx.sumText': 'text {n} lines · {p}', 'fx.sumImg': 'logo · {p}',
    'fx.shortCut': 'cut', 'fx.shortReplace': 'bg', 'fx.shortText': 'text', 'fx.shortImg': 'logo',
    'pos.tl': 'top-left', 'pos.tc': 'top', 'pos.tr': 'top-right',
    'pos.ml': 'left', 'pos.mc': 'center', 'pos.mr': 'right',
    'pos.bl': 'bottom-left', 'pos.bc': 'bottom', 'pos.br': 'bottom-right',
  },
};

let lang = localStorage.getItem('bench.lang') || 'zh';

function t(key, vars) {
  let s = (DICT[lang] && DICT[lang][key]) ?? DICT.zh[key] ?? key;
  if (vars) for (const k in vars) s = s.replace(new RegExp(`\\{${k}\\}`, 'g'), vars[k]);
  return s;
}

function applyLang(next) {
  if (next) lang = next;
  const root = document.documentElement;
  root.lang = lang === 'zh' ? 'zh-CN' : 'en';
  root.dataset.lang = lang;
  localStorage.setItem('bench.lang', lang);

  document.querySelectorAll('[data-i18n]').forEach((el) => (el.innerHTML = t(el.dataset.i18n)));
  document.querySelectorAll('[data-i18n-ph]').forEach((el) => (el.placeholder = t(el.dataset.i18nPh)));
  document.querySelectorAll('[data-i18n-title]').forEach((el) => (el.title = t(el.dataset.i18nTitle)));

  const btn = document.getElementById('btnLang');
  if (btn) btn.textContent = lang === 'zh' ? 'EN' : '中';
  document.dispatchEvent(new CustomEvent('langchange', { detail: { lang } }));
}

window.i18n = { t, applyLang, get lang() { return lang; } };
})();
