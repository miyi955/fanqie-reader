// 功能完整性守卫：对照 BASELINE.md 检查关键能力是否还在。
//
// 这不是业务测试（那是各 *-test.mjs 的事），而是防"删功能"的静态+动态检查。
// 重点盯：接口路由、CLI 命令、核心语义函数、数据字段、危险实现（unlink 复辟）。
//
// 用法：node baseline-guard.mjs
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const read = f => readFileSync(join(HERE, f), 'utf8');

let pass = 0, fail = 0;
const results = [];
const check = (name, cond, hint = '') => {
  if (cond) { pass++; results.push(['ok', name]); }
  else { fail++; results.push(['fail', name, hint]); }
};

const server = read('server.mjs');
const core = read('core.mjs');
const cli = read('fanqie.mjs');
const app = read('template/app.html');
const reader = read('template/reader.html');

/* ---------- 1. 服务端路由完整性 ---------- */
const routes = [
  ['GET', '/api/shelf'], ['GET', '/api/search'], ['GET', '/api/book'],
  ['GET', '/api/ping'], ['GET', '/api/open-dir'],
  ['POST', '/api/add'], ['POST', '/api/update'], ['POST', '/api/toggle'],
  ['POST', '/api/remove'], ['POST', '/api/txt'], ['POST', '/api/abort'],
];
for (const [m, p] of routes) {
  check(`路由 ${m} ${p}`, server.includes(`'${p}'`));
}
check('SSE 路由 /api/events', server.includes("'/api/events'"));
check('阅读器路由 /reader/', server.includes("p.startsWith('/reader/')"));
check('封面路由 /cover/', server.includes("p.startsWith('/cover/')"));

/* ---------- 2. CLI 命令完整性 ---------- */
const cmds = ['app', 'shelf', 'list', 'search', 'info', 'add', 'txt', 'update', 'auto', 'rm'];
for (const c of cmds) {
  check(`CLI 命令 ${c}`, new RegExp(`case '${c}'`).test(cli));
}

/* ---------- 3. core 导出完整性 ---------- */
const exportsNeeded = [
  'scanBooks', 'needsUpdate', 'setAutoUpdate', 'removeBook', 'downloadBook',
  'updateOne', 'updateAll', 'buildReaderFile', 'exportTxt', 'fromInput',
  'searchBooks', 'ensureCover', 'createPool', 'isDeviceBlocked',
  'loadStore', 'saveStore', 'fmtWords', 'safeName',
];
for (const e of exportsNeeded) {
  check(`core 导出 ${e}`, new RegExp(`export (async function|function|const) ${e}\\b`).test(core));
}

/* ---------- 4. 追更核心语义（最易回归） ---------- */
check('needsUpdate 包含「缺章仍要补」的判断',
  /downloaded\s*<\s*(?:b\.)?chapters/.test(core),
  '若改回 !finished 会导致完结书缺口永远补不上');
check('needsUpdate 尊重用户开关',
  /autoUpdate\s*!==\s*false/.test(core));
check('updateAll 先判开关再判完结',
  core.indexOf('autoUpdate === false') > -1 &&
  core.indexOf('autoUpdate === false') < core.indexOf('b.finished && b.downloaded >= b.chapters'),
  '顺序错了会让关闭开关的书仍被抓');

/* ---------- 5. 数据安全：不得复用物理删除 ---------- */
check('removeBook 走回收目录而非 unlink',
  /\.trash/.test(core) && /rename\(/.test(core),
  '早期 unlink 直接删，误删过两本书');
const removeBookBody = core.slice(core.indexOf('export async function removeBook'));
const removeFn = removeBookBody.slice(0, removeBookBody.indexOf('\n}\n') + 3);
check('removeBook 函数体内无 unlink', !/unlink\(/.test(removeFn));

/* ---------- 6. 单实例探活必须校验标识 ---------- */
check('ping 返回 app 标识', /app:\s*APP_ID/.test(server) || /app:\s*'fanqie-reader'/.test(server));
check('probe() 校验 app 标识', /d\.app === APP_ID/.test(server) || /app === 'fanqie-reader'/.test(server));
check('instance.json 写入 app 字段', /app:\s*APP_ID/.test(server));

/* ---------- 7. 自脱离启动必须确认子进程存活 ---------- */
check('启动器轮询探活而非盲等', /for \(let i = 0; i < \d+; i\+\+\)/.test(server));
check('子进程失败时回退前台', /falling back to in-process/.test(server));
check('启动异常写日志', /logLaunch/.test(server) && /app\.log/.test(server));

/* ---------- 8. 空闲定时器必须延后到 listen ---------- */
check('idle 定时器不在模块顶层创建', !/^const tickIdle = setInterval/m.test(server),
  '顶层创建会让复用实例的进程永不退出');
check('idle 定时器由 startIdleTimer 启动', /function startIdleTimer/.test(server));
check('startIdleTimer 在 listen 之后才调用',
  server.indexOf('startIdleTimer();') > server.indexOf('server.listen'),
  'listen 之前调用会让复用实例的进程永不退出');

/* ---------- 9. 数据字段完整性 ---------- */
const fields = ['bookId', 'title', 'author', 'words', 'chapters', 'downloaded',
  'finished', 'autoUpdate', 'lastCheckedAt', 'hasReader', 'lastTitle'];
for (const f of fields) {
  check(`scanBooks 返回 ${f}`, new RegExp(`${f}:`).test(core.slice(core.indexOf('export function scanBooks'))));
}

/* ---------- 10. UI 关键元素 ---------- */
const uiIds = ['grid', 'count', 'btnAdd', 'btnUpdateAll', 'maskAdd', 'toast', 'dock', 'btnTheme', 'searchInput'];
for (const id of uiIds) {
  check(`界面元素 #${id}`, app.includes(`id="${id}"`));
}
check('追更开关渲染', /data-toggle/.test(app));
check('完结且完整时锁死开关', /locked/.test(app));
check('右键菜单', /ctx/.test(app));
check('SSE 连接', /new EventSource/.test(app));
check('快捷键 / 聚焦搜索', /e\.key === '\/'/.test(app));
check('快捷键 Ctrl+N 加书', /ctrlKey/.test(app));

/* ---------- 11. 阅读器能力 ---------- */
check('阅读器章节导航（侧栏 nav）', /<nav[^>]*>/.test(reader) && /nav a\.cur/.test(reader));
check('阅读器进度记忆', /localStorage/.test(reader));
check('阅读器字号调节', /fontSize|font-size/i.test(reader));
check('阅读器键盘翻章', /ArrowLeft/.test(reader) && /ArrowRight/.test(reader));

// v2.1.0 新增
check('阅读器返回书架按钮', /id="btnBack"/.test(reader));
check('返回逻辑兼容直接访问（无 referrer 兜底跳首页）',
  /function backToShelf/.test(reader) && /document\.referrer/.test(reader) && /location\.href\s*=\s*'\/'/.test(reader),
  '应用窗口无地址栏，缺这个用户进阅读器就出不来');
check('Esc 键返回书架', /case 'Escape'/.test(reader) && /backToShelf\(\)/.test(reader));
check('阅读器行间距可调', /id="btnLh"/.test(reader) && /id="lhPop"/.test(reader) && /--lh/.test(reader));
check('行间距多档可选', /data-lh=/.test(reader));
// v2.1.4：偏好从「每本书各存一份 localStorage」改为「全局一份，落盘」
check('行间距持久化（全局偏好）',
  /prefs\.lineHeight/.test(reader) && /pushPrefs\(/.test(reader),
  '存 localStorage 会随端口变化丢失');
check('字号持久化（全局偏好）', /prefs\.fontSize/.test(reader));
check('字体持久化（全局偏好）', /prefs\.fontFamily/.test(reader));
check('字号有常显回显', /id="fsBadge"/.test(reader));
check('目录可倒序', /id="btnOrder"/.test(reader) && /function setOrder/.test(reader));
check('倒序按 dataset.i 匹配而非 DOM 顺序',
  /Number\(links\[k\]\.dataset\.i\)/.test(reader),
  '按 DOM 下标匹配会让倒序下高亮和点击错位');
check('目录顺序持久化（全局偏好）', /prefs\.order/.test(reader));
check('阅读器模板改动可批量重建', /export async function rebuildReaders/.test(core) && /case 'rebuild'/.test(cli));

/* ---------- 12. 技术约束 ---------- */
check('只监听 127.0.0.1', /listen\([^)]*'127\.0\.0\.1'/.test(server));
check('设备池轮换存在', /class DevicePool|createPool/.test(core));
check('遇空响应换设备', /isDeviceBlocked/.test(core));
check('.gitignore 排除书籍数据',
  ['books/', 'covers/', '.cache/', '书架.html'].every(p => read('.gitignore').includes(p)));
check('.gitattributes 固定 bat 为 CRLF', /\*\.bat\s+text\s+eol=crlf/.test(read('.gitattributes')));
check('BASELINE.md 存在', existsSync(join(HERE, 'BASELINE.md')));

/* ---------- 13. 可分发性（交给别人能装起来） ---------- */
// 这些不是业务能力，但坏了一样等于别人装不上，所以一并守住。
check('一键安装脚本存在', existsSync(join(HERE, 'install.mjs')),
  '没有它就得让人/模型自己拼 9 个步骤，容易出错');
check('安装脚本能自检且在成功时输出 INSTALL_OK',
  /ALL_SUITES_PASS/.test(read('install.mjs')) && /INSTALL_OK/.test(read('install.mjs')),
  'AI 需要一个明确字符串判断成功，不能靠猜');
check('安装脚本依赖安装有降级路径',
  /registry\.npmmirror\.com/.test(read('install.mjs')) && /--proxy/.test(read('install.mjs')),
  '国内直连 npm 常超时，没有降级会直接卡死');
check('安装脚本在非 Windows 上跳过图标而非报错', /process\.platform/.test(read('install.mjs')));
check('安装流程文档存在（给 AI 执行）', existsSync(join(HERE, 'SETUP.md')),
  '新用户/新机器没有它就无从下手');
check('分享引导文档存在（给用户沟通用）', existsSync(join(HERE, 'SHARE.md')),
  '光有技术文档，用户不知道怎么跟朋友开口');
check('离线测试数据生成器存在', existsSync(join(HERE, 'seed-fixture.mjs')),
  '新克隆的仓库 .cache 为空，没有造数脚本测试跑不起来');
check('测试脚本不写死本机路径',
  !/C:\/Users\/[a-z]/i.test(read('test-env.mjs')) && /export const HERE/.test(read('test-env.mjs')),
  '写死用户名/盘符换台机器就崩');
check('测试环境解析集中在一处', /export function cleanEnv/.test(read('test-env.mjs')) && /export function findBrowser/.test(read('test-env.mjs')));
check('测试依赖已声明', /"jsdom"/.test(read('package.json')),
  '缺 jsdom 时 jsdom 类测试无法运行');
check('run-all 缺数据时自动造数', /seed-fixture/.test(read('run-all.mjs')));

/* ---------- 14. 数据安全（血泪教训） ---------- */
// 教训：清理测试数据时用 `find .cache -name "*.json" -delete`，把真实书籍缓存全删了。
// 这里守住「清理逻辑不得使用模糊匹配」这条底线。
const fixture = read('seed-fixture.mjs');
check('清理测试数据只用精确 id，不用通配符',
  /TEST_ID/.test(fixture) && !/readdirSync\([^)]*\)\.forEach\([^)]*rm/.test(fixture),
  '模糊匹配会连真实书籍一起删');
check('清理前打印真实书籍清单（可人工核对）',
  /真实书籍/.test(fixture) && /未触碰/.test(fixture),
  '没有这行输出，误删时用户无从察觉');
check('测试假书 id 与真实 id 有明确区分段',
  /900000000000000000/.test(fixture),
  '假数据和真数据必须一眼可分');
check('trash-test 假书 id 按进程隔离（并发安全）',
  /process\.pid/.test(read('trash-test.mjs')),
  '并发跑自检时两个进程会互相删掉对方的假书');

// 文档层同样要守住：执行者（人或 AI）读到的指引里不能出现「手动清理」
const setup = read('SETUP.md');
check('SETUP.md 明令禁止手动删数据目录',
  /不要手动删/.test(setup) && /seed-fixture\.mjs --clean/.test(setup),
  '执行者不知道这条，就会复现那次事故');

/* ---------- 15. 全局偏好 / 主题 / 阅读进度（v2.1.4） ---------- */
// 教训：偏好存在 localStorage 里，而服务端口是随机的，等于每次启动 origin 都变、
// 设置与进度全部"被重置"。这三项必须落在磁盘上才算真持久。
const themeMod = read('theme.mjs');
const serverSrc = read('server.mjs');

check('主题配色只有一个来源（theme.mjs）',
  /export const THEMES/.test(themeMod) && /export function themesCss/.test(themeMod),
  '两套模板各写一份配色，必然出现"书架换了、阅读器没换"');
check('两个模板都用注入占位符而非硬编码配色',
  /__THEME_CSS__/.test(read('template/app.html')) && /__THEME_CSS__/.test(read('template/reader.html')));
check('主题数量不少于 5 套', /id:\s*'[a-z]+'/g.test(themeMod) &&
  (themeMod.match(/id:\s*'[a-z]+',\s*name:/g) || []).length >= 5,
  '只有两三套主题谈不上"增加主题"');
check('阅读器有主题面板（色块可选）',
  /id="themeGrid"/.test(reader) && /class="theme-item"/.test(reader) || /theme-item/.test(reader));
check('书架有主题面板', /id="themeMenu"/.test(read('template/app.html')));

check('偏好落盘而非只存 localStorage',
  /PREFS_PATH/.test(core) && /loadPrefs|savePrefs/.test(core),
  'localStorage 随 origin 变化，端口一换就空');
check('偏好写盘用临时文件 + 改名（防写坏）',
  /PREFS_PATH \+ '\.tmp'/.test(core) && /rename\(tmp, PREFS_PATH\)/.test(core));
check('偏好有范围校验', /sanitizePrefs/.test(core));

check('阅读进度单独落盘',
  /PROGRESS_PATH/.test(core) && /saveProgress/.test(core),
  '塞进书籍缓存的话，缓存一重建进度就没了');
check('进度写盘同样用临时文件 + 改名',
  /PROGRESS_PATH \+ '\.tmp'/.test(core) && /rename\(tmp, PROGRESS_PATH\)/.test(core));
check('进度按书 id 分开存', /all\[bookId\] = \{/.test(core));
check('阅读器启动时从磁盘拉进度', /loadProgressRemote/.test(reader));
check('翻章立即写进度（不等滚动节流）', /pushProgress\(true\)/.test(reader));
check('关窗口前落盘最后进度', /pagehide/.test(reader));

check('服务端口固定（不再随机）',
  /DEFAULT_PORT\s*=\s*\d{5}/.test(serverSrc) && /PORT_CANDIDATES/.test(serverSrc),
  '端口随机 = origin 随机 = 浏览器存储全部失效');
check('端口被占时依次退让而非直接崩',
  /EADDRINUSE[\s\S]{0,200}attempt\(/.test(serverSrc),
  '固定端口的副作用是可能撞端口，必须能换');
check('服务端提供偏好读写接口',
  /'\/api\/prefs'/.test(serverSrc) && /loadPrefs\(\)/.test(serverSrc) && /savePrefs\(/.test(serverSrc));
check('服务端拒绝未知主题', /isValidTheme\(body\.theme\)/.test(serverSrc));
check('服务端提供进度读写接口',
  /'\/api\/progress'/.test(serverSrc) && /saveProgress\(/.test(serverSrc));
check('书架页主题在请求时注入',
  /serveApp/.test(serverSrc) && /injectTheme/.test(serverSrc));

/* ---------- 16. 自检不得污染用户真实数据（v2.1.5） ---------- */
// 教训：server-smoke 写死「第 8 章、滚动 420」并 POST 到 /api/progress，
// 因为没有隔离文件，测试把这条假进度写进了用户真实的 progress.json ——
// 用户下次打开那本书就跳到第 8 章。同理，单实例测试会删/改 instance.json，
// 冷启动测试会往里面写 pid=1 的假记录，都作用在用户的真实文件上。
const runner = read('run-all.mjs');
const coreSrc = read('core.mjs');

check('偏好/进度路径可用环境变量隔离',
  /FANQIE_PREFS/.test(coreSrc) && /FANQIE_PROGRESS/.test(coreSrc),
  '不能隔离的话，自检写进去的假数据会盖掉用户真实阅读位置');
check('环境变量给相对路径时按项目根解析（不重复拼 .cache）',
  /export function envPath/.test(coreSrc) && /isAbsolute\(v\)/.test(coreSrc),
  'join(CACHE, ".cache/x.json") 会变成 .cache/.cache/x.json');
check('run-all 注入隔离的偏好与进度路径',
  /FANQIE_PREFS\s*=\s*[`'"][^`'"]*prefs/.test(runner) &&
  /FANQIE_PROGRESS\s*=\s*[`'"][^`'"]*progress/.test(runner));
check('run-all 跑完清理隔离文件',
  /prefs-test\.json/.test(runner) && /unlinkSync/.test(runner));
check('单实例测试不碰真实 instance.json',
  /instance-selftest\.json/.test(read('single-instance-test.mjs')),
  '它会 unlink 实例记录，落到真实文件上等于把用户窗口关联删了');
check('冷启动测试不碰真实 instance.json',
  /instance-coldstart\.json/.test(read('coldstart-test.mjs')),
  '它会写入 pid=1 的假记录，真实文件被篡改后双击会接到错误端口');
check('截图脚本不覆盖真实进度',
  /FANQIE_PROGRESS/.test(read('shot-theme.mjs')) && /FANQIE_PROGRESS/.test(read('shot-reader.mjs')),
  '截图会翻章，进度直接落到用户真实阅读位置上');

/* ---------- 17. 设备配额耗尽必须能自愈（v2.1.6） ---------- */
// 教训：服务端配额耗尽返回 HTTP 200 + code=110 + 空 data，
// 而 isDeviceBlocked 只认 code===-1，判定为 false → 设备不退役 →
// 池子 83 台死 82 台后卡在最后一台 → 追更每本都"缺 2 章"却一章补不上。
// 这类静默退化最难发现：所有测试都绿，就是书不再更新。
check('配额耗尽判定覆盖 code=110',
  /e\.code === 110/.test(coreSrc),
  '只认 code===-1 的话，服务端换个码整个设备池就退役不掉，追更静默失效');
check('配额判定不只看单一码（有 data 为空的兜底）',
  /JSON\.parse\(body\)/.test(coreSrc) && /Object\.keys\(d\)\.length === 0/.test(coreSrc),
  '死盯一个码，服务端换码就又失效一次');
check('acquire 优先选用得最少的设备（避免全挤一台）',
  /d\.used < ok\.used/.test(coreSrc),
  '用 find 取首台，并发 worker 会全挤在同一台，那台报废整批失败');
check('配额重试计数独立于普通错误计数',
  /quotaTries/.test(coreSrc),
  '共用 tries 会让一台坏设备试 3 次就把章节判死');
check('设备池有专门的回归套件',
  existsSync(join(HERE, 'device-pool-test.mjs')) && /device-pool-test/.test(runner),
  '没有测试守着，这个 bug 会再次静默复发');

/* ---------- 18. 名字与图标必须可改且落在文件里（v2.1.7） ---------- */
// 教训：名字和图标写死在 make-shortcut.ps1 里，用户在「属性」手改，
// 下次重建就被覆盖 —— 手改的内容从来没进过任何配置文件，所以"改了没生效"。
// 现在必须满足：① 存在 identity.json 这一份可写入的配置；② 脚本读它而不是硬编码；
// ③ 改完能重建快捷方式（否则用户得自己去属性里改，又回到老问题）。
const psSrc = read('make-shortcut.ps1');
check('应用身份落在 identity.json（不是只存在于 .lnk 属性里）',
  /IDENTITY_PATH/.test(coreSrc) && /identity\.json/.test(coreSrc),
  '没有配置文件的话，手改的东西下次重建就丢了');
check('有读取/保存身份的函数',
  /export function loadIdentity/.test(coreSrc) && /export function saveIdentity/.test(coreSrc));
check('名称做清洗（防路径非法字符与超长）',
  /export function sanitizeName/.test(coreSrc),
  '名字会进文件名和 .lnk，不清洗会写出非法路径');
check('保存身份的写入链失败后可恢复',
  /identityChain[\s\S]{0,120}\.catch\(\(\) => \{\}\)/.test(coreSrc),
  '一次空名字抛错后，链条若不复位会让后续所有保存都失败');
check('图标可换可还原',
  /export async function setIcon/.test(coreSrc) && /export async function resetIcon/.test(coreSrc));
check('快捷方式脚本读 identity.json 而非写死名字',
  /identity\.json/.test(psSrc),
  '写死名字 = 用户改一次被覆盖一次');
check('快捷方式脚本按 UTF8 读 JSON',
  /Get-Content -Raw -Encoding UTF8/.test(psSrc),
  'PS 5.1 默认按 ANSI 读，中文名会变乱码');
check('改名后清理旧名字的快捷方式',
  /Remove-StaleShortcuts/.test(psSrc),
  '不清就会剩两个图标，用户以为改名失败');
check('前端有改名/换图标入口',
  /id="btnLook"/.test(app) && /id="lookName"/.test(app) && /id="lookFile"/.test(app));
check('身份存服务端不存 localStorage',
  /\/api\/identity/.test(app) && !/localStorage[\s\S]{0,80}identity/.test(app),
  '存 localStorage 换端口就没了（v2.1.4 踩过的坑）');
check('有重建快捷方式的接口',
  /'\/api\/identity\/apply'/.test(server));
check('身份有专门的回归套件',
  existsSync(join(HERE, 'identity-test.mjs')) && /identity-test/.test(runner),
  '没有测试守着，改回硬编码也没人拦');
check('自检隔离了身份文件',
  /FANQIE_IDENTITY/.test(runner),
  '不隔离的话跑一次测试就把用户的名字改成测试值');
// v2.1.7 补：改名会触发重建桌面快捷方式，这是用户可见的副作用。
// 自检必须能整条关掉，而不是"跑了但碰巧没造成伤害"。
check('自检能彻底关掉快捷方式重建',
  /FANQIE_NO_SHORTCUT/.test(server) &&
  /FANQIE_NO_SHORTCUT/.test(psSrc) &&
  /FANQIE_NO_SHORTCUT/.test(read('look-ui-test.mjs')),
  '服务端、脚本、UI 测试三处都要认这个开关，否则跑测试会重写用户桌面图标');
// v2.1.7 补：ICO 帧格式。全 PNG 帧会被资源管理器拒掉整个图标，
// 桌面直接显示蓝底白圆的默认图标（用户报的「换了图标怎么长这样」）。
const icoSrc = read('app-icon.mjs');
check('ICO 小尺寸用 DIB 帧（全 PNG 会被资源管理器拒绝）',
  /rgbaToDib/.test(icoSrc) && /PNG_MAX\s*=\s*256/.test(icoSrc),
  '只塞 PNG 帧的话，桌面图标会退回系统默认图标');
check('换图标生成带 hash 的新文件名（否则图标缓存不失效）',
  /versionedPath/.test(coreSrc) && /createHash/.test(coreSrc),
  '路径不变时 Windows 按路径缓存，换了内容桌面还是旧图');

/* ---------- 输出 ---------- */
console.log('\n=== 功能完整性守卫 ===\n');
for (const [st, name, hint] of results) {
  if (st === 'ok') console.log('  ✔ ' + name);
  else console.log('  ✘ ' + name + (hint ? '\n      → ' + hint : ''));
}
console.log('');
console.log(`通过 ${pass}  失败 ${fail}`);
if (fail > 0) {
  console.log('\n原有功能被破坏。对照 BASELINE.md 修复后再提交。\n');
}
console.log(fail === 0 ? 'BASELINE_INTACT' : 'BASELINE_BROKEN');
process.exit(fail === 0 ? 0 : 1);