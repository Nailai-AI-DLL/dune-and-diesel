// 用真的 Chrome 檢查已發佈的試玩版:能打開、能開始、能暫停、重新整理後能繼續,且沒有錯誤。用法:node scripts/playcheck.mjs <網址> [截圖資料夾]
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url, out] = process.argv.slice(2);
if (!url) throw new Error('請指定網址');
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', CDP = 9339;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), dir = mkdtempSync(join(tmpdir(), 'excavator-play-'));
const child = spawn(chrome, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${dir}`, '--no-first-run', '--window-size=1280,800', '--use-angle=metal', '--enable-unsafe-webgpu', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
let failed = 0;
const check = (name, ok, more = '') => { if (!ok) failed++; console.log(ok ? '通過' : '失敗', name, more); };
try {
  let page;
  for (let i = 0; i < 50 && !page; i++) { await sleep(200); page = await fetch(`http://127.0.0.1:${CDP}/json`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); }
  const ws = new WebSocket(page.webSocketDebuggerUrl), problems = []; await new Promise((r) => { ws.onopen = r; });
  let id = 0; const waiting = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data), q = m.params;
    if (m.id) { waiting.get(m.id)?.(m.result); waiting.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') problems.push(q.exceptionDetails.exception?.description ?? q.exceptionDetails.text);
    else if (m.method === 'Runtime.consoleAPICalled' && q.type === 'error') problems.push(q.args.map((a) => a.value ?? a.description).join(' '));
    else if (m.method === 'Network.responseReceived' && q.response.status >= 400) problems.push(`${q.response.status} ${q.response.url}`);
  };
  const call = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => (await call('Runtime.evaluate', { expression, returnByValue: true }))?.result?.value;
  const until = async (expression) => { for (let i = 0; i < 150; i++) { if (await run(expression)) return true; await sleep(200); } return false; };
  const esc = async () => { for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, code: 'Escape', key: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(300); };
  const picture = async (name) => { if (!out) return; mkdirSync(out, { recursive: true }); writeFileSync(join(out, `${name}.jpg`), Buffer.from((await call('Page.captureScreenshot', { format: 'jpeg', quality: 80 })).data, 'base64')); };
  for (const d of ['Runtime', 'Network', 'Page']) await call(`${d}.enable`);
  const nav = `document.querySelector('.menu.home nav button')`;

  await call('Page.navigate', { url });
  check('首頁出現', await until(`!!${nav}`), await run('document.title')); check('沒玩過時不會出現繼續', await run(`${nav}.textContent`) === 'Start digging'); await sleep(800); await picture('home');
  await run(`${nav}.click()`); check('選機具', await until(`!!document.querySelector('.menu.select .main')`));
  await run(`document.querySelector('.menu.select .main').click()`); check('開始操作', await until(`!!document.querySelector('.hints:not([hidden])')`)); await sleep(1500);
  // 放下大臂、收回小臂真的動一下;沒有變動就不會有存檔
  const hold = async (code, ms) => { const o = { code, key: code.slice(-1).toLowerCase(), windowsVirtualKeyCode: code.charCodeAt(3) }; await call('Input.dispatchKeyEvent', { type: 'keyDown', ...o }); await sleep(ms); await call('Input.dispatchKeyEvent', { type: 'keyUp', ...o }); };
  await hold('KeyI', 2500); await hold('KeyS', 1500); await sleep(2500); await picture('play');
  await esc(); check('暫停', await run(`!!document.querySelector('.menu.pause')`));
  await call('Page.reload'); await sleep(500); check('重新整理後可以繼續', await until(`${nav}?.textContent==='Continue'`));
  check('沒有錯誤', !problems.length, problems.slice(0, 5).join(' | '));
  ws.close();
} finally {
  const gone = new Promise((r) => child.once('exit', r)); child.kill(); await gone;
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(failed ? `${failed} 項失敗` : '全部通過'); process.exitCode = failed ? 1 : 0;
