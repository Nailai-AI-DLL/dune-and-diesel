import { describe, expect, it } from 'vitest';
import { mix } from '../src/audio/mix';
import { params, type Params } from '../src/config/params';
import { TUNABLES, Tuning } from '../src/config/tunables';
import { FeelMeter, quiet, type Feel } from '../src/feel/feel';
import { Particles } from '../src/feel/particles';
import { Wind } from '../src/feel/wind';
import { Autopilot } from '../src/sim/autopilot';
import { idleCommand, idleTruckCommand } from '../src/sim/command';
import { Site } from '../src/sim/site';

const dt = 1 / 60;
const copy = () => structuredClone(params) as Params;
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
/** 執行示範操作,回傳各強度的最大值 */
const observe = (site: Site, sec: number, act: (site: Site) => void, active: 'excavator' | 'truck' = 'excavator') => {
  const meter = new FeelMeter(), max = quiet();
  max.hollow = 0;
  for (let i = 0; i < sec / dt; i++) {
    act(site);
    const f = meter.update(site, site.takeHappenings(), active, dt);
    for (const k of Object.keys(f) as (keyof Feel)[]) { expect(Number.isFinite(f[k])).toBe(true); max[k] = Math.max(max[k], f[k]); }
  }
  return { max, end: { ...meter.now } };
};

describe('操作強度', () => {
  it('靜止時完全安靜、不震動', () => {
    const { max } = observe(new Site(params), 2, (s) => s.step(idleCommand(), dt));
    expect({ ...max, hollow: 0 }).toEqual({ ...quiet(), hollow: 0 });
  });
  it('挖土裝車會帶出切土、液壓、落進車斗與震動,停手後消退', () => {
    const site = new Site(params), pilot = new Autopilot(() => ({ swing: 0, stick: 0.9 }), Math.PI / 2);
    const { max } = observe(site, 22, (s) => s.step(pilot.command(s, dt), dt));
    for (const k of ['dig', 'hydraulics', 'bed', 'load', 'shake'] as const) expect(max[k], k).toBeGreaterThan(0.15);
    for (const v of Object.values({ ...max, truckSpeed: 0, tracks: 0 })) expect(v).toBeLessThanOrEqual(1);
    const { end } = observe(site, 8, (s) => s.step(idleCommand(), dt));
    for (const k of ['dig', 'hydraulics', 'bed', 'land', 'load', 'shake'] as const) expect(end[k], k).toBeLessThan(0.02);
  });
  it('滿斗後繼續往前切,仍有挖土聲', () => {
    const site = new Site(params), pilot = new Autopilot(() => ({ swing: 0, stick: 0.9 }));
    while (site.excavator.load < 0.95) site.step(pilot.command(site, dt), dt);
    site.excavator.load = params.dig.capacity; site.takeHappenings();
    const { max } = observe(site, 0.5, (s) => s.step({ ...idleCommand(), stick: -1 }, dt));
    expect(max.dig).toBeGreaterThan(0.1);
  });
  it('卡車只有自己駕駛時才震鏡頭', () => {
    const go = (active: 'excavator' | 'truck') => observe(new Site({ ...params, truck: { ...params.truck, start: { x: 20, z: -20, heading: 0 } } }), 4,
      (s) => s.step(idleCommand(), dt, { ...idleTruckCommand(), drive: 1 }), active).max;
    expect(go('truck').shake).toBeGreaterThan(0.2); expect(go('excavator').shake).toBe(0);
  });
  it('倒土到地面有落地事件;沒有人取用時事件不會一直累積', () => {
    const site = new Site(params), pilot = new Autopilot(() => ({ swing: 0, stick: 0.9 }), -1.9);
    while (pilot.cycles < 3) site.step(pilot.command(site, dt), dt);
    const all = site.takeHappenings();
    expect(all.length).toBeLessThanOrEqual(400); expect(all.some((h) => h.kind === 'land')).toBe(true);
    expect(site.takeHappenings()).toEqual([]);
  });
});

describe('獨立驗收抓到的問題', () => {
  it('卡車在遠處卸土時,落地與滑落聲的位置在卡車那邊', () => {
    const site = new Site({ ...params, truck: { ...params.truck, start: { x: -40, z: 40, heading: 0 } } }), meter = new FeelMeter();
    site.truck.load = 10;
    for (let i = 0; i < 6 / dt; i++) { site.step(idleCommand(), dt, { ...idleTruckCommand(), bed: 1 }); meter.update(site, site.takeHappenings(), 'truck', dt); }
    for (const s of [meter.spots.land, meter.spots.slide]) expect(Math.hypot(s.x + 40, s.z - 36.5)).toBeLessThan(4);
  });
  it('滿斗後繼續推,回報的切土流量與滿斗前同級', () => {
    const site = new Site(params), pilot = new Autopilot(() => ({ swing: 0, stick: 0.9 }));
    let before = 0, n = 0;
    const cut = () => site.takeHappenings().reduce((v, h) => v + (h.kind === 'cut' ? h.volume : 0), 0);
    while (site.excavator.load < 0.95) { site.step(pilot.command(site, dt), dt); const v = cut(); if (v > 0) { before += v; n++; } }
    const rate = before / n / dt;
    let after = 0;
    for (let i = 0; i < 45; i++) { site.step({ ...idleCommand(), stick: -1 }, dt); after += cut(); }
    expect(rate).toBeGreaterThan(0.2); expect(rate).toBeLessThan(3);
    expect(after / 45 / dt).toBeGreaterThan(rate / 4); expect(after / 45 / dt).toBeLessThan(rate * 4);
  });
  it('車斗容量調到比載量小時,放平的車斗不會漏土', () => {
    const p = copy(), site = new Site(p);
    site.truck.load = 10; p.truck.bed.capacity = 4;
    for (let i = 0; i < 180; i++) site.step(idleCommand(), dt);
    expect(site.truck.load).toBe(10);
  });
  it('倒土時間與崩落速度的滑桿真的有作用', () => {
    const pour = (v: number) => {
      const p = copy(), site = new Site(p); new Tuning(p).set('dig.pourTime', v);
      Object.assign(site.excavator, { load: 1, boom: 0.9 });
      let n = 0; while (site.excavator.load > 0.1 && n < 900) { site.step({ ...idleCommand(), bucket: -1 }, dt); n++; }
      return n;
    };
    expect(pour(2)).toBeGreaterThan(pour(0.1) * 1.8);
    const slump = (v: number) => {
      const p = copy(), site = new Site(p); new Tuning(p).set('soil.slideSpeed', v);
      for (let i = 0; i < 10; i++) site.terrain.deposit(-20, 0, 1, 0.5);
      const top = site.terrain.topAt(-20, 0); let n = 0;
      while (site.terrain.topAt(-20, 0) > top * 0.3 && n < 5000) { site.terrain.relax(); n++; }
      for (let i = 0; i < 20000 && site.terrain.activeCells; i++) site.terrain.relax();
      expect(site.terrain.activeCells).toBe(0);
      return n;
    };
    expect(slump(10)).toBeGreaterThan(slump(100) * 5); expect(slump(200)).toBeLessThan(slump(100) * 0.7);
  });
});

describe('混音', () => {
  const at = (f: Partial<Feel>, a = params.audio) => mix({ ...quiet(), ...f }, a);
  it('負載越大引擎越高越響;沒動作時只剩怠速', () => {
    const idle = at({}), busy = at({ load: 1 });
    expect(busy.digger.pitch).toBeGreaterThan(idle.digger.pitch * 1.3); expect(busy.digger.level).toBeGreaterThan(idle.digger.level);
    expect([idle.dig, idle.land, idle.bed, idle.slide, idle.hydraulics.level, idle.tracks, idle.wheels]).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });
  it('空車斗落土比快滿時響', () => expect(at({ bed: 1, hollow: 1 }).bed).toBeGreaterThan(at({ bed: 1, hollow: 0 }).bed * 2));
  it('各類音量可獨立關掉', () => {
    const m = at({ dig: 1, land: 1, bed: 1, slide: 1, load: 1 }, { ...params.audio, soil: 0 });
    expect([m.dig, m.land, m.bed, m.slide]).toEqual([0, 0, 0, 0]); expect(m.digger.level).toBeGreaterThan(0);
  });
});

describe('塵土與碎土', () => {
  const make = () => new Particles((x) => x * 0.5, 100, 100, rng(7));
  const burst = [{ kind: 'land' as const, x: 0, y: 0, z: 0, volume: 50, mix: 1 }, { kind: 'cut' as const, x: 1, y: 0, z: 0, volume: 50, mix: 1 }];
  it('數量有上限,且最後全部消失', () => {
    const p = make();
    for (let i = 0; i < 20; i++) p.react(burst, 2);
    expect([p.dust.length, p.crumbs.length]).toEqual([100, 100]);
    for (let i = 0; i < 300; i++) p.update(dt);
    expect([p.dust.length, p.crumbs.length]).toEqual([0, 0]);
  });
  it('塵土量調到 0 就沒有塵土', () => { const p = make(); p.react(burst, 0); expect(p.dust.length).toBe(0); expect(p.crumbs.length).toBeGreaterThan(0); });
  it('碎土不會沉到地面下,並沿坡往低處滾', () => {
    const p = make();
    p.crumble(0, 0, 0, 80, 0.5);
    const all = [...p.crumbs];
    for (let i = 0; i < 60; i++) { p.update(dt); for (const c of p.crumbs) expect(c.y).toBeGreaterThanOrEqual(c.x * 0.5 - 1e-9); }
    expect(all.reduce((s, c) => s + c.x, 0) / all.length).toBeLessThan(-0.1);
  });
});

describe('風與沙塵', () => {
  const blow = { x: 3, z: 0, gust: 1 };
  it('風有起有停,風速在範圍內且平滑', () => {
    const w = new Wind(), gusts: number[] = [];
    let last = w.speed;
    for (let i = 0; i < 180 / dt; i++) { w.update(dt); expect(Math.abs(w.speed - last)).toBeLessThan(0.1); last = w.speed; gusts.push(w.gust); }
    expect(Math.min(...gusts)).toBe(0); expect(Math.max(...gusts)).toBeGreaterThan(0.8); expect(Math.max(...gusts)).toBeLessThanOrEqual(1);
  });
  it('塵土順著風向飄', () => {
    const p = new Particles(() => 0, 200, 10, rng(3)), mid = () => p.dust.reduce((s, d) => s + d.x, 0) / p.dust.length;
    p.puff(0, 1, 0, 60, 1, 0.3); const from = mid();
    for (let i = 0; i < 60; i++) p.update(dt, blow);
    expect(mid() - from).toBeGreaterThan(0.6);
  });
  it('沙塵有上限、貼著地面;沒風或塵土量為 0 時不產生,最後會散光', () => {
    const p = new Particles((x) => x * 0.2, 10, 10, rng(5));
    for (let i = 0; i < 60; i++) { p.drift(0, 0, { ...blow, gust: 0 }, 1, dt); p.drift(0, 0, blow, 0, dt); }
    expect(p.haze.length).toBe(0);
    for (let i = 0; i < 900; i++) { p.drift(0, 0, blow, 1, dt); p.update(dt, blow); expect(p.haze.length).toBeLessThanOrEqual(p.maxHaze); for (const h of p.haze) expect(Math.abs(h.y - h.x * 0.2)).toBeLessThan(4); }
    expect(p.haze.length).toBeGreaterThan(5);
    for (let i = 0; i < 600; i++) p.update(dt, blow);
    expect(p.haze.length).toBe(0);
  });
  it('土流帶出的細土量隨塵土量調整,沒有土在空中時不產生', () => {
    const p = new Particles(() => 0, 300, 10, rng(9)), clod = { id: 1, x: 0, y: 3, z: 0, vx: 0, vy: -3, vz: 0, volume: 0.012, mix: 1 };
    p.veil([], 1, 1); p.veil(Array(50).fill(clod), 0, 1);
    expect(p.dust.length).toBe(0);
    p.veil(Array(50).fill(clod), 1, 1);
    expect(p.dust.length).toBeGreaterThan(20); expect(p.dust.length).toBeLessThanOrEqual(300);
  });
});

describe('調參', () => {
  const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }; };
  const items = TUNABLES.flatMap((g) => g.items);
  it.each(items.map((i) => [i.label, i] as const))('%s:預設值在範圍內,可設定、可還原', (_n, i) => {
    const p = copy(), t = new Tuning(p), before = t.shown(i.path);
    expect(before).toBeGreaterThanOrEqual(i.min); expect(before).toBeLessThanOrEqual(i.max);
    expect(t.changes).toEqual([]);
    for (const v of [i.min, i.max]) { t.set(i.path, v); expect(t.shown(i.path)).toBeCloseTo(v, 3); }
    t.set(i.path, 1e9); expect(t.shown(i.path)).toBeCloseTo(i.max, 3);
    t.reset(); expect(p).toEqual(copy());
  });
  it('單位換算:迴轉 90 °/秒、行走 10 km/h 立即作用在模擬', () => {
    const p = copy(), t = new Tuning(p), site = new Site(p);
    site.excavator.x = -30;
    t.set('excavator.speed.swing', 90); t.set('excavator.speed.drive', 10);
    for (let i = 0; i < 90; i++) site.step({ ...idleCommand(), swing: 1, drive: 1 }, dt);
    expect(site.excavator.vel.swing).toBeCloseTo(Math.PI / 2); expect(site.excavator.vel.drive).toBeCloseTo(10 / 3.6);
  });
  it('重新整理後保留,匯出內容正確;損壞或不明的資料會忽略', () => {
    const store = memory(), a = new Tuning(copy(), store);
    a.set('dig.capacity', 1.5);
    const p = copy(), b = new Tuning(p, store), out = JSON.parse(b.export());
    expect(p.dig.capacity).toBe(1.5);
    expect(out.changed).toEqual({ 'dig.capacity': { label: '鏟斗容量', value: 1.5, default: 1, unit: 'm³' } });
    expect(out.params.dig.capacity).toBe(1.5);
    b.reset(); expect(store.m.size).toBe(0);
    for (const bad of ['{', 'null', '{"soil.swell":9,"dig.capacity":"x","__proto__.a":1}']) { store.m.set('excavator-tuning', bad); const q = copy(); new Tuning(q, store); expect(q).toEqual(copy()); }
  });
  it('把鬆土坡度調低,既有土堆會重新滑平', () => {
    const p = copy(), site = new Site(p), t = new Tuning(p, null, () => site.terrain.wake());
    for (let i = 0; i < 20; i++) site.terrain.deposit(-20, 0, 1, 0.5);
    const calm = () => { for (let i = 0; i < 4000 && site.terrain.activeCells; i++) site.terrain.relax(); return site.terrain.topAt(-20, 0); };
    const high = calm(), v = site.totalVolume();
    t.set('soil.looseSlope', 22);
    expect(calm()).toBeLessThan(high * 0.85); expect(site.totalVolume()).toBeCloseTo(v, 6);
  });
  it.each(['min', 'max'] as const)('所有數值都調到%s時仍守恆、無異常', (end) => {
    const p = copy(), t = new Tuning(p), site = new Site(p);
    for (const i of items) t.set(i.path, i[end]);
    const before = site.totalVolume(), r = rng(99), pick = () => Math.round(r() * 2.4 - 1.2);
    for (let k = 0; k < 150; k++) {
      const c = { boom: pick(), stick: pick(), bucket: pick(), swing: pick(), drive: r() < 0.2 ? pick() : 0, turn: 0 }, d = { drive: pick(), steer: pick(), bed: pick() };
      for (let i = 0; i < 20; i++) site.step(c, dt, d);
    }
    expect(Math.abs(site.totalVolume() - before)).toBeLessThan(1e-6);
    expect(Number.isFinite(site.excavator.y + site.truck.y)).toBe(true);
  });
});
