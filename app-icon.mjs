/**
 * 图标生成 · 单一来源
 *
 * 两处用到：
 *   1. make-icon.mjs  首次安装时，用内置的番茄红 SVG 生成 icon.ico
 *   2. 用户自己换图标时，把上传的图片转成多尺寸 ICO
 *
 * ICO 容器格式很简单：6 字节头 + 每个尺寸 16 字节目录项 + PNG 数据。
 * Windows 从 Vista 起支持 ICO 里直接塞 PNG，所以不需要 BMP 那套老格式。
 */
import sharp from 'sharp';

export const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256];

/**
 * 把若干 PNG 缓冲打包成 ICO。
 * @param {{size:number, buf:Buffer}[]} pngs 按尺寸升序
 */
export function buildIco(pngs) {
  const count = pngs.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);      // reserved
  header.writeUInt16LE(1, 2);      // type = icon
  header.writeUInt16LE(count, 4);  // count

  const entries = [];
  let offset = 6 + count * 16;
  for (const p of pngs) {
    const e = Buffer.alloc(16);
    e.writeUInt8(p.size >= 256 ? 0 : p.size, 0);   // width（0 表示 256）
    e.writeUInt8(p.size >= 256 ? 0 : p.size, 1);   // height
    e.writeUInt8(0, 2);                            // 调色板数
    e.writeUInt8(0, 3);                            // reserved
    e.writeUInt16LE(1, 4);                         // color planes
    e.writeUInt16LE(32, 6);                        // bpp
    e.writeUInt32LE(p.buf.length, 8);              // 该尺寸数据长度
    e.writeUInt32LE(offset, 12);                   // 数据偏移
    offset += p.buf.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...pngs.map(p => p.buf)]);
}

/** 任意图片 → 多尺寸 PNG 列表。非正方形按中心裁切，避免图标被拉变形。 */
export async function rasterize(input) {
  const out = [];
  for (const size of ICON_SIZES) {
    const buf = await sharp(input)
      .resize(size, size, { fit: 'cover', position: 'centre' })
      .png()
      .toBuffer();
    out.push({ size, buf });
  }
  return out;
}

/** 任意图片 → ICO buffer */
export async function makeIco(input) {
  return buildIco(await rasterize(input));
}

/** 取一张最大的 PNG（用于网页 favicon / 预览） */
export async function makePreviewPng(input, size = 256) {
  return sharp(input).resize(size, size, { fit: 'cover', position: 'centre' }).png().toBuffer();
}