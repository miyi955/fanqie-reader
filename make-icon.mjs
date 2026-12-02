// 生成应用图标（ICO，内嵌 PNG）
// SVG 与 ICO 打包逻辑在 app-icon.mjs，这里只负责「内置默认图标」。
import sharp from 'sharp';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { HERE } from './core.mjs';
import { makeIco } from './app-icon.mjs';

// 番茄红底 + 白色书页/文字线条，简洁、缩小后仍可辨识
function svg(size) {
  const s = size;
  const u = s / 32;            // 以 32 为设计基准
  const r = Math.round(7 * u); // 圆角
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="${r}" fill="#c0392b"/>
  <g fill="#ffffff">
    <rect x="9" y="9" width="14" height="2.6" rx="1.3"/>
    <rect x="9" y="14.2" width="14" height="2.6" rx="1.3"/>
    <rect x="9" y="19.4" width="8.5" height="2.6" rx="1.3"/>
  </g>
  <path d="M22 18.5l4.6 4.6-2.2 2.2-4.6-4.6z" fill="#ffffff" opacity=".95"/>
</svg>`;
}

const svgBuf = Buffer.from(svg(256));
const ico = await makeIco(svgBuf);
await writeFile(join(HERE, 'icon.ico'), ico);

// 同时留一份 256 png，供网页 favicon 和其它用途
const png = await sharp(svgBuf).resize(256, 256).png().toBuffer();
await writeFile(join(HERE, 'icon.png'), png);

console.log('icon.ico', ico.length, 'bytes, sizes: 16/24/32/48/64/128/256');