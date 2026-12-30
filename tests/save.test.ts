import { describe, expect, it, vi } from 'vitest';
import { params } from '../src/config/params';
import { AutoSave, openSave } from '../src/save/autosave';
import type { SiteStore } from '../src/save/siteStore';
import { Autopilot } from '../src/sim/autopilot';
import { fleetContacts } from '../src/sim/collide';
import { idleCommand } from '../src/sim/command';
import { desertLand, OUTCROP } from '../src/sim/land';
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
    replace: async (state, tiles) => { box.old = box.state; box.tiles.clear(); await store.write(state, tiles); },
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
    for (const v of ['excavator', 'truck', 'dozer', 'loader', 'roller', 'grader', 'tanker', 'breaker', 'crane', 'wrecker'] as const) {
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
  it('在岩盤上振動壓實後,存檔仍接得回來', () => {
    const a = new Site(params), t = a.terrain, rock = -params.soil.bedrock; (['excavator', 'truck', 'dozer', 'loader'] as const).forEach((v, i) => Object.assign(a[v], { x: -45, z: -40 + i * 12 }));
    for (let x = -10; x <= 10; x += 0.25) for (let z = -10; z <= 10; z += 0.25) t.cut(x, z, rock);
    let r = 3; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 40; i++) t.deposit(rnd() * 12 - 6, rnd() * 12 - 6, 0.3, 0.6);
    for (let i = 0; i < 120; i++) a.step(idleCommand(), DT);
    Object.assign(a.roller, { x: 0, z: 0, y: rock }); const before = a.totalVolume();
    for (let i = 0; i < 180; i++) a.step(idleCommand(), DT, undefined, undefined, undefined, { drive: 1, steer: 0, shake: 1 });
    expect(a.roller.travel).not.toBe(0); expect(t.hard.reduce((m, v) => Math.min(m, v), 0)).toBeGreaterThanOrEqual(rock - 1e-9);
    expect(a.totalVolume()).toBeCloseTo(before, 5); expect(put(new Site(params), take(a))).toBe(true);
  });
  /** 壓路機出現之前的存檔:沒有它、平地機、灑水車與破碎錘,也沒有壓實層與濕度 */
  const older = (site: Site) => { const s = take(site); delete (s.state.fleet as Partial<SiteState['fleet']>).roller; delete (s.state.fleet as Partial<SiteState['fleet']>).grader; delete (s.state.fleet as Partial<SiteState['fleet']>).tanker; delete (s.state.fleet as Partial<SiteState['fleet']>).breaker; delete (s.state.fleet as Partial<SiteState['fleet']>).crane; delete s.state.cargo; delete s.state.dried; for (const t of s.tiles) { delete t.wet; delete t.packed; delete t.packedMix; } return s; };
  it('平地機出現之前的存檔:壓路機與壓實層照舊,只補上平地機;起點有坑時改放附近', () => {
    const a = worked(), t = a.terrain; Object.assign(a.roller, { x: 25, z: 20, shaking: true });
    t.packed[0] = 0; const s = take(a); delete (s.state.fleet as Partial<SiteState['fleet']>).grader;
    const b = fresh(); expect(put(b, s)).toBe(true); expect(b.roller).toMatchObject({ x: 25, z: 20 }); expect(b.grader).toMatchObject(params.grader.start);
    const { x, z } = params.grader.start, pit = worked(); for (let i = -6; i <= 6; i += 0.5) for (let j = -6; j <= 6; j += 0.5) pit.terrain.cut(x + i, z + j, -3);
    const q = take(pit); delete (q.state.fleet as Partial<SiteState['fleet']>).grader; const c = fresh(); expect(put(c, q)).toBe(true);
    expect(Math.hypot(c.grader.x - x, c.grader.z - z)).toBeGreaterThan(3); expect(Math.max(...fleetContacts('grader', c, params))).toBeLessThan(0); expect(c.roller).toMatchObject(params.roller.start);
  });
  it('平地機在岩盤上刮過之後,存檔仍接得回來', () => {
    const a = new Site(params), t = a.terrain, rock = -params.soil.bedrock; (['excavator', 'truck', 'dozer', 'loader', 'roller'] as const).forEach((v, i) => Object.assign(a[v], { x: -45, z: -40 + i * 12 }));
    for (let x = -10; x <= 10; x += 0.25) for (let z = -10; z <= 10; z += 0.25) t.cut(x, z, rock);
    for (let i = 0; i < 40; i++) t.deposit((i % 7) * 1.5 - 5, (i % 5) * 2 - 4, 0.3, 0.6);
    for (let i = 0; i < 120; i++) a.step(idleCommand(), DT);
    Object.assign(a.grader, { x: 0, z: -4, y: rock, lift: params.grader.blade.min }); const before = a.totalVolume();
    for (let i = 0; i < 180; i++) a.step(idleCommand(), DT, undefined, undefined, undefined, undefined, { drive: 1, steer: 0, blade: -1, angle: 1 });
    expect(a.grader.travel).toBeGreaterThan(2); expect(t.hard.reduce((m, v) => Math.min(m, v), 0)).toBeGreaterThanOrEqual(rock - 1e-9);
    expect(a.totalVolume()).toBeCloseTo(before, 5); expect(put(new Site(params), take(a))).toBe(true);
  });
  it('灑水車出現之前的存檔:其他機具與壓實層照舊,只補上灑水車,地面都是乾的;起點有坑時改放附近', () => {
    const strip = (site: Site) => { const s = take(site); delete (s.state.fleet as Partial<SiteState['fleet']>).tanker; delete s.state.dried; return s; };
    const a = worked(); Object.assign(a.grader, { x: 25, z: 20 }); const b = fresh(); expect(put(b, strip(a))).toBe(true);
    expect(b.grader).toMatchObject({ x: 25, z: 20 }); expect(b.tanker).toMatchObject(params.tanker.start); expect(b.terrain.dried).toBe(0); expect(b.terrain.wet.every((v) => v === 0)).toBe(true);
    const { x, z } = params.tanker.start, pit = worked(); for (let i = -6; i <= 6; i += 0.5) for (let j = -6; j <= 6; j += 0.5) pit.terrain.cut(x + i, z + j, -3);
    const c = fresh(); expect(put(c, strip(pit))).toBe(true);
    expect(Math.hypot(c.tanker.x - x, c.tanker.z - z)).toBeGreaterThan(3); expect(Math.max(...fleetContacts('tanker', c, params))).toBeLessThan(0);
  });
  it('破碎錘出現之前的存檔:其他都照舊,只補上破碎錘;露頭的位置已被挖過時,岩石退到坑底以下', () => {
    const strip = (site: Site) => { const s = take(site); delete (s.state.fleet as Partial<SiteState['fleet']>).breaker; delete (s.state.fleet as Partial<SiteState['fleet']>).crane; delete s.state.cargo; for (const t of s.tiles) delete t.rock; return s; };
    const a = fresh(), { x, z } = OUTCROP; Object.assign(a.tanker, { x: 30, z: -20 });
    // 舊版沒有岩石,這裡可以直接挖下去
    a.terrain.rock.fill(-params.soil.bedrock); for (let i = -2; i <= 2; i += 0.5) for (let j = -2; j <= 2; j += 0.5) a.terrain.cut(x + i, z + j, a.terrain.hardAt(x + i, z + j) - 3);
    const b = fresh(), top = b.terrain.rockAt(x, z); expect(put(b, strip(a))).toBe(true);
    expect(b.breaker).toMatchObject(params.breaker.start); expect(b.tanker).toMatchObject({ x: 30, z: -20 });
    expect(b.terrain.hardAt(x, z)).toBeLessThan(top - 2.5); for (let i = 0; i < b.terrain.hard.length; i++) if (b.terrain.rock[i] > b.terrain.hard[i] + 1e-6) throw new Error(`第 ${i} 格岩石高於地面`);
    const at = params.breaker.start, pit = fresh(); for (let i = -6; i <= 6; i += 0.5) for (let j = -6; j <= 6; j += 0.5) pit.terrain.cut(at.x + i, at.z + j, -3);
    const c = fresh(); expect(put(c, strip(pit))).toBe(true); expect(Math.hypot(c.breaker.x - at.x, c.breaker.z - at.z)).toBeGreaterThan(3); expect(Math.max(...fleetContacts('breaker', c, params))).toBeLessThan(0);
  });
  it('吊車出現之前的存檔:其他都照舊,只補上吊車與吊物;壞掉的吊物資料不接受', () => {
    const a = fresh(); Object.assign(a.tanker, { x: 30, z: -20 }); a.terrain.cut(0, 12, -2); const s = take(a); delete (s.state.fleet as Partial<SiteState['fleet']>).crane; delete s.state.cargo;
    const b = fresh(); expect(put(b, s)).toBe(true); expect(b.crane).toMatchObject(params.crane.start); expect(b.crane.held).toBe(-1); expect(b.yard.items).toHaveLength(9); expect(b.tanker).toMatchObject({ x: 30, z: -20 }); expect(b.terrain.topAt(0, 12)).toBeCloseTo(-2, 3);
    // 起點附近停了別台車:吊車改放旁邊
    Object.assign(a.tanker, { x: 1.5, z: -17.5 }); const p = take(a); delete (p.state.fleet as Partial<SiteState['fleet']>).crane; delete p.state.cargo; const c = fresh(); expect(put(c, p)).toBe(true); expect(Math.max(...fleetContacts('crane', c, params))).toBeLessThan(0);
    for (const spoil of [(q: SiteState) => { q.fleet.crane.held = 99; }, (q: SiteState) => { q.cargo![0].x = NaN; }, (q: SiteState) => { q.cargo!.pop(); }]) { const q = take(fresh()); spoil(q.state); expect(put(fresh(), q)).toBe(false); }
  });
  it('舊存檔在露頭處挖過又填回壓實的土,接續後仍挖得動', () => {
    const a = fresh(), { x, z } = OUTCROP, t = a.terrain, i = t['index'](x, z); t.rock.fill(-params.soil.bedrock); t.packed[i] = 1.5; t.packedMix[i] = 1; t.unsaved.clear(); t['touch'](i);
    const s = take(a); for (const q of s.tiles) delete q.rock; const b = fresh(); expect(put(b, s)).toBe(true); expect(b.terrain.rockAt(x, z)).toBeLessThan(b.terrain.hardAt(x, z) - 1.4);
  });
  it('敲碎的岩石接得回來,不會自己敲;壞掉的岩石資料不接受', () => {
    const a = fresh(), t = a.terrain, { x, z } = OUTCROP; for (let k = 0; k < 5; k++) t.shatter(x, z, 0.9, 0.45); Object.assign(a.breaker, { power: 1, touching: true, crack: 0.5, strokes: 12.5 });
    expect(t.rockAt(x, z)).toBeLessThan(fresh().terrain.rockAt(x, z) - 1); const saved = take(a), b = fresh(); expect(put(b, saved)).toBe(true);
    for (let i = 0; i < t.rock.length; i++) if (Math.abs(b.terrain.rock[i] - t.rock[i]) > 1e-5) throw new Error(`第 ${i} 格岩石不同`);
    expect(b.breaker).toMatchObject({ power: 0, touching: false, crack: 0 }); expect(b.totalVolume()).toBeCloseTo(a.totalVolume(), 4);
    expect(saved.tiles.some((q) => q.rock)).toBe(true); expect(take(worked()).tiles.every((q) => !q.rock)).toBe(true);
    for (const spoil of [(q: TileSave) => { q.rock![0] = NaN; }, (q: TileSave) => { q.rock = q.rock!.slice(1); }, (q: TileSave) => { q.rock![0] = -40; }]) { const s = take(a); spoil(s.tiles.find((q) => q.rock)!); expect(put(fresh(), s)).toBe(false); }
  });
  it('敲穿岩盤到最深處後,存檔仍接得回來', () => {
    const a = new Site(params), t = a.terrain; for (let x = -3; x <= 3; x += 0.25) for (let z = -3; z <= 3; z += 0.25) t.cut(x, z, -params.soil.bedrock);
    const before = a.totalVolume(); for (let k = 0; k < 40; k++) t.shatter((k % 3) - 1, 0, 0.9, 0.45);
    expect(t.hard.reduce((m, v) => Math.min(m, v), 0)).toBeCloseTo(-params.soil.deepest, 4); expect(a.totalVolume()).toBeCloseTo(before, 5);
    for (let i = 0; i < 60; i++) a.step(idleCommand(), DT); expect(put(new Site(params), take(a))).toBe(true);
  });
  it('灑濕的地面接得回來,接續後繼續變乾;不會自己灑水;沒灑過的地塊不多存', () => {
    const a = fresh(), t = a.terrain, w = a.tanker; Object.assign(a.loader, { x: 40 });
    for (let i = 0; i < 5000; i++) a.step(idleCommand(), DT); // 先過一段時間,濕度刻度不從 0 開始
    for (let i = 0; i < 180; i++) a.step(idleCommand(), DT, undefined, undefined, undefined, undefined, undefined, { drive: 1, steer: 0, spray: 1 });
    expect(w.spraying).toBe(true); expect(t.dried).toBeGreaterThan(0.1); const n = t.wet.filter((v) => v > t.dried).length; expect(n).toBeGreaterThan(200);
    const saved = take(a), b = fresh(); expect(put(b, saved)).toBe(true);
    expect(b.tanker).toMatchObject({ spraying: false, flow: 0, x: w.x, z: w.z });
    for (let i = 0; i < t.wet.length; i++) if (Math.abs(Math.max(0, b.terrain.wet[i] - b.terrain.dried) - Math.max(0, t.wet[i] - t.dried)) > 1e-6) throw new Error(`第 ${i} 格濕度不同`);
    const at = [w.x, w.z - 6] as const, was = b.terrain.wetAt(...at); expect(was).toBeGreaterThan(0.3);
    for (let i = 0; i < 600; i++) b.step(idleCommand(), DT); expect(b.terrain.wetAt(...at)).toBeLessThan(was); expect(b.terrain.wetAt(...at)).toBeGreaterThan(was - 0.03);
    // 只灑水、沒動過土的地塊也要存;沒灑過的不記濕度
    expect(saved.tiles.some((q) => q.wet)).toBe(true); expect(take(worked()).tiles.every((q) => !q.wet)).toBe(true);
    const spoils: ((q: TileSave, s: Snapshot) => void)[] = [(q) => { q.wet![0] = NaN; }, (q) => { q.wet = q.wet!.slice(1); }, (q) => { q.wet![0] = 9; }, (_q, s) => { s.state.dried = NaN; }, (_q, s) => { s.state.dried = -1; }, (_q, s) => { s.state.dried = 1e9; }];
    for (const spoil of spoils) { const s = take(a); a.terrain.resave(); const again = s.tiles.length ? s : take(a); spoil(again.tiles.find((q) => q.wet)!, again); expect(put(fresh(), again)).toBe(false); a.terrain.resave(); }
  });
  it('車停著、只是地面慢慢變乾時也會存,重新載入不會又變濕;全乾之後不再存', async () => {
    const { store, box } = memory(), a = fresh(), t = a.terrain, auto = new AutoSave(a, store, () => ({ active: 'tanker', cab: false }), () => {});
    for (let i = 0; i < 40; i++) t.moisten(16, 10, 0, 6, 6, 9, 0.3); await auto.flush(); expect(t.wetAt(16, 10)).toBeGreaterThan(0.95);
    t.dried += 0.6; await auto.flush(); const b = fresh(); await openSave(b, store); expect(b.terrain.wetAt(16, 10)).toBeCloseTo(t.wetAt(16, 10), 5); expect(b.terrain.damp).toBe(true);
    t.dried += 0.6; await auto.flush(); const c = fresh(); await openSave(c, store); expect(c.terrain.wetAt(16, 10)).toBe(0);
    const state = box.state; t.dried += 5; await auto.flush(); expect(box.state).toBe(state);
  });
  it('壓路機出現之前的存檔照樣接得回來,壓路機停在起點', () => {
    const a = worked(), b = fresh(); expect(put(b, older(a))).toBe(true);
    expect(b.totalVolume()).toBeCloseTo(a.totalVolume(), 2); expect(b.truck.load).toBe(6.5); expect(b.dug).toBe(a.dug);
    expect(b.roller).toMatchObject(params.roller.start);
  });
  it('舊存檔裡壓路機的起點被挖成坑或停著別台時,改放到附近平地', () => {
    const { x, z } = params.roller.start;
    const pit = worked(); for (let i = -6; i <= 6; i += 0.5) for (let j = -6; j <= 6; j += 0.5) pit.terrain.cut(x + i, z + j, -3);
    const parked = worked(); Object.assign(parked.truck, { x: x + 1, z, heading: 0 });
    for (const a of [pit, parked]) {
      const b = fresh(); expect(put(b, older(a))).toBe(true);
      expect(Math.hypot(b.roller.x - x, b.roller.z - z)).toBeGreaterThanOrEqual(3); expect(b.terrain.topAt(b.roller.x, b.roller.z)).toBeGreaterThan(-0.6);
      expect(Math.max(...fleetContacts('roller', b, params))).toBeLessThan(0);
    }
  });
  it('壓實的地面接得回來;接續時不會自己振動', () => {
    const a = fresh(), t = a.terrain, r = a.roller; Object.assign(a.truck, { x: 30 });
    for (let k = 0; k < 40; k++) t.deposit(r.x, r.z + 4 + k * 0.2, 0.3, 1.2, 2);
    for (let i = 0; i < 900; i++) a.step(idleCommand(), DT, undefined, undefined, undefined, { drive: 1, steer: 0, shake: 1 });
    const n = t.packed.filter((v) => v > 0).length; expect(n).toBeGreaterThan(20); expect(r.shaking).toBe(true);
    const saved = take(a), b = fresh(); expect(put(b, saved)).toBe(true);
    expect(b.terrain.packed).toEqual(t.packed); t.packed.forEach((v, i) => { if (v > 0) expect(b.terrain.packedMix[i]).toBe(t.packedMix[i]); });
    expect(b.roller.shaking).toBe(false); expect(b.roller.x).toBe(r.x);
    // 沒壓過的地塊不多存
    expect(saved.tiles.some((q) => q.packed)).toBe(true); expect(take(worked()).tiles.every((q) => !q.packed)).toBe(true);
    for (const spoil of [(q: TileSave) => { q.packed![0] = NaN; }, (q: TileSave) => { delete q.packedMix; }, (q: TileSave) => { q.packed = q.packed!.slice(1); }]) { const s = take(a); spoil(s.tiles.find((q) => q.packed)!); expect(put(fresh(), s)).toBe(false); }
  });
  it('損壞或對不上地圖的存檔一律拒絕,工地保持原樣', () => {
    const good = worked(), bad: [string, (s: Snapshot) => void][] = [
      ['位置不是數字', (s) => { s.state.fleet.truck.x = NaN; }], ['機具在場外', (s) => { s.state.fleet.loader.z = 500; }], ['壓路機壞掉', (s) => { s.state.fleet.roller.steer = NaN; }], ['灑水車壞掉', (s) => { s.state.fleet.tanker.flow = NaN; }], ['平地機壞掉', (s) => { s.state.fleet.grader.float = NaN; }], ['少一台', (s) => { delete (s.state.fleet as Partial<SiteState['fleet']>).dozer; }],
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
