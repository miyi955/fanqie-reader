// 服务端接口冒烟测试
const BASE = process.argv[2] || process.env.BASE || 'http://127.0.0.1:45999';
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log('  ✔ ' + name); }
  else { fail++; console.log('  ✘ ' + name + (extra ? '  → ' + extra : '')); }
};

async function get(path, asText = false) {
  const r = await fetch(BASE + path);
  const ct = r.headers.get('content-type') || '';
  const body = asText || !ct.includes('json') ? await r.text() : await r.json();
  return { status: r.status, ct, body };
}

(async () => {
  console.log('\n=== 服务端冒烟 ===\n');

  // 首页
  const idx = await get('/', true);
  ok(idx.status === 200, 'GET / 返回 200', idx.status);
  ok(idx.body.includes('__APP_NAME__') === false, '首页应用名已注入（没有残留占位符）');
  ok(/<title>[^<]+ · 书架<\/title>/.test(idx.body), '首页标题带应用名');
  ok(idx.body.includes('/api/shelf'), '首页引用了 API');

  // 书架
  const sh = await get('/api/shelf');
  ok(sh.status === 200, 'GET /api/shelf 返回 200', sh.status);
  ok(Array.isArray(sh.body.books), 'books 是数组');
  ok(sh.body.books.length > 0, '书架非空', sh.body.books.length);
  const b0 = sh.body.books[0];
  ok(!!b0.bookId && !!b0.title, '书有 bookId 与 title');
  ok(typeof b0.downloaded === 'number', 'downloaded 是数字');
  ok(typeof b0.autoUpdate === 'boolean', 'autoUpdate 是布尔值');
  ok(typeof b0.coverUrl === 'string' && b0.coverUrl.startsWith('/cover/'), 'coverUrl 指向本地路由', b0.coverUrl);

  // 封面
  const cv = await fetch(BASE + b0.coverUrl);
  ok(cv.status === 200, 'GET 封面返回 200', cv.status);
  ok((cv.headers.get('content-type') || '').includes('image/jpeg'), '封面是 jpeg');
  const cbuf = Buffer.from(await cv.arrayBuffer());
  ok(cbuf.length > 1000 && cbuf[0] === 0xFF && cbuf[1] === 0xD8, '封面是有效 JPEG', cbuf.length + 'B');

  // 阅读器
  const rd = await fetch(BASE + '/reader/' + b0.bookId);
  const rtext = await rd.text();
  ok(rd.status === 200, 'GET 阅读器返回 200', rd.status);
  ok(rtext.includes('__BOOK_DATA__') === false, '阅读器数据已注入');
  ok(rtext.length > 10000, '阅读器有内容', rtext.length + 'B');

  // 书籍详情
  const bk = await get('/api/book?id=' + b0.bookId);
  ok(bk.status === 200, 'GET /api/book 返回 200', bk.status);
  ok(Array.isArray(bk.body.chapters) && bk.body.chapters.length === b0.chapters, '章节数一致');
  ok(bk.body.chapters.every(c => 'has' in c), '每章带 has 标记');

  // 404
  const nf = await get('/api/nope');
  ok(nf.status === 404, '未知 API 返回 404', nf.status);
  const badid = await fetch(BASE + '/reader/abc');
  ok(badid.status === 400, '非法 id 返回 400', badid.status);

  // 自动追更开关
  const toggled = await fetch(BASE + '/api/toggle', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookId: b0.bookId, autoUpdate: false }),
  });
  ok(toggled.status === 200, 'POST /api/toggle 返回 200', toggled.status);
  const sh2 = await get('/api/shelf');
  const b0b = sh2.body.books.find(b => b.bookId === b0.bookId);
  ok(b0b.autoUpdate === false, '开关已落盘（关闭）');
  // 还原
  await fetch(BASE + '/api/toggle', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookId: b0.bookId, autoUpdate: true }),
  });
  const sh3 = await get('/api/shelf');
  ok(sh3.body.books.find(b => b.bookId === b0.bookId).autoUpdate === true, '开关已还原（开启）');

  // SSE
  const sseOK = await new Promise(resolve => {
    const ctl = new AbortController();
    const t = setTimeout(() => { ctl.abort(); resolve(false); }, 3000);
    fetch(BASE + '/api/events', { signal: ctl.signal })
      .then(r => {
        const reader = r.body.getReader();
        return reader.read().then(({ value }) => {
          clearTimeout(t); ctl.abort();
          resolve(Buffer.from(value).toString().includes('event: hello'));
        });
      })
      .catch(() => { clearTimeout(t); resolve(false); });
  });
  ok(sseOK, 'SSE 端点推送 hello 事件');

  /* ---------- 全局偏好 ---------- */
  // 字号/字体/行距/主题存磁盘，不存浏览器。这是「换端口后设置被重置」的修法。
  const pf0 = await get('/api/prefs');
  ok(pf0.status === 200, 'GET /api/prefs 返回 200', pf0.status);
  ok(typeof pf0.body.theme === 'string', '偏好含 theme');
  ok(typeof pf0.body.fontSize === 'number', '偏好含 fontSize');
  ok(typeof pf0.body.lineHeight === 'number', '偏好含 lineHeight');
  ok(pf0.body.fontFamily === 'serif' || pf0.body.fontFamily === 'sans', 'fontFamily 取值合法');

  const wrote = await fetch(BASE + '/api/prefs', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ theme: 'green', fontSize: 22, lineHeight: 2.2, fontFamily: 'sans' }),
  });
  ok(wrote.status === 200, 'POST /api/prefs 返回 200', wrote.status);

  const pf1 = await get('/api/prefs');
  ok(pf1.body.theme === 'green', '主题已落盘', pf1.body.theme);
  ok(pf1.body.fontSize === 22, '字号已落盘', pf1.body.fontSize);
  ok(pf1.body.lineHeight === 2.2, '行距已落盘', pf1.body.lineHeight);
  ok(pf1.body.fontFamily === 'sans', '字体已落盘', pf1.body.fontFamily);

  // 越界值必须被夹住，不能把界面搞崩
  await fetch(BASE + '/api/prefs', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fontSize: 999, lineHeight: 99 }),
  });
  const pf2 = await get('/api/prefs');
  ok(pf2.body.fontSize <= 34 && pf2.body.fontSize >= 13, '字号越界被夹到合法区间', pf2.body.fontSize);
  ok(pf2.body.lineHeight <= 3 && pf2.body.lineHeight >= 1.2, '行距越界被夹到合法区间', pf2.body.lineHeight);

  // 不存在的主题要拒绝，否则整页无色
  const badTheme = await fetch(BASE + '/api/prefs', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ theme: 'no-such-theme' }),
  });
  ok(badTheme.status === 400, '未知主题返回 400', badTheme.status);

  // 还原成默认，别影响后续真实使用
  // （自检跑在独立文件上，见 run-all.mjs 里注入的 FANQIE_PREFS / FANQIE_PROGRESS）
  await fetch(BASE + '/api/prefs', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ theme: 'light', fontSize: 19, lineHeight: 1.95, fontFamily: 'serif' }),
  });

  /* ---------- 阅读进度 ---------- */
  const prW = await fetch(BASE + '/api/progress', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookId: b0.bookId, i: 7, scroll: 420 }),
  });
  ok(prW.status === 200, 'POST /api/progress 返回 200', prW.status);

  const pr1 = await get('/api/progress?id=' + b0.bookId);
  ok(pr1.body.i === 7, '进度章节已落盘', pr1.body.i);
  ok(pr1.body.scroll === 420, '进度滚动位置已落盘', pr1.body.scroll);

  const prAll = await get('/api/progress');
  ok(prAll.body[b0.bookId] && prAll.body[b0.bookId].i === 7, '全量进度可查');

  const prBad = await fetch(BASE + '/api/progress', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookId: 'abc', i: 1 }),
  });
  ok(prBad.status === 400, '非法书籍 id 返回 400', prBad.status);

  /* ---------- 书架页主题注入 ---------- */
  const appHtml = await get('/', true);
  ok(appHtml.body.includes('data-theme="black"'), '书架页含全部主题配色');
  ok(appHtml.body.includes('const THEMES'), '书架页含主题清单');
  ok(!appHtml.body.includes('__THEME_CSS__'), '书架页占位符已替换');
  ok(!appHtml.body.includes('__THEME_META__'), '书架页主题清单占位符已替换');

  /* ---------- 应用身份（名字 / 图标） ----------
   * 这组跑在隔离的 identity-test.json 上（run-all 注入 FANQIE_IDENTITY），
   * 不会碰到用户真实的名字和图标。
   */
  const id0 = await get('/api/identity');
  ok(id0.status === 200, 'GET /api/identity 返回 200', id0.status);
  ok(typeof id0.body.name === 'string' && id0.body.name.length > 0, '默认有名称', id0.body.name);
  ok(typeof id0.body.iconUrl === 'string' && id0.body.iconUrl.startsWith('/api/icon'), '带图标预览地址');

  const rename = await fetch(BASE + '/api/identity', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '测试书库' }),
  });
  ok(rename.status === 200, 'POST /api/identity 改名返回 200', rename.status);

  const id1 = await get('/api/identity');
  ok(id1.body.name === '测试书库', '改名已落盘', id1.body.name);

  const home2 = await get('/', true);
  ok(home2.body.includes('<title>测试书库 · 书架</title>'), '改名后首页标题跟着变');

  const empty = await fetch(BASE + '/api/identity', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '   ' }),
  });
  ok(empty.status === 400, '空名称被拒绝', empty.status);

  const nasty = await fetch(BASE + '/api/identity', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'a/b\\c:d*e?f"g<h>i|j' }),
  });
  ok(nasty.status === 200, '带非法字符的名称也能存（会被清洗）', nasty.status);
  const id2 = await get('/api/identity');
  ok(!/[\\/:*?"<>|]/.test(id2.body.name), '非法字符已清掉', id2.body.name);

  const badIcon = await fetch(BASE + '/api/identity/icon', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl: 'not-an-image' }),
  });
  ok(badIcon.status === 400, '非图片 dataUrl 被拒绝', badIcon.status);

  const icon0 = await fetch(BASE + '/api/icon');
  ok(icon0.status === 200, 'GET /api/icon 返回 200', icon0.status);
  ok((icon0.headers.get('content-type') || '').includes('image/png'), '图标是 png');
  ok(Buffer.from(await icon0.arrayBuffer()).length > 100, '图标非空');

  // 收尾：名字改回去，别给后面的套件留个「测试书库」
  await fetch(BASE + '/api/identity', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '番茄小说' }),
  });

  console.log(`\n通过 ${pass}  失败 ${fail}`);
  console.log(fail === 0 ? 'ALL_PASS' : 'HAS_FAIL');
  process.exit(fail === 0 ? 0 : 1);
})();