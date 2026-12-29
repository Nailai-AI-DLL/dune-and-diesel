import { describe, expect, it, vi } from 'vitest';
import { params } from '../src/config/params';
import { AutoSave, openSave } from '../src/save/autosave';
import type { SiteStore } from '../src/save/siteStore';
import { Autopilot } from '../src/sim/autopilot';
import { idleCommand } from '../src/sim/command';
import { desertLand } from '../src/sim/land';
import { Site, type SiteState } from '../src/sim/site';
import type { TileSave } from '../src/sim/terrain';

const fresh = () => new Site(params, 0.5, desertLand), DT = 1 / 60;
/** 挖過、倒過、還有土在空中與坡面上滑動的工地 */
function worked(seconds = 24): Site {
  const site = fresh(), pilot = new Autopilot(() => ({ swing: 0, stick: 0.75 }));
  for (let i = 0; i < seconds * 60; i++) site.step(pilot.command(site, DT), DT, { drive: 0.5, steer: 0.4, bed: 0, brake: false } as never, { drive: 1, turn: 0.1, blade: i < 60 ? -1 : 0 });
  for (let x = 14; x < 18; x += 0.5) for (let z = 8; z < 12; z += 0.5) site.terrain.cut(x, z, -3);
  Object.assign(site.truck, { load: 6.5, mix: 0.4, bed: 0.2 });
  site.clods.push({ id: 99, x: 3, y: 5, z: 3, vx: 0, vy: 0, vz: 0, volume: 0.3, mix: 1 });
  return site;
}
type Snapshot = { state: SiteState; tiles: TileSave[] };
/** 狀態與全部變動過的地塊 */
const take = (site: Site): Snapshot => { const tiles = site.terrain.takeUnsaved(); for (const t of tiles) site.terrain.unsaved.add(t.key); return structuredClone({ state: site.save(), tiles }); };
const put = (site: Site, s: Snapshot) => site.load(s.state, s.tiles);
/** 記憶體裡的存放處;和瀏覽器資料庫一樣會複製資料、逐塊覆蓋 */
function memory() {
  const box: { state?: unknown; tiles: Map<number, TileSave>; old?: unknown } = { tiles: new Map() };
  const store: SiteStore = {
    read: async () => structuredClone({ state: box.state, tiles: [...box.tiles.values()] }),
    write: async (state, tiles) => { box.state = structuredClone(state); for (const t of tiles) box.tiles.set(t.key, structuredClone(t)); },
    setAside: async () => { box.old = box.state; box.state = undefined; box.tiles.clear(); },
  };
  return { box, store };
}

describe('工地存檔', () => {
  it('地形、機具、載土、空中的土都接得回來,總土量不變', () => {
    const a = worked(), b = fresh();
    expect(a.terrain.activeCells).toBeGreaterThan(0);
    expect(put(b, take(a))).toBe(true);
    let worst = 0;
    for (let i = 0; i < a.terrain.hard.length; i++) worst = Math.max(worst, Math.abs(a.terrain.hard[i] - b.terrain.hard[i]), Math.abs(a.terrain.loose[i] - b.terrain.loose[i]), a.terrain.loose[i] > 0 ? Math.abs(a.terrain.mix[i] - b.terrain.mix[i]) : 0);
    expect(worst).toBeLessThan(1e-5);
    expect(b.totalVolume()).toBeCloseTo(a.totalVolume(), 2);
    // 還在崩落的格子都會重新檢查
    expect(b.terrain.activeCells).toBeGreaterThanOrEqual(a.terrain.activeCells);
    for (const v of ['excavator', 'truck', 'dozer', 'loader'] as const) {
      const { vel, ...pose } = a[v], { vel: stopped, ...got } = b[v];
      expect(got).toEqual(pose); expect(Object.keys(stopped)).toEqual(Object.keys(vel)); expect(Object.values(stopped).every((x) => x === 0)).toBe(true);
    }
    expect(b.clods).toHaveLength(a.clods.length); expect(b.gone).toBe(a.gone); expect(b.dug).toBe(a.dug);
  });
  it('接續後可以照常玩,土量守恆,機具不會彈開', () => {
    const a = worked(), b = fresh(); put(b, take(a));
    const before = b.totalVolume(), at = { ...b.excavator }, truck = { ...b.truck };
    for (let i = 0; i < 300; i++) b.step(idleCommand(), DT);
    expect(Math.abs(b.totalVolume() - before)).toBeLessThan(0.01);
    expect(Math.hypot(b.excavator.x - at.x, b.excavator.z - at.z)).toBeLessThan(0.3); expect(Math.hypot(b.truck.x - truck.x, b.truck.z - truck.z)).toBeLessThan(0.3);
    expect(b.terrain.topAt(16, 10)).toBeLessThan(-1);
  });
  it('複本與遊戲互不影響;只存有變動的格子', () => {
    const a = worked(), s = a.save(), x = s.fleet.truck.x, tiles = a.terrain.takeUnsaved(), n = tiles.reduce((v, t) => v + t.at.length, 0);
    a.truck.x += 5; a.terrain.cut(20, 20, -2);
    expect(s.fleet.truck.x).toBe(x); expect(tiles.reduce((v, t) => v + t.at.length, 0)).toBe(n);
    // 之後只需再存剛動過的那一塊
    expect(a.terrain.takeUnsaved().length).toBeLessThanOrEqual(4); expect(fresh().terrain.takeUnsaved()).toHaveLength(0); expect(n).toBeLessThan(a.terrain.hard.length / 10);
  });
  it('損壞或對不上地圖的存檔一律拒絕,工地保持原樣', () => {
    const good = worked(), bad: [string, (s: Snapshot) => void][] = [
      ['位置不是數字', (s) => { s.state.fleet.truck.x = NaN; }], ['機具在場外', (s) => { s.state.fleet.loader.z = 500; }], ['少一台', (s) => { delete (s.state.fleet as Partial<SiteState['fleet']>).dozer; }],
      ['少欄位', (s) => { delete (s.state.fleet.excavator as { boom?: number }).boom; }], ['速度壞掉', (s) => { s.state.fleet.excavator.vel = null as never; }],
      ['高度壞掉', (s) => { s.tiles[0].hard[0] = NaN; }], ['格子超出', (s) => { s.tiles[0].at[0] = 1e9; }], ['長度不同', (s) => { s.tiles[0].loose = s.tiles[0].loose.slice(1); }],
      ['負的鬆土', (s) => { s.tiles[0].loose[0] = -1; }], ['地圖不同', (s) => { s.state.map.land[100] += 0.5; }], ['格子大小不同', (s) => { s.state.map.n = 512; }],
      ['空中的土壞掉', (s) => { s.state.clods[0].volume = Infinity; }], ['沒有土量', (s) => { s.state.gone = undefined as never; }], ['沒有地形', (s) => { s.state.map = null as never; }],
    ];
    const site = fresh(), before = site.totalVolume(), pose = structuredClone(site.excavator);
    for (const [name, spoil] of bad) { const s = take(good); spoil(s); expect(put(site, s), name).toBe(false); }
    for (const junk of [undefined, null, 5, 'x', {}, []]) expect(site.load(junk, [])).toBe(false);
    expect(site.totalVolume()).toBe(before); expect(site.excavator).toEqual(pose);
    const s = take(good); s.state.map.land = s.state.map.land.map((v) => v + 1e-6);
    expect(put(site, s)).toBe(true);
  });
});

describe('自動保存', () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  it('有變動才存,約 2 秒一次;重開後接續,並回到原本那台', async () => {
    const { box, store } = memory(), site = fresh(), write = vi.spyOn(store, 'write');
    expect(await openSave(site, store)).toEqual({ result: 'none', active: 'excavator', cab: false });
    const auto = new AutoSave(site, store, () => ({ active: 'loader', cab: true }), () => {});
    for (let i = 0; i < 1200; i++) { site.step(idleCommand(), DT); }
    await auto.flush(); write.mockClear();
    for (let i = 0; i < 1200; i++) auto.update(DT);
    expect(write).not.toHaveBeenCalled();
    // 重新起算 2 秒
    await auto.flush();
    site.terrain.cut(0, 12, -2);
    for (let i = 0; i < 1.5 * 60; i++) auto.update(DT);
    expect(write).not.toHaveBeenCalled();
    for (let i = 0; i < 60; i++) auto.update(DT);
    await tick(); expect(write).toHaveBeenCalledTimes(1); expect(box.state).toBeDefined();
    const again = fresh();
    expect(await openSave(again, store)).toEqual({ result: 'loaded', active: 'loader', cab: true }); expect(again.terrain.topAt(0, 12)).toBeCloseTo(-2, 3);
  });
  it('不能用的存檔移到備份,不直接丟掉', async () => {
    const { box, store } = memory(); box.state = { version: 0, site: 'x' };
    expect((await openSave(fresh(), store)).result).toBe('unfit'); expect(box.old).toEqual({ version: 0, site: 'x' }); expect(box.state).toBeUndefined();
  });
  it('讀取失敗時丟出錯誤,由呼叫端停用存檔', async () => {
    const { store } = memory(); store.read = async () => { throw new Error('壞了'); };
    await expect(openSave(fresh(), store)).rejects.toThrow('壞了');
    // 完全不回應時也不能讓遊戲一直等
    store.read = () => new Promise(() => {});
    await expect(openSave(fresh(), store, 20)).rejects.toThrow('逾時');
  });
  it('存檔失敗只提醒一次,之後會再試', async () => {
    const { store } = memory(), site = fresh(), fail = vi.fn(), real = store.write;
    store.write = async () => { throw new Error('滿了'); };
    const auto = new AutoSave(site, store, () => ({ active: 'excavator', cab: false }), fail);
    site.terrain.cut(0, 12, -2);
    await auto.flush(); await auto.flush(); expect(fail.mock.calls).toEqual([[false]]);
    // 恢復後要通知,而且先前沒寫成的地塊不能漏掉
    store.write = real; await auto.flush(); expect(fail.mock.calls).toEqual([[false], [true]]);
    const again = fresh(); await openSave(again, store); expect(again.terrain.topAt(0, 12)).toBeCloseTo(-2, 3);
  });
  it('恢復原始地形:清掉存檔、留備份,離開頁面時不會又存回去', async () => {
    const { box, store } = memory(), site = fresh(), auto = new AutoSave(site, store, () => ({ active: 'excavator', cab: false }), () => {});
    site.terrain.cut(0, 12, -2); await auto.flush(); await auto.restart();
    site.terrain.cut(2, 12, -2); await auto.flush();
    expect(box.state).toBeUndefined(); expect(box.old).toBeDefined();
  });
  it('清除失敗後才真的清掉時,下一次存檔仍是完整的工地', async () => {
    const { store } = memory(), site = fresh(), auto = new AutoSave(site, store, () => ({ active: 'excavator', cab: false }), () => {}), clear = store.setAside;
    site.terrain.cut(0, 12, -2); await auto.flush();
    store.setAside = async () => { throw new Error('逾時'); };
    await expect(auto.restart()).rejects.toThrow('逾時');
    await clear(); site.terrain.cut(20, 12, -2); await auto.flush();
    const again = fresh(); await openSave(again, store);
    expect(again.terrain.topAt(0, 12)).toBeCloseTo(-2, 3); expect(again.terrain.topAt(20, 12)).toBeCloseTo(-2, 3);
  });
});
