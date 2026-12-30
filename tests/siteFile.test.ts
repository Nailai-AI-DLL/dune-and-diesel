import { describe, expect, it, vi } from 'vitest';
import { params } from '../src/config/params';
import { AutoSave, openSave, snapshot, type Whole } from '../src/save/autosave';
import { packSite, unpackSite } from '../src/save/siteFile';
import { keepStorage, type SiteStore } from '../src/save/siteStore';
import { idleCommand } from '../src/sim/command';
import { desertLand, OUTCROP } from '../src/sim/land';
import { Site } from '../src/sim/site';

const fresh = () => new Site(params, 0.5, desertLand), view = { active: 'crane', cab: true } as const;
/** 挖過、壓實、灑濕、敲碎、吊物搬過、有空中的土 */
function worked(): Site {
  const s = fresh(), t = s.terrain;
  for (let x = 14; x < 18; x += 0.5) for (let z = 8; z < 12; z += 0.5) t.cut(x, z, -3);
  for (let i = 0; i < 40; i++) t.moisten(16, 10, 0, 6, 6, 9, 0.3);
  for (let k = 0; k < 5; k++) t.shatter(OUTCROP.x, OUTCROP.z, 0.9, 0.45);
  const p = t['index'](-20, -20); t.packed[p] = 0.3; t.packedMix[p] = 1; t['touch'](p);
  Object.assign(s.truck, { load: 6.5, mix: 0.4 }); Object.assign(s.yard.items[8], { x: -10, z: -20 }); s.dug = 123.5;
  s.clods.push({ id: 99, x: 3, y: 5, z: 3, vx: 0, vy: 0, vz: 0, volume: 0.3, mix: 1 });
  for (let i = 0; i < 30; i++) s.step(idleCommand(), 1 / 60);
  return s;
}
const gz = async (v: unknown) => new Response(new Blob([typeof v === 'string' ? v : JSON.stringify(v)]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
const open = async (b: Blob) => JSON.parse(await new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).text());

describe('存檔檔案', () => {
  it('匯出再匯入,地形、濕度、岩石、壓實、機具、吊物與載土都相同', async () => {
    const a = worked(), was = snapshot(a, view), got = await unpackSite(await packSite(was), fresh()), b = fresh();
    expect(got.state).toMatchObject({ active: 'crane', cab: true }); expect(b.load(got.state.site, got.tiles)).toBe(true);
    for (const k of ['hard', 'loose', 'packed', 'rock'] as const) for (let i = 0; i < a.terrain.hard.length; i++) if (Math.abs(a.terrain[k][i] - b.terrain[k][i]) > 1e-5) throw new Error(`${k} 第 ${i} 格不同`);
    for (let i = 0; i < a.terrain.wet.length; i++) if (Math.abs(Math.max(0, a.terrain.wet[i] - a.terrain.dried) - Math.max(0, b.terrain.wet[i] - b.terrain.dried)) > 1e-5) throw new Error(`第 ${i} 格濕度不同`);
    expect(b.truck.load).toBe(6.5); expect(b.dug).toBe(123.5); expect(b.clods).toHaveLength(a.clods.length); expect(b.yard.items[8].x).toBeCloseTo(a.yard.items[8].x, 9); expect(b.totalVolume()).toBeCloseTo(a.totalVolume(), 2);
    expect(got.tiles.some((t) => t.wet) && got.tiles.some((t) => t.rock) && got.tiles.some((t) => t.packed)).toBe(true);
  });
  it('匯出不影響自動保存:還沒存的地塊仍會存', async () => {
    const a = worked(), n = a.terrain.unsaved.size; expect(n).toBeGreaterThan(0); await packSite(snapshot(a, view)); expect(a.terrain.unsaved.size).toBe(n);
  });
  it('不是存檔、損壞、別的地圖或版本不符的檔案都不接受', async () => {
    const good = await packSite(snapshot(worked(), view)), raw = await open(good), bad = (change: (r: typeof raw) => void) => { const r = structuredClone(raw); change(r); return gz(r); };
    const files = [new Blob([]), new Blob(['hello']), good.slice(0, good.size / 2), await gz('null'), await gz('{'), await gz({ game: 'x' }),
      await bad((r) => { r.format = 2; }), await bad((r) => { r.state.version = 99; }), await bad((r) => { r.tiles = null; }), await bad((r) => { r.tiles[0] = null; }), await bad((r) => { const q = r.tiles.find((v: { hard: { f32: string } }) => v.hard.f32.length > 100); q.hard.f32 = q.hard.f32.slice(0, 16); }),
      await bad((r) => { r.state.site.map.n = 4; }), await bad((r) => { r.state.site.fleet.truck.x = null; }), await bad((r) => { r.state.site.cargo.pop(); })];
    for (const [i, f] of files.entries()) await expect(unpackSite(f, fresh()).then(() => `第 ${i} 個被接受`, () => "擋下")).resolves.toBe("擋下");
    await expect(unpackSite(good, fresh())).resolves.toBeTruthy();
  });
  it('解開後過大的檔案會中止', async () => {
    const zero = new Uint8Array(1 << 20), bomb = await new Response(new Blob(Array(70).fill(zero)).stream().pipeThrough(new CompressionStream('gzip'))).blob();
    expect(bomb.size).toBeLessThan(1e6); await expect(unpackSite(bomb, fresh())).rejects.toThrow('太大');
  });
  it('極大的數值不收,壞掉的土團略過;正常工地不受影響', async () => {
    const raw = await open(await packSite(snapshot(worked(), view))), from = async (change: (s: typeof raw.state.site) => void) => { const r = structuredClone(raw); change(r.state.site); return unpackSite(await gz(r), fresh()); };
    for (const change of [(s: typeof raw.state.site) => { s.fleet.truck.load = 1e30; }, (s: typeof raw.state.site) => { s.fleet.truck.load = -5; }, (s: typeof raw.state.site) => { s.fleet.crane.swing = 1e300; }, (s: typeof raw.state.site) => { s.cargo[0].y = 1e300; }, (s: typeof raw.state.site) => { s.dug = -1e300; }]) await expect(from(change)).rejects.toThrow('範圍');
    const clod = { id: 1, x: 3, y: 5, z: 3, vx: 0, vy: 0, vz: 0, volume: 0.3, mix: 1 }, got = await from((s) => { s.clods = [clod, { ...clod, volume: 1e30 }, { ...clod, volume: -1 }, { ...clod, x: 1e300 }, { ...clod, vy: 1e300 }]; });
    expect(got.state.site.clods).toHaveLength(1); expect((await from((s) => { s.clods = Array(9000).fill(clod); })).state.site.clods).toHaveLength(5000);
  });
  it('檔案裡放錯位置或多餘的資料不會進到存檔', async () => {
    const raw = await open(await packSite(snapshot(worked(), view))); raw.tiles[0].key = 'state'; raw.tiles[1].key = 1e9; raw.tiles.push({ ...raw.tiles[2], extra: 1 }); raw.state.extra = 1; raw.state.active = 'plane';
    const got = await unpackSite(await gz(JSON.stringify(raw).replace('"truck":{', '"truck":{"__proto__":{"evil":1},')), fresh()), keys = got.tiles.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length); expect(keys.every((k) => Number.isInteger(k) && k >= 0 && k < 1024)).toBe(true);
    expect(got.state.active).toBe('excavator'); expect(got.state).not.toHaveProperty('extra'); expect((got.state.site.fleet.truck as unknown as { evil?: number }).evil).toBeUndefined();
  });
});

describe('換成匯入的工地', () => {
  const memory = () => {
    const box: { now?: Whole; old?: Whole; fail: boolean } = { fail: false };
    const store: SiteStore = {
      read: async () => ({ state: box.now?.state, tiles: box.now?.tiles ?? [] }), setAside: async () => { box.old = box.now; box.now = undefined; },
      write: async (state, tiles) => { box.now = { state, tiles: [...tiles] }; }, replace: async (state, tiles) => { if (box.fail) throw new Error('滿了'); box.old = box.now; box.now = { state, tiles: [...tiles] }; },
    };
    return { box, store };
  };
  it('換好之後不再存目前的工地,下次開啟就是匯入的', async () => {
    const { box, store } = memory(), here = fresh(), auto = new AutoSave(here, store, () => ({ active: 'truck', cab: false }), () => {});
    await auto.replace(snapshot(worked(), view)); here.terrain.cut(0, 12, -2); await auto.flush();
    const b = fresh(); expect(await openSave(b, store)).toEqual({ result: 'loaded', ...view }); expect(b.dug).toBe(123.5); expect(box.now!.state.active).toBe('crane');
  });
  it('換不成時繼續保存目前的工地', async () => {
    const { box, store } = memory(), here = fresh(), auto = new AutoSave(here, store, () => ({ active: 'truck', cab: false }), () => {}); box.fail = true;
    await expect(auto.replace(snapshot(worked(), view))).rejects.toThrow(); here.terrain.cut(0, 12, -2); await auto.flush();
    const b = fresh(); expect((await openSave(b, store)).active).toBe('truck'); expect(b.terrain.topAt(0, 12)).toBeCloseTo(here.terrain.topAt(0, 12), 5);
  });
});

describe('換工地逾時', () => {
  it('稍後才完成的寫入,會立刻被目前的工地蓋回去,不必等玩家操作', async () => {
    vi.useFakeTimers();
    try {
      const log: string[] = []; let queue = Promise.resolve(), open = () => {}; const stuck = new Promise<void>((r) => { open = r; });
      // 和瀏覽器資料庫一樣依序處理
      const then = (what: string, wait?: Promise<void>) => (queue = queue.then(() => wait).then(() => { log.push(what); }));
      const store: SiteStore = { read: async () => ({ state: undefined, tiles: [] }), setAside: () => then('清除'), replace: () => then('匯入的', stuck), write: (_s, tiles) => then(`目前的 ${tiles.length}`) };
      const here = fresh(), auto = new AutoSave(here, store, () => ({ active: 'truck', cab: false }), () => {}), done = expect(auto.replace(snapshot(worked(), view))).rejects.toThrow('逾時');
      /** 還卡著時又試一次,這次成功:之後離開頁面不能再把舊工地寫回去 */
      const openAgain = async () => {
        let go = () => {}; const slow = new Promise<void>((r) => { go = r; }); store.replace = () => then('匯入的', slow); const first = auto.replace(snapshot(here, view)).catch(() => {});
        await vi.advanceTimersByTimeAsync(10001); await first; store.replace = () => then('匯入的'); const second = auto.replace(snapshot(here, view)); go(); await second; await vi.advanceTimersByTimeAsync(1); here.terrain.cut(5, 5, -2); await auto.flush(); await vi.advanceTimersByTimeAsync(1); return log;
      };
      await vi.advanceTimersByTimeAsync(10001); await done; open(); await vi.advanceTimersByTimeAsync(1);
      expect(log[0]).toBe('匯入的'); expect(log[1]).toMatch(/^目前的 \d{2,}$/); expect(log).toHaveLength(2);
      expect((await openAgain()).at(-1)).toBe('匯入的');
    } finally { vi.useRealTimers(); }
  });
});

describe('申請不要自動清除', () => {
  const run = async (storage: unknown, ask: boolean) => { vi.stubGlobal('navigator', { storage }); try { return await keepStorage(ask); } finally { vi.unstubAllGlobals(); } };
  it('只在要求時申請;已答應的不再問;不支援或出錯時當作沒有', async () => {
    const persist = vi.fn(async () => true);
    expect(await run({ persisted: async () => false, persist }, false)).toBe(false); expect(persist).not.toHaveBeenCalled();
    expect(await run({ persisted: async () => false, persist }, true)).toBe(true); expect(persist).toHaveBeenCalledTimes(1);
    expect(await run({ persisted: async () => true, persist }, true)).toBe(true); expect(persist).toHaveBeenCalledTimes(1);
    expect(await run(undefined, true)).toBe(false); expect(await run({ persisted: async () => { throw new Error(); } }, true)).toBe(false);
  });
});
