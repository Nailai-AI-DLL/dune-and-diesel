import { describe, expect, it } from 'vitest';
import { params } from '../src/config/params';
import { Autopilot } from '../src/sim/autopilot';
import { idleCommand, type ExcavatorCommand } from '../src/sim/command';
import { eachContact, penetration } from '../src/sim/excavator';
import { Site } from '../src/sim/site';
import { DeformableTerrain } from '../src/sim/terrain';

const dt = 1 / params.sim.hz, deg = Math.PI / 180;
/** 測試用較小的場地,物理規則相同;卡車停在角落、不設卸土區,只測挖土 */
const small = {
  ...params, world: { ...params.world, size: 48 }, zone: { ...params.zone, size: 0 },
  truck: { ...params.truck, start: { x: 18, z: -18, heading: 0 } },
};
const make = () => new Site(small);
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const run = (site: Site, c: Partial<ExcavatorCommand>, sec: number) => {
  for (let i = 0; i < Math.round(sec / dt); i++) site.step({ ...idleCommand(), ...c }, dt);
};
const settle = (t: DeformableTerrain, limit = 6000) => { let n = 0; while (t.activeCells && n < limit) { t.relax(); n++; } return n; };

function expectValid(t: DeformableTerrain, bedrock = params.soil.bedrock) {
  for (let i = 0; i < t.hard.length; i++)
    if (!(t.loose[i] >= 0 && t.hard[i] >= -bedrock - 1e-9 && Number.isFinite(t.top(i)))) throw new Error(`格子 ${i} 異常`);
}
/** 停止崩落後,鬆土與裸露硬土往低處的最大坡度 */
function maxSlopes(t: DeformableTerrain) {
  let loose = 0, hard = 0;
  for (let z = 1; z < t.n - 1; z++) for (let x = 1; x < t.n - 1; x++) {
    const i = z * t.n + x;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const a = Math.atan((t.top(i) - t.top(i + dz * t.n + dx)) / (Math.hypot(dx, dz) * t.cell)) / deg;
      if (t.loose[i] > 0) loose = Math.max(loose, a); else hard = Math.max(hard, a);
    }
  }
  return { loose, hard };
}

describe('地形', () => {
  it('先取鬆土再取硬土,硬土乘以膨脹係數', () => {
    const t = new DeformableTerrain(16, 0.25, params.soil), a = t.cell ** 2;
    t.loose[t.n * 32 + 32] = 0.2;
    const x = 0.1, z = 0.1;
    expect(t.cut(x, z, 0.1)).toBeCloseTo(0.1 * a);
    expect(t.cut(x, z, -0.4)).toBeCloseTo((0.1 + 0.4 * 1.25) * a);
  });
  it('挖不過岩盤,也挖不到邊界外', () => {
    const t = new DeformableTerrain(16, 0.25, params.soil);
    t.cut(0, 0, -50);
    expect(t.hardAt(0, 0)).toBe(-params.soil.bedrock);
    expect(t.cut(7.9, 0, -1)).toBe(0);
  });
  it('土堆與直壁會在有限步數內停止,坡度不超過設定,且土量不變', () => {
    const t = new DeformableTerrain(24, 0.25, params.soil);
    const before = t.totalVolume();
    t.deposit(-5, 0, 20, 0.5);
    let dug = 0;
    for (let x = 2; x < 6; x += 0.125) for (let z = -2; z < 2; z += 0.125) dug += t.cut(x, z, -3);
    expect(settle(t)).toBeLessThan(6000);
    expectValid(t);
    const m = maxSlopes(t);
    expect(m.loose).toBeLessThanOrEqual(36); expect(m.hard).toBeLessThanOrEqual(66);
    expect(m.loose).toBeGreaterThan(30);
    expect(Math.abs(t.totalVolume() + dug - 20 - before)).toBeLessThan(1e-6);
  });
  it('蓋在陡硬土上的薄層鬆土會流走', () => {
    const t = new DeformableTerrain(16, 0.25, params.soil);
    for (let i = 0; i < t.hard.length; i++) t.hard[i] = -Math.max(0, (i % t.n) - 20) * 0.25 * Math.tan(50 * deg) * (i % t.n < 28 ? 1 : 0) - (i % t.n >= 28 ? 2.4 : 0);
    t.deposit(24 * 0.25 - 8 + 0.1, 0, 0.2, 0.3);
    settle(t);
    expect(maxSlopes(t).loose).toBeLessThanOrEqual(36);
  });
});

describe('挖與倒', () => {
  it('一個完整循環能挖起、載住並倒出土', () => {
    const site = make(), pilot = new Autopilot(() => ({ swing: 0, stick: 0.9 }));
    let peak = 0, carried = 0;
    while (pilot.cycles < 1) {
      site.step(pilot.command(site, dt), dt);
      peak = Math.max(peak, site.excavator.load);
      if (Math.abs(site.excavator.swing - 1) < 0.02) carried = site.excavator.load;
    }
    expect(peak).toBeGreaterThan(0.6);
    expect(carried).toBeGreaterThan(0.6);
    expect(site.excavator.load).toBeLessThan(0.05);
  });
  it('照畫面提示逐鍵按 I、S、J、K、L,能挖到並倒出至少半斗土', () => {
    const site = make();
    run(site, { stick: 1 }, 1);
    for (let i = 0; i < 600 && !site.dug; i++) site.step({ ...idleCommand(), boom: -1 }, dt);
    run(site, { boom: -1 }, 0.3);
    run(site, { stick: -1 }, 2.5);
    run(site, { bucket: 1 }, 2);
    run(site, { boom: 1 }, 1.5);
    expect(site.excavator.load).toBeGreaterThan(0.5);
    run(site, { bucket: -1 }, 3);
    expect(site.excavator.load).toBeLessThan(0.05);
  });
  it('阻力:挖土時比空中慢,但不低於最低速度', () => {
    const site = make(), pilot = new Autopilot(() => ({ swing: 0, stick: 0.9 }));
    let least = 1;
    while (pilot.cycles < 2) { site.step(pilot.command(site, dt), dt); least = Math.min(least, site.excavator.ease); }
    expect(least).toBeLessThan(0.8); expect(least).toBeGreaterThanOrEqual(params.dig.minSpeed);
    run(site, {}, 1);
    expect(site.excavator.ease).toBeGreaterThan(0.99);
  });
  it('斗背壓地不取土', () => {
    const site = make();
    run(site, { bucket: 1 }, 2.5);
    run(site, { boom: -1 }, 4);
    expect(site.dug).toBe(0);
    expect(site.excavator.load).toBe(0);
  });
  it('快速揮動不漏挖:四步掃完的溝,與慢慢掃過的一樣', () => {
    const trench = (steps: number) => {
      const p = structuredClone(small);
      p.dig.capacity = 1000; p.dig.minSpeed = 1; p.dig.resistance = 0;
      p.excavator.speed.stick = (50 * deg) / (steps * dt);
      p.excavator.ramp.start = p.excavator.ramp.stop = 1e-6;
      const site = new Site(p), s = site.excavator;
      Object.assign(s, { boom: 14 * deg, stick: 45 * deg, bucket: 15 * deg });
      for (let i = 0; i < steps; i++) site.step({ ...idleCommand(), stick: -1 }, dt);
      expect(s.stick / deg).toBeCloseTo(95, 0);
      settle(site.terrain);
      return site.terrain;
    };
    const fast = trench(4), slow = trench(200);
    let worst = 0, cut = 0;
    for (let z = 4; z < 9; z += 0.25) {
      cut = Math.min(cut, slow.hardAt(0.1, z));
      worst = Math.max(worst, fast.hardAt(0.1, z) - slow.hardAt(0.1, z));
    }
    expect(cut).toBeLessThan(-0.3);
    expect(worst).toBeLessThan(0.12);
  });
  it('滿斗後繼續硬挖或倒車拖行,不會堆出土塔', () => {
    const highest = (t: DeformableTerrain) => { let m = 0; for (let i = 0; i < t.hard.length; i++) m = Math.max(m, t.top(i)); return m; };
    for (const last of [{ stick: -1 }, { drive: -1 }, { drive: -1, stick: -1 }, { swing: 1 }]) {
      const site = make();
      run(site, { stick: 1 }, 1);
      run(site, { boom: -1 }, 2.5);
      let peak = 0;
      for (let i = 0; i < 600; i++) { site.step({ ...idleCommand(), ...last }, dt); if (i % 5 === 0) peak = Math.max(peak, highest(site.terrain)); }
      expect(peak, JSON.stringify(last)).toBeLessThan(2);
    }
  });
  it('斗背壓著時腳下地面下降,再往下壓也不會穿進硬土', () => {
    const site = make(), t = site.terrain;
    run(site, { bucket: 1 }, 2.5);
    run(site, { boom: -1 }, 4);
    for (let i = 0; i < t.hard.length; i++) {
      const z = (Math.floor(i / t.n) + 0.5) * t.cell - t.half;
      if (z < 2) t.hard[i] = -0.1;
    }
    run(site, { boom: -1 }, 4);
    expect(penetration(site.excavator, small, t)).toBeLessThan(0.03);
  });
  it('固定挖倒循環的土量完全守恆', () => {
    const site = make(), pilot = new Autopilot(() => ({ swing: 0, stick: 0.9 })), before = site.totalVolume();
    while (pilot.cycles < 5) site.step(pilot.command(site, dt), dt);
    expect(site.dug).toBeGreaterThan(3);
    expect(Math.abs(site.totalVolume() - before)).toBeLessThan(1e-6);
  });
  it('能挖出 3 m 深的坑,並在旁邊堆出土丘', () => {
    const site = make(), pilot = new Autopilot((c) => ({ swing: ((c % 3) - 1) * 0.16, stick: 0.7 + (Math.floor(c / 3) % 3) * 0.2 }));
    const depth = () => site.terrain.hard.reduce((a, b) => Math.min(a, b), 0);
    while (pilot.cycles < 90 && depth() > -3.2) for (let i = 0; i < 600; i++) site.step(pilot.command(site, dt), dt);
    settle(site.terrain);
    expect(depth()).toBeLessThan(-3);
    expect(site.terrain.loose.reduce((a, b) => Math.max(a, b), 0)).toBeGreaterThan(1);
    expectValid(site.terrain);
  }, 30000);
});

describe('車身貼地', () => {
  const ramp = (angle: number) => {
    const site = make(), t = site.terrain;
    for (let i = 0; i < t.hard.length; i++) {
      const z = (Math.floor(i / t.n) + 0.5) * t.cell - t.half;
      t.hard[i] = Math.min(4, Math.max(0, z - 4) * Math.tan(angle * deg));
    }
    return site;
  };
  it('15° 坡能上去也能倒車下來,車頭跟著抬高', () => {
    const site = ramp(15);
    run(site, { boom: 1 }, 1);
    run(site, { drive: 1 }, 7);
    expect(site.excavator.pitch / deg).toBeCloseTo(15, 0);
    run(site, { drive: -1 }, 7);
    expect(site.excavator.z).toBeLessThan(1);
  });
  it('3 m 斷崖前柔和停下,不會衝下去也不急停', () => {
    const site = make(), t = site.terrain;
    for (let i = 0; i < t.hard.length; i++) if ((Math.floor(i / t.n) + 0.5) * t.cell - t.half > 6) t.hard[i] = -3;
    site.excavator.swing = Math.PI;
    let jolt = 0;
    for (let i = 0; i < 600; i++) {
      const v = site.excavator.vel.drive;
      site.step({ ...idleCommand(), drive: 1 }, dt);
      jolt = Math.max(jolt, v - site.excavator.vel.drive);
    }
    expect(site.excavator.z).toBeGreaterThan(3); expect(site.excavator.y).toBeGreaterThan(-1);
    expect(jolt).toBeLessThan(params.excavator.speed.drive / params.excavator.ramp.driveStop * dt * 1.6);
    const z = site.excavator.z;
    run(site, { drive: -1 }, 2);
    expect(site.excavator.z).toBeLessThan(z - 1);
  });
  it('60° 坡柔和停下,仍可倒車', () => {
    const site = ramp(60);
    run(site, { boom: 1 }, 1);
    // 鏟斗轉到後面,只測履帶遇到陡坡
    site.excavator.swing = Math.PI;
    let jolt = 0;
    for (let i = 0; i < 600; i++) {
      const v = site.excavator.vel.drive;
      site.step({ ...idleCommand(), drive: 1 }, dt);
      jolt = Math.max(jolt, v - site.excavator.vel.drive);
    }
    const z = site.excavator.z;
    expect(z).toBeLessThan(5); expect(jolt).toBeLessThan(params.excavator.speed.drive / params.excavator.ramp.driveStop * dt * 1.6); expect(Math.abs(site.excavator.pitch / deg)).toBeLessThanOrEqual(30);
    run(site, { drive: -1 }, 2);
    expect(site.excavator.z).toBeLessThan(z - 1);
  });
});

/** 是否至少有一個單一手臂動作能在 1 秒內移動超過 0.5 度;在副本上試,不留下痕跡 */
function canMove(site: Site): boolean {
  return (['boom', 'stick', 'bucket'] as const).some((j) => [1, -1].some((d) => {
    const probe = new Site(site.p);
    probe.terrain.hard.set(site.terrain.hard); probe.terrain.loose.set(site.terrain.loose);
    Object.assign(probe.excavator, structuredClone(site.excavator));
    Object.assign(probe.truck, structuredClone(site.truck));
    run(probe, { [j]: d }, 1);
    return Math.abs(probe.excavator[j] - site.excavator[j]) > 0.5 * deg;
  }));
}

describe('岩盤', () => {
  it.each([0.5, 1, 2, 4])('岩盤在 %d m 深時,隨機操作不卡死也不穿過岩盤', (bedrock) => {
    const p = structuredClone(small);
    p.soil.bedrock = bedrock;
    let stuck = 0, deepest = 0;
    for (let seed = 1; seed <= 3; seed++) {
      const site = new Site(p), r = rng(seed * 104729 + bedrock * 10), pick = () => Math.round(r() * 2.4 - 1.2);
      for (let k = 0; k < 500; k++) {
        // 偏向往下壓,才會常碰到岩盤
        run(site, { boom: r() < 0.4 ? -1 : pick(), stick: pick(), bucket: pick(), swing: pick(), drive: r() < 0.2 ? pick() : 0 }, 0.2 + r() * 0.4);
        eachContact(site.excavator, p.excavator, (_x, y) => { deepest = Math.max(deepest, -bedrock - y); });
        if (k % 12 === 0) { run(site, {}, 0.3); if (!canMove(site)) stuck++; }
      }
      expectValid(site.terrain, bedrock);
    }
    expect(stuck).toBe(0);
    // 鏟斗收在車底並持續下壓時,會短暫壓入岩盤;地形本身不受影響
    expect(deepest).toBeLessThan(0.5);
  }, 60000);
});

describe('守恆與穩定', () => {
  const r0 = 1000;
  it.each([1, 2, 3, 4])('1,000 次隨機操作(種子 %d)土量守恆、可重播、至少一個單鍵能動', (seed) => {
    const play = (check: boolean) => {
      const site = make(), r = rng(seed * 7919), before = site.totalVolume();
      let stuck = 0, deepest = 0;
      for (let k = 0; k < r0; k++) {
        deepest = Math.max(deepest, penetration(site.excavator, small, site.terrain));
        const pick = () => Math.round(r() * 2.4 - 1.2);
        run(site, { boom: pick(), stick: pick(), bucket: pick(), swing: pick(), drive: r() < 0.3 ? pick() : 0, turn: r() < 0.2 ? pick() : 0 }, 0.2 + r() * 0.4);
        if (check && k % 25 === 0) {
          run(site, {}, 0.3);
          if (!canMove(site)) stuck++;
        } else if (k % 25 === 0) run(site, {}, 0.3);
      }
      return { site, before, stuck, deepest };
    };
    const { site, before, stuck, deepest } = play(true);
    expect(site.dug).toBeGreaterThan(5);
    expect(Math.abs(site.totalVolume() - before)).toBeLessThan(Math.min(1e-6, site.dug * 0.001));
    expectValid(site.terrain);
    expect(stuck).toBe(0);
    expect(deepest).toBeLessThan(0.05);
    if (seed === 1) {
      const again = play(false).site;
      expect(again.excavator).toEqual(site.excavator);
      expect(again.terrain.hard).toEqual(site.terrain.hard); expect(again.terrain.loose).toEqual(site.terrain.loose);
    }
  }, 60000);
});
