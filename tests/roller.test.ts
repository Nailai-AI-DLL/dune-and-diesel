import { describe, expect, it } from 'vitest';
import { params } from '../src/config/params';
import { FeelMeter } from '../src/feel/feel';
import { mix } from '../src/audio/mix';
import { RollerModel } from '../src/render/rollerModel';
import { TrackLayer } from '../src/feel/tracks';
import { rollerCommand } from '../src/input/mapping';
import { simpleRoller } from '../src/input/simple';
import { idleCommand, idleRollerCommand, type RollerCommand } from '../src/sim/command';
import { desertLand, GRAVEL, SAND } from '../src/sim/land';
import { fleetContacts } from '../src/sim/collide';
import { createRoller, drumContact } from '../src/sim/roller';
import { Site } from '../src/sim/site';

const dt = 1 / params.sim.hz;
/** 其他機具移開的平坦工地 */
const empty = (land = false) => {
  const s = new Site(params, undefined, land ? desertLand : undefined); Object.assign(s.crane, { x: 57, z: -57 });
  (['excavator', 'truck', 'dozer', 'loader'] as const).forEach((v, i) => Object.assign(s[v], { x: -45, z: -40 + i * 12 }));
  Object.assign(s.roller, { x: 0, z: -12, heading: 0 });
  return s;
};
const roll = (s: Site, seconds: number, cmd: Partial<RollerCommand> = {}) => { for (let i = 0; i < seconds * params.sim.hz; i++) s.step(idleCommand(), dt, undefined, undefined, undefined, { ...idleRollerCommand(), ...cmd }); };
/** 在前方鋪一層高低不平的鬆土 */
const spread = (s: Site, mix = 1) => {
  let r = 7; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 300; i++) s.terrain.deposit((rnd() - 0.5) * 5, -6 + rnd() * 12, 0.08, 0.5, mix);
  roll(s, 2);
};
const look = (s: Site) => {
  const tops: number[] = []; let loose = 0;
  for (let z = -3; z <= 3; z += 0.25) for (let x = -0.75; x <= 0.75; x += 0.25) { tops.push(s.terrain.topAt(x, z)); loose += s.terrain.topAt(x, z) - s.terrain.hardAt(x, z); }
  // 起伏:與左右、前後鄰點平均的差
  let bump = 0, n = 0;
  for (let k = 7; k < tops.length - 7; k++) { bump += Math.abs(tops[k] - (tops[k - 7] + tops[k + 7]) / 2); n++; }
  return { mean: tops.reduce((a, b) => a + b) / tops.length, loose: loose / tops.length, bump: bump / n };
};

describe('壓實土壤', () => {
  it('來回壓四趟,鬆土變硬、地面變低變平,總土量不變', () => {
    const s = empty(); spread(s);
    const total = s.totalVolume(), before = look(s);
    for (let k = 0; k < 4; k++) { roll(s, 14, { drive: k % 2 ? -1 : 1, shake: 1 }); roll(s, 1, { shake: 1 }); }
    const after = look(s);
    expect(before.loose).toBeGreaterThan(0.25);
    expect(after.loose).toBeLessThan(0.02);
    expect(after.mean).toBeLessThan(before.mean - 0.03);
    expect(after.bump).toBeLessThan(before.bump * 0.35);
    expect(s.totalVolume()).toBeCloseTo(total, 6);
  });
  it('振動比不振動壓得快', () => {
    const left = ([1, -1] as const).map((shake) => { const s = empty(); spread(s); roll(s, 9, { drive: 0, shake }); roll(s, shake > 0 ? 14 : 9, { drive: 1, shake }); return look(s).loose; });
    expect(left[0]).toBeLessThan(left[1] * 0.65);
  });
  it('原地振動不會改變地面', () => {
    const s = empty(); spread(s); s.roller.z = 0; roll(s, 1);
    const changes = s.terrain.changes;
    roll(s, 5, { shake: 1 });
    expect(s.roller.buzz).toBe(1); expect(s.terrain.changes).toBe(changes);
  });
  it('沒挖過的平地壓過去不變', () => {
    const s = empty(true); roll(s, 1);
    const total = s.totalVolume(); roll(s, 10, { drive: 1 });
    expect(s.roller.travel).toBeGreaterThan(20); expect(s.terrain.packed.every((v) => v === 0)).toBe(true); expect(s.totalVolume()).toBeCloseTo(total, 6);
  });
  it('壓實的土再挖起來仍是原本填的土質', () => {
    for (const mix of [SAND, GRAVEL]) {
      const s = empty(true), t = s.terrain; spread(s, mix);
      for (let k = 0; k < 6; k++) { roll(s, 14, { drive: k % 2 ? -1 : 1, shake: 1 }); roll(s, 1, { shake: 1 }); }
      const depth = t.packed[256 * t.n + 256], total = s.totalVolume();
      expect(depth).toBeGreaterThan(0.1); expect(t.mixAt(0, 0)).toBe(mix);
      // 表面剩下的一點點鬆土換成別種土質,確認挖起來的是壓實層的土
      t.mix[256 * t.n + 256] = mix === SAND ? GRAVEL : SAND;
      const got = t.cut(0.05, 0.05, t.topAt(0.05, 0.05) - depth * 0.6);
      expect(got).toBeGreaterThan(0); expect(t.takenMix).toBeCloseTo(mix, 1); expect(t.packed[256 * t.n + 256]).toBeCloseTo(depth * 0.4, 2);
      // 挖穿壓實層後就是原生土
      t.cut(0.05, 0.05, -0.5); expect(t.packed[256 * t.n + 256]).toBe(0);
      expect(s.totalVolume()).toBeLessThan(total);
    }
  }, 30000);
  it('沿坑邊壓過去,土不會被推下去也不會憑空增減', () => {
    const s = empty(); for (let x = 1; x < 5; x += 0.25) for (let z = -8; z < 8; z += 0.25) s.terrain.cut(x, z, -2);
    roll(s, 3); const total = s.totalVolume(), floor = s.terrain.topAt(3.5, 0);
    Object.assign(s.roller, { x: -1 }); roll(s, 12, { drive: 1, shake: 1 });
    expect(s.totalVolume()).toBeCloseTo(total, 6); expect(s.terrain.topAt(3.5, 0)).toBeCloseTo(floor, 1);
    expect(s.terrain.hard.every(Number.isFinite)).toBe(true);
  });
});

describe('壓路機行駛', () => {
  it('調參:倒車跟著最高速度,振動時的速度可以比最高速度快', () => {
    const p = structuredClone(params), t = new Site(p); Object.assign(t.crane, { x: 57, z: -57 }); (['excavator', 'truck', 'dozer', 'loader'] as const).forEach((v, i) => Object.assign(t[v], { x: -45, z: -40 + i * 12 }));
    Object.assign(p.roller.speed, { drive: 3, shaking: 4 }); Object.assign(t.roller, { x: 0, z: 0 });
    roll(t, 4, { drive: -1 }); expect(t.roller.vel.drive).toBeCloseTo(-3, 2); roll(t, 5, { drive: 1, shake: 1 }); expect(t.roller.vel.drive).toBeCloseTo(4, 2);
  });
  it('振動時較慢,放開右手仍維持振動,沒人開時停止', () => {
    const s = empty(); roll(s, 0.1, { shake: 1 }); roll(s, 5, { drive: 1 });
    expect(s.roller.vel.drive).toBeCloseTo(params.roller.speed.shaking, 2);
    roll(s, 5, { drive: 1, shake: -1 }); expect(s.roller.buzz).toBe(0); expect(s.roller.vel.drive).toBeCloseTo(params.roller.speed.drive, 2);
  });
  it('左轉往左;鋼輪在折點前方跟著轉', () => {
    const s = empty(); roll(s, 4, { drive: 1, steer: 1 });
    expect(s.roller.x).toBeGreaterThan(0.5); expect(s.roller.heading).toBeGreaterThan(0.3);
    const d = drumContact(s.roller, params.roller); expect(d.heading).toBeCloseTo(s.roller.heading + s.roller.steer, 9);
  });
  it('鋼輪沿自己的方向滾,不會側滑', () => {
    const s = empty(); roll(s, 6, { drive: 1, steer: 1 });
    for (let i = 0; i < 60; i++) {
      const a = drumContact(s.roller, params.roller); roll(s, dt, { drive: 1, steer: 1 }); const b = drumContact(s.roller, params.roller);
      const dx = b.x - a.x, dz = b.z - a.z, side = Math.abs(dx * Math.cos(a.heading) - dz * Math.sin(a.heading));
      expect(side / Math.hypot(dx, dz)).toBeLessThan(0.02);
    }
  });
  it('原地打方向盤時,前段不會掃進旁邊的機具', () => {
    const s = empty(); roll(s, 1); Object.assign(s.dozer, { x: 3.45, z: -11.4, heading: 0 });
    const worst = () => Math.max(...fleetContacts('roller', s, params));
    const before = Math.max(0, worst()); roll(s, 3, { steer: 1 });
    expect(s.roller.steer).toBeLessThan(params.roller.maxSteer - 0.05); expect(worst()).toBeLessThanOrEqual(before + 1e-6);
  });
  it('壓得過散開的鬆土,太高的土堆會擋住', () => {
    const low = empty(); spread(low); roll(low, 12, { drive: 1 }); expect(low.roller.z).toBeGreaterThan(8);
    // 一車多的土堆約 1.8 公尺高,仍可慢慢壓過去
    const load = empty(); for (let i = 0; i < 20; i++) load.terrain.deposit(0, 0, 0.7, 1.2, 1); roll(load, 2); roll(load, 9, { drive: 1 }); expect(load.roller.z).toBeGreaterThan(8);
    const high = empty(); for (let i = 0; i < 40; i++) high.terrain.deposit(0, 0, 2, 1.5); roll(high, 4); roll(high, 14, { drive: 1 }); expect(high.roller.z).toBeLessThan(0);
  });
  it('困在坑裡時能拉回平地,並停止振動', () => {
    const s = empty(true); for (let x = -5; x <= 5; x += 0.25) for (let z = -17; z <= -7; z += 0.25) s.terrain.cut(x, z, -3);
    roll(s, 2, { shake: 1 }); expect(s.recover('roller')).toBe(true); roll(s, 1);
    expect(s.roller.y).toBeGreaterThan(-0.6); expect(s.roller.shaking).toBe(false);
  });
});

describe('壓路機操作與回饋', () => {
  it('I 開始振動、K 停止;滑鼠模式按住左鍵才振動', () => {
    expect(rollerCommand(new Set(['KeyI', 'KeyW', 'KeyA']), null, 0.1)).toMatchObject({ drive: 1, steer: 1, shake: 1 });
    expect(rollerCommand(new Set(['KeyK']), null, 0.1).shake).toBe(-1); expect(rollerCommand(new Set(), null, 0.1).shake).toBe(0);
    expect(simpleRoller(new Set(['KeyS']), { work: true, dump: false })).toMatchObject({ drive: -1, shake: 1 }); expect(simpleRoller(new Set(), { work: false, dump: false }).shake).toBe(-1);
  });
  it('壓薄土的聲音跟著壓路機,不留在先前滑落的地方', () => {
    const on = { ...new FeelMeter().now, press: 1 }, m = mix(on, params.audio); expect(m.press).toBeGreaterThan(0.1); expect(m.slide).toBe(0);
    expect(mix(on, { ...params.audio, soil: 0 }).press).toBe(0);
  });
  it('暫停時鋼輪不抖動,時間往前走才抖', () => {
    const m = new RollerModel(params.roller), s = { ...createRoller(params.roller), buzz: 1 }, y = () => { m.update(s); return m['drum'].position.y; };
    const a = y(); for (let i = 0; i < 5; i++) { const until = performance.now() + 3; while (performance.now() < until); expect(y()).toBe(a); }
    m.clock += 0.01; expect(y()).not.toBe(a);
  });
  it('只留下一道與鋼輪同寬的平滑痕跡,沒有胎紋', () => {
    const s = empty(), t = new TrackLayer(params); t.update(s); roll(s, 5, { drive: 1 });
    let all: ReturnType<TrackLayer['update']> = []; t.update(s);
    for (let i = 0; i < 120; i++) { roll(s, dt, { drive: 1 }); all = all.concat(t.update(s)); }
    expect(all.length).toBeGreaterThan(20); expect(all.every((q) => q.smooth && !q.tyre && q.width === params.roller.drum.width)).toBe(true);
  });
  it('開著壓路機振動時鏡頭會震,開別台時不會', () => {
    const s = empty(), f = new FeelMeter(), g = new FeelMeter();
    for (let i = 0; i < 180; i++) { roll(s, dt, { drive: 1, shake: 1 }); const h = s.takeHappenings(); f.update(s, h, 'roller', dt); g.update(s, h, 'dozer', dt); }
    expect(f.now.buzz).toBeGreaterThan(0.9); expect(f.now.shake).toBeGreaterThan(0.2); expect(g.now.shake).toBeLessThan(0.05);
  });
});
