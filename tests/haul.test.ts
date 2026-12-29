import { describe, expect, it } from 'vitest';
import { params, type Params } from '../src/config/params';
import { Autopilot } from '../src/sim/autopilot';
import { idleCommand, idleTruckCommand, type ExcavatorCommand, type TruckCommand } from '../src/sim/command';
import { Site } from '../src/sim/site';
import { footprintPenetration, truckPenetration } from '../src/sim/truck';
import { bucketCenter, eachContact } from '../src/sim/excavator';

const dt = 1 / params.sim.hz, deg = Math.PI / 180;
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const drive = (site: Site, c: Partial<TruckCommand>, sec: number, e: Partial<ExcavatorCommand> = {}) => {
  for (let i = 0; i < Math.round(sec / dt); i++) site.step({ ...idleCommand(), ...e }, dt, { ...idleTruckCommand(), ...c });
};
const shape = (site: Site, h: (x: number, z: number) => number) => {
  const t = site.terrain;
  for (let i = 0; i < t.hard.length; i++) {
    const x = i % t.n;
    t.hard[i] = h((x + 0.5) * t.cell - t.half, ((i - x) / t.n + 0.5) * t.cell - t.half);
  }
};
const away = (extra: Partial<Params['truck']['start']> = {}): Params =>
  ({ ...params, crane: { ...params.crane, start: { x: 57, z: -57, heading: 0 } }, breaker: { ...params.breaker, start: { x: 57, z: 57, heading: 0 } }, truck: { ...params.truck, start: { x: 0, z: -20, heading: 0, ...extra } } });
/** 開往目標點 */
const goTo = (site: Site, x: number, z: number, limit = 60) => {
  const t = site.truck;
  for (let i = 0; i < limit / dt && Math.hypot(x - t.x, z - t.z) > 3; i++) {
    let e = Math.atan2(x - t.x, z - t.z) - t.heading;
    e = Math.atan2(Math.sin(e), Math.cos(e));
    site.step(idleCommand(), dt, { drive: Math.abs(e) > 0.6 ? 0.4 : 1, steer: Math.max(-1, Math.min(1, e * 3)), bed: 0 });
  }
};
const overlap = (site: Site) => Math.max(
  footprintPenetration(site.truck, site.p.truck, site.excavator.x, site.excavator.z, site.p.excavator.clearRadius),
  truckPenetration(site.truck, site.p.truck, bucketCenter(site.excavator, site.p.excavator), site.p.excavator.bucketRadius));

describe('卡車行駛', () => {
  it('加速到時速 30 公里,放開後滑行停下', () => {
    const site = new Site(away({ x: 20 }));
    drive(site, { drive: 1 }, 4);
    expect(site.truck.vel.drive).toBeCloseTo(params.truck.speed.drive);
    drive(site, {}, 4);
    expect(site.truck.vel.drive).toBe(0);
  });
  it('左轉往 +X;倒車打左時車尾往左', () => {
    const a = new Site(away());
    drive(a, { drive: 0.5, steer: 1 }, 3);
    expect(a.truck.x).toBeGreaterThan(0.5); expect(a.truck.heading).toBeGreaterThan(0.2);
    const b = new Site(away());
    drive(b, { drive: -1, steer: 1 }, 3);
    expect(b.truck.heading).toBeLessThan(-0.2); expect(b.truck.x).toBeGreaterThan(0.2);
  });
  it('地圖四邊柔和停下,且能倒車離開', () => {
    for (const heading of [0, 1, 2, 3].map((k) => k * Math.PI / 2)) {
      const site = new Site(away({ x: 40 * Math.sin(heading) + 5, z: 40 * Math.cos(heading) + 5, heading }));
      let jolt = 0;
      for (let i = 0; i < 600; i++) { const v = site.truck.vel.drive; drive(site, { drive: 1 }, dt); jolt = Math.max(jolt, v - site.truck.vel.drive); }
      const edge = params.world.size / 2 - params.truck.edgeMargin, far = Math.max(Math.abs(site.truck.x), Math.abs(site.truck.z));
      expect(far).toBeLessThanOrEqual(edge + 1e-6); expect(far).toBeGreaterThan(edge - 1);
      expect(jolt).toBeLessThan(0.3);
      drive(site, { drive: -1 }, 3);
      expect(Math.max(Math.abs(site.truck.x), Math.abs(site.truck.z))).toBeLessThan(far - 2);
    }
  });
  it.each(['truck', 'excavator'] as const)('%s 能開下 15° 坡道進坑,再倒車退出', (who) => {
    const p = away({ x: who === 'truck' ? 0 : 30, z: -12 });
    const site = new Site(p);
    // 坑深 3 m,底部平坦 14 m
    shape(site, (x, z) => (Math.abs(x) > 5 ? 0 : -Math.min(3, Math.max(0, z) * Math.tan(15 * deg)) * (z < 11.2 + 14 ? 1 : 0)));
    site.excavator.swing = Math.PI;
    const v = site[who];
    if (who === 'excavator') { v.z = -6; }
    else { site.excavator.x = 30; site.excavator.z = -30; }
    const go = (d: number, sec: number) => (who === 'truck' ? drive(site, { drive: d }, sec) : drive(site, {}, sec, { drive: d }));
    go(1, who === 'truck' ? 12 : 15);
    expect(v.y).toBeLessThan(-2.8);
    go(-1, who === 'truck' ? 20 : 28);
    expect(v.y).toBeGreaterThan(-0.05); expect(v.z).toBeLessThan(-2);
  });
  it('遇到 3 m 斷崖會停下,可倒車離開', () => {
    const site = new Site(away());
    shape(site, (_x, z) => (z > 10 ? -3 : 0));
    drive(site, { drive: 1 }, 12);
    expect(site.truck.y).toBeGreaterThan(-0.6);
    const z = site.truck.z;
    drive(site, { drive: -1 }, 3);
    expect(site.truck.z).toBeLessThan(z - 2);
  });
});

describe('機具之間不互穿', () => {
  it('卡車開向挖土機會停下,可倒車離開', () => {
    const site = new Site(away());
    drive(site, { drive: 1 }, 12);
    expect(overlap(site)).toBeLessThan(0.02);
    expect(site.truck.z).toBeGreaterThan(-10);
    const z = site.truck.z;
    drive(site, { drive: -1 }, 3);
    expect(site.truck.z).toBeLessThan(z - 2);
  });
  it.each([1, 2, 3])('在卡車旁隨機亂動(種子 %d):不互穿、至少一個單鍵能動、土量守恆', (seed) => {
    const site = new Site(params), r = rng(seed * 6007), pick = () => Math.round(r() * 2.4 - 1.2), before = site.totalVolume();
    // 手臂先抬高,從卡車正上方開始
    Object.assign(site.excavator, { swing: Math.PI / 2, boom: 55 * deg });
    expect(overlap(site)).toBeLessThan(0);
    let worst = 0, stuck = 0;
    for (let k = 0; k < 500; k++) {
      drive(site, { drive: r() < 0.3 ? pick() : 0, steer: pick(), bed: r() < 0.3 ? pick() : 0 }, 0.2 + r() * 0.4,
        { boom: r() < 0.3 ? -1 : pick(), stick: pick(), bucket: pick(), swing: pick(), drive: r() < 0.2 ? pick() : 0, turn: r() < 0.2 ? pick() : 0 });
      worst = Math.max(worst, overlap(site));
      if (k % 20) continue;
      drive(site, {}, 0.4);
      const free = (['boom', 'stick', 'bucket', 'swing'] as const).some((j) => [1, -1].some((d) => {
        const probe = new Site(params);
        probe.terrain.hard.set(site.terrain.hard); probe.terrain.loose.set(site.terrain.loose);
        Object.assign(probe.excavator, structuredClone(site.excavator)); Object.assign(probe.truck, structuredClone(site.truck));
        drive(probe, {}, 1, { [j]: d });
        return Math.abs(probe.excavator[j] - site.excavator[j]) > 0.5 * deg;
      }));
      if (!free) stuck++;
    }
    expect(worst).toBeLessThan(0.15);
    expect(stuck).toBe(0);
    expect(Math.abs(site.totalVolume() - before)).toBeLessThan(1e-6);
  }, 60000);
});

describe('裝、運、卸', () => {
  const loaded = () => { const s = new Site(away()); s.truck.load = 6; return s; };
  it('完整流程:挖土裝車、開到場外卸土區、升斗卸光、土慢慢離場,全程守恆', () => {
    const site = new Site(params), before = site.totalVolume(), pilot = new Autopilot(() => ({ swing: 0, stick: 0.9 }), Math.PI / 2);
    while (pilot.cycles < 4) site.step(pilot.command(site, dt), dt);
    drive(site, {}, 2);
    expect(site.truck.load).toBeGreaterThan(3.2);
    const carried = site.truck.load;
    goTo(site, 20, 30); goTo(site, site.zone.x + 5, site.zone.z - 1);
    drive(site, { drive: 0 }, 3);
    expect(site.truck.load).toBe(carried);
    drive(site, { bed: 1 }, 10);
    expect(site.truck.load).toBe(0);
    expect(Math.abs(site.totalVolume() - before)).toBeLessThan(1e-6);
    drive(site, {}, 40);
    expect(site.gone).toBeGreaterThan(carried * 0.95);
    expect(Math.abs(site.totalVolume() - before)).toBeLessThan(1e-6);
  }, 30000);
  it('在卸土區外倒的土會留在原地', () => {
    const site = loaded();
    drive(site, { bed: 1 }, 10);
    drive(site, {}, 5);
    expect(site.truck.load).toBe(0); expect(site.gone).toBe(0);
    expect(site.terrain.loose.reduce((a, b) => a + b, 0) * site.terrain.cell ** 2).toBeCloseTo(6);
  });
  it('放平車斗行駛不掉土;車斗放回可再裝', () => {
    const site = loaded();
    drive(site, { drive: 1, steer: 0.3 }, 5);
    expect(site.truck.load).toBe(6);
    drive(site, { bed: 1 }, 6); drive(site, { bed: -1 }, 6);
    expect(site.truck.bed).toBeCloseTo(0, 3);
  });
  it.each([[0.8, 1], [2, 0]])('鏟斗落土偏離車斗邊緣 %d 公尺時,進車斗的比例為 %d', (off, want) => {
    const site = new Site(params), t = site.truck, edge = params.truck.bed.width / 2;
    const drop = (site as unknown as { drop(x: number, y: number, z: number, v: number, mix: number, assist: boolean): void }).drop.bind(site);
    drop(t.x - edge - off, 4, t.z - 1, 0.5, 1, true);
    drive(site, {}, 2);
    expect(t.load).toBeCloseTo(0.5 * want);
  });
  it('車斗滿了會溢到地面,土量不變', () => {
    const site = new Site(params), before = site.totalVolume();
    site.truck.load = params.truck.bed.capacity - 0.3;
    const pilot = new Autopilot(() => ({ swing: 0, stick: 0.9 }), Math.PI / 2);
    while (pilot.cycles < 2) site.step(pilot.command(site, dt), dt);
    drive(site, {}, 2);
    expect(site.truck.load).toBeCloseTo(params.truck.bed.capacity);
    expect(site.totalVolume() - before).toBeCloseTo(params.truck.bed.capacity - 0.3, 6);
  });
});

describe('守恆與重播', () => {
  /** 1,000 次隨機操作:挖、裝、開、卸、拉回都會發生 */
  const play = (seed: number) => {
    const p: Params = { ...params, truck: { ...params.truck, start: { x: -36, z: 36, heading: 0 } } };
    const site = new Site(p), r = rng(seed), pick = () => Math.round(r() * 2.4 - 1.2);
    site.truck.load = 9;
    const before = site.totalVolume();
    Object.assign(site.excavator, { x: -44, z: 36, swing: Math.PI / 2, boom: 55 * deg });
    let worst = 0, unloaded = 0;
    for (let k = 0; k < 1000; k++) {
      const had = site.truck.load;
      drive(site, { drive: r() < 0.2 ? pick() : 0, steer: pick(), bed: r() < 0.25 ? pick() : k % 60 < 25 ? 1 : -1 }, 0.2 + r() * 0.3,
        { boom: pick(), stick: pick(), bucket: pick(), swing: pick(), drive: r() < 0.1 ? pick() : 0 });
      if (k % 100 === 50) site.recover(k % 200 === 50 ? 'truck' : 'excavator');
      unloaded += Math.max(0, had - site.truck.load);
      worst = Math.max(worst, Math.abs(site.totalVolume() - before));
    }
    return { site, worst, unloaded };
  };
  it('固定種子 1,000 次操作,地形+鏟斗+車斗+空中+離場的總量不變,且可重播', () => {
    const a = play(4242), b = play(4242);
    expect(a.site.dug).toBeGreaterThan(5);
    expect(a.unloaded).toBeGreaterThan(0.3);
    expect(a.site.gone).toBeGreaterThan(0.5);
    expect(a.worst).toBeLessThan(1e-6);
    expect(b.site.excavator).toEqual(a.site.excavator); expect(b.site.truck).toEqual(a.site.truck);
    expect(b.site.terrain.loose).toEqual(a.site.terrain.loose);
  }, 60000);
});

it('遠處與卸土區同時有變動時,回報的更新範圍不會合成整張地圖', () => {
  const site = new Site(params), t = site.terrain;
  t.takeDirty();
  t.deposit(site.zone.x, site.zone.z, 1, 0.35); t.deposit(40, -40, 1, 0.35);
  const cells = t.takeDirty().reduce((n, d) => n + (d.x1 - d.x0 + 1) * (d.z1 - d.z0 + 1), 0);
  expect(cells).toBeGreaterThan(0); expect(cells).toBeLessThan(400);
});

describe('拉回平地', () => {
  it.each(['excavator', 'truck'] as const)('%s 被環形深溝困住時,移到溝外平地;保留載土、不改地形、可以開走', (who) => {
    const site = new Site(away({ x: who === 'truck' ? 0 : 30, z: who === 'truck' ? 0 : -30 }));
    if (who === 'truck') { site.excavator.x = 30; site.excavator.z = -30; }
    shape(site, (x, z) => (Math.hypot(x, z) > 6 && Math.hypot(x, z) < 9 ? -3 : 0));
    const v = site[who];
    v.load = 0.8;
    const hard = site.terrain.hard.slice(), before = site.totalVolume();
    expect(site.recover(who)).toBe(true);
    expect(site.terrain.hard).toEqual(hard);
    const d = Math.hypot(v.x, v.z);
    expect(d).toBeGreaterThan(9); expect(d).toBeLessThan(18);
    expect(overlap(site)).toBeLessThan(0);
    drive(site, {}, 1);
    expect(v.load).toBe(0.8); expect(site.totalVolume()).toBeCloseTo(before, 6);
    const at = { x: v.x, z: v.z }, go = (n: number) => (who === 'truck' ? drive(site, { drive: n }, 3) : drive(site, {}, 3, { drive: n }));
    go(1); let moved = Math.hypot(v.x - at.x, v.z - at.z);
    go(-1); go(-1); moved = Math.max(moved, Math.hypot(v.x - at.x, v.z - at.z));
    expect(moved).toBeGreaterThan(1.5);
  });
  it('困在大坑底部時拉回坑外,而不是坑底', () => {
    const site = new Site(away({ x: 40, z: -40 }));
    shape(site, (x, z) => (Math.abs(x) < 8 && Math.abs(z) < 8 ? -4 : 0));
    site.excavator.y = -4;
    expect(site.recover('excavator')).toBe(true);
    expect(site.excavator.y).toBeCloseTo(0, 1);
  });
  it('被溝圍住、只剩比車身窄的缺口時,卡車會移到溝外', () => {
    const site = new Site(away({ x: 0, z: 0 }));
    site.excavator.x = 30; site.excavator.z = -30;
    shape(site, (x, z) => { const d = Math.hypot(x, z); return d > 6 && d < 8.4 && !(z > 0 && Math.abs(x) < 1.1) ? -2 : 0; });
    expect(site.recover('truck')).toBe(true);
    expect(Math.hypot(site.truck.x, site.truck.z)).toBeGreaterThan(8.4);
  });
  /** 3 m 深、28 m 見方的坑,唯一出口為指定坡度 */
  const pit = (slope: number) => {
    const site = new Site(away({ x: 0, z: 0 }));
    site.excavator.x = 40; site.excavator.z = -40;
    shape(site, (x, z) => (Math.abs(x) < 14 && Math.abs(z) < 14 ? -3
      : Math.abs(x) < 6 && z >= 14 ? Math.min(0, -3 + (z - 14) * Math.tan(slope * deg)) : 0));
    Object.assign(site.truck, { x: 5, z: -3, y: -3 });
    return site;
  };
  it.each([21, 23, 25])('坑的唯一出口是 %d° 坡(卡車爬不上)時,拉到坑外', (slope) => {
    const site = pit(slope);
    expect(site.recover('truck')).toBe(true);
    expect(site.truck.y).toBeGreaterThan(-0.1);
  });
  it('出口坡 15° 開得出去時,留在坑內不算錯,但一定會移開', () => {
    const site = pit(15), { x, z } = site.truck;
    expect(site.recover('truck')).toBe(true);
    expect(Math.hypot(site.truck.x - x, site.truck.z - z)).toBeGreaterThanOrEqual(params.recover.minMove);
  });
  it('坑壁在前方時,拉回後鏟斗不會插進坑壁而改變地形', () => {
    const site = new Site(away({ x: 40, z: -40 }));
    // 有緩坡出口,坑底算可行駛,車頭離坑壁 4.5 m
    shape(site, (x, z) => (Math.abs(x) < 14 && z < 14 && z > -14 ? -5 : Math.abs(x) < 6 && z <= -14 ? Math.min(0, -5 + (-14 - z) * Math.tan(12 * deg)) : 0));
    Object.assign(site.excavator, { x: 0, z: 9.5, y: -5, swing: Math.PI });
    const hard = site.terrain.hard.slice();
    for (let i = 0; i < 3; i++) {
      expect(site.recover('excavator')).toBe(true);
      expect(site.terrain.hard).toEqual(hard);
      let low = Infinity;
      eachContact(site.excavator, params.excavator, (x, y, z) => { low = Math.min(low, y - site.terrain.heightAt(x, z)); });
      expect(low).toBeGreaterThan(0);
    }
  });
  it('大片土地都不夠平時,退而求其次移到小塊平地', () => {
    const site = new Site(away({ x: 40, z: -40 }));
    // 全場 12° 斜坡(能走但不夠平),只有一塊 16 m 見方的孤立平台
    shape(site, (x, z) => (Math.abs(x - 20) < 8 && Math.abs(z) < 8 ? 25 : (x + 64) * Math.tan(12 * deg)));
    expect(site.recover('excavator')).toBe(true);
    expect(site.excavator.y).toBeCloseTo(25);
  });
  it('原本就在平地時,移到幾公尺外的平地,載土不變', () => {
    const site = new Site(params);
    site.excavator.load = 0.6;
    expect(site.recover('excavator')).toBe(true);
    const d = Math.hypot(site.excavator.x, site.excavator.z);
    expect(d).toBeGreaterThanOrEqual(params.recover.minMove); expect(d).toBeLessThan(params.recover.minMove + 4);
    expect(site.excavator.load).toBe(0.6); expect(overlap(site)).toBeLessThan(0);
  });
});

it('車斗裝滿後又多倒 6 斗,卡車仍開得走', () => {
  const site = new Site(params), pilot = new Autopilot(() => ({ swing: 0, stick: 0.9 }), Math.PI / 2);
  site.truck.load = 7;
  while (pilot.cycles < 9) site.step(pilot.command(site, dt), dt);
  drive(site, {}, 2, { boom: 1 });
  expect(site.truck.load).toBeCloseTo(params.truck.bed.capacity);
  const z = site.truck.z;
  drive(site, { drive: 1 }, 4);
  expect(Math.abs(site.truck.z - z)).toBeGreaterThan(5);
}, 30000);
