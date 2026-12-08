/* 生成界面稿用的演示图（真实 sharp 编码产物，非占位图）。用法：node scripts/make-demo-assets.mjs */
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';

const W = 2200;
const H = 1400;
const px = Buffer.alloc(W * H * 3);

const lerp = (a, b, t) => a + (b - a) * t;
const hash = (x, y) => {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
};

for (let y = 0; y < H; y++) {
  const ty = y / H;
  for (let x = 0; x < W; x++) {
    const tx = x / W;
    let r, g, b;
    // 天空渐变
    r = lerp(232, 268, ty); g = lerp(150, 96, ty); b = lerp(96, 78, ty);
    // 太阳辉光
    const dx = tx - 0.72, dy = ty - 0.26;
    const d = Math.hypot(dx, dy);
    const glow = Math.max(0, 1 - d * 3.1);
    r += glow * 120; g += glow * 96; b += glow * 46;
    if (d < 0.062) { r = 255; g = 250; b = 232; }
    // 远山（正弦叠加轮廓）
    const ridge = 0.58 + 0.06 * Math.sin(tx * 7.2) + 0.035 * Math.sin(tx * 19.3 + 1.2) + 0.02 * Math.sin(tx * 41 + 2.7);
    if (ty > ridge) {
      const depth = (ty - ridge) / (1 - ridge);
      const shade = 1 - depth * 0.55;
      r = 118 * shade; g = 84 * shade; b = 96 * shade;
    }
    // 前景水面波纹
    const wave = 0.82 + 0.012 * Math.sin(tx * 120 + ty * 8);
    if (ty > wave) {
      const shimmer = 0.5 + 0.5 * Math.sin(tx * 260);
      r = 52 + shimmer * 26; g = 44 + shimmer * 20; b = 58 + shimmer * 24;
    }
    // 细颗粒（模拟真实照片噪声，让压缩差异可见）
    const n = (hash(x, y) - 0.5) * 16;
    const i = (y * W + x) * 3;
    px[i] = Math.max(0, Math.min(255, r + n));
    px[i + 1] = Math.max(0, Math.min(255, g + n));
    px[i + 2] = Math.max(0, Math.min(255, b + n));
  }
}

const raw = px;
const rawOpts = { raw: { width: W, height: H, channels: 3 } };
const outDir = path.resolve('renderer/assets');
fs.mkdirSync(outDir, { recursive: true });

const before = await sharp(raw, rawOpts).jpeg({ quality: 96 }).toBuffer();
const after = await sharp(raw, rawOpts).resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
  .webp({ quality: 72, effort: 4 }).toBuffer();

fs.writeFileSync(path.join(outDir, 'demo-before.jpg'), before);
fs.writeFileSync(path.join(outDir, 'demo-after.jpg'), after);
console.log(
  `demo-before.jpg ${(before.length / 1024).toFixed(0)} KB (${W}x${H})\n` +
  `demo-after.jpg  ${(after.length / 1024).toFixed(0)} KB (1600 长边 WebP q72)`
);
