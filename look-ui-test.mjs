// 用真实浏览器验证「外观与名称」弹层：改名 → 图标预览 → 换图标 → 还原。
// 只在临时目录里跑（FANQIE_IDENTITY 指向 .cache/identity-shot.json），
// 不会改用户真实名字，也不会重建桌面快捷方式（apply 那步故意不点）。
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { HERE, NODE, requireFrom, findBrowser, cleanEnv } from './test-env.mjs';

const { chromium } = requireFrom('playwright-core');
const EDGE = findBrowser();
if (!EDGE) { console.log('NO_BROWSER'); process.exit(1); }

const PORT = 47901;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = join(HERE, 'screenshots');
const ID = join(HERE, '.cache', 'identity-shot.json');
const ICO = join(HERE, '.cache', 'app-shot.ico');
const PNG = join(HERE, '.cache', 'app-shot.png');

for (const f of [ID, ICO, PNG]) { try { unlinkSync(f); } catch {} }

const env = cleanEnv();
env.FANQIE_INSTANCE = '.cache/instance-shot-look.json';
env.FANQIE_PREFS = '.cache/prefs-test.json';
env.FANQIE_PROGRESS = '.cache/progress-test.json';
env.FANQIE_IDENTITY = '.cache/identity-shot.json';
env.FANQIE_ICON = '.cache/app-shot.ico';
env.FANQIE_ICON_PNG = '.cache/app-shot.png';
// 改名字/换图标会触发重建快捷方式。测试绝不能碰用户的桌面和开始菜单，
// 哪怕只是为了验证"按钮点了有反应"。服务端看到这个开关直接返回 skipped。
env.FANQIE_NO_SHORTCUT = '1';

const srv = spawn(NODE, ['server.mjs', '--foreground', '--no-open', '--port', String(PORT)], {
  cwd: HERE, env, stdio: 'ignore', windowsHide: true,
});

async function waitUp() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(BASE + '/api/ping', { signal: AbortSignal.timeout(800) });
      if (r.ok) return true;
    } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  return false;
}

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ✔ ' + name); }
  else { fail++; console.log('  ✘ ' + name + (extra ? '  → ' + extra : '')); }
};

try {
  if (!await waitUp()) { console.log('SERVER_FAILED'); process.exit(1); }

  const browser = await chromium.launch({ headless: true, executablePath: EDGE });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);

  // 1. 打开外观面板
  await page.click('#btnLook');
  await page.waitForTimeout(500);
  ok('点击 ⚙ 弹出外观面板', await page.isVisible('#maskLook'));
  await page.screenshot({ path: join(OUT, 'app-look.png') });

  // 2. 名称回显
  const nameVal = await page.inputValue('#lookName');
  ok('面板里回显当前名称', nameVal.length > 0, nameVal);

  // 3. 改名
  await page.fill('#lookName', '夜读小站');
  await page.click('#btnLookSave');
  await page.waitForTimeout(1200);

  const h1 = await page.textContent('#appName');
  ok('改名后顶栏跟着变', h1 === '夜读小站', h1);
  const title = await page.title();
  ok('改名后 document.title 跟着变', title.includes('夜读小站'), title);

  const onDisk = JSON.parse(readFileSync(ID, 'utf8'));
  ok('改名写进了 identity.json', onDisk.name === '夜读小站', JSON.stringify(onDisk));

  // 测试绝不能重建用户的桌面快捷方式。服务端看到 FANQIE_NO_SHORTCUT=1 就该跳过，
  // 界面上的提示也要如实说"已跳过"，而不是谎报"已更新 N 个"。
  const stat = (await page.textContent('#lookStat') || '').trim();
  ok('自检模式下没有真的重建快捷方式', stat.includes('已跳过'), stat || '(空)');

  // 4. 刷新后仍是新名字（不是只在内存里）
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  ok('刷新后名字仍是新的', (await page.textContent('#appName')) === '夜读小站');

  // 5. 换图标：把生成的 PNG 直接喂给 file input
  await page.click('#btnLook');
  await page.waitForTimeout(400);

  const iconPng = join(HERE, 'icon.png');
  ok('icon.png 存在，可用来测换图标', existsSync(iconPng));
  await page.setInputFiles('#lookFile', iconPng);
  await page.waitForTimeout(2000);

  const idNow = JSON.parse(readFileSync(ID, 'utf8'));
  ok('换图标后 identity.json 记下了自定义图标', !!idNow.icon, JSON.stringify(idNow));
  ok('自定义 ico 文件已生成', existsSync(ICO), ICO);

  const imgSrc = await page.getAttribute('#lookIconBox img', 'src');
  ok('面板里显示出图标预览', !!imgSrc && imgSrc.includes('/api/icon'), imgSrc || '(无)');
  await page.screenshot({ path: join(OUT, 'app-look-icon.png') });

  // 6. 顶栏小图标也出现了
  ok('顶栏显示应用图标', await page.isVisible('#brandIcon.on'));

  // 7. 还原
  await page.click('#btnLookReset');
  await page.waitForTimeout(1800);
  const idAfter = JSON.parse(readFileSync(ID, 'utf8'));
  ok('还原后 icon 字段清空', idAfter.icon === '', JSON.stringify(idAfter));
  ok('还原后名字回到默认', idAfter.name === '番茄小说', idAfter.name);

  ok('页面无 JS 报错', errs.length === 0, errs.slice(0, 3).join(' | '));

  await browser.close();
} finally {
  srv.kill();
  await new Promise(r => setTimeout(r, 400));
  for (const f of [ID, ICO, PNG, join(HERE, '.cache', 'instance-shot-look.json'),
                   join(HERE, '.cache', 'prefs-test.json'), join(HERE, '.cache', 'progress-test.json')]) {
    try { unlinkSync(f); } catch {}
  }
}

console.log(`\n通过 ${pass}  失败 ${fail}`);
console.log(fail === 0 ? 'LOOK_UI_OK' : 'HAS_FAIL');
process.exit(fail === 0 ? 0 : 1);