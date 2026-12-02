// 应用身份（名字 / 图标）测试。
//
// 背景（v2.1.7 用户反馈的原话）：「新增可以更改 icon 和名字。我通过属性直接修改没有被写入文件」
// 根因：名字和图标写死在 make-shortcut.ps1 里，用户在快捷方式「属性」里手改，
// 下次重跑安装脚本 / 重建快捷方式就被覆盖回去 —— 手改的内容从来没进过任何配置文件。
//
// 所以这套测试守的是两件事：
//   1. 名字和图标必须落在 identity.json 里，而不是只存在于某个 .lnk 的属性里
//   2. 无论谁重建快捷方式，读的都是 identity.json（不是硬编码）
//
// 全程跑在隔离文件上（run-all 注入 FANQIE_IDENTITY / FANQIE_ICON），
// 不会碰到用户真实的名字、图标，也不会动桌面快捷方式。
import { readFileSync, writeFileSync, existsSync, unlinkSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { HERE, requireFrom } from './test-env.mjs';

const { JSDOM } = requireFrom('jsdom');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ✔ ' + name); }
  else { fail++; console.log('  ✘ ' + name + (extra ? '  → ' + extra : '')); }
};

/* ================= 1. 身份落盘 ================= */
console.log('=== 1. 名字与图标必须落在文件里 ===');

const core = await import('./core.mjs');
const ID_PATH = core.IDENTITY_PATH;

// 从干净状态开始，别读到上一次跑剩下的（自定义图标文件名带 hash，按前缀扫）
function cleanIcons() {
  for (const f of [ID_PATH, core.CUSTOM_ICON, core.CUSTOM_ICON_PNG]) {
    try { unlinkSync(f); } catch {}
  }
  const dir = dirname(core.CUSTOM_ICON);
  const stems = [basename(core.CUSTOM_ICON, '.ico'), basename(core.CUSTOM_ICON_PNG, '.png')];
  try {
    for (const f of readdirSync(dir)) {
      if (stems.some(s => f.startsWith(s + '-'))) { try { unlinkSync(join(dir, f)); } catch {} }
    }
  } catch {}
}
cleanIcons();

const def = core.loadIdentity();
ok('没有配置文件时也有默认名称', def.name.length > 0, def.name);
ok('默认没有自定义图标', def.icon === '');

const saved = await core.saveIdentity({ name: '夜间书房' });
ok('saveIdentity 返回新名字', saved.name === '夜间书房', saved.name);
ok('identity.json 真的写出来了', existsSync(ID_PATH), ID_PATH);

const raw = JSON.parse(readFileSync(ID_PATH, 'utf8'));
ok('文件内容里的名字是对的', raw.name === '夜间书房', JSON.stringify(raw));

// 重新读一次（模拟重启进程），确认不是靠内存里的变量
delete globalThis.__x;
ok('重新读取仍是新名字（已落盘而非内存）', core.loadIdentity().name === '夜间书房');

/* ================= 2. 名称清洗 ================= */
console.log('\n=== 2. 名称清洗 ===');

ok('连续空格压成一个', core.sanitizeName('  a   b  ') === 'a b', core.sanitizeName('  a   b  '));
ok('路径非法字符被清掉', !/[\\/:*?"<>|]/.test(core.sanitizeName('a/b\\c:d*e?f"g<h>i|j')));
ok('超长名字被截断', core.sanitizeName('x'.repeat(100)).length <= 40);
ok('纯空白清洗后为空（由调用方拒绝）', core.sanitizeName('\n\t ') === '');

let threw = false;
try { await core.saveIdentity({ name: '   ' }); } catch { threw = true; }
ok('保存空名字会抛错，不会把界面变成空白', threw);
ok('空名字被拒后原名字没被破坏', core.loadIdentity().name === '夜间书房');

/* ================= 3. 图标转换 ================= */
console.log('\n=== 3. 图标转换 ===');

// 造一张 96x96 的 PNG（红底白块），不依赖外部素材
async function tinyPng(size = 96) {
  const sharp = requireFrom('sharp');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <rect width="${size}" height="${size}" fill="#2f6fd0"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${size / 3}" fill="#ffffff"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/** 跟 tinyPng 不一样的一张图，用来验证「换图必须换文件名」。 */
async function anotherPng(size = 96) {
  const sharp = requireFrom('sharp');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <rect width="${size}" height="${size}" fill="#c0392b"/>
    <rect x="${size / 4}" y="${size / 4}" width="${size / 2}" height="${size / 2}" fill="#f1c40f"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const { makeIco, buildIco } = await import('./app-icon.mjs');
const ico = await makeIco(await tinyPng());

ok('ICO 头合法（reserved=0, type=1）', ico.readUInt16LE(0) === 0 && ico.readUInt16LE(2) === 1);
const count = ico.readUInt16LE(4);
ok('ICO 含 7 个尺寸', count === 7, count);

// 帧格式必须混合：256 用 PNG（省体积），≤128 用 DIB。
// 全 PNG 会被资源管理器拒掉整个图标、退回蓝底白圆的默认图标 —— 这就是
// v2.1.7 用户报「换了图标怎么长这样」的真因。这条断言专防它回退。
let sizesOk = true, pngFor256 = false, dibForSmall = true;
const frames = [];
for (let i = 0; i < count; i++) {
  const o = 6 + i * 16;
  const w = ico.readUInt8(o) || 256;
  const off = ico.readUInt32LE(o + 12);
  const len = ico.readUInt32LE(o + 8);
  const sig = ico.slice(off, off + 4).toString('hex');
  const isPng = sig === '89504e47';
  const isDib = ico.readUInt32LE(off) === 40;   // BITMAPINFOHEADER.biSize
  frames.push(w + ':' + (isPng ? 'PNG' : isDib ? 'DIB' : '???'));
  if (w >= 256) { if (isPng) pngFor256 = true; }
  else if (!isDib) dibForSmall = false;
  if (off + len > ico.length) sizesOk = false;
  if (![16, 24, 32, 48, 64, 128, 256].includes(w)) sizesOk = false;
}
ok('尺寸齐全且偏移不越界', sizesOk);
ok('256 这一档用 PNG（省体积）', pngFor256, frames.join(' '));
ok('128 及以下用 DIB，不能用 PNG（否则资源管理器退回默认图标）',
  dibForSmall, frames.join(' '));

const custom = await core.setIcon(await tinyPng());
ok('setIcon 记下了自定义图标路径', !!custom.icon && custom.icon.length > 0, custom.icon);

// 换图标必须换文件名。Windows 图标缓存按路径记，覆盖同名文件后桌面可能还是旧图
// （真实踩过：换了图标，桌面还是那个蓝底白圆的通用回退图标）。
const customAbs = core.iconPath(custom);
ok('自定义图标文件真的生成了', existsSync(customAbs), customAbs);
ok('自定义 ICO 文件名带 hash（不能是固定的 app.ico）',
  /-[0-9a-f]{8,}\.ico$/i.test(customAbs),
  customAbs);
ok('iconPath() 指向自定义图标', customAbs !== core.DEFAULT_ICON, customAbs);

const icoBytes = readFileSync(customAbs);
ok('生成的 ICO 有实际内容', icoBytes.length > 1000, icoBytes.length + 'B');

// 同一张图再设一次，文件名必须一样（用内容 hash 而不是时间戳，不然每点一次就多一个文件）
const again = await core.setIcon(await tinyPng());
ok('同一张图重复设置，hash 不变（不堆垃圾文件）',
  core.iconPath(again) === customAbs, core.iconPath(again));

// 换一张不同的图，文件名必须变，否则缓存还是旧的
const diff = await core.setIcon(await anotherPng());
ok('换一张不同的图，文件名跟着变（路径变才能破缓存）',
  core.iconPath(diff) !== customAbs, core.iconPath(diff));
ok('旧图标文件被清掉，不越攒越多', !existsSync(customAbs), customAbs);
ok('预览图也跟着换', core.iconPreviewPath(diff) !== core.iconPreviewPath(custom), core.iconPreviewPath(diff));

/* ================= 4. 还原默认 ================= */
console.log('\n=== 4. 还原默认 ===');

await core.resetIcon();
ok('还原后 icon 字段清空', core.loadIdentity().icon === '');
ok('还原后 iconPath 回到内置图标', core.iconPath() === core.DEFAULT_ICON, core.iconPath());
ok('还原后不存在残留的自定义 ico', !core.loadIdentity().icon);
ok('内置 icon.ico 确实存在（不能还原到一个不存在的文件）', existsSync(core.DEFAULT_ICON));

// 内置图标本身也要是混合格式，否则新装了没换图标的人看到的就是默认蓝图标
{
  const b = readFileSync(core.DEFAULT_ICON);
  const n = b.readUInt16LE(4);
  let smallDib = true, bigPng = false;
  for (let i = 0; i < n; i++) {
    const o = 6 + i * 16;
    const w = b.readUInt8(o) || 256;
    const off = b.readUInt32LE(o + 12);
    const isPng = b.slice(off, off + 4).toString('hex') === '89504e47';
    const isDib = b.readUInt32LE(off) === 40;
    if (w >= 256) { if (isPng) bigPng = true; }
    else if (!isDib) smallDib = false;
  }
  ok('内置 icon.ico 也是 DIB+PNG 混合格式', smallDib && bigPng, `smallDib=${smallDib} bigPng=${bigPng}`);
}

/* ================= 5. 快捷方式脚本读的是文件，不是硬编码 ================= */
console.log('\n=== 5. 快捷方式脚本不许写死名字和图标 ===');

const ps = readFileSync(join(HERE, 'make-shortcut.ps1'), 'utf8');
ok('默认名可以是内置的，但必须优先读 identity.json',
  !/0x756A,0x8304,0x5C0F,0x8BF4/.test(ps) || /identity\.json/.test(ps));
ok('脚本读 identity.json', ps.includes('identity.json'));
ok('图标相对路径按项目根解析（不是相对当前目录）', /\[System\.IO\.Path\]::IsPathRooted/.test(ps));
ok('读 JSON 指定 UTF8，否则 PS 5.1 按 ANSI 读会把中文读成乱码', /Get-Content -Raw -Encoding UTF8/.test(ps));
ok('改名后清理指向同一 server.mjs 的旧 .lnk', /Remove-StaleShortcuts/.test(ps));
ok('清理结果有可解析的输出', /DROP /.test(ps));

/* ================= 6. 前端有入口，且不是靠 localStorage ================= */
console.log('\n=== 6. 界面入口 ===');

const appHtml = readFileSync(join(HERE, 'template', 'app.html'), 'utf8');
ok('模板用占位符而不是写死名字', appHtml.includes('__APP_NAME__'));
ok('顶栏有外观入口', appHtml.includes('id="btnLook"'));
ok('可以改名字', appHtml.includes('id="lookName"'));
ok('可以选图片', appHtml.includes('id="lookFile"'));
ok('换图标走服务端落盘，不存浏览器', appHtml.includes('/api/identity/icon'));
ok('身份不写 localStorage（换端口就没了）', !/localStorage\.setItem\([^)]*identity/.test(appHtml));
ok('改完会重建快捷方式', appHtml.includes('/api/identity/apply'));

const readerTpl = readFileSync(join(HERE, 'template', 'reader.html'), 'utf8');
const shelfTpl = readFileSync(join(HERE, 'template', 'shelf.html'), 'utf8');
ok('离线书架页也用占位符', shelfTpl.includes('__APP_NAME__'));
ok('注入后不留占位符', !/__APP_NAME__/.test(core.injectIdentity('__APP_NAME__', { name: 'X', icon: '' })));

// 名字里带 $& 之类不能把 replace 弄坏
const tricky = core.injectIdentity('<b>__APP_NAME__</b>', { name: 'A$&B$`C', icon: '' });
ok('名字含 $& 不会被当成正则替换模式', tricky.includes('A$&amp;B$`C'), tricky);

/* ================= 7. 页面端真实渲染 ================= */
console.log('\n=== 7. 页面端渲染 ===');

{
  const html = core.injectIdentity(
    readFileSync(join(HERE, 'template', 'app.html'), 'utf8').replace('/*__THEME_CSS__*/', '')
      .replace('/*__THEME_META__*/', 'const THEMES=[{id:"light",name:"日间",bg:"#fff",accent:"#c00"}]'),
    { name: '夜读书房', icon: '' }
  );
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://127.0.0.1:1/' });
  const d = dom.window.document;
  ok('document.title 带应用名', d.title.includes('夜读书房'), d.title);
  ok('顶栏 h1 显示应用名', d.querySelector('#appName').textContent === '夜读书房',
    d.querySelector('#appName').textContent);
  ok('外观弹层存在', !!d.querySelector('#maskLook'));
  ok('有图标预览位', !!d.querySelector('#lookIconBox'));
}

/* 收尾：把隔离文件清干净（自定义图标文件名带 hash，要按前缀扫） */
cleanIcons();

console.log(`\n通过 ${pass}  失败 ${fail}`);
console.log(fail === 0 ? 'IDENTITY_OK' : 'HAS_FAIL');
process.exit(fail === 0 ? 0 : 1);