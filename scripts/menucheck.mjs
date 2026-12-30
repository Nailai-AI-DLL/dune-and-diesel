// 用真的 Chrome 走一遍遊戲流程:首頁、選機具、操作、暫停、設定、拍照、回首頁、重新開始,以及五種語言的版面。用法:node scripts/menucheck.mjs [查詢字串] [截圖資料夾]
// 使用全新的暫存瀏覽器設定檔,不會碰到你自己的進度。沿用已在執行的 5199 開發伺服器,沒有才自己啟動。
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const query = process.argv[2] ?? '', WEB = Number(process.env.WEB ?? 5199), CDP = Number(process.env.CDP ?? 9337), URL_ = `http://localhost:${WEB}/?${query}`;
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), alive = () => fetch(`http://localhost:${WEB}/`).then((r) => r.ok).catch(() => false);
const api = (path, method = 'GET') => fetch(`http://127.0.0.1:${CDP}/json${path}`, { method }).then((r) => r.json());
const server = await alive() ? null : spawn('npx', ['vite', '--port', String(WEB), '--strictPort'], { stdio: 'ignore', detached: true });
const dir = mkdtempSync(join(tmpdir(), 'excavator-menu-'));
let child, failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? '通過' : '失敗'} ${name} ${detail}`); if (!ok) failed++; };
/** 連上一個分頁 */
async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl), waiting = new Map(); let id = 0;
  await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { waiting.get(m.id)?.(m.result ?? m); waiting.delete(m.id); } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') check('主控台沒有錯誤(含著色器)', false, m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300)); else if (m.method === 'Runtime.exceptionThrown') check('頁面沒有錯誤', false, m.params.exceptionDetails.exception?.description); };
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
const VK = { Escape: 27, ArrowDown: 40, ArrowUp: 38, ArrowRight: 39, ArrowLeft: 37, Enter: 13 };
const shots = process.argv[3];
try {
  for (let i = 0; i < 50 && !await alive(); i++) await sleep(200);
  let p = await launch();
  const press = async (code) => { const o = { code, key: code.replace(/^Key/, '').toLowerCase().replace(/^(escape|arrow.*|enter)$/, code), windowsVirtualKeyCode: VK[code] ?? code.charCodeAt(3), ...(code === 'Enter' ? { text: '\r' } : {}) }; await p.call('Input.dispatchKeyEvent', { type: 'keyDown', ...o }); await sleep(60); await p.call('Input.dispatchKeyEvent', { type: 'keyUp', ...o }); await sleep(120); };
  /** 第幾個選項;nav 為直列的主選單 */
  const nav = async (n) => { await p.run(`document.querySelectorAll('.menu nav button')[${n}].click()`); await sleep(250); };
  const at = (sel) => p.run(`document.querySelector(${JSON.stringify(sel)})?.textContent??''`), screen = () => p.run('__game.menu.screen'), click = async (sel) => { await p.run(`document.querySelector(${JSON.stringify(sel)}).click()`); await sleep(250); };
  const size = (width, height) => p.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const picture = async (name) => { if (!shots) return; mkdirSync(shots, { recursive: true }); const r = await p.call('Page.captureScreenshot', { format: 'jpeg', quality: 80 }); writeFileSync(join(shots, `${name}.jpg`), Buffer.from(r.data, 'base64')); };

  check('打開是英文首頁,名稱正確', await screen() === 'home' && await at('.menu h1') === 'Dune & Diesel' && await p.run('document.title==="Dune & Diesel"&&document.documentElement.lang==="en"') && (await at('.menu nav button')) === 'Start digging');
  const x0 = await p.run('__game.site.excavator.z'); await press('KeyW'); await sleep(200);
  check('首頁按鍵不會動到機具', await p.run('__game.site.excavator.z') === x0 && await p.run('document.querySelector(".hints").hidden'));
  await sleep(2500); await p.reload(); check('只看首頁不算玩過,不會出現繼續', await at('.menu nav button') === 'Start digging');

  await press('Enter'); check('選機具', await screen() === 'select');
  await press('ArrowRight'); check('方向鍵換機具', await at('.menu h2') === 'Dump truck' && await p.run('__game.active') === 'excavator');
  await press('Escape'); check('Esc 返回首頁', await screen() === 'home');
  await press('Enter'); await press('ArrowRight'); await press('ArrowRight'); await click('.menu .row .main'); await sleep(1500);
  check('開始後開的是選好的那台', await screen() === null && await p.run('__game.active') === 'dozer' && !await p.run('document.querySelector(".hints").hidden'));

  const move = 'JSON.stringify([__game.site.dozer.x,__game.site.dozer.z,__game.site.terrain.changes])';
  const parked = await p.run(move); await p.run(`window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyW'}))`); await sleep(900);
  await press('Escape'); const stopped = await p.run(move); await sleep(700);
  check('暫停時完全停住', await screen() === 'pause' && parked !== stopped && await p.run(move) === stopped);
  await press('Escape'); await sleep(900); const coast = await p.run(move); await sleep(600);
  check('繼續後不會自己往前開', await screen() === null && await p.run(move) === coast);

  await click('.open-menu'); check('按鈕也能開選單', await screen() === 'pause');
  await nav(2); check('拍照模式', await screen() === 'photo'); const yaw = await p.run('__game.rig.camera.position.x');
  await p.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: 500, y: 300, button: 'right', buttons: 2, clickCount: 1 }); for (let i = 1; i < 8; i++) await p.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 500 + i * 20, y: 300, button: 'right', buttons: 2 }); await p.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 640, y: 300, button: 'right', clickCount: 1 }); await sleep(200);
  check('拍照時可轉鏡頭', Math.abs(await p.run('__game.rig.camera.position.x') - yaw) > 0.5);
  await p.run(`window.__saved='';HTMLAnchorElement.prototype.click=function(){window.__saved=this.download;fetch(this.href).then(r=>r.blob()).then(createImageBitmap).then(b=>{const c=document.createElement('canvas');c.width=c.height=8;const x=c.getContext('2d');x.drawImage(b,0,0,8,8);window.__tone=new Set(x.getImageData(0,0,8,8).data).size})}`);
  await click('.menu .main'); await sleep(900); check('照片有內容', (await p.run('window.__saved')).startsWith('dune-and-diesel-') && await p.run('window.__tone') > 20, await p.run('window.__saved')); await press('Escape');

  await nav(6); check('離開回到首頁,出現繼續', await screen() === 'home' && await at('.menu nav button') === 'Continue');
  await nav(4); await p.run(`{const s=document.querySelector('.slide input');s.value=30;s.dispatchEvent(new Event('input'))} document.querySelectorAll('.fields .choice')[1].children[1].click()`); await click('.fields .choice button:nth-child(5)');
  check('設定立即生效', await p.run('document.documentElement.lang') === 'ko' && await at('.menu h2') === '설정' && Math.abs(await p.run('__game.tuning.target.audio.volume') - 0.3) < 1e-6);
  await p.reload(); check('重新整理後記得語言、操作方式與音量', await p.run(`document.documentElement.lang==='ko'&&__game.prefs.now.simple&&Math.abs(__game.tuning.target.audio.volume-.3)<1e-6`)); check('可以接著玩', await at('.menu nav button') === '이어하기');

  // 驗收時發現過的問題
  const down = (code, repeat = false) => p.run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{code:'${code}',key:'${code}',repeat:${repeat},bubbles:true,cancelable:true}))`);
  await p.run(`__game.menu.host.play('truck')`); await sleep(150); await press('Escape'); await p.run(`__game.menu.open('how')`);
  check('操作說明顯示目前的機具', await p.run(`document.querySelector('.menu .choice [aria-pressed=true]').textContent`) === '덤프트럭');
  await p.run(`__game.menu.open('home')`); check('按住 Enter 不會連續穿過畫面', await down('Enter', true) === false && await screen() === 'home');
  await p.run(`__game.prefs.set({muted:false});__game.menu.host.change({muted:true});__game.menu.open('settings');{const s=document.querySelector('.slide input');s.value=50;window.__s=s;s.dispatchEvent(new Event('input'))}`);
  check('靜音時調音量會恢復聲音,拖曳不中斷', await p.run(`!__game.sound.muted&&!__game.prefs.now.muted&&window.__s.isConnected&&document.querySelectorAll('.fields>div')[2].querySelector('button').getAttribute('aria-pressed')==='true'`));
  await p.run(`__game.menu.host.change({muted:true});__game.tuning.set('audio.volume',40)`); check('從調參面板調音量也會恢復聲音', await p.run('!__game.sound.muted&&!__game.prefs.now.muted'));
  const widths = []; for (const q of ['high', 'medium', 'low']) { await p.run(`__game.menu.host.change({quality:'${q}'})`); widths.push(await p.run(`document.querySelector('canvas').width`)); } await p.run(`__game.menu.host.change({quality:'high'})`);
  check('三種畫質的解析度不同', widths[0] > widths[1] && widths[1] > widths[2], widths.join());
  await p.run(`{const s=__game.site.truck;s.load=8;__game.menu.host.change({simple:true});__game.menu.host.play('truck')}`); await sleep(300);
  for (const type of ['mousePressed', 'mouseReleased']) await p.call('Input.dispatchMouseEvent', { type, x: 700, y: 300, button: 'right', buttons: type === 'mousePressed' ? 2 : 0, clickCount: 1 }); await sleep(700);
  await press('Escape'); const bed = await p.run('__game.site.truck.bed'); await sleep(300); await press('Escape'); await sleep(900);
  check('升斗途中暫停,繼續後接著倒', bed > 0.02 && await p.run('__game.site.truck.bed') > bed, `${bed} → ${await p.run('__game.site.truck.bed')}`);

  // 壓路機:真的按鍵操作,壓過的鬆土變硬;換到別台後停止振動
  await p.run(`{__game.menu.host.change({simple:false});const g=__game.site,r=g.roller;Object.assign(g.truck,{x:35});for(let k=0;k<60;k++)g.terrain.deposit(r.x,r.z+3+k*.1,.12,1,1)}`);
  const key = (type, code) => p.run(`window.dispatchEvent(new KeyboardEvent('${type}',{code:'${code}'}))`), rolled = '__game.site.terrain.packed.filter((v)=>v>0).length';
  await key('keydown', 'Digit5'); await key('keyup', 'Digit5'); await sleep(200); await key('keydown', 'KeyI'); await sleep(150); await key('keyup', 'KeyI'); await key('keydown', 'KeyW'); await sleep(3500); await key('keyup', 'KeyW');
  check('5 換到壓路機,I 振動、W 前進會壓實鬆土', await p.run(`__game.active==='roller'&&__game.site.roller.shaking&&__game.feel.now.buzz>0&&${rolled}>50`), `${await p.run(rolled)} 格`); await picture('roller');
  await p.run('__game.menu.host.home()'); await sleep(900); check('振動中回首頁,壓路機停止振動', await p.run('__game.site.roller.buzz===0')); await p.run(`__game.menu.host.play('roller')`); await key('keydown', 'KeyI'); await sleep(400); await key('keyup', 'KeyI');
  await key('keydown', 'KeyE'); await key('keyup', 'KeyE'); await sleep(900); check('換到下一台後,壓路機停止振動', await p.run(`__game.active==='grader'&&__game.site.roller.buzz===0`));

  // 平地機:真的按鍵操作,刮平土堆;滑鼠模式按住左鍵放刀、點右鍵換邊
  await p.run(`{const g=__game.site,r=g.grader;for(let k=0;k<60;k++)g.terrain.deposit(r.x,r.z+5+k*.1,.06,1,1)}`); await sleep(600);
  const tall = `(()=>{const g=__game.site,q=window.__at??={x:g.grader.x,z:g.grader.z};let m=0;for(let k=5;k<9;k+=.25)m=Math.max(m,g.terrain.raised(q.x,q.z+k));return m})()`, high = await p.run(tall);
  await key('keydown', 'Digit6'); await key('keyup', 'Digit6'); await key('keydown', 'KeyI'); await sleep(700); await key('keyup', 'KeyI'); await sleep(300); await key('keydown', 'KeyW'); await sleep(7500); await key('keyup', 'KeyW');
  const flat = await p.run(tall); check('6 換到平地機,I 放刀、W 前進會刮平土堆', await p.run(`__game.active==='grader'&&__game.site.grader.travel>8`) && flat < high * 0.6, `${high.toFixed(2)} → ${flat.toFixed(2)} 公尺`); await picture('grader');
  await key('keydown', 'KeyL'); await sleep(900); await key('keyup', 'KeyL'); check('L 讓土改往右排', await p.run('__game.site.grader.angle<0.1'));
  await key('keydown', 'KeyL'); await sleep(900); await key('keyup', 'KeyL'); await p.run('__game.menu.host.change({simple:true})'); const side = await p.run('__game.site.grader.angle'); await sleep(1800); check('滑鼠模式放開左鍵時刀升起,排土方向沿用原本的', await p.run('__game.site.grader.lift>0.3&&__game.site.grader.angle<-0.3'), side.toFixed(2));
  const mouse = (type, button) => p.run(`document.querySelector('canvas').dispatchEvent(new (${type.startsWith('mouse') ? 'MouseEvent' : 'PointerEvent'})('${type}',{button:${button},buttons:${type.endsWith('down') ? (button ? 2 : 1) : 0},pointerId:1,clientX:500,clientY:400,bubbles:true}))`);
  const before = await p.run('__game.site.grader.angle'); await mouse('mousedown', 2); await mouse('mouseup', 2); await sleep(2200); check('滑鼠模式點右鍵換邊排土', before * await p.run('__game.site.grader.angle') < 0, `${side.toFixed(2)}、${before.toFixed(2)} → ${(await p.run('__game.site.grader.angle')).toFixed(2)}`);
  // 換邊後重新整理並繼續,排土方向不變
  await mouse('mousedown', 2); await mouse('mouseup', 2); await sleep(2200); const kept = await p.run('__game.site.grader.angle'); await p.run('__game.autosave.flush()'); await p.reload(); await p.run('__game.menu.host.play()'); await sleep(2500);
  check('滑鼠模式換邊後重新整理,刀不會自己轉回去', kept < -0.3 && await p.run(`__game.active==='grader'&&__game.site.grader.angle<-0.3`), `${kept.toFixed(2)} → ${(await p.run('__game.site.grader.angle')).toFixed(2)}`);
  await mouse('pointerdown', 0); await sleep(1500); check('滑鼠模式按住左鍵放刀', await p.run('Math.abs(__game.site.grader.lift)<0.03')); await p.run('__game.menu.host.home()'); await sleep(1200); await mouse('pointerup', 0);
  await p.run('__game.menu.host.change({simple:false})'); await p.run(`__game.menu.host.play('grader')`); await sleep(400); await key('keydown', 'KeyE'); await key('keyup', 'KeyE'); await sleep(300); check('平地機的下一台是灑水車', await p.run(`__game.active==='tanker'`));

  // 灑水車:真的按鍵操作,放開右手維持灑水;換車、回首頁都會停
  const wet = '__game.site.terrain.wet.filter((v)=>v>__game.site.terrain.dried+.3).length', tap = async (code, ms = 100) => { await key('keydown', code); await sleep(ms); await key('keyup', code); };
  await tap('KeyE'); await sleep(300); check('灑水車的下一台是破碎錘', await p.run(`__game.active==='breaker'`)); await tap('KeyE'); await sleep(300); check('破碎錘的下一台是吊車', await p.run(`__game.active==='crane'`)); await tap('KeyE'); await sleep(300); check('吊車的下一台是破壞球', await p.run(`__game.active==='wrecker'`)); await tap('KeyE'); await sleep(300); check('破壞球的下一台回到挖土機', await p.run(`__game.active==='excavator'`));
  await tap('Digit7'); await sleep(300); await tap('KeyI', 150); await tap('KeyW', 3000);
  check('7 換到灑水車,I 灑水、W 前進會灑濕地面', await p.run(`__game.active==='tanker'&&__game.site.tanker.spraying&&__game.site.tanker.travel>3&&__game.feel.now.spray===1&&${wet}>300`), `${await p.run(wet)} 格`); await picture('tanker');
  await tap('KeyK', 150); await sleep(900); check('K 停止灑水', await p.run('__game.site.tanker.flow===0'));
  await tap('KeyI', 150); await sleep(700); await p.run('__game.menu.host.home()'); await sleep(900); check('灑水中回首頁,自動停水', await p.run('__game.site.tanker.flow===0')); await p.run(`__game.menu.host.play('tanker')`); await sleep(400);
  await tap('KeyI', 150); await sleep(700); const on = await p.run('__game.site.tanker.flow'); await tap('KeyE'); await sleep(900); check('灑水中換車,自動停水', on === 1 && await p.run(`__game.active==='breaker'&&__game.site.tanker.flow===0`));
  await p.run('__game.menu.host.change({simple:true})'); await p.run(`__game.menu.host.play('tanker')`); await sleep(500); await mouse('pointerdown', 0); await sleep(900); const held = await p.run('__game.site.tanker.flow'); await mouse('pointerup', 0); await sleep(900);
  check('滑鼠模式按住左鍵灑水,放開停止', held === 1 && await p.run('__game.site.tanker.flow===0')); await p.run('__game.menu.host.change({simple:false})');

  // 破碎錘:開到露頭上,按住空白鍵敲碎岩石;放開、換車、回首頁都會停
  const rock = '(()=>{let n=0;const t=__game.site.terrain;for(let i=0;i<t.rock.length;i++)n+=t.firstRock[i]-t.rock[i];return n*t.cell**2})()', hard = `(()=>{const {x,z}={x:21,z:19},t=__game.site.terrain;return t.rockAt(x,z)>t.hardAt(x,z)-.01})()`;
  await tap('Digit8'); await sleep(300); check('8 換到破碎錘,畫面有岩石露頭', await p.run(`__game.active==='breaker'&&${hard}`));
  await key('keydown', 'ShiftLeft'); await tap('KeyW', 4300); await key('keyup', 'ShiftLeft'); await sleep(500); await key('keydown', 'Space'); await sleep(5200); const cracked = await p.run(rock); await picture('breaker');
  check('按住空白鍵敲碎岩石', cracked > 0.4 && await p.run('__game.site.breaker.power===1&&__game.site.breaker.strokes>25'), `${cracked.toFixed(2)} m³`); await key('keyup', 'Space'); await sleep(600); const strokes = await p.run('__game.site.breaker.strokes'); await sleep(500); check('放開就停', strokes === await p.run('__game.site.breaker.strokes'));
  await tap('KeyK', 1200); check('K 抬得起來', await p.run('__game.site.breaker.boom>.6')); await key('keydown', 'Space'); await sleep(2600); check('懸空敲擊時提示要頂到地面', (await p.run(`document.body.textContent`)).includes(await p.run(`'鋼釺沒有頂到地面'`)) || (await p.run('document.documentElement.lang')) !== 'zh-Hant');
  await p.run('__game.menu.host.home()'); await sleep(700); check('敲擊中回首頁,自動停止', await p.run('__game.site.breaker.power===0')); await key('keyup', 'Space');
  await p.run(`__game.menu.host.play('breaker')`); await sleep(400); await key('keydown', 'Space'); await sleep(500); const going = await p.run('__game.site.breaker.power'); await tap('KeyE'); await sleep(600); check('敲擊中換車,自動停止', going === 1 && await p.run(`__game.active==='crane'&&__game.site.breaker.power===0`)); await key('keyup', 'Space');
  await p.run('__game.menu.host.change({simple:true})'); await p.run(`__game.menu.host.play('breaker')`); await sleep(900); const was = await p.run('__game.site.breaker.strokes'), point = (type, buttons) => p.run(`document.querySelector('canvas').dispatchEvent(new PointerEvent('${type}',{button:0,buttons:${buttons},pointerId:1,clientX:innerWidth*.5,clientY:innerHeight*.62,bubbles:true}))`); await point('pointermove', 0); await sleep(2500); const spot = await p.run('__game.site.breaker.strokes'); await point('pointerdown', 1); await sleep(5000); const beat = await p.run('__game.site.breaker.strokes'); await picture('breaker-mouse'); await point('pointerup', 0); await sleep(1200);
  check('滑鼠模式按住左鍵敲擊,放開停止並抬起', spot === was && beat > was + 5 && await p.run('__game.site.breaker.power===0'), `${(beat - was).toFixed(0)} 下`); await p.run('__game.menu.host.change({simple:false})');

  // 破壞球:0 換過去,按住空白鍵拉回、放開撞牆;坐進駕駛艙;滑鼠指著牆按住再放開
  {
  const standing = '__game.site.wall.pieces.filter((b)=>b.fixed).length', back = `(()=>{const s=__game.site.wrecker,P=__game.tuning.target.wrecker,r=P.boomPivot.r+Math.cos(s.boom)*P.boomLength,h=s.heading+s.swing;return Math.hypot(s.ballX-s.x-Math.sin(h)*r,s.ballZ-s.z-Math.cos(h)*r)})()`;
  await tap('Digit0'); await sleep(300); const whole = await p.run(standing); check('0 換到破壞球,場上有建物', await p.run(`__game.active==='wrecker'`) && whole === 190, `${whole} 塊`);
  await key('keydown', 'Space'); await sleep(3000); const drawn = await p.run(back); await picture('wrecker-pull'); await key('keyup', 'Space'); await sleep(1700); await picture('wrecker'); await sleep(1500); const hit = await p.run(standing);
  check('按住空白鍵把球拉回,放開就盪出去撞破牆', drawn > 3 && hit < whole, `拉開 ${drawn.toFixed(1)} 公尺,站著的 ${whole} → ${hit} 塊`);
  await key('keydown', 'ShiftLeft'); const from = await p.run('__game.site.wrecker.z'); await tap('KeyS', 1500); await key('keyup', 'ShiftLeft'); check('Shift+S 後退', await p.run('__game.site.wrecker.z') < from - 1);
  await p.run('__game.menu.host.home()'); await sleep(400); await p.run('__game.menu.host.change({simple:true})'); await p.run(`__game.menu.host.play('wrecker')`); await sleep(1200);
  const [mx, my] = await p.run(`(()=>{const w=__game.site.wall,b=w.pieces.filter((o)=>o.fixed&&o.kind===0).sort((a,c)=>Math.abs(a.y-3)-Math.abs(c.y-3))[0],c=__game.rig.camera,v=c.position.clone().set(b.x,b.y,b.z).project(c);return[(v.x+1)/2*innerWidth,(1-v.y)/2*innerHeight]})()`);
  const hand = (type, buttons) => p.run(`document.querySelector('canvas').dispatchEvent(new PointerEvent('${type}',{button:0,buttons:${buttons},pointerId:1,clientX:${mx},clientY:${my},bubbles:true}))`), left = await p.run(standing);
  await hand('pointermove', 0); await sleep(3500); await hand('pointerdown', 1); await sleep(3000); const pulled = await p.run(back); await hand('pointerup', 0); await sleep(3500); await picture('wrecker-mouse');
  check('滑鼠模式指著牆,按住拉回、放開撞過去', pulled > 2 && await p.run(standing) < left, `拉開 ${pulled.toFixed(1)} 公尺,${left} → ${await p.run(standing)} 塊`); await p.run('__game.menu.host.change({simple:false})');
  }

  // 吊車:伸到水管堆上方,空白鍵掛上、吊起、轉走、放下;沒東西可掛時說明原因;滑鼠點一下自動吊起、再點一下放下
  {
  const load = '__game.site.yard.items[__game.site.crane.held]', held9 = () => p.run('__game.site.crane.held'), until = async (test, seconds) => { for (let i = 0; i < seconds * 5; i++) { if (await p.run(test)) return true; await sleep(200); } return false; };
  await tap('Digit9'); await sleep(300); check('9 換到吊車,場上有九件吊物', await p.run(`__game.active==='crane'&&__game.site.yard.items.length===9`));
  await tap('Space'); await sleep(300); check('沒有東西可掛時說明原因', await held9() === -1 && (await at('.note')).length > 8 && !await p.run(`document.querySelector('.note').hidden`), await at('.note'));
  await tap('KeyW', 4100); await sleep(2500); await tap('Space'); await sleep(300); const got = await held9(); await tap('KeyK', 1500); await sleep(600); const lifted = await p.run(`${load}?.y??0`); await picture('crane');
  check('W 伸長吊臂,空白鍵掛上水管,K 吊起', got >= 0 && got < 5 && lifted > 2.5, `第 ${got} 件,高 ${lifted.toFixed(1)} 公尺`);
  await key('keydown', 'ShiftLeft'); const turn = await p.run(`${load}.heading`); await tap('KeyJ', 1200); await key('keyup', 'ShiftLeft'); check('Shift+J 轉動吊物', await p.run(`${load}.heading`) - turn > 0.3);
  await tap('KeyK', 900); await tap('KeyA', 5000); await sleep(3500); await key('keydown', 'KeyI'); const down = await until('__game.site.crane.slack', 12); await key('keyup', 'KeyI'); await tap('Space'); await sleep(500); check('轉走後 I 放到地上,空白鍵放開', down && await held9() === -1 && await p.run(`(({x,y,z})=>y-__game.site.terrain.heightAt(x,z)<.8)(__game.site.yard.items[${got}])`));
  await tap('KeyK', 1200); await p.run('__game.menu.host.home()'); await sleep(400); await p.run('__game.menu.host.change({simple:true})'); await p.run(`__game.menu.host.play('crane')`); await sleep(1500);
  const clickAt = async (x, y, z, button = 0) => { const [px, py] = await p.run(`(()=>{const c=__game.rig.camera,v=c.position.clone().set(${x},${y},${z}).project(c);return[(v.x+1)/2*innerWidth,(1-v.y)/2*innerHeight]})()`); for (const [t, b] of [['pointermove', 0], ['mousedown', button ? 2 : 1], ['pointerdown', button ? 2 : 1], ['pointerup', 0], ['mouseup', 0]]) await p.run(`document.querySelector('canvas').dispatchEvent(new (${t.startsWith('mouse') ? 'MouseEvent' : 'PointerEvent'})('${t}',{button:${button},buttons:${b},pointerId:1,clientX:${px},clientY:${py},bubbles:true}))`); return [px, py]; };
  const target = await p.run(`JSON.stringify((({x,y,z})=>({x,y,z}))(__game.site.yard.items[${got}]))`).then(JSON.parse), px = await clickAt(target.x, target.y, target.z), grabbed = await until(`__game.site.crane.held===${got}&&__game.site.crane.hookY>3`, 30); await picture('crane-mouse'); check('滑鼠模式點一下水管,自動吊起', grabbed, px.map(Math.round).join());
  const spot9 = await p.run(`(()=>{const s=__game.site.crane,a=s.heading+s.swing-.5;return[s.x+Math.sin(a)*8,s.z+Math.cos(a)*8]})()`); await sleep(800); await clickAt(spot9[0], await p.run(`__game.site.terrain.heightAt(${spot9})`), spot9[1]);
  const set = await until('__game.site.crane.held<0', 35), off9 = await p.run(`Math.hypot(__game.site.yard.items[${got}].x-(${spot9[0]}),__game.site.yard.items[${got}].z-(${spot9[1]}))`); check('再點地面,自動放到那裡', set && off9 < 1, `差 ${off9.toFixed(2)} 公尺`); await p.run('__game.menu.host.change({simple:false})');
  }

  // 每種語言、每個畫面、三種視窗大小:文字不超出按鈕,內容不超出視窗,捲動後看得到全部
  const bad = [];
  const fit = `(()=>{const m=document.querySelector('.menu'),out=[];for(const e of document.querySelectorAll('.menu *,.hints *,.open-menu,.tuning *')){const r=e.getBoundingClientRect();if(!r.width||getComputedStyle(e).visibility==='hidden')continue;if(r.right>innerWidth+1||r.left<-17||e.scrollWidth>e.clientWidth+2&&e.clientWidth&&getComputedStyle(e).display!=='inline')out.push(e.tagName+'.'+e.className+':'+e.textContent.slice(0,24))}if(m&&!m.hidden&&!m.classList.contains('photo')){m.scrollTop=0;const a=m.firstElementChild.getBoundingClientRect().top;m.scrollTop=9999;const b=m.lastElementChild.getBoundingClientRect().bottom;if(a<0||b>innerHeight+1)out.push('捲不到 '+a+' '+b);m.scrollTop=0}return out.slice(0,3).join(' | ')})()`;
  for (const [w, h] of [[1440, 860], [1024, 600], [760, 560]]) { await size(w, h); for (let l = 0; l < 5; l++) {
    await p.run(`__game.menu.open('settings')`); await p.run(`document.querySelector('.fields .choice').children[${l}].click()`); const lang = await p.run('document.documentElement.lang');
    for (const s of ['home', 'select', 'how', 'settings', 'fresh', 'pause', 'photo', 'save', 'swap']) { await p.run(`__game.menu.open('${s}')`); const r = await p.run(fit); if (r) bad.push(`${lang} ${w} ${s} ${r}`); if (w === 1440) await picture(`${s}-${lang}`); }
    // 操作中的按鍵提示,九台機具與兩種操作方式
    await p.run('__game.menu.host.play()'); await sleep(80);
    for (const mode of [0, 1]) { for (const d of [1, 2, 3, 4, 5, 6, 7, 8, 9]) { await p.run(`for(const t of ['keydown','keyup'])window.dispatchEvent(new KeyboardEvent(t,{code:'Digit${d}'}))`); await sleep(70); const r = await p.run(fit); if (r) bad.push(`${lang} ${w} 提示${d}-${mode} ${r}`); const over = await p.run(`(()=>{const [a,b]=document.querySelectorAll('.hints .stick'),f=document.querySelector('.hints p').getBoundingClientRect(),q=(r)=>Math.min(r.right,f.right)-Math.max(r.left,f.left)>1&&Math.min(r.bottom,f.bottom)-Math.max(r.top,f.top)>1;return q(a.getBoundingClientRect())||q(b.getBoundingClientRect())})()`); if (over) bad.push(`${lang} ${w} 提示重疊`); if (w === 1440 && d === 1) await picture(`play${mode}-${lang}`); }
      await p.run(`for(const t of ['keydown','keyup'])window.dispatchEvent(new KeyboardEvent(t,{code:'KeyT'}))`); await sleep(70); }
  } }
  check('五種語言的版面都放得下', !bad.length, bad.slice(0, 12).join('\n  '));
  await size(1440, 860);

  await p.run(`{const t=__game.site.terrain;for(let a=10;a<14;a+=.25)for(let b=12;b<16;b+=.25)t.cut(a,b,-2)} __game.menu.host.home()`); await sleep(300);
  await nav(2); check('重新開始前先確認,預設停在保留', await screen() === 'fresh' && await p.run(`document.activeElement===document.querySelectorAll('.menu nav button')[0]`));
  await nav(0); check('保留時地形不變', await screen() === 'home' && await p.run('__game.site.terrain.topAt(12,14)') < -1);
  await nav(2); await p.run('window.__old=1'); await p.run(`document.querySelector('.menu .danger').click()`); for (let i = 0; i < 60 && await p.run('window.__old').catch(() => 1); i++) await sleep(100); await p.ready();
  check('重新開始後是原始地形,並直接選機具', await screen() === 'select' && Math.abs(await p.run('__game.site.terrain.topAt(12,14)')) < 0.5);
  p.close(); await quit();
} finally {
  if (child && child.exitCode === null && child.signalCode === null) await quit();
  if (server && server.exitCode === null) process.kill(-server.pid);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(failed ? `${failed} 項失敗` : '全部通過'); process.exitCode = failed ? 1 : 0;
