/* 生成应用图标（与顶栏品牌标记同源）。用法：node scripts/make-icon.mjs
 * 小尺寸下细描边会糊掉，所以图标用实心山形 + 镂空圆。 */
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';

const SVG = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1d222c"/><stop offset="1" stop-color="#0a0c10"/>
    </linearGradient>
  </defs>
  <rect width="256" height="256" rx="58" fill="url(#bg)"/>
  <rect x="1.5" y="1.5" width="253" height="253" rx="56.5" fill="none" stroke="#ffffff" stroke-opacity=".10"/>
  <path d="M128 36 L216 204 H40 Z" fill="#ff6b3d"/>
  <circle cx="128" cy="156" r="21" fill="#0d1015"/>
</svg>`;

const outDir = path.resolve('build');
fs.mkdirSync(path.join(outDir, 'icons'), { recursive: true });

for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
  const buf = await sharp(Buffer.from(SVG(size))).resize(size, size).png().toBuffer();
  const file = size === 512 ? path.join(outDir, 'icon.png') : path.join(outDir, 'icons', `${size}.png`);
  fs.writeFileSync(file, buf);
  console.log(`${path.relative(process.cwd(), file).padEnd(20)} ${size}x${size}  ${(buf.length / 1024).toFixed(1)} KB`);
}
