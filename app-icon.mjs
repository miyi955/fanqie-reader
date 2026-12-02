/**
 * 图标生成 · 单一来源
 *
 * 两处用到：
 *   1. make-icon.mjs  首次安装时，用内置的番茄红 SVG 生成 icon.ico
 *   2. 用户自己换图标时，把上传的图片转成多尺寸 ICO
 *
 * ── 为什么要混合两种帧格式 ──
 * ICO 容器允许在帧里塞 PNG，但 Windows 只对 **256×256** 这一档认 PNG。
 * 128 及以下（16/24/32/48/64/128）必须是未压缩的 32 位 DIB(BMP) 帧，
 * 否则资源管理器在某些视图模式下会直接拒绝整个图标、退回默认图标。
 *
 * 这一条踩过：v2.1.7 全部尺寸都用 PNG，结果换完图标桌面上显示的是
 * 蓝底白圆的默认图标。内置 icon.ico 同问题，只是碰巧在部分场景能显示。
 */
import sharp from 'sharp';

export const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256];

/** 允许用 PNG 压缩的最大尺寸。Windows 只认这一档。 */
const PNG_MAX = 256;

/**
 * RGBA 原始像素 → 32 位 DIB（ICO 内嵌的 BMP 变体）。
 *
 * 与普通 BMP 的区别：
 *   - 没有 14 字节文件头（BITMAPFILEHEADER），直接从 BITMAPINFOHEADER 开头
 *   - biHeight 是实际高度的 2 倍（XOR 图 + AND 掩码叠在一起）
 *   - 像素自下而上、BGRA 顺序
 *   - 后面必须跟 1bpp 的 AND 掩码（32bpp 可全 0，靠 alpha 透明）
 */
export function rgbaToDib(rgba, size) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);            // biSize
  header.writeInt32LE(size, 4);           // biWidth
  header.writeInt32LE(size * 2, 8);       // biHeight = 高度 ×2
  header.writeUInt16LE(1, 12);            // biPlanes
  header.writeUInt16LE(32, 14);           // biBitCount
  header.writeUInt32LE(0, 16);            // biCompression = BI_RGB
  header.writeUInt32LE(size * size * 4, 20); // biSizeImage

  // 像素：sharp 给的是自上而下 RGBA，BMP 要自下而上 BGRA
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    const srcRow = y * size * 4;
    const dstRow = (size - 1 - y) * size * 4;
    for (let x = 0; x < size; x++) {
      const s = srcRow + x * 4;
      const d = dstRow + x * 4;
      pixels[d] = rgba[s + 2];     // B
      pixels[d + 1] = rgba[s + 1]; // G
      pixels[d + 2] = rgba[s];     // R
      pixels[d + 3] = rgba[s + 3]; // A
    }
  }

  // AND 掩码：每行 ceil(size/8) 字节，补齐到 4 字节边界
  const maskRow = Math.ceil(size / 8 / 4) * 4;
  const mask = Buffer.alloc(maskRow * size, 0);

  return Buffer.concat([header, pixels, mask]);
}

/**
 * 把若干帧打包成 ICO。
 * @param {{size:number, buf:Buffer}[]} frames 按尺寸升序，buf 为该尺寸的 DIB 或 PNG
 */
export function buildIco(frames) {
  const count = frames.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);      // reserved
  header.writeUInt16LE(1, 2);      // type = icon
  header.writeUInt16LE(count, 4);  // count

  const entries = [];
  let offset = 6 + count * 16;
  for (const f of frames) {
    const e = Buffer.alloc(16);
    e.writeUInt8(f.size >= 256 ? 0 : f.size, 0);   // width（0 表示 256）
    e.writeUInt8(f.size >= 256 ? 0 : f.size, 1);   // height
    e.writeUInt8(0, 2);                            // 调色板数
    e.writeUInt8(0, 3);                            // reserved
    e.writeUInt16LE(1, 4);                         // color planes
    e.writeUInt16LE(32, 6);                        // bpp
    e.writeUInt32LE(f.buf.length, 8);              // 该尺寸数据长度
    e.writeUInt32LE(offset, 12);                   // 数据偏移
    offset += f.buf.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...frames.map(f => f.buf)]);
}

/**
 * 任意图片 → 多尺寸帧列表。
 * 非正方形按中心裁切，避免图标被拉变形。
 * 256 用 PNG（省体积），其余用 DIB（Windows 只认这个）。
 */
export async function rasterize(input) {
  const out = [];
  for (const size of ICON_SIZES) {
    const base = sharp(input).resize(size, size, { fit: 'cover', position: 'centre' });
    if (size >= PNG_MAX) {
      out.push({ size, buf: await base.png().toBuffer() });
    } else {
      const rgba = await base.raw().ensureAlpha().toBuffer();
      out.push({ size, buf: rgbaToDib(rgba, size) });
    }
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