// 验证单实例：连续启动两次，第二次应复用已有实例而不是抢占新端口
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { HERE, cleanEnv } from './test-env.mjs';

// 用独立的实例记录文件，不碰用户真实的 .cache/instance.json ——
// 否则自检会把正在使用的窗口关联记录删掉/改掉，下次双击可能接到错误端口。
const env = cleanEnv();
env.FANQIE_INSTANCE = '.cache/instance-selftest.json';
env.FANQIE_IDENTITY = '.cache/identity-test.json';
env.FANQIE_ICON = '.cache/app-test.ico';
env.FANQIE_ICON_PNG = '.cache/app-test.png';
const INST = join(HERE, '.cache', 'instance-selftest.json');

const sleep = ms => new Promise(r => setTimeout(r, ms));

function readInst() {
  try { return JSON.parse(readFileSync(INST, 'utf8')); } catch { return null; }
}

async function ping(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(1200) });
    if (!r.ok) return null;
    const d = await r.json();
    return d && d.app === 'fanqie-reader' ? d : null;
  } catch { return null; }
}

/** 起一个服务，等到它真的监听（或失败）再返回。不靠盲等固定时长。
 *  用 --foreground 关掉"父进程拉子进程后自退"的脱离机制，
 *  否则进程会按设计正常退出，测试分不清"脱离了"和"失败了"。 */
function startServer(extraArgs = []) {
  return new Promise(resolve => {
    const p = spawn(process.execPath, [join(HERE, 'server.mjs'), '--no-open', '--foreground', ...extraArgs], {
      cwd: HERE, stdio: ['ignore', 'pipe', 'pipe'], env,
    });
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { out += d; });
    p.on('exit', code => resolve({ p, out, code, exited: true }));

    // 最多等 6 秒；服务起来后会打印 URL
    (async () => {
      for (let i = 0; i < 30; i++) {
        await sleep(200);
        const m = /http:\/\/127\.0\.0\.1:(\d+)\//.exec(out);
        if (m) { resolve({ p, out, port: Number(m[1]), exited: false }); return; }
        if (p.exitCode !== null) { resolve({ p, out, code: p.exitCode, exited: true }); return; }
      }
      resolve({ p, out, exited: false, timeout: true });
    })();
  });
}

/* ---------- 准备：清掉可能残留的死记录 ---------- */
// 上次测试若被中断，instance.json 会留着一个已死进程的端口。
// 不清掉的话这次启动会去 probe 那个端口、失败、然后自己开一个新服务 ——
// 看起来像是"单实例失效"，其实只是脏数据。
const stale = readInst();
if (stale) {
  const alive = await ping(stale.port);
  if (!alive) {
    console.log(`清理残留实例记录（port=${stale.port} pid=${stale.pid} 已不在）`);
    try { unlinkSync(INST); } catch {}
  } else {
    console.log('已有服务在运行，先停掉它再测');
    try { process.kill(stale.pid); } catch {}
    for (let i = 0; i < 15; i++) { await sleep(200); if (!(await ping(stale.port))) break; }
    try { unlinkSync(INST); } catch {}
  }
}

let pass = 0, fail = 0;
const ok = (n, c, extra = '') => {
  if (c) { pass++; console.log('  ✔ ' + n); }
  else { fail++; console.log('  ✘ ' + n + (extra ? '  → ' + extra : '')); }
};

console.log('\n=== 单实例复用 ===\n');

/* ---------- 第一次：冷启动 ---------- */
const first = await startServer();
ok('第一次启动成功', !first.exited && !!first.port, first.out.trim().slice(-200));
const port1 = first.port || (readInst() || {}).port;
const inst1 = readInst();
ok('写入实例记录', !!inst1 && inst1.port === port1, JSON.stringify(inst1));
ok('端口是固定的 47887', port1 === 47887, '实际 ' + port1);

/* ---------- 第二次：应复用 ---------- */
const second = await startServer();
ok('第二次启动后自行退出（没抢占）', second.exited, 'out=' + second.out.trim().slice(-200));

const inst2 = readInst();
ok('实例记录没被改写', !!inst2 && inst2.port === port1 && inst2.pid === inst1.pid,
  `之前 port=${inst1 && inst1.port} pid=${inst1 && inst1.pid}，之后 port=${inst2 && inst2.port} pid=${inst2 && inst2.pid}`);

const still = await ping(port1);
ok('原实例仍在服务', !!still, 'ping 失败');

/* ---------- 收尾 ---------- */
try { first.p.kill(); } catch {}
for (let i = 0; i < 15; i++) { await sleep(200); if (!(await ping(port1))) break; }
try { unlinkSync(INST); } catch {}

console.log(`\n通过 ${pass}  失败 ${fail}`);
if (fail === 0) console.log('REUSE_OK  第二次启动复用了已有实例');
else console.log('REUSE_FAIL');
process.exit(fail === 0 ? 0 : 1);