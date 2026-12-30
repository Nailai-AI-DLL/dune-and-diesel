import { describe, expect, it } from 'vitest';
import { mix } from '../src/audio/mix';
import { params } from '../src/config/params';
import { FeelMeter, quiet } from '../src/feel/feel';
import { dozerCommand, loaderCommand } from '../src/input/mapping';
import { fleetContacts, VEHICLES } from '../src/sim/collide';
import { idleCommand, idleDozerCommand, idleLoaderCommand, idleTruckCommand, type DozerCommand, type LoaderCommand } from '../src/sim/command';
import { desertLand, GRAVEL, SAND, SOIL } from '../src/sim/land';
import { loaderLip } from '../src/sim/loader';
import { Site } from '../src/sim/site';

const dt = 1 / 60;
const doze = (s: Site, sec: number, c: Partial<DozerCommand> = {}) => { for (let i = 0; i < sec / dt; i++) s.step(idleCommand(), dt, idleTruckCommand(), { ...idleDozerCommand(), ...c }); };
const load = (s: Site, sec: number, c: Partial<LoaderCommand> = {}) => { for (let i = 0; i < sec / dt; i++) s.step(idleCommand(), dt, idleTruckCommand(), undefined, { ...idleLoaderCommand(), ...c }); };
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const flush = (s: Site) => { doze(s, 0.85, { blade: -1 }); doze(s, 0.5); };
const pileUp = (s: Site, x: number, z: number, n = 30) => { for (let i = 0; i < n; i++) s.terrain.deposit(x + ((i % 5) - 2) * 0.8, z + (i % 3) * 0.8, 1, 0.8); for (let i = 0; i < 400 && s.terrain.activeCells; i++) s.terrain.relax(); };

describe('固定地圖', () => {
  const site = new Site(params, 0.25, desertLand), t = site.terrain;
  it('有明顯起伏,但開場不會自己崩塌', () => {
    let lo = 99, hi = -99;
    for (let i = 0; i < t.n * t.n; i++) { lo = Math.min(lo, t.top(i)); hi = Math.max(hi, t.top(i)); }
    expect(hi).toBeGreaterThan(5); expect(hi).toBeLessThan(12); expect(lo).toBeGreaterThan(-0.01);
    const before = Float64Array.from(t.hard);
    t.wake(); while (t.activeCells) t.relax();
    expect(t.hard).toEqual(before);
  });
  it('每次產生都相同', () => expect(new Site(params, 0.25, desertLand).terrain.hard).toEqual(new Site(params, 0.25, desertLand).terrain.hard));
  it('起步區、卸土區與兩者間的通道平坦,邊緣與外圍齊平', () => {
    const { zone } = site;
    for (let k = 0; k <= 40; k++) expect(t.heightAt((zone.x * k) / 40, (zone.z * k) / 40)).toBeCloseTo(0, 6);
    for (const v of VEHICLES) expect(Math.abs(t.heightAt(site[v].x, site[v].z))).toBeLessThan(v === 'breaker' || v === 'crane' ? 0.05 : 5e-7); // 吊車停在平坦區的邊緣, 破碎錘停在通往露頭的緩坡起點
    for (let k = -63.9; k < 64; k += 4) for (const [x, z] of [[k, 63.9], [k, -63.9], [63.9, k], [-63.9, k]]) expect(Math.abs(t.heightAt(x, z))).toBeLessThan(0.05);
  });
  it('四台機具開場互不接觸,直走也不會馬上撞到別台', () => {
    for (const v of VEHICLES) expect(Math.max(...fleetContacts(v, site, params))).toBeLessThan(-0.5);
    const s = new Site(params, 0.25, desertLand);
    load(s, 6, { drive: 1 }); expect(s.loader.z).toBeGreaterThan(8);
  });
});

describe('土層', () => {
  const site = () => new Site(params, 0.25, desertLand);
  it('往下挖依序是沙、硬土、碎石,阻力依序變大', () => {
    const t = site().terrain, seen: number[] = [], push: number[] = [];
    for (let y = -0.1; y > -6; y -= 0.1) { t.cut(5, -8, y, Infinity); seen.push(t.mixAt(5, -8)); push.push(t.resistanceAt(5, -8)); }
    expect([...new Set(seen)]).toEqual([SAND, SOIL, GRAVEL]);
    expect(push[0]).toBeLessThan(1); expect(push.at(-1)).toBeGreaterThan(1);
  });
  it('挖起的土帶著土質,混合依體積平均', () => {
    const t = site().terrain;
    t.deposit(5, -8, 1, 0.3, SAND); expect(t.mixAt(5, -8)).toBeCloseTo(SAND);
    t.deposit(5, -8, 1, 0.3, GRAVEL); expect(t.mixAt(5, -8)).toBeCloseTo(1, 1);
    t.cut(5, -8, 0.3, Infinity); expect(t.takenMix).toBeCloseTo(1, 1);
  });
  it('沙壁比硬土壁更早崩落', () => {
    // 同樣的淺坑,量坑緣往外崩到哪裡
    const rim = (land?: typeof desertLand) => {
      const t = new Site(params, 0.25, land).terrain;
      for (let x = 4; x < 7; x += 0.25) for (let z = -9; z < -6; z += 0.25) t.cut(x, z, -1.2, Infinity);
      for (let i = 0; i < 4000 && t.activeCells; i++) t.relax();
      let edge = 7; while (t.heightAt(edge, -7.5) < -0.05) edge += 0.05;
      return edge - 7;
    };
    expect(rim(desertLand)).toBeGreaterThan(rim() + 0.1);
  });
});

describe('推土機', () => {
  it('刀放到底一直往前推,會切出深度穩定的淺槽,不會往下栽或卡死', () => {
    const s = new Site(params), before = s.totalVolume();
    doze(s, 1.3, { blade: -1 }); doze(s, 4, { drive: 1 });
    const z = s.dozer.z; let low = 0;
    for (let i = 0; i < 10; i++) { doze(s, 1, { drive: 1 }); low = Math.min(low, s.dozer.y); }
    expect(s.dozer.z - z).toBeGreaterThan(8); expect(low).toBeGreaterThan(-0.4);
    const slot = Array.from({ length: 12 }, (_, i) => s.terrain.heightAt(-14, 13 + i * 0.6));
    expect(Math.max(...slot)).toBeLessThan(-0.05); expect(Math.min(...slot)).toBeGreaterThan(-0.4);
    // 兩側留下土壟
    expect(Math.max(...[-17, -16.5, -16, -15.8].map((x) => s.terrain.heightAt(x, 15)))).toBeGreaterThan(0.1);
    expect(s.totalVolume()).toBeCloseTo(before, 6);
  });
  it('放開時刀會自動齊平;來回兩趟能把凹凸地面壓平一半以上', () => {
    const s = new Site(params);
    for (let k = 0; k < 6; k++) s.terrain.deposit(-14 + (k % 2 ? 0.6 : -0.6), 12 + k * 1.6, 1.5, 0.7);
    doze(s, 3);
    const rough = () => { let lo = 9, hi = -9; for (let z = 12; z < 20; z += 0.25) for (let x = -15; x <= -13; x += 0.25) { const h = s.terrain.heightAt(x, z); lo = Math.min(lo, h); hi = Math.max(hi, h); } return hi - lo; };
    const first = rough();
    flush(s); expect(Math.abs(s.dozer.lift)).toBeLessThan(0.01);
    for (let pass = 0; pass < 2; pass++) { while (s.dozer.z < 24) doze(s, 0.1, { drive: 1 }); while (s.dozer.z > 6) doze(s, 0.1, { drive: -1 }); }
    expect(rough()).toBeLessThan(first / 2);
  });
  it('刀舉高時不會動到土', () => {
    const s = new Site(params), top = Float64Array.from(s.terrain.hard);
    doze(s, 5, { drive: 1 }); doze(s, 2, { turn: 1 });
    expect(s.terrain.hard).toEqual(top); expect(s.terrain.loose.every((v) => v === 0)).toBe(true);
  });
  it('高聳的硬土壁推不進去,後退或抬刀就能離開', () => {
    const s = new Site(params);
    // 前方比現有地面高 2 公尺的硬土台
    for (let z = 14; z < 20; z += 0.25) for (let x = -20; x < -8; x += 0.25) { const i = Math.floor((z + 64) / 0.25) * s.terrain.n + Math.floor((x + 64) / 0.25); s.terrain.hard[i] = 2; }
    flush(s); doze(s, 12, { drive: 1 });
    expect(s.dozer.z).toBeLessThan(13.5); expect(Math.abs(s.dozer.vel.drive)).toBeLessThan(0.3);
    doze(s, 2, { drive: -1 }); expect(s.dozer.z).toBeLessThan(10);
  });
});

describe('裝載機', () => {
  const crowd = () => { const s = new Site(params); Object.assign(s.dozer, { x: 30, z: 30 }); Object.assign(s.loader, { x: -14, z: -5 }); pileUp(s, -14, 8); load(s, 1, { arm: -1 }); return s; };
  it('衝進土堆 5 秒內裝滿,裝滿後推不動', () => {
    const s = crowd(), before = s.totalVolume();
    load(s, 5, { drive: 1 });
    expect(s.loader.load).toBeGreaterThan(params.loader.bucket.capacity * 0.95);
    expect(s.loader.vel.drive).toBeLessThan(0.1); expect(s.loader.z).toBeLessThan(6);
    expect(s.totalVolume()).toBeCloseTo(before, 6);
  });
  it('捲起舉高後不漏土,倒進卡車約 4 斗裝滿', () => {
    const s = crowd();
    load(s, 5, { drive: 1 }); load(s, 1, { tilt: 1 }); load(s, 3.5, { arm: 1 }); load(s, 1.5, { drive: -1 });
    expect(s.loader.load).toBeGreaterThan(params.loader.bucket.capacity * 0.95);
    // 側面對準卡車車斗後開過去倒土
    Object.assign(s.loader, { x: s.truck.x - 7, z: s.truck.z - 1, heading: Math.PI / 2, steer: 0 }); s.loader.vel.drive = 0;
    Object.assign(s.excavator, { x: 30, z: -30 });
    load(s, 4, { drive: 0.5 }); load(s, 3, { tilt: -1 });
    expect(s.truck.load).toBeGreaterThan(params.loader.bucket.capacity * 0.9);
    expect(params.truck.bed.capacity / params.loader.bucket.capacity).toBe(4);
  });
  it('倒完土後照提示放臂、前進,在平地也鏟得到土', () => {
    const s = new Site(params); Object.assign(s.dozer, { x: 30, z: 30 }); Object.assign(s.loader, { tilt: params.loader.limits.tilt.min, arm: 0.5 });
    load(s, 4, { arm: -1 }); expect(Math.abs(s.loader.tilt)).toBeLessThan(0.05);
    load(s, 5, { drive: 1 }); expect(s.loader.load).toBeGreaterThan(params.loader.bucket.capacity * 0.8);
  });
  it('沒倒乾淨就放下手臂,也會放平', () => {
    const s = new Site(params); Object.assign(s.loader, { load: 0.4, tilt: -0.6, arm: 0.5 });
    load(s, 3, { arm: -1 }); expect(Math.abs(s.loader.tilt)).toBeLessThan(0.05);
  });
  it('載著土放下手臂時不會自動放平', () => {
    const s = new Site(params); Object.assign(s.loader, { load: 2, tilt: 0.6, arm: 0.5 });
    load(s, 1, { arm: -1 }); expect(s.loader.tilt).toBeCloseTo(0.6); expect(s.loader.load).toBe(2);
  });
  it('鏟土阻力的設定真的有作用', () => {
    const time = (resistance: number) => {
      const p = structuredClone(params); p.loader.resistance = resistance;
      const s = new Site(p); Object.assign(s.dozer, { x: 30, z: 30 }); load(s, 1, { arm: -1 });
      let n = 0; while (s.loader.load < 2.4 && n < 1200) { load(s, dt, { drive: 1 }); n++; }
      return n;
    };
    expect(time(3)).toBeGreaterThan(time(0) * 1.4);
  });
  it('太陡停下時會標記原因', () => {
    const s = new Site(params), n = s.terrain.n;
    for (let i = 0; i < n * n; i++) { const z = (Math.floor(i / n) + 0.5) * 0.25 - 64; s.terrain.hard[i] = Math.max(0, z - 5); }
    Object.assign(s.dozer, { x: 30, z: 30 }); load(s, 3.5, { tilt: 1, arm: 1 }); load(s, 8, { drive: 1 });
    expect(s.loader.ease).toBeGreaterThan(0.5); expect(s.loader.vel.drive).toBeLessThan(0.1); expect(s.loader.steep).toBe(true);
  });
  it('斗刃最多略微壓入硬土', () => {
    const s = new Site(params); load(s, 3, { arm: -1 }); load(s, 2, { tilt: -1 });
    expect(loaderLip(s.loader, params.loader).left.y).toBeGreaterThan(-params.loader.bite - 0.02);
  });
  it('鏟斗朝下貼地時也能把土倒光', () => {
    const s = new Site(params); s.loader.load = 2.5;
    load(s, 1.2, { arm: -1 }); load(s, 5, { tilt: -1 }); load(s, 2, { arm: 1, tilt: -1 });
    expect(s.loader.load).toBe(0);
  });
});

describe('全部機具一起', () => {
  it.each([1, 2, 3])('隨意操作不互相穿過、土量守恆、無異常(種子 %i)', (seed) => {
    const s = new Site(params, 0.25, desertLand), r = rng(seed), before = s.totalVolume(), pick = () => Math.round(r() * 2.4 - 1.2);
    for (let k = 0; k < 90; k++) {
      const e = { boom: pick(), stick: pick(), bucket: pick(), swing: pick(), drive: r() < 0.3 ? pick() : 0, turn: 0 };
      const t = { drive: pick(), steer: pick(), bed: pick() }, d = { drive: pick(), turn: pick(), blade: pick() }, l = { drive: pick(), steer: pick(), arm: pick(), tilt: pick() }, o = { drive: pick(), steer: pick(), shake: pick() }, g = { drive: pick(), steer: pick(), blade: pick(), angle: pick() }, w = { drive: pick(), steer: pick(), spray: pick() }, b = { boom: pick(), stick: pick(), bucket: pick(), swing: pick(), drive: r() < 0.5 ? pick() : 0, turn: 0, hit: r() < 0.5 ? 1 : 0 };
      for (let i = 0; i < 20; i++) s.step(e, dt, t, d, l, o, g, w, b);
      for (const v of VEHICLES) expect(Math.max(...fleetContacts(v, s, params)), v).toBeLessThan(0.05);
    }
    expect(Math.abs(s.totalVolume() - before)).toBeLessThan(1e-6);
    for (const v of VEHICLES) { expect(Number.isFinite(s[v].y)).toBe(true); expect(Math.max(Math.abs(s[v].x), Math.abs(s[v].z))).toBeLessThanOrEqual(params.world.size / 2); }
  });
  it.each(['dozer', 'loader', 'roller', 'grader', 'tanker', 'breaker', 'crane', 'wrecker'] as const)('%s 困在坑裡時能拉回平地', (name) => {
    const s = new Site(params, 0.25, desertLand), t = s.terrain, v = s[name];
    for (let x = -5; x <= 5; x += 0.25) for (let z = -5; z <= 5; z += 0.25) t.cut(v.x + x, v.z + z, -3, Infinity);
    for (let i = 0; i < t.loose.length; i++) if (t.hard[i] < -0.5) t.loose[i] = 0;
    doze(s, 1);
    expect(v.y).toBeLessThan(-1);
    expect(s.recover(name)).toBe(true);
    expect(v.y).toBeGreaterThan(-0.3); expect(Math.max(...fleetContacts(name, s, params))).toBeLessThan(0);
  });
});

describe('操作與聲音', () => {
  const k = (...c: string[]) => new Set(c.map((v) => `Key${v}`));
  it('推土機:WASD 開車,K 升刀、I 放刀', () => expect(dozerCommand(k('W', 'A', 'K'), null, 0.15)).toEqual({ drive: 1, turn: 1, blade: 1 }));
  it('裝載機:右手與挖土機同方向', () => expect(loaderCommand(k('S', 'D', 'I', 'J'), null, 0.15)).toEqual({ drive: -1, steer: -1, arm: -1, tilt: 1 }));
  it('手把右搖桿往後拉為升起', () => {
    const pad = { axes: [0, -1, -1, 1], buttons: [] };
    expect(dozerCommand(new Set(), pad, 0.15)).toEqual({ drive: 1, turn: 0, blade: 1 });
    expect(loaderCommand(new Set(), pad, 0.15)).toEqual({ drive: 1, steer: 0, arm: 1, tilt: 1 });
  });
  it('推土時引擎吃力、有切土聲,位置在推土機前方', () => {
    const s = new Site(params), m = new FeelMeter(); flush(s); s.takeHappenings(); pileUp(s, -14, 12);
    let peak = 0; for (let i = 0; i < 240; i++) { doze(s, dt, { drive: 1 }); m.update(s, s.takeHappenings(), 'dozer', dt); peak = Math.max(peak, m.now.dozerLoad); }
    expect(peak).toBeGreaterThan(0.5); expect(m.now.dig).toBeGreaterThan(0.2);
    expect(Math.hypot(m.spots.cut.x - s.dozer.x, m.spots.cut.z - s.dozer.z)).toBeLessThan(4);
  });
  it('碎石的顆粒聲比沙明顯;停著的新機具怠速比挖土機小聲', () => {
    const at = (coarse: number) => mix({ ...quiet(), dig: 1, coarse }, params.audio).grit;
    expect(at(2)).toBeGreaterThan(at(0) * 3);
    const m = mix(quiet(), params.audio); expect(m.dozer.level).toBeLessThan(m.digger.level / 2);
  });
});
