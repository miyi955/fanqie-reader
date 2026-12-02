// 设备配额与退役的行为测试。
//
// 背景（v2.1.6 真实故障）：服务端配额耗尽后返回 HTTP 200 + code=110 + 空 data，
// 而 isDeviceBlocked 只认 code===-1，判定为 false → 设备不退役 →
// 池子 83 台死 82 台后卡在最后一台 → 追更每本都"缺 2 章"却一章补不上。
//
// 这套测试守的就是「服务端换个错误码会不会又静默失效」。
import { isDeviceBlocked } from './core.mjs';

let pass = 0, fail = 0;
const ok = (n, c, extra = '') => {
  if (c) { pass++; console.log('  ✔ ' + n); }
  else { fail++; console.log('  ✘ ' + n + (extra ? '  → ' + extra : '')); }
};

const err = (over = {}) => ({ name: 'ApiError', status: 200, code: -1, body: '', path: '/x', ...over });

console.log('\n=== 配额耗尽判定 ===\n');

/* --- 1. 已知的配额耗尽形态必须被识别 --- */
ok('code=-1 + 空 body 判为配额耗尽', isDeviceBlocked(err()));
ok('code=110 + 空 data 判为配额耗尽（v2.1.5 漏判的那一个）',
  isDeviceBlocked(err({ code: 110, body: '{"code":110,"data":{},"message":"ERROR"}' })),
  '漏判这一个，整池设备退役不掉，追更会完全失效');
ok('code=110 无 body 也判为耗尽', isDeviceBlocked(err({ code: 110, body: '' })));
ok('code=110 + data=null 判为耗尽',
  isDeviceBlocked(err({ code: 110, body: '{"code":110,"data":null,"message":"ERROR"}' })));
ok('其它非零码 + 空 data 判为耗尽（服务端换码也能兜住）',
  isDeviceBlocked(err({ code: 42, body: '{"code":42,"data":{},"message":"x"}' })));

/* --- 2. 不该误判的情况 --- */
ok('HTTP 404 不算配额问题', !isDeviceBlocked(err({ status: 404 })), '这是接口不存在，换设备也没用');
ok('HTTP 500 不算配额问题', !isDeviceBlocked(err({ status: 500 })));
ok('空错误对象不算', !isDeviceBlocked(null) && !isDeviceBlocked(undefined));
ok('非 JSON body 不算', !isDeviceBlocked(err({ code: 7, body: '<html>502</html>' })));
ok('code=0 且 data 有内容不算',
  !isDeviceBlocked(err({ code: 0, body: '{"code":0,"data":{"content":"正文"}}' })));
ok('非零码但 data 有内容不算（真实业务错误，重试无益）',
  !isDeviceBlocked(err({ code: 5, body: '{"code":5,"data":{"reason":"locked"},"message":"锁定"}' })));

console.log('\n=== 设备分配分散 ===\n');

// 不发真实网络请求，直接看实现语义。
// （acquire 会创建真实设备，测试里不调它，避免污染设备池）
const coreSrc = (await import('node:fs')).readFileSync(new URL('./core.mjs', import.meta.url), 'utf8');
ok('acquire 选「用得最少」而非第一台可用',
  /for \(const d of this\.#state\.devices\)[\s\S]{0,200}d\.used < ok\.used/.test(coreSrc),
  '用 find 取首台会让 3 个 worker 全挤在一台上，那台一坏整批陪葬');

console.log('\n=== 章节重试与配额退役分开计数 ===\n');

ok('配额耗尽的重试计数独立于普通错误',
  /quotaTries/.test(coreSrc) && /tries/.test(coreSrc),
  '共用 tries 会让一台坏设备试 3 次就把章节判死');
ok('配额耗尽时先退役再换设备',
  /isDeviceBlocked\(e\)\) \{[\s\S]{0,400}pool\.retire\(slot\)/.test(coreSrc));

console.log(`\n通过 ${pass}  失败 ${fail}`);
console.log(fail === 0 ? 'DEVICE_POOL_OK' : 'DEVICE_POOL_FAIL');
process.exit(fail === 0 ? 0 : 1);