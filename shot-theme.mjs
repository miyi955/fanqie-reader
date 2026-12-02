// 主题与全局偏好截图：验证 7 套配色在两个页面上都真的生效
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { HERE, requireFrom, findBrowser, cleanEnv } from './test-env.mjs';
const { chromium } = requireFrom('playwright-core');

const PORT = 48113;
const BASE = `http://127.0.0.1:${PORT}`;
const ID = process.env.BOOK || '7361653460183288894';
const OUT = join(HERE, 'screenshots');

// 截图会改偏好、写进度，必须写到独立文件，不能覆盖用户真实的阅读位置
function testEnv() {
  const e = cleanEnv();
  e.FANQIE_INSTANCE = '.cache/instance-shot.json';
  e.FANQIE_PREFS = '.cache/prefs-test.json';
  e.FANQIE_PROGRESS = '.cache/progress-test.json';
  e.FANQIE_IDENTITY = '.cache/identity-test.json';
  e.FANQIE_ICON = '.cache/app-test.ico';
  e.FANQIE_ICON_PNG = '.cache/app-test.png';
  return e;
}

const srv = spawn(process.execPath, ['server.mjs', '--foreground', '--no-open', '--port', String(PORT)], {
  cwd: HERE, env: testEnv(), stdio: 'ignore', windowsHide: true,
});

const sleep = ms => new Promise(r => setTimeout(r, ms));
let ready = false;
for (let i = 0; i < 30; i++) {
  await sleep(300);
  try {
    const d = await (await fetch(BASE + '/api/ping', { signal: AbortSignal.timeout(1000) })).json();
    if (d && d.app === 'fanqie-reader') { ready = true; break; }
  } catch {}
}
if (!ready) { console.log('SERVER_FAILED'); srv.kill(); process.exit(1); }

const exe = findBrowser();
if (!exe) { console.log('NO_BROWSER'); srv.kill(); process.exit(1); }
const browser = await chromium.launch({ executablePath: exe, headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });

const errors = [];
page.on('pageerror', e => errors.push(e.message));

let pass = 0, fail = 0;
const ok = (n, c, extra = '') => {
  if (c) { pass++; console.log('  ✔ ' + n); }
  else { fail++; console.log('  ✘ ' + n + (extra ? '  → ' + extra : '')); }
};

/* ---- 1. 阅读器逐主题截图 + 取实际颜色 ---- */
console.log('\n=== 阅读器主题渲染 ===\n');
await page.goto(`${BASE}/reader/${ID}`, { waitUntil: 'networkidle' });
await page.waitForTimeout(500);

const themes = await page.evaluate(() => THEMES.map(t => t.id));
console.log('  主题清单: ' + themes.join(', ') + '\n');

const seen = {};
for (const id of themes) {
  await page.evaluate(t => pushPrefs({ theme: t }), id);
  await page.waitForTimeout(250);
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const fg = await page.evaluate(() => getComputedStyle(document.body).color);
  seen[id] = bg;
  console.log(`  ${id.padEnd(6)} bg=${bg}  fg=${fg}`);
  await page.screenshot({ path: join(OUT, 'theme-' + id + '.png') });
}

// 每套配色必须真的不同（否则说明主题没生效，全用的是同一个）
const uniq = new Set(Object.values(seen));
ok('7 套主题背景色互不相同', uniq.size === themes.length, `只有 ${uniq.size} 种不同背景`);
ok('夜间是深色', /rgb\(26, 26, 28\)|rgb\(0, 0, 0\)/.test(seen.dark));
ok('纯黑是纯黑', /rgb\(0, 0, 0\)/.test(seen.black));
ok('日间是浅色', /rgb\(250, 248, 245\)/.test(seen.light));

/* ---- 2. 字号 / 字体 全局生效 ---- */
await page.evaluate(() => pushPrefs({ theme: 'light', fontSize: 26, fontFamily: 'sans' }));
await page.waitForTimeout(200);
const bodyFs = await page.evaluate(() => getComputedStyle(document.querySelector('#body p')).fontSize);
const bodyFf = await page.evaluate(() => getComputedStyle(document.querySelector('#body p')).fontFamily);
ok('字号 26 生效', bodyFs === '26px', bodyFs);
ok('黑体生效', /YaHei|PingFang|sans-serif/i.test(bodyFf), bodyFf);
await page.screenshot({ path: join(OUT, 'theme-big-sans.png') });

/* ---- 3. 换书不丢设置 ---- */
await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await page.waitForTimeout(400);
const shelfBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
ok('书架页读同一份主题偏好', shelfBg === seen.light, `书架 ${shelfBg} vs 阅读器 ${seen.light}`);

/* ---- 4. 书架主题面板 ---- */
const items = await page.evaluate(() => document.querySelectorAll('#themeMenu .theme-item').length);
ok('书架主题面板有全部主题', items === themes.length, `实际 ${items}`);
await page.click('#btnTheme');
await page.waitForTimeout(200);
await page.screenshot({ path: join(OUT, 'shelf-theme-menu.png') });
const menuOpen = await page.evaluate(() => document.querySelector('#themeMenu').classList.contains('show'));
ok('主题面板可展开', menuOpen);

// 在书架上换主题，切到阅读器应跟随
await page.click('#themeMenu [data-theme="sepia"]');
await page.waitForTimeout(300);
const shelfSepia = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
ok('书架上换羊皮纸生效', /rgb\(242, 232, 213\)/.test(shelfSepia), shelfSepia);
await page.screenshot({ path: join(OUT, 'shelf-sepia.png') });

await page.goto(`${BASE}/reader/${ID}`, { waitUntil: 'networkidle' });
await page.waitForTimeout(600);
const readerSepia = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
ok('阅读器跟随书架换的主题', readerSepia === shelfSepia, `阅读器 ${readerSepia} vs 书架 ${shelfSepia}`);
await page.screenshot({ path: join(OUT, 'reader-sepia-from-shelf.png') });

/* ---- 5. 进度落盘 ---- */
await page.evaluate(() => go(30));
await page.waitForTimeout(500);
const progFile = await page.evaluate(async () => {
  const r = await fetch('/api/progress?id=' + BOOK.id);
  return r.json();
});
ok('进度写进磁盘', progFile.i === 30, JSON.stringify(progFile));

// 重新打开：应回到第 31 章，而不是第 1 章
await page.goto(`${BASE}/reader/${ID}`, { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
const meta = await page.textContent('#chMeta');
ok('重开回到上次读的位置', meta.includes('第 31 /'), meta);

ok('页面无 JS 报错', errors.length === 0, errors.slice(0, 3).join('; '));

// 收尾：把偏好还原成默认，别留测试痕迹
await page.evaluate(() => fetch('/api/prefs', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ theme: 'light', fontSize: 19, lineHeight: 1.95, fontFamily: 'serif' }),
}));

await browser.close();
srv.kill();

// 收尾：删掉隔离文件，别在 .cache 里留测试垃圾
for (const f of ['prefs-test.json', 'progress-test.json', 'instance-shot.json']) {
  try { unlinkSync(join(HERE, '.cache', f)); } catch {}
}

console.log(`\n通过 ${pass}  失败 ${fail}`);
console.log(fail === 0 ? 'SHOT_OK' : 'SHOT_FAIL');
process.exit(fail === 0 ? 0 : 1);