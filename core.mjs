/**
 * 番茄小说 · 核心逻辑
 * CLI（fanqie.mjs）与桌面 App（server.mjs）共用这一份实现。
 *
 * 内容来源：番茄 App 客户端接口（非官方开放平台），仅供个人阅读学习使用。
 */
import { FanqieClient } from 'openfanqie';
import { readFile, writeFile, mkdir, rename, unlink, readdir } from 'node:fs/promises';
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { dirname, join, basename, extname, isAbsolute, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { themesCss, themeMeta } from './theme.mjs';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const CACHE = join(HERE, '.cache');
export const BOOKS = join(HERE, 'books');
export const COVERS = join(HERE, 'covers');
export const POOL_DIR = join(CACHE, 'devices');
export const POOL_STATE = join(CACHE, 'pool.json');

const req = createRequire(import.meta.url);

/* ================= 小工具 ================= */
export const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * 环境变量里的路径：相对路径按项目根解析，绝对路径原样用。
 * 直接 join(CACHE, '.cache/x.json') 会变成 .cache/.cache/x.json —— 这个坑踩过一次。
 */
export function envPath(name, fallback) {
  const v = process.env[name];
  if (!v) return fallback;
  return isAbsolute(v) ? v : join(HERE, v);
}

export function safeName(s) {
  return String(s).replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'untitled';
}

export function fromInput(s) {
  if (!s) return '';
  const str = String(s).trim();
  // 支持：纯 id、page/xxx、reader/xxx、books/xxx、带 ?bookId= 的链接
  const m = /(?:page|reader|books|book)\/(\d{10,})/.exec(str)
    || /[?&](?:book_?id|bookId)=(\d{10,})/i.exec(str)
    || /^(\d{10,})$/.exec(str);
  return m ? m[1] : str;
}

export function fmtWords(w) {
  if (!w) return '';
  return w >= 10000 ? (w / 10000).toFixed(1) + '万字' : w + '字';
}

/* ================= 设备池 =================
 * 番茄对单个匿名设备号有累计配额，用尽后返回 HTTP 200 + 空 body。
 * 策略：每台用满 limit 次主动换新；遇到空响应立即退役并重试。
 */
export class DevicePool {
  #state = { devices: [] };
  #creating = null;
  #seq = 0;
  limit = 70;

  constructor(limit = 70) { this.limit = limit; }

  async init() {
    await mkdir(POOL_DIR, { recursive: true });
    try {
      this.#state = JSON.parse(readFileSync(POOL_STATE, 'utf8'));
      if (!Array.isArray(this.#state.devices)) this.#state.devices = [];
    } catch { this.#state.devices = []; }
    this.#seq = this.#state.devices.length;
  }

  #save() {
    try {
      writeFileSync(POOL_STATE, JSON.stringify({
        devices: this.#state.devices.map(d => ({ file: d.file, used: d.used, dead: d.dead })),
      }));
    } catch {}
  }

  /**
   * 取一台可用设备。
   *
   * 选「用得最少」的那台，而不是第一台可用的 —— 原来用 find 取首台，
   * 3 个 worker 会全挤在同一台上，那台一撞配额，整批章节一起失败。
   * 分散开后，单台报废只影响它自己那一路。
   */
  async acquire() {
    let ok = null;
    for (const d of this.#state.devices) {
      if (d.dead || d.used >= this.limit) continue;
      if (!ok || d.used < ok.used) ok = d;
    }
    if (ok) { ok.client ||= this.#makeClient(ok.file); return { slot: ok }; }
    if (!this.#creating) {
      this.#creating = (async () => {
        const file = `dev-${Date.now().toString(36)}-${(++this.#seq).toString(36)}.json`;
        const client = this.#makeClient(file);
        await client.ensureGuest();
        const slot = { file, used: 0, dead: false, client };
        this.#state.devices.push(slot);
        this.#save();
        return { slot };
      })().finally(() => { this.#creating = null; });
    }
    return this.#creating;
  }

  #makeClient(file) {
    return new FanqieClient({ profilePath: join(POOL_DIR, file) });
  }

  hit(slot) { slot.used++; if (slot.used >= this.limit) slot.dead = true; this.#save(); }
  retire(slot) { slot.dead = true; this.#save(); }
  get total() { return this.#state.devices.length; }
  get alive() { return this.#state.devices.filter(d => !d.dead).length; }
}

export async function createPool(limit = 70) {
  const p = new DevicePool(limit);
  await p.init();
  return p;
}

/**
 * 单设备配额耗尽的特征。服务端是「静默拒绝」，不会给 4xx，只给 200 + 业务错误码。
 *
 * 实测到的两种形态：
 *  - code=-1 且 body 为空          （早期观测到的形态）
 *  - code=110 且 data 为空对象      （2026-12 起大量出现，正是漏判这个导致追更全废）
 *
 * 判据放宽到「HTTP 200 但拿不到任何有用数据」，而不是死盯某一个码——
 * 服务端换个错误码就让整池设备退役不掉，这个代价太大。
 * 注意：目录接口在配额耗尽时仍正常返回，所以这里只看单章正文类的空响应。
 */
export function isDeviceBlocked(e) {
  if (!e) return false;
  if (e.status !== 200) return false;

  const body = e.body == null ? '' : String(e.body);
  if (e.code === -1 && body.length === 0) return true;
  if (e.code === 110) return true;

  // 兜底：200 + body 里 data 为空
  if (body) {
    try {
      const j = JSON.parse(body);
      if (j && j.code && j.code !== 0) {
        const d = j.data;
        const empty = d == null || (typeof d === 'object' && Object.keys(d).length === 0);
        if (empty) return true;
      }
    } catch { /* 非 JSON，不算配额问题 */ }
  }
  return false;
}

/** 带设备轮换的目录请求 */
export async function fetchCatalog(pool, bookId) {
  for (let a = 0; a < 8; a++) {
    const { slot } = await pool.acquire();
    try {
      const cat = await slot.client.catalog(bookId);
      pool.hit(slot);
      return cat;
    } catch (e) {
      if (isDeviceBlocked(e)) { pool.retire(slot); continue; }
      throw e;
    }
  }
  return null;
}

/** 带设备轮换的搜索（第一版漏了轮换，单次撞配额就失败） */
export async function searchBooks(pool, kw, { count = 15 } = {}) {
  for (let a = 0; a < 8; a++) {
    const { slot } = await pool.acquire();
    try {
      const res = await slot.client.search(kw, { tab: 'book', count });
      pool.hit(slot);
      return res;
    } catch (e) {
      if (isDeviceBlocked(e)) { pool.retire(slot); continue; }
      throw e;
    }
  }
  return null;
}

/* ================= 封面 =================
 * 番茄封面固定 HEIC + 签名 URL（只能原样 GET，改扩展名 403）。
 * 用 libheif-js(WASM) 解码 → sharp 等比缩放为 JPEG。
 */
let _heif = null, _sharp = null;

async function heicToJpeg(buf, w, h) {
  if (!_heif) _heif = req('libheif-js/wasm-bundle');
  if (!_sharp) _sharp = req('sharp');

  const decoder = new _heif.HeifDecoder();
  const images = decoder.decode(buf);
  if (!images.length) throw new Error('封面解码为空');

  const img = images[0];
  const iw = img.get_width(), ih = img.get_height();
  const out = new Uint8ClampedArray(iw * ih * 4);
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('封面解码超时')), 10000);
    try {
      img.display({ data: out, width: iw, height: ih }, () => { clearTimeout(t); resolve(); });
    } catch (e) { clearTimeout(t); reject(e); }
  });

  return _sharp(Buffer.from(out.buffer), { raw: { width: iw, height: ih, channels: 4 } })
    .resize(w, h, { fit: 'inside', withoutEnlargement: true })   // 等比缩放，绝不裁切
    .jpeg({ quality: 86, progressive: true })
    .toBuffer();
}

export async function ensureCover(bookId, book, { force = false, debug = false } = {}) {
  const dest = join(COVERS, bookId + '.jpg');
  if (!force && existsSync(dest)) return true;
  const url = book.coverUrlHd || book.coverUrl;
  if (!url) return false;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    const jpg = await heicToJpeg(buf, 360, 510);
    await mkdir(COVERS, { recursive: true });
    await writeFile(dest, jpg);
    return true;
  } catch (e) {
    if (debug) console.error('  封面失败: ' + e.message);
    return false;
  }
}

/* ================= 缓存读写 ================= */
export const bookCachePath = id => join(CACHE, id + '.json');
export const readerPath = id => join(BOOKS, id + '.html');

/* ---------- 全局偏好 ----------
 * 字号 / 字体 / 行距 / 主题，书架和阅读器共用一份。
 * 以前存在浏览器 localStorage 里，按书各存一份、且随端口变化而丢，
 * 现在落到磁盘，换端口、清浏览器数据都不影响。
 */
// 自检时用环境变量改到别处，避免把假设置/假进度写进用户真实数据
export const PREFS_PATH = envPath('FANQIE_PREFS', join(CACHE, 'prefs.json'));

const DEFAULT_PREFS = {
  theme: 'light',
  fontSize: 19,        // px
  lineHeight: 1.95,
  fontFamily: 'serif', // serif | sans
  sidebar: true,       // 阅读器目录栏
  order: 'asc',        // 目录顺序
};

export function loadPrefs() {
  try {
    const raw = JSON.parse(readFileSync(PREFS_PATH, 'utf8'));
    return { ...DEFAULT_PREFS, ...sanitizePrefs(raw) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

/** 只接受合法范围内的值，防止手改坏文件后整个界面错乱 */
function sanitizePrefs(p = {}) {
  const out = {};
  if (typeof p.theme === 'string' && /^[a-z]{3,12}$/.test(p.theme)) out.theme = p.theme;
  if (Number.isFinite(p.fontSize)) out.fontSize = Math.min(34, Math.max(13, Math.round(p.fontSize)));
  if (Number.isFinite(p.lineHeight)) out.lineHeight = Math.min(3, Math.max(1.2, Number(p.lineHeight)));
  if (p.fontFamily === 'serif' || p.fontFamily === 'sans') out.fontFamily = p.fontFamily;
  if (typeof p.sidebar === 'boolean') out.sidebar = p.sidebar;
  if (p.order === 'asc' || p.order === 'desc') out.order = p.order;
  return out;
}

let prefsChain = Promise.resolve();

/** 合并式写入。连续点击（连按放大字号）不会互相覆盖。 */
export function savePrefs(patch = {}) {
  const clean = sanitizePrefs(patch);
  prefsChain = prefsChain.then(async () => {
    const cur = loadPrefs();
    const next = { ...cur, ...clean };
    try {
      await mkdir(CACHE, { recursive: true });
      // 先写临时文件再改名：写到一半断电不会留下半截 JSON
      const tmp = PREFS_PATH + '.tmp';
      await writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
      await rename(tmp, PREFS_PATH);
    } catch {}
    return next;
  }).catch(() => loadPrefs());
  return prefsChain;
}

/* ---------- 应用身份（名字 / 图标） ----------
 * 以前名字和图标写死在 make-shortcut.ps1 里，用户在「属性」里改完，
 * 重跑安装脚本又被覆盖回去，看起来就像「改了没生效」。
 * 现在落盘到 .cache/identity.json，快捷方式脚本读它，改一次就一直生效。
 */
export const IDENTITY_PATH = envPath('FANQIE_IDENTITY', join(CACHE, 'identity.json'));

/** 内置图标（仓库自带）。用户换过图标后改用 app-<hash>.ico（可被环境变量改到别处，供自检隔离）。 */
export const DEFAULT_ICON = join(HERE, 'icon.ico');
export const CUSTOM_ICON = envPath('FANQIE_ICON', join(CACHE, 'app.ico'));
export const CUSTOM_ICON_PNG = envPath('FANQIE_ICON_PNG', join(CACHE, 'app.png'));

/**
 * 换图标必须换文件名，不能老是覆盖 app.ico。
 *
 * Windows 的图标缓存是**按路径**记的：路径不变就不会重新解码，哪怕文件内容已经换了。
 * 真实踩过：改了图标，桌面还是那个蓝底白圆的通用回退图标——因为 explorer 缓存的
 * 是"这个路径加载失败"这个结论，而路径始终是 .cache/app.ico。
 * 换成 app-<内容hash>.ico 之后，路径必然变，缓存必然 miss，图标就跟着变了。
 * 用内容 hash 而不是时间戳：同一张图重复选不会堆一堆文件。
 */
function versionedPath(base, hash) {
  const dir = dirname(base);
  const ext = extname(base);
  const stem = basename(base, ext);
  return join(dir, `${stem}-${hash}${ext}`);
}

/**
 * 清掉不用的图标文件：带 hash 的旧版本，以及 v2.1.7 之前那个固定的
 * app.ico/app.png（全 PNG 帧，本来就被资源管理器拒掉，留着只会占地方）。
 */
async function pruneIcons(keep) {
  const dir = dirname(CUSTOM_ICON);
  const stem = basename(CUSTOM_ICON, extname(CUSTOM_ICON));
  const legacy = [CUSTOM_ICON, CUSTOM_ICON_PNG];
  let files = [];
  try { files = await readdir(dir); } catch { return; }
  for (const f of files) {
    const full = join(dir, f);
    const isVersioned = f.startsWith(stem + '-') && /\.(ico|png)$/i.test(f);
    const isLegacy = legacy.includes(full);
    if (!isVersioned && !isLegacy) continue;
    if (keep.includes(full)) continue;
    try { await unlink(full); } catch {}
  }
}

/** 存进 identity.json 的路径尽量写成相对项目根，整目录拷走也不断链。 */
function storedPath(abs) {
  const rel = relative(HERE, abs);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : abs;
}

const DEFAULT_IDENTITY = { name: '番茄小说', icon: '' };

/** 名称做基本清洗：去掉路径分隔符和控制字符，长度上限 40 */
export function sanitizeName(s) {
  return String(s || '')
    .replace(/[\\/:*?"<>|\r\n\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

export function loadIdentity() {
  let raw = {};
  try { raw = JSON.parse(readFileSync(IDENTITY_PATH, 'utf8')) || {}; } catch {}
  const name = sanitizeName(raw.name) || DEFAULT_IDENTITY.name;
  const icon = typeof raw.icon === 'string' ? raw.icon : '';
  return { name, icon };
}

/** 当前生效的图标文件。用户换过且文件还在，就用自定义的。 */
export function iconPath(id = loadIdentity()) {
  if (id.icon) {
    const p = isAbsolute(id.icon) ? id.icon : join(HERE, id.icon);
    if (existsSync(p)) return p;
  }
  return DEFAULT_ICON;
}

/**
 * 自定义图标的 PNG 预览（界面上那个小图）。
 * 换图标后的 ICO 文件名带 hash，所以预览图也跟着带 hash，不能再去读固定的 app.png。
 */
export function iconPreviewPath(id = loadIdentity()) {
  if (id.icon) {
    const icoAbs = isAbsolute(id.icon) ? id.icon : join(HERE, id.icon);
    if (existsSync(icoAbs)) {
      const png = icoAbs.replace(/\.ico$/i, '.png');
      if (existsSync(png)) return png;
    }
  }
  return join(HERE, 'icon.png');
}

let identityChain = Promise.resolve();

export function saveIdentity(patch = {}) {
  identityChain = identityChain
    // 上一次失败不能把后面的写全废掉：链条必须自己恢复。
    // （这个坑真实踩过：一次空名字抛错后，所有后续保存都跟着失败。）
    .catch(() => {})
    .then(async () => {
      const cur = loadIdentity();
      const next = { ...cur };
      if (patch.name !== undefined) {
        const n = sanitizeName(patch.name);
        if (!n) throw new Error('名称不能为空');
        next.name = n;
      }
      if (patch.icon !== undefined) next.icon = String(patch.icon || '');
      await mkdir(CACHE, { recursive: true });
      const tmp = IDENTITY_PATH + '.tmp';
      await writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
      await rename(tmp, IDENTITY_PATH);
      return next;
    });
  return identityChain;
}

/** 还原成内置图标：删掉所有自定义图标，快捷方式回到 icon.ico */
export async function resetIcon() {
  await saveIdentity({ icon: '' });
  for (const f of [CUSTOM_ICON, CUSTOM_ICON_PNG]) {
    try { await unlink(f); } catch {}
  }
  await pruneIcons([]);
  return loadIdentity();
}

/** 换图标：把任意图片转成多尺寸 ICO + 一张 PNG 预览 */
export async function setIcon(input) {
  const { makeIco, makePreviewPng } = await import('./app-icon.mjs');
  await mkdir(dirname(CUSTOM_ICON), { recursive: true });
  const ico = await makeIco(input);

  // 文件名带上内容的 hash，保证每次换图标路径都不一样 —— 否则 Windows
  // 图标缓存按路径记，覆盖同名文件后桌面还是旧图（甚至还是加载失败的灰图标）。
  const hash = createHash('sha1').update(ico).digest('hex').slice(0, 10);
  const icoPath = versionedPath(CUSTOM_ICON, hash);
  const pngPath = versionedPath(CUSTOM_ICON_PNG, hash);

  await writeFile(icoPath, ico);
  await writeFile(pngPath, await makePreviewPng(input));

  // 上一版的文件留着没用，顺手清掉，别让 .cache 越攒越多
  await pruneIcons([icoPath, pngPath]);

  return saveIdentity({ icon: storedPath(icoPath) });
}

/* ---------- 阅读进度 ----------
 * 每本书记：读到第几章（下标）、章内滚动位置。
 * 追更只会在尾部追加章节，前面的下标不会变，所以进度天然有效。
 * 单独存一个文件，不塞进书籍缓存 —— 缓存被重建时进度不该跟着丢。
 */
export const PROGRESS_PATH = envPath('FANQIE_PROGRESS', join(CACHE, 'progress.json'));

export function loadProgress(bookId = null) {
  let all = {};
  try { all = JSON.parse(readFileSync(PROGRESS_PATH, 'utf8')) || {}; } catch { all = {}; }
  if (bookId) {
    const p = all[bookId];
    return p && Number.isFinite(p.i) ? p : null;
  }
  return all;
}

let progChain = Promise.resolve();

export function saveProgress(bookId, { i, scroll }) {
  if (!/^\d{10,}$/.test(String(bookId))) return progChain;
  const idx = Number(i);
  if (!Number.isFinite(idx) || idx < 0) return progChain;

  progChain = progChain.then(async () => {
    const all = loadProgress();
    all[bookId] = {
      i: Math.round(idx),
      scroll: Math.max(0, Number(scroll) || 0),
      updatedAt: Date.now(),
    };
    try {
      await mkdir(CACHE, { recursive: true });
      const tmp = PROGRESS_PATH + '.tmp';
      await writeFile(tmp, JSON.stringify(all), 'utf8');
      await rename(tmp, PROGRESS_PATH);
    } catch {}
  }).catch(() => {});
  return progChain;
}

export async function clearProgress(bookId) {
  const all = loadProgress();
  if (!all[bookId]) return;
  delete all[bookId];
  try {
    const tmp = PROGRESS_PATH + '.tmp';
    await writeFile(tmp, JSON.stringify(all), 'utf8');
    await rename(tmp, PROGRESS_PATH);
  } catch {}
}

export function loadStore(id) {
  try { return JSON.parse(readFileSync(bookCachePath(id), 'utf8')); } catch { return null; }
}

export async function saveStore(store) {
  await mkdir(CACHE, { recursive: true });
  await writeFile(bookCachePath(store.bookId), JSON.stringify(store));
}

/* ================= 书架扫描 =================
 * 直接扫 .cache 下的书，不依赖额外的索引文件，删缓存即从书架消失。
 */
export function scanBooks() {
  if (!existsSync(CACHE)) return [];
  const out = [];
  for (const f of readdirSync(CACHE)) {
    const m = /^(\d{10,})\.json$/.exec(f);
    if (!m) continue;
    try {
      const s = JSON.parse(readFileSync(join(CACHE, f), 'utf8'));
      const done = s.chapters.filter(c => Array.isArray(c.c) && c.c.length).length;
      out.push({
        bookId: m[1],
        title: s.title || '(未命名)',
        author: s.author || '',
        words: s.words || 0,
        chapters: s.chapters.length,
        downloaded: done,
        finished: !!s.finished,
        category: s.category || '',
        cover: s.cover || '',
        addedAt: s.addedAt || 0,
        updatedAt: s.updatedAt || 0,
        lastCheckedAt: s.lastCheckedAt || 0,
        autoUpdate: s.autoUpdate !== false,        // 老缓存没有该字段 → 默认开
        lastTitle: s.chapters.length ? s.chapters[s.chapters.length - 1].t : '',
        hasReader: existsSync(readerPath(m[1])),
      });
    } catch {}
  }
  return out;
}

/** 书架是否需要自动追更
 *  - 已完结且已下完 → 跳过（这是「完结后不再抓取」的准确定义）
 *  - 已完结但缺章   → 仍要补齐（否则缺口永远补不上）
 *  - 用户手动关了开关 → 尊重用户
 */
export const needsUpdate = b =>
  b.autoUpdate !== false && (b.downloaded < b.chapters || !b.finished);

export function setAutoUpdate(bookId, on) {
  const s = loadStore(bookId);
  if (!s) return false;
  s.autoUpdate = !!on;
  writeFileSync(bookCachePath(bookId), JSON.stringify(s));
  return true;
}

/**
 * 从书架移除。
 * 不直接删：先移到 .trash/<时间戳>/，误删可手动找回。
 * 缓存 5–12MB 一本，留着比丢了好。
 */
export async function removeBook(bookId) {
  if (!/^\d{10,}$/.test(bookId)) throw new Error('书籍 id 无效');

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const bin = join(CACHE, '.trash', stamp);
  await mkdir(bin, { recursive: true });

  const files = [
    bookCachePath(bookId),
    readerPath(bookId),
    join(COVERS, bookId + '.jpg'),
  ];
  let moved = 0;
  for (const f of files) {
    if (!existsSync(f)) continue;
    try {
      await rename(f, join(bin, basename(f)));
      moved++;
    } catch {}
  }
  return { moved, bin: moved ? bin : null };
}

/* ================= 下载 ================= */
/**
 * 下载/补齐一本书。
 * 已有缓存时按 itemId 逐章合并，只下缺的（断点续传 / 增量追更）。
 */
export async function downloadBook(bookId, opts = {}) {
  const {
    from = 1, to = null, workers = 3, fresh = false, debug = false,
    onProgress = () => {}, signal = null, deviceLimit = 70,
  } = opts;

  if (!bookId || !/^\d{10,}$/.test(bookId)) throw new Error('书籍 id 无效');

  const pool = await createPool(deviceLimit);
  onProgress({ phase: 'catalog' });

  const cat = await fetchCatalog(pool, bookId);
  if (!cat) throw new Error('取不到目录（id 是否正确 / 网络是否正常）');

  const chapters = cat.chapters;
  const book = cat.book || {};
  if (!chapters.length) throw new Error('这本没有章节数据');

  const lo = Math.max(1, Number(from) || 1);
  const hi = Math.min(chapters.length, Number(to) || chapters.length);
  const title = book.title || 'book_' + bookId;

  const prev = (!fresh && existsSync(bookCachePath(bookId))) ? loadStore(bookId) : null;

  const store = {
    bookId, title,
    author: book.author || (prev?.author ?? ''),
    words: book.wordCount || prev?.words || 0,
    finished: !!book.isFinished,
    category: book.category || prev?.category || '',
    addedAt: prev?.addedAt || Date.now(),
    updatedAt: Date.now(),
    autoUpdate: prev?.autoUpdate !== false,
    lastCheckedAt: Date.now(),
    chapters: chapters.map(c => ({ itemId: c.itemId, t: c.title, n: c.wordNumber || 0 })),
  };
  const byId = new Map(store.chapters.map(c => [c.itemId, c]));

  let had = 0;
  if (prev) {
    for (const o of prev.chapters || []) {
      const target = byId.get(o.itemId);
      if (!target) continue;
      if (Array.isArray(o.c) && o.c.length) {
        target.c = o.c;
        target.t = o.t || target.t;
        target.n = o.n || target.n;
      }
    }
    had = store.chapters.filter(c => Array.isArray(c.c) && c.c.length).length;
  }

  const list = store.chapters.slice(lo - 1, hi);
  const todo = list.filter(ch => !Array.isArray(ch.c) || !ch.c.length);
  const total = todo.length;

  onProgress({
    phase: 'begin', bookId, title, total,
    cached: had, chapters: chapters.length,
  });

  let cursor = 0, doneN = 0;
  const failed = [];
  const t0 = Date.now();
  let lastEmit = 0;

  const emit = (force = false) => {
    const now = Date.now();
    if (!force && now - lastEmit < 220) return;
    lastEmit = now;
    const sp = (now - t0) / 1000;
    const rate = sp > 0 ? doneN / sp : 0;
    onProgress({
      phase: 'download', bookId, title, done: doneN, total,
      rate: Number(rate.toFixed(1)),
      eta: rate > 0 ? Math.round((total - doneN) / rate) : 0,
      devices: pool.total,
      failed: failed.length,
    });
  };

  const aborted = () => signal?.aborted === true;

  async function worker() {
    while (cursor < total) {
      if (aborted()) break;
      const ch = todo[cursor++];
      const target = byId.get(ch.itemId);
      let tries = 0;
      let quotaTries = 0;
      while (true) {
        if (aborted()) return;
        const { slot } = await pool.acquire();
        try {
          const r = await slot.client.chapter(bookId, ch.itemId);
          pool.hit(slot);
          target.c = r.paragraphs.filter(s => s && s.trim());
          target.t = r.title || target.t;
          target.n = r.text.length;
          break;
        } catch (e) {
          if (isDeviceBlocked(e)) {
            // 配额耗尽：这台设备退役，换下一台重试。
            // 单独计数，别和普通网络错误共用 tries —— 原来共用，
            // 一台坏设备试 3 次就把章节判成失败，后面的章节全部陪葬。
            pool.retire(slot);
            if (++quotaTries > 12) { failed.push({ t: ch.t, m: '连续换设备仍被拒' }); break; }
            continue;
          }
          if (++tries > 3) { failed.push({ t: ch.t, m: String(e.message).slice(0, 70) }); break; }
          await sleep(400 * tries);
        }
      }
      doneN++;
      emit();
      if (doneN % 20 === 0) await saveStore(store);
    }
  }

  await Promise.all(Array.from({ length: Math.min(workers, Math.max(1, total)) }, worker));
  if (total) emit(true);

  // 封面（已有则跳过）
  onProgress({ phase: 'cover' });
  const gotCover = await ensureCover(bookId, book, { debug });
  store.cover = gotCover ? bookId + '.jpg' : (prev?.cover || '');
  await saveStore(store);

  const full = store.chapters.filter(c => Array.isArray(c.c) && c.c.length).length;

  onProgress({ phase: 'reader' });
  const file = await buildReaderFile(store);

  const result = {
    bookId, title, file,
    full, chapters: chapters.length, failed: failed.slice(0, 20),
    aborted: aborted(), devices: pool.total,
  };
  onProgress({ phase: 'done', ...result });
  return result;
}

/* ================= 追更 ================= */
/** 检查单本并下载新增章节。返回 { changed, added, missing } */
export async function updateOne(bookId, opts = {}) {
  const old = loadStore(bookId);
  if (!old) throw new Error('还没下载过这本书');

  const pool = await createPool(opts.deviceLimit || 70);
  const cat = await fetchCatalog(pool, bookId);
  if (!cat) throw new Error('取不到目录');

  const latest = cat.chapters;
  const oldIds = new Set(old.chapters.map(c => c.itemId));
  const added = latest.filter(c => !oldIds.has(c.itemId)).length;
  const missing = old.chapters.filter(c => !Array.isArray(c.c) || !c.c.length).length;
  const finishedNow = !!cat.book?.isFinished;

  if (!added && !missing) {
    old.lastCheckedAt = Date.now();
    old.finished = finishedNow;
    await saveStore(old);
    return { changed: false, added: 0, missing: 0, finished: finishedNow };
  }

  // 复用 downloadBook：它会按 itemId 合并，只下缺的章节
  await downloadBook(bookId, { ...opts, fresh: false });
  const now = loadStore(bookId);
  if (now) { now.lastCheckedAt = Date.now(); await saveStore(now); }
  return { changed: true, added, missing, finished: finishedNow };
}

/**
 * 批量追更。
 * 规则：
 *  - 用户关掉「自动追更」的不抓
 *  - 已完结且已下完的不抓（完结后不再抓取）
 *  - 已完结但仍缺章的要补齐，否则缺口永远补不上
 */
export async function updateAll(opts = {}) {
  const { onProgress = () => {}, signal = null, only = null } = opts;
  let books = scanBooks();
  if (only) books = books.filter(b => only.includes(b.bookId));

  const report = { checked: 0, skippedFinished: 0, skippedOff: 0, changed: 0, failed: [], books: [] };

  for (const b of books) {
    if (signal?.aborted) break;

    if (b.autoUpdate === false) {
      report.skippedOff++;
      onProgress({ phase: 'skip', bookId: b.bookId, title: b.title, reason: '已关闭自动追更' });
      continue;
    }
    if (b.finished && b.downloaded >= b.chapters) {
      report.skippedFinished++;
      onProgress({ phase: 'skip', bookId: b.bookId, title: b.title, reason: '已完结' });
      continue;
    }

    report.checked++;
    onProgress({ phase: 'check', bookId: b.bookId, title: b.title, index: report.checked, count: books.length });
    try {
      const r = await updateOne(b.bookId, opts);
      report.books.push({ bookId: b.bookId, title: b.title, ...r });
      if (r.changed) report.changed++;
    } catch (e) {
      report.failed.push({ bookId: b.bookId, title: b.title, message: String(e.message) });
      onProgress({ phase: 'error', bookId: b.bookId, title: b.title, message: String(e.message) });
    }
  }

  onProgress({ phase: 'all-done', ...report });
  return report;
}

/* ================= 生成阅读器 ================= */
function jstr(s) {
  return JSON.stringify(String(s)).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export async function buildReaderFile(store) {
  let html = await readFile(join(HERE, 'template', 'reader.html'), 'utf8');
  const data = store.chapters.filter(c => Array.isArray(c.c) && c.c.length);

  const payload =
    '{id:' + jstr(store.bookId) + ',title:' + jstr(store.title) + ',author:' + jstr(store.author || '') +
    ',words:' + (store.words || 0) + ',chapters:[' +
    data.map(c => '{t:' + jstr(c.t) + ',n:' + (c.n || 0) + ',c:[' + c.c.map(jstr).join(',') + ']}').join(',') +
    ']}';

  html = html.replace('/*__BOOK_DATA__*/null', payload);
  html = html.replace(/__TITLE__/g, esc(store.title)).replace(/__AUTHOR__/g, esc(store.author || ''));
  html = injectIdentity(html);
  html = injectTheme(html);

  await mkdir(BOOKS, { recursive: true });
  const file = readerPath(store.bookId);   // 用 bookId 命名：改名不断链，也避开非法字符
  await writeFile(file, html, 'utf8');
  return file;
}

/**
 * 把主题配色和主题清单烤进页面。
 * 书架页和阅读器共用同一份配色，避免「书架换了主题、阅读器还是白的」。
 */
export function injectTheme(html) {
  return html
    .replace('/*__THEME_CSS__*/', themesCss())
    .replace('/*__THEME_META__*/', themeMeta());
}

/**
 * 注入应用名。只用 .replace(fn) 形式，避免名字里出现 $& 之类被当成替换模式。
 * 桌面书架页每次请求都会重新注入（见 server.mjs 的 appHtmlCache）；
 * 阅读器和离线书架是构建时烤进去的，改名后要 rebuild 才会变 —— 那属于书的标题，本来就该重生成。
 */
export function injectIdentity(html, id = loadIdentity()) {
  const name = esc(id.name);
  return html
    .replace(/__APP_NAME__/g, () => name)
    .replace(/__APP_NAME_JSON__/g, () => jstr(id.name));
}

/* ================= 重建阅读器 =================
 * 阅读器是"模板 + 数据"一次性烤进单文件 HTML 的，改了 template/reader.html 之后
 * 已有的 books/*.html 不会自动跟着变。这个函数按当前模板重新生成，不动章节缓存。
 */
export async function rebuildReaders({ only = null } = {}) {
  const books = scanBooks().filter(b => b.downloaded > 0);
  const out = [];
  for (const b of books) {
    if (only && b.bookId !== only) continue;
    const store = loadStore(b.bookId);
    if (!store) continue;
    try {
      const file = await buildReaderFile(store);
      out.push({ bookId: b.bookId, title: b.title, file });
    } catch (e) {
      out.push({ bookId: b.bookId, title: b.title, error: e.message });
    }
  }
  return out;
}

/* ================= TXT ================= */
export async function exportTxt(bookId) {
  const store = loadStore(bookId);
  if (!store) throw new Error('还没下载过这本书');
  const out = [`${store.title}\n${store.author || ''}\n`];
  let n = 0;
  for (const ch of store.chapters) {
    out.push('\n\n' + ch.t + '\n\n');
    if (Array.isArray(ch.c)) { out.push(ch.c.join('\n')); n++; }
  }
  await mkdir(BOOKS, { recursive: true });
  const file = join(BOOKS, safeName(store.title) + '.txt');
  await writeFile(file, out.join(''), 'utf8');
  return { file, chapters: n };
}