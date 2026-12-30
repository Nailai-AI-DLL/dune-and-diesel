// 用獨立的無視窗 Chrome(真實 GPU)量測效能。用法:npm run build && node scripts/bench.mjs [秒數] [查詢字串...]
// 查詢字串可用 webgl、cell=、size=;dpr=2 模擬 Retina 螢幕;wall 每 10 秒讓整棟建物倒塌一次。記憶體每 10 秒取樣,前後各強制回收一次再比較。
// 逐一執行,不可並行:多個分頁會互搶 GPU 讓數字失真。
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [seconds = '20', ...queries] = process.argv.slice(2);
const cases = queries.length ? queries : ['', 'webgl', 'cell=0.125'];
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WEB = 5198, CDP = 9333;
const server = spawn('npx', ['vite', 'preview', '--port', String(WEB), '--strictPort'], { stdio: 'ignore', detached: true });
try {
  await sleep(1000);
  for (const q of cases) {
    const dir = mkdtempSync(join(tmpdir(), 'excavator-bench-'));
    const scale = new URLSearchParams(q).get('dpr') ?? '1';
    const url = `http://localhost:${WEB}/?bench=${seconds}${q ? `&${q}` : ''}`;
    const child = spawn(chrome, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${dir}`, '--no-first-run',
      '--window-size=1920,1223', `--force-device-scale-factor=${scale}`, '--use-angle=metal', '--enable-unsafe-webgpu', '--autoplay-policy=no-user-gesture-required', '--mute-audio', url], { stdio: 'ignore' });
    try {
      let page;
      for (let i = 0; i < 50 && !page; i++) {
        await sleep(200);
        page = await fetch(`http://127.0.0.1:${CDP}/json`).then((r) => r.json()).then((l) => l.find((t) => t.url.includes('bench'))).catch(() => null);
      }
      if (!page) throw new Error('Chrome 沒有啟動');
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((r) => { ws.onopen = r; });
      let id = 0;
      const call = (method, params = {}) => new Promise((resolve) => {
        const me = ++id;
        const on = (e) => { const m = JSON.parse(e.data); if (m.id === me) { ws.removeEventListener('message', on); resolve(m.result); } };
        ws.addEventListener('message', on);
        ws.send(JSON.stringify({ id: me, method, params }));
      });
      const evaluate = (expression) => call('Runtime.evaluate', { expression, returnByValue: true }).then((r) => r?.result?.value);
      const heap = async (gc) => { if (gc) await call('HeapProfiler.collectGarbage'); return Math.round((await call('Runtime.getHeapUsage')).usedSize / 1e5) / 10; };
      // 這次啟動的 Chrome 各程序實際佔用的記憶體總和
      const rss = () => Math.round(execFileSync('ps', ['-axo', 'rss=,command='], { encoding: 'utf8', maxBuffer: 1e8 }).split('\n').filter((l) => l.includes(dir)).reduce((a, l) => a + parseInt(l), 0) / 1024);
      // 暖機期間回收,不影響正式量測
      await sleep(1000);
      const memory = { heapStartMB: await heap(true), heapMB: [], rssMB: [rss()] };
      let result = null, sampled = Date.now();
      for (const end = Date.now() + (Number(seconds) * 3 + 15) * 1000; !result && Date.now() < end;) { await sleep(500); result = await evaluate('window.__bench ?? null'); if (Date.now() - sampled > 10000) { sampled = Date.now(); memory.heapMB.push(await heap(false)); memory.rssMB.push(rss()); } }
      memory.heapEndMB = await heap(true);
      console.log(JSON.stringify({ case: q || '預設', ...(result ?? { error: '逾時', page: await evaluate('document.body.innerText') }), memory }));
      ws.close();
    } finally {
      const gone = new Promise((r) => child.once('exit', r));
      child.kill();
      await gone;
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
} finally { process.kill(-server.pid); }
