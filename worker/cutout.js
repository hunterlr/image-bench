/* 纯色去底（不用 AI）：色键 + 边缘连通限制 + 羽化。
 *
 * 为什么不能只用全局色键：商品本身有白色/蓝色部分时，全局去色会在主体上打出洞。
 * 所以先算"像背景"的候选，再从图片四边洪水填充，只把与边缘连通的区域当背景。
 * 羽化让边缘不是硬切，减少锯齿。 */

const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

/** 取四角小块的中位色当背景色：棚拍图背景几乎总是贴着四边 */
function autoKey(data, w, h, channels = 4) {
  const patch = Math.max(2, Math.round(Math.min(w, h) * 0.03));
  const corners = [
    [0, 0],
    [w - patch, 0],
    [0, h - patch],
    [w - patch, h - patch],
  ];
  const rs = [];
  const gs = [];
  const bs = [];
  for (const [cx, cy] of corners) {
    for (let y = cy; y < cy + patch; y += 1) {
      for (let x = cx; x < cx + patch; x += 1) {
        const i = (y * w + x) * channels;
        rs.push(data[i]);
        gs.push(data[i + 1]);
        bs.push(data[i + 2]);
      }
    }
  }
  const med = (arr) => {
    const s = arr.slice().sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  return [med(rs), med(gs), med(bs)];
}

/**
 * @param {Buffer} data RGBA 原始像素（就地改）
 * @param {object} opt { key, tolerance, feather, edgeOnly, replaceColor:[r,g,b]|null, despill:0..1 }
 * @returns {{removed:number, key:number[], spillFixed:number}}
 */
function cutout(data, w, h, opt = {}) {
  const key = opt.key && opt.key.length === 3 ? opt.key : autoKey(data, w, h);
  const tolerance = Math.max(0, Math.min(255, opt.tolerance ?? 24));
  const feather = Math.max(0, Math.min(255, opt.feather ?? 24));
  const edgeOnly = opt.edgeOnly !== false;
  const replace = opt.replaceColor && opt.replaceColor.length === 3 ? opt.replaceColor : null;
  const spill = Math.max(0, Math.min(1, opt.despill ?? 0.6));
  const n = w * h;

  /* 1. 每像素到背景色的最大通道距离 */
  const dist = new Uint8Array(n);
  for (let p = 0; p < n; p += 1) {
    const i = p * 4;
    const d = Math.max(Math.abs(data[i] - key[0]), Math.abs(data[i + 1] - key[1]), Math.abs(data[i + 2] - key[2]));
    dist[p] = clamp255(d);
  }

  /* 2. 候选：距离在 tolerance+feather 内的才可能是背景 */
  const limit = tolerance + feather;
  const cand = new Uint8Array(n);
  for (let p = 0; p < n; p += 1) cand[p] = dist[p] <= limit ? 1 : 0;

  /* 3. 从四边洪水填充。只认与边缘连通的候选区，主体内部的同色块不会被误删 */
  let bg;
  if (edgeOnly) {
    bg = new Uint8Array(n);
    const stack = new Int32Array(n);
    let top = 0;
    const push = (p) => {
      if (cand[p] && !bg[p]) {
        bg[p] = 1;
        stack[top++] = p;
      }
    };
    for (let x = 0; x < w; x += 1) {
      push(x);
      push((h - 1) * w + x);
    }
    for (let y = 0; y < h; y += 1) {
      push(y * w);
      push(y * w + w - 1);
    }
    while (top > 0) {
      const p = stack[--top];
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0) push(p - 1);
      if (x < w - 1) push(p + 1);
      if (y > 0) push(p - w);
      if (y < h - 1) push(p + w);
    }
  } else {
    bg = cand;
  }

  /* 4. 写 alpha：硬区内 0，羽化带内线性过渡 */
  let removedCount = 0;
  for (let p = 0; p < n; p += 1) {
    if (!bg[p]) continue;
    const d = dist[p];
    const alpha = d <= tolerance ? 0 : Math.round((255 * (d - tolerance)) / (feather || 1));
    data[p * 4 + 3] = clamp255(alpha);
    if (alpha === 0) removedCount += 1;
  }

  /* 5. 去色溢：蓝底换白底时人身上那圈蓝边，来自背景反射到主体边缘。
   *    作用范围 = 从背景边界向外 BFS 若干像素（真溢色能渗进主体 20–40px）+ 羽化带内的半透明像素。
   *    只在环内做，是为了不把主体上同色的衣物一起洗掉。
   *    用 BFS 而不是逐轮全图扫描：代价与像素数成正比，与半径无关。 */
  let spillFixed = 0;
  if (spill > 0) {
    /* 真实棚拍的蓝溢能渗进主体 30–40px，半径太小只洗得到最外一圈 */
    const radius = Math.max(1, Math.min(96, opt.spillRadius ?? 30));
    const dom = key.indexOf(Math.max(...key));
    const others = [0, 1, 2].filter((c) => c !== dom);
    const target = new Uint8Array(n);
    for (let p = 0; p < n; p += 1) if (bg[p] && data[p * 4 + 3] > 0) target[p] = 1;

    const depth = new Int32Array(n).fill(-1);
    const queue = new Int32Array(n);
    let head = 0;
    let tail = 0;
    for (let p = 0; p < n; p += 1) if (bg[p]) { depth[p] = 0; queue[tail++] = p; }
    while (head < tail) {
      const p = queue[head++];
      const d = depth[p];
      if (d >= radius) continue;
      const x = p % w;
      const y = (p - x) / w;
      const tryPush = (q) => {
        if (q < 0 || q >= n || bg[q] || depth[q] !== -1) return;
        depth[q] = d + 1;
        target[q] = 1;
        queue[tail++] = q;
      };
      if (x > 0) tryPush(p - 1);
      if (x < w - 1) tryPush(p + 1);
      if (y > 0) tryPush(p - w);
      if (y < h - 1) tryPush(p + w);
    }

    for (let p = 0; p < n; p += 1) {
      if (!target[p]) continue;
      const i = p * 4;
      const alt = Math.max(data[i + others[0]], data[i + others[1]]);
      const excess = data[i + dom] - alt;
      if (excess <= 0) continue;
      /* 沿背景色的方向整体减，而不是只压最高的那个通道：
       * 背景蓝 #438edb 的绿通道也高，只砍蓝会留下青绿色。
       * 污染像素 ≈ 本色 + t·背景色，而 excess = B − max(R,G) = t·(k_dom − k_次高)，
       * 所以反推 t 必须除以这个差值，除以 k_dom 本身会把扣减量算小好几倍。 */
      const keyAlt = Math.max(key[others[0]], key[others[1]]);
      const denom = key[dom] - keyAlt;
      if (denom <= 0) continue;
      const t = (spill * excess) / denom;
      for (const c of [0, 1, 2]) data[i + c] = clamp255(Math.round(data[i + c] - t * key[c]));
      spillFixed += 1;
    }
  }

  /* 6. 换底色：把 alpha 合成到目标色上（证件照蓝底换白底走这条路） */
  if (replace) {
    for (let p = 0; p < n; p += 1) {
      const i = p * 4;
      const a = data[i + 3] / 255;
      data[i] = clamp255(Math.round(data[i] * a + replace[0] * (1 - a)));
      data[i + 1] = clamp255(Math.round(data[i + 1] * a + replace[1] * (1 - a)));
      data[i + 2] = clamp255(Math.round(data[i + 2] * a + replace[2] * (1 - a)));
      data[i + 3] = 255;
    }
  }

  return { removed: removedCount / n, key, spillFixed };
}

module.exports = { cutout, autoKey };
