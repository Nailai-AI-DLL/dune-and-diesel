// 用真的 Chrome 檢查地形自動保存:立刻重新整理、定時存、關掉瀏覽器再開、兩個分頁、恢復原始地形。用法:node scripts/savecheck.mjs [查詢字串]
// 使用全新的暫存瀏覽器設定檔,不會碰到你自己的進度。沿用已在執行的 5199 開發伺服器,沒有才自己啟動。
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const query = process.argv[2] ?? '', WEB = Number(process.env.WEB ?? 5199), CDP = Number(process.env.CDP ?? 9335), URL_ = `http://localhost:${WEB}/?play&lang=zh-Hant&${query}`;
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), alive = () => fetch(`http://localhost:${WEB}/`).then((r) => r.ok).catch(() => false);
const api = (path, method = 'GET') => fetch(`http://127.0.0.1:${CDP}/json${path}`, { method }).then((r) => r.json());
const server = await alive() ? null : spawn('npx', ['vite', '--port', String(WEB), '--strictPort'], { stdio: 'ignore', detached: true });
const dir = mkdtempSync(join(tmpdir(), 'excavator-save-'));
let child, failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? '通過' : '失敗'} ${name} ${detail}`); if (!ok) failed++; };
/** 連上一個分頁 */
async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl), waiting = new Map(); let id = 0;
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { waiting.get(m.id)?.(m.result ?? m); waiting.delete(m.id); } else if (m.method === 'Runtime.exceptionThrown') check('頁面沒有錯誤', false, m.params.exceptionDetails.exception?.description); };
  const call = (method, params = {}) => new Promise((ok, no) => { waiting.set(++id, ok); setTimeout(() => no(new Error(`${method} 逾時`)), 15000).unref(); ws.send(JSON.stringify({ id, method, params })); });
  await call('Runtime.enable'); await call('Page.enable');
  const run = async (expression) => { const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result?.value; };
  const ready = async () => { for (let i = 0; i < 100; i++) { await sleep(150); if (await run('!!window.__game').catch(() => false)) return; } throw new Error('遊戲沒有啟動'); };
  const reload = async () => { await run('delete window.__game,window.__old=1'); await call('Page.reload'); for (let i = 0; i < 50 && await run('window.__old').catch(() => 1); i++) await sleep(50); await ready(); };
  return { call, run, ready, reload, close: () => ws.close() };
}
async function launch() {
  child = spawn(chrome, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${dir}`, '--no-first-run', '--window-size=1000,700', '--use-angle=metal', '--enable-unsafe-webgpu', '--mute-audio', URL_], { stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { await sleep(200); const t = await api('').then((l) => l.find((x) => x.type === 'page' && x.url.includes(String(WEB)))).catch(() => null); if (t) { const p = await connect(t); await p.ready(); return p; } }
  throw new Error('Chrome 沒有啟動');
}
const quit = async () => { const gone = new Promise((r) => child.once('exit', r)); child.kill(); await gone; };
const dig = (x, z, y, r = 2) => `{const t=__game.site.terrain;for(let a=${x}-${r};a<${x}+${r};a+=.25)for(let b=${z}-${r};b<${z}+${r};b+=.25)t.cut(a,b,${y})} 0`;
const depth = (x, z) => `__game.site.terrain.topAt(${x},${z})`, note = `document.querySelector('.note').textContent`;
try {
  for (let i = 0; i < 50 && !await alive(); i++) await sleep(200);
  let p = await launch();
  const natural = await p.run(depth(12, 14)), total = 'JSON.stringify([__game.site.terrain.unsaved.size])';
  check('第一次開啟是原始地形', JSON.parse(await p.run(total))[0] === 0);

  await p.run(dig(12, 14, -2)); await p.run(`Object.assign(__game.site.truck,{load:7,mix:.5});window.dispatchEvent(new KeyboardEvent('keydown',{code:'Digit3'}));window.dispatchEvent(new KeyboardEvent('keyup',{code:'Digit3'}))`);
  await sleep(100); await p.reload();
  let d = await p.run(depth(12, 14));
  check('挖完立刻重新整理,坑還在', d < natural - 1.5, `${natural.toFixed(2)} → ${d.toFixed(2)}`);
  check('載土與目前機具也還在', await p.run(`Math.abs(__game.site.truck.load-7)<.01&&__game.active==='dozer'`)); check('顯示已接續', (await p.run(note)).includes('已接續'));

  // 濕地:灑過水的地方重新整理後還是濕的,過了很久才開也不會突然變乾
  await p.run(`{const t=__game.site.terrain;for(let i=0;i<60;i++)t.moisten(0,12,0,6,2,5,.2)} 0`); const damp = await p.run('__game.site.terrain.wetAt(0,12)'); await p.reload();
  const later = await p.run('__game.site.terrain.wetAt(0,12)'); check('灑濕的地面重新整理後還是濕的', damp > 0.95 && later > damp - 0.1 && later <= damp, `${damp.toFixed(3)} → ${later.toFixed(3)}`);

  // 敲碎的岩石:重新整理後還是碎的
  await p.run('__game.site.terrain.shatter(21,19,1.2,.45);0'); const broken = await p.run('__game.site.terrain.rockAt(21,19)'); await p.reload(); check('敲碎的岩石重新整理後還是碎的', Math.abs(await p.run('__game.site.terrain.rockAt(21,19)') - broken) < 1e-4 && broken < await p.run('__game.site.terrain.firstRock[__game.site.terrain.index(21,19)]') - .3);

  // 吊在半空中的水管與搬走的鋼梁:重新整理後都還在原處
  await p.run(`{const s=__game.site,c=s.crane,i=s.yard.items[3];Object.assign(i,{x:c.hookX,z:c.hookZ,y:c.hookY-1.95});c.held=3;Object.assign(s.yard.items[8],{x:-10,z:-20,y:.2});s.yard.load(s.yard.items)}`); await sleep(3000);
  const cargo = 'JSON.stringify([__game.site.crane.held,...__game.site.yard.items.flatMap((c)=>[c.x,c.y,c.z].map((n)=>+n.toFixed(2)))])', hung = await p.run(cargo); await p.run('__game.autosave.flush()'); await p.reload(); await sleep(1000); check('吊著的水管與搬走的鋼梁,重新整理後仍在原處', hung === await p.run(cargo) && JSON.parse(hung)[0] === 3 && JSON.parse(hung)[11] > 1, hung.slice(0, 60));

  // 壓路機、平地機、灑水車、破碎錘與吊車出現之前的存檔:拿掉它們再重新整理,進度仍要接得回來
  // 拆到一半的建物:重新整理後缺口與地上的水泥塊都在
  await p.run(`{const g=__game,w=g.site.wrecker;g.menu.host.play('wrecker');}`); await p.run(`for(const pull of [1,0])for(let i=0;i<(pull?180:900);i++)__game.site.step({stick:0,swing:0,boom:0,bucket:0,drive:0,turn:0},1/60,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,{drive:0,turn:0,swing:0,boom:0,hoist:0,pull})`); await sleep(500);
  const rubble = `JSON.stringify([__game.site.wall.pieces.filter((b)=>b.fixed).length,...__game.site.wall.pieces.filter((b)=>!b.fixed).map((b)=>[b.x,b.y,b.z].map((n)=>+n.toFixed(1)))])`, broke = await p.run(rubble); await p.run('__game.autosave.flush()'); await p.reload(); await sleep(1000); check('拆到一半的建物與地上的水泥塊,重新整理後仍在原處', broke === await p.run(rubble) && JSON.parse(broke)[0] < 190 && JSON.parse(broke).length > 2, broke.slice(0, 60)); await p.run(`__game.menu.host.play('dozer')`); await sleep(300);
  await p.run('__game.autosave.flush()'); await p.run(`(async()=>{__game.autosave.flush=async()=>{};const db=await new Promise((ok)=>{const r=indexedDB.open('excavator-site');r.onsuccess=()=>ok(r.result)}),t=db.transaction('now','readwrite'),s=t.objectStore('now');const v=await new Promise((ok)=>{const r=s.get('state');r.onsuccess=()=>ok(r.result)});delete v.site.fleet.roller;delete v.site.fleet.grader;delete v.site.fleet.tanker;delete v.site.fleet.breaker;delete v.site.fleet.crane;delete v.site.cargo;delete v.site.fleet.wrecker;delete v.site.wall;delete v.site.dried;await new Promise((ok)=>{const c=s.openCursor();c.onsuccess=()=>{const q=c.result;if(!q)return ok();if(q.value.wet){delete q.value.wet;q.update(q.value)}q.continue()}});s.put(v,'state');await new Promise((ok)=>{t.oncomplete=ok});db.close()})()`);
  await p.reload(); check('加入壓路機、平地機、灑水車、破碎錘、吊車與破壞球之前的存檔仍可接續', await p.run(`${depth(12, 14)}<${natural}-1.5&&__game.active==='dozer'&&Number.isFinite(__game.site.roller.x)&&Number.isFinite(__game.site.grader.x)&&Number.isFinite(__game.site.tanker.x)&&Number.isFinite(__game.site.breaker.x)&&Number.isFinite(__game.site.crane.x)&&__game.site.crane.held===-1&&Number.isFinite(__game.site.wrecker.x)&&__game.site.wall.pieces.filter((b)=>b.fixed).length===190&&__game.site.yard.items.length===9&&__game.site.terrain.wetAt(0,12)===0`) && (await p.run(note)).includes('已接續'));

  await p.run(dig(-14, 16, -2)); await sleep(3000);
  // 強制結束,頁面沒有機會存,只能靠定時保存
  child.kill('SIGKILL'); await sleep(500); p.close(); p = await launch();
  d = await p.run(depth(-14, 16)); check('瀏覽器被強制結束後再開,坑還在', d < -1, d.toFixed(2));

  const tab = await api(`/new?${encodeURIComponent(URL_)}`, 'PUT'), other = await connect(tab); await other.ready();
  const warned = await other.run(`document.querySelector('.alert').textContent`); check('第二個分頁說明不會保存', warned.includes('不會保存'), warned);
  await other.run(dig(20, -10, -2)); await sleep(3000); await fetch(`http://127.0.0.1:${CDP}/json/close/${tab.id}`); await sleep(500); await p.call('Page.bringToFront');
  await p.reload(); check('第二個分頁沒有蓋掉進度', await p.run(`__game.site.terrain.hardAt(20,-10)>-1.9&&${depth(-14, 16)}<-1`));

  await p.run(`[...document.querySelectorAll('.tuning footer button')][0].click()`); await p.run(`document.querySelector('.tuning footer button').click()`); await sleep(900);
  check('只按一次、或連點兩下都不會清除', await p.run(`${depth(-14, 16)}<-1&&document.querySelector('.tuning footer button').textContent.includes('再按一次')`));
  await p.run(`window.__old=1;document.querySelector('.tuning footer button').click()`);
  for (let i = 0; i < 60 && await p.run('window.__old').catch(() => 1); i++) await sleep(100); await p.ready();
  check('恢復原始地形', JSON.parse(await p.run(total))[0] === 0 && Math.abs(await p.run(depth(12, 14)) - natural) < 0.01);
  // 幾乎挖遍全場:每次換一個深度,立刻重新整理或關掉分頁
  let kept = 0;
  for (let k = 1; k <= 6; k++) { await p.run(dig(0, 0, -k / 2, 50)); await sleep(50); await p.reload(); if (Math.abs(await p.run('__game.site.terrain.hardAt(30,-30)') + k / 2) < 0.01) kept++; }
  check('大範圍挖完立刻重新整理', kept === 6, `${kept}/6`);
  kept = 0;
  for (let k = 7; k <= 10; k++) {
    await p.run(dig(0, 0, -k / 2, 50)); await sleep(50);
    const [old] = (await api('')).filter((t) => t.type === 'page' && t.url.includes(String(WEB))), blank = await api('/new?about:blank', 'PUT');
    // 使用者關分頁的方式:會通知頁面
    p.call('Page.close').catch(() => {}); for (let i = 0; i < 50 && (await api('')).some((t) => t.id === old.id); i++) await sleep(50); p.close();
    p = await connect(await api(`/new?${encodeURIComponent(URL_)}`, 'PUT')); await p.ready(); await fetch(`http://127.0.0.1:${CDP}/json/close/${blank.id}`);
    if (Math.abs(await p.run('__game.site.terrain.hardAt(30,-30)') + k / 2) < 0.01) kept++;
  }
  check('大範圍挖完立刻關掉分頁', kept === 4, `${kept}/4`);
  const cost = await p.run(`(()=>{const t=__game.site.terrain;t.takeUnsaved();for(let x=-50;x<50;x+=.25)for(let z=-50;z<50;z+=.25)t.cut(x,z,-5.5);const a=performance.now(),tiles=t.takeUnsaved();__game.site.save();const b=performance.now()-a;for(const q of tiles)t.unsaved.add(q.key);return [b,tiles.length]})()`);
  check('全場同時變動時,準備一次存檔不到 12 毫秒', cost[0] < 12, `${cost[0].toFixed(1)} ms、${cost[1]} 塊`);

  // 資料庫完全不回應時仍要能玩,而且不能蓋掉舊進度
  await p.run('__game.autosave.flush()'); const before = await p.run('__game.site.terrain.hardAt(30,-30)');
  const { identifier } = await p.call('Page.addScriptToEvaluateOnNewDocument', { source: 'IDBFactory.prototype.open=()=>({})' });
  await p.reload(); check('資料庫不回應時仍可遊玩並持續提醒', await p.run(`!document.querySelector('.alert').hidden&&__game.autosave===null`), await p.run(`document.querySelector('.alert').textContent`));
  await p.run(dig(0, 0, -1)); await sleep(2500); await p.call('Page.removeScriptToEvaluateOnNewDocument', { identifier }); await p.reload();
  check('資料庫恢復後舊進度還在', Math.abs(await p.run('__game.site.terrain.hardAt(30,-30)') - before) < 0.01 && before < -4);
  p.close(); await quit();
} finally {
  if (child && child.exitCode === null && child.signalCode === null) await quit();
  if (server && server.exitCode === null) process.kill(-server.pid);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(failed ? `${failed} 項失敗` : '全部通過'); process.exitCode = failed ? 1 : 0;
