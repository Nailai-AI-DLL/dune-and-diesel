// 用真的 Chrome 檢查匯出與匯入:下載檔案、在全新的瀏覽器匯入、確認後才蓋掉、壞檔案不動現有工地。用法:node scripts/filecheck.mjs [截圖資料夾]
// 使用全新的暫存瀏覽器設定檔,不會碰到你自己的進度。需要 5199 開發伺服器正在執行(可用 WEB= 改埠號)。
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const WEB = Number(process.env.WEB ?? 5199), CDP = Number(process.env.CDP ?? 9341), URL_ = `http://localhost:${WEB}/?lang=zh-Hant`, shots = process.argv[2];
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = mkdtempSync(join(tmpdir(), 'excavator-file-')), files = join(root, 'files'); mkdirSync(files);
let child, failed = 0;
const check = (name, ok, more = '') => { console.log(ok ? '通過' : '失敗', name, more); if (!ok) failed++; };
/** 用指定的設定檔開一個瀏覽器 */
async function launch(profile) {
  child = spawn(chrome, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${join(root, profile)}`, '--no-first-run', '--window-size=1280,800', '--use-angle=metal', '--enable-unsafe-webgpu', '--mute-audio', URL_], { stdio: 'ignore' });
  let page; for (let i = 0; i < 60 && !page; i++) { await sleep(200); page = await fetch(`http://127.0.0.1:${CDP}/json`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page' && t.url.includes(String(WEB)))).catch(() => null); }
  const ws = new WebSocket(page.webSocketDebuggerUrl), waiting = new Map(); let id = 0, chosen = null; await new Promise((r) => { ws.onopen = r; });
  const call = (method, params = {}) => new Promise((ok, no) => { waiting.set(++id, ok); setTimeout(() => no(new Error(`${method} 逾時`)), 15000).unref(); ws.send(JSON.stringify({ id, method, params })); });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { waiting.get(m.id)?.(m.result ?? m); waiting.delete(m.id); }
    else if (m.method === 'Page.fileChooserOpened') void call('DOM.setFileInputFiles', { files: [chosen], backendNodeId: m.params.backendNodeId });
    else if (m.method === 'Runtime.exceptionThrown') check('頁面沒有錯誤', false, m.params.exceptionDetails.exception?.description);
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') check('主控台沒有錯誤', false, m.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  await call('Runtime.enable'); await call('Page.enable'); await call('DOM.enable'); await call('Page.setInterceptFileChooserDialog', { enabled: true }); await call('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: files });
  const run = async (expression) => { const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result?.value; };
  const until = async (expression) => { for (let i = 0; i < 150; i++) { if (await run(expression).catch(() => false)) return true; await sleep(100); } return false; };
  /** 用滑鼠真的點下寫著這些字的按鈕;選檔案需要真的點擊 */
  const click = async (text) => {
    const at = await run(`(()=>{const b=[...document.querySelectorAll('.menu button')].find((b)=>b.textContent===${JSON.stringify(text)});if(!b)return null;b.scrollIntoView();const r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
    if (!at) throw new Error(`找不到按鈕 ${text}`); for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 }); await sleep(250);
  };
  const picture = async (name) => { if (shots) { mkdirSync(shots, { recursive: true }); writeFileSync(join(shots, `${name}.jpg`), Buffer.from((await call('Page.captureScreenshot', { format: 'jpeg', quality: 80 })).data, 'base64')); } };
  if (!await until('!!window.__game')) throw new Error('遊戲沒有啟動');
  return { run, until, click, picture, choose: (f) => { chosen = f; }, call, mark: () => run('window.__old=1'), again: async () => await until('!window.__old&&!!window.__game'), quit: async () => { ws.close(); const gone = new Promise((r) => child.once('exit', r)); child.kill(); await gone; } };
}
const dig = (x, z) => `{const t=__game.site.terrain;for(let a=${x}-2;a<${x}+2;a+=.25)for(let b=${z}-2;b<${z}+2;b+=.25)t.cut(a,b,-2)} 0`, depth = (x, z) => `__game.site.terrain.topAt(${x},${z})`, note = `document.querySelector('.note').hidden?'':document.querySelector('.note').textContent`, screen = '__game.menu.screen';
/** 每一格的高度,與載土、吊物、目前機具 */
const heights = `(()=>{const t=__game.site.terrain;return Array.from(t.hard,(v,i)=>+(v+t.loose[i]).toFixed(4))})()`, rest = `(()=>{const s=__game.site;return JSON.stringify([s.truck.load,s.dug,s.yard.items.map((c)=>+c.x.toFixed(2)),__game.active])})()`;
try {
  let p = await launch('a');
  await p.click('存檔備份'); check('還沒玩過時只有匯入', await p.run(`document.querySelectorAll('.menu nav button').length`) === 1 && (await p.run(`document.querySelector('.menu nav').textContent`)) === '從檔案匯入'); await p.click('返回');
  await p.run(`navigator.storage.persist=async()=>{window.__asked=(window.__asked||0)+1;return true};0`);
  await p.click('開始挖土'); check('只看選單時不申請保留', await p.run('window.__asked===undefined')); await p.click('開這一台'); await sleep(400);
  check('開始玩才申請不要自動清除', await p.run('window.__asked') === 1);
  await p.run(dig(12, 14)); await p.run('__game.site.truck.load=7;__game.site.dug=345;0'); await p.until('__game.site.terrain.activeCells===0'); await p.run(`__game.menu.open('pause')`); await p.click('存檔備份');
  check('瀏覽器答應後照實說明', (await p.run(`document.querySelector('.menu .fine').textContent`)).includes('已答應')); await p.picture('存檔畫面');
  const land = await p.run(heights), others = await p.run(rest); await p.click('匯出成檔案'); let name; for (let i = 0; i < 80 && !name; i++) { await sleep(100); name = readdirSync(files).find((f) => f.endsWith('.dune')); }
  const saved = join(files, name ?? ''); check('匯出會下載檔案並說明', !!name && /^dune-and-diesel-\d{14}\.dune$/.test(name) && (await p.run(note)) === '已匯出工地', name && `${(statSync(saved).size / 1024).toFixed(0)} KB`);
  await p.quit();

  p = await launch('b'); check('另一個瀏覽器沒有這個工地', await p.run(depth(12, 14)) > -1);
  await p.click('存檔備份'); p.choose(saved); await p.mark(); await p.click('從檔案匯入'); check('沒玩過時直接匯入並重新載入', await p.again()); check('說明已匯入', await p.until(`(${note})==='已匯入工地'`)); await p.picture('匯入之後');
  const now = await p.run(heights), worst = land.reduce((m, v, i) => Math.max(m, Math.abs(v - now[i])), 0); check('地形、載土、吊物與機具都和匯出時相同', worst < 0.01 && await p.run(rest) === others, `最大高度差 ${worst.toFixed(4)} 公尺`); check('首頁可以繼續', (await p.run(`document.querySelector('.menu nav button').textContent`)) === '繼續遊戲');
  await p.click('繼續遊戲'); await p.run(dig(-14, 16)); await p.run('__game.autosave.flush()'); await p.run(`__game.menu.open('pause')`); await p.click('存檔備份');

  const bad = join(root, '不是存檔.txt'); writeFileSync(bad, 'hello'); p.choose(bad); await p.click('從檔案匯入'); check('不能用的檔案會說明,工地不變', await p.until(`(${note}).includes('不能用')`) && await p.run(screen) === 'save' && await p.run(depth(-14, 16)) < -1);
  p.choose(saved); await p.click('從檔案匯入'); check('已有工地時先確認,預設停在保留', await p.until(`${screen}==='swap'`) && await p.run(`document.activeElement.textContent`) === '保留現在的工地' && (await p.run(`document.querySelector('.menu .lead').textContent`)).includes('345')); await p.picture('確認畫面');
  await p.click('保留現在的工地'); check('保留時工地不變', await p.run(screen) === 'save' && await p.run(depth(-14, 16)) < -1);
  await p.click('從檔案匯入'); await p.until(`${screen}==='swap'`); await p.mark(); await p.click('換成檔案裡的'); check('同一個檔案可以再選一次;確認後換成檔案裡的,舊的坑不見', await p.again() && await p.run(depth(-14, 16)) > -1 && await p.run(depth(12, 14)) < -1);
  await p.quit(); p = await launch('b'); check('關掉瀏覽器再開,仍是匯入的工地', await p.run(depth(12, 14)) < -1 && await p.run(depth(-14, 16)) > -1);

  // 讀不到原本的存檔時,匯入前要先問,不能無聲蓋掉
  const reload = async () => { await p.mark(); await p.call('Page.reload'); await p.again(); };
  await p.click('繼續遊戲'); await p.run(dig(-14, 16)); await p.run('__game.autosave.flush()');
  const { identifier } = await p.call('Page.addScriptToEvaluateOnNewDocument', { source: `IDBObjectStore.prototype.openCursor=()=>{throw new Error('讀不到')};navigator.storage.persist=async()=>{window.__asked=(window.__asked||0)+1;return false}` });
  p.choose(saved); await reload(); await p.click('存檔備份'); await p.click('從檔案匯入'); check('讀不到存檔時,匯入前先警告會永久蓋掉', await p.until(`${screen}==='swap'`) && (await p.run(`document.querySelector('.menu .lead').textContent`)).includes('永久蓋掉')); await p.click('保留現在的工地');
  await p.call('Page.removeScriptToEvaluateOnNewDocument', { identifier }); await reload(); check('保留後重新整理,原本的工地還在', await p.run(depth(-14, 16)) < -1);
  await p.run(`navigator.storage.persist=async()=>{window.__asked=(window.__asked||0)+1;return false};0`); for (let i = 0; i < 3; i++) { await p.run('__game.menu.host.play()'); await sleep(100); await p.run(`__game.menu.open('pause')`); } check('瀏覽器拒絕時,每次開啟頁面最多只申請一次', await p.run('window.__asked') === 1);
  await p.quit();
} finally { child?.kill(); await sleep(300); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
console.log(failed ? `${failed} 項失敗` : '全部通過'); process.exit(failed ? 1 : 0);
