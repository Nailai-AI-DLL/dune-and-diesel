import { describe, expect, it } from 'vitest';
import { mix } from '../src/audio/mix';
import { params } from '../src/config/params';
import { FeelMeter } from '../src/feel/feel';
import { craneCommand } from '../src/input/mapping';
import { CraneHand, findCargo, type CraneAim } from '../src/input/simpleCrane';
import { AutoSave } from '../src/save/autosave';
import { rise, shapeOf } from '../src/sim/cargo';
import { bodies, fleetContacts, VEHICLES, type VehicleName } from '../src/sim/collide';
import { idleCommand, idleCraneCommand, idleDozerCommand, type CraneCommand } from '../src/sim/command';
import { boomTip, plumb } from '../src/sim/crane';
import { desertLand } from '../src/sim/land';
import { Site } from '../src/sim/site';

const dt = 1 / params.sim.hz, cfg = params.crane, { pipe, beam } = params.cargo;
const OTHERS = VEHICLES.filter((v) => v !== 'crane');
/** 其他機具移開、吊車在原點;吊物移到遠處 */
const empty = (land?: typeof desertLand) => {
  const s = new Site(params, 0.25, land);
  OTHERS.forEach((v, i) => Object.assign(s[v], { x: -45, z: -45 + i * 12 }));
  s.yard.items.forEach((c, i) => Object.assign(c, { x: 45, z: -45 + i * 8, heading: 0 })); s.yard.load(s.yard.items);
  Object.assign(s.crane, { x: 0, z: 0, heading: 0 }); plumb(s.crane, cfg);
  return s;
};
const put = (s: Site, i: number, x: number, z: number, heading: number, y = 0) => { const c = s.yard.items[i]; Object.assign(c, { x, z, heading, y: y + rise(shapeOf(c, params)), slope: 0 }); s.yard.load(s.yard.items); return s.yard.items[i]; };
const step = (s: Site, cmd: Partial<CraneCommand> = {}) => s.step(idleCommand(), dt, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { ...idleCraneCommand(), brake: true, ...cmd });
const run = (s: Site, seconds: number, cmd: Partial<CraneCommand> = {}) => { for (let i = 0; i < seconds / dt; i++) step(s, cmd); };
/** 以一般操作把吊鉤移到 (x, y, z) */
const aim = (s: Site, x: number, y: number, z: number, seconds: number) => {
  const c = s.crane, cap = (v: number) => Math.max(-1, Math.min(1, v));
  for (let i = 0; i < seconds / dt; i++) {
    const want = Math.atan2(x - c.x, z - c.z) - c.heading - c.swing, t = boomTip(c, cfg);
    step(s, { swing: cap(Math.atan2(Math.sin(want), Math.cos(want)) * 2), extend: cap((Math.hypot(x - c.x, z - c.z) - Math.hypot(t.x - c.x, t.z - c.z)) * 1.5), hoist: cap((y - c.hookY) * 3) });
  }
};
const lean = (s: Site) => { const t = boomTip(s.crane, cfg); return Math.hypot(s.crane.hookX - t.x, s.crane.hookZ - t.z); };
/** 掛上放在 (0, 9) 的第 i 件並吊到離地 3 公尺 */
const lifted = (i: number, heading = Math.PI / 2, s = empty()) => {
  put(s, i, 0, 9, heading); aim(s, 0, 1.8, 9, 8); step(s, { hook: 1 }); expect(s.crane.held).toBe(i); aim(s, 0, 5.5, 9, 5); return s;
};
const frozen = (s: Site, seconds = 5) => { const now = () => JSON.stringify([s.yard.items, s.crane], (_, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 || 0 : v)), was = now(); run(s, seconds); return now() === was; };

describe('起點', () => {
  it('堆好的水管與鋼梁不會自己滑動,吊車與吊鉤也不動', () => {
    const s = new Site(params, 0.25, desertLand), was = s.yard.items.map((c) => ({ ...c })); run(s, 1);
    s.yard.items.forEach((c, i) => { expect(Math.hypot(c.x - was[i].x, c.y - was[i].y, c.z - was[i].z), `第 ${i} 件`).toBeLessThan(0.03); });
    run(s, 3); expect(frozen(s)).toBe(true);
    // 上層架在下層的凹處
    for (const i of [3, 4]) expect(s.yard.items[i].y).toBeGreaterThan(pipe.radius * 2);
    for (const i of [7, 8]) expect(s.yard.items[i].y).toBeGreaterThan(rise(beam) * 2);
  });
  it('九台互不接觸;停在起點時不擋路,吊物也不擋', () => {
    const s = new Site(params, 0.25, desertLand); for (const v of VEHICLES) expect(Math.max(...fleetContacts(v, s, params)), v).toBeLessThan(-0.5);
    const go = { drive: 1, turn: 0, steer: 0, bed: 0, blade: 0, arm: 0, tilt: 0, shake: 0, angle: 0, spray: 0, hit: 0, brake: false } as never;
    const far = (v: VehicleName, away: boolean) => {
      const q = new Site(params, 0.5, desertLand), at = (n: string) => (n === v ? go : undefined);
      if (away) { Object.assign(q.crane, { x: 57, z: 57 }); plumb(q.crane, cfg); q.yard.items.forEach((c, i) => Object.assign(c, { x: 50, z: -50 + i * 5 })); q.yard.load(q.yard.items); }
      for (let i = 0; i < 480; i++) q.step(v === 'excavator' ? { ...idleCommand(), drive: 1 } : idleCommand(), dt, at('truck'), at('dozer'), at('loader'), at('roller'), at('grader'), at('tanker'), v === 'breaker' ? { ...idleCommand(), drive: 1, hit: 0 } : undefined);
      return q[v].z;
    };
    for (const v of OTHERS) expect(far(v, false), v).toBeCloseTo(far(v, true), 1);
  }, 60000);
});

describe('吊車', () => {
  it('四個動作的方向與極限', () => {
    const s = empty(), c = s.crane; run(s, 1, { swing: 1 }); expect(c.swing).toBeGreaterThan(0.1); run(s, 40, { boom: 1, extend: 1, hoist: 1 });
    expect(c.boom).toBeCloseTo(cfg.limits.boom.max, 3); expect(c.extend).toBeCloseTo(cfg.limits.extend.max, 2); expect(c.rope).toBeCloseTo(cfg.limits.rope.min, 2);
    run(s, 40, { boom: -1, extend: -1 }); expect(c.boom).toBeCloseTo(cfg.limits.boom.min, 3); expect(c.extend).toBeCloseTo(cfg.limits.extend.min, 2);
  });
  it('伸縮吊臂時,吊鉤高度自動維持', () => { const s = empty(), y = s.crane.hookY; let worst = 0; for (let i = 0; i < 240; i++) { step(s, { extend: 1 }); worst = Math.max(worst, Math.abs(s.crane.hookY - y)); } expect(worst).toBeLessThan(0.25); expect(s.crane.extend).toBeGreaterThan(12); });
  it('急停後會晃,幾秒內自己停下,之後完全不動', () => {
    const s = empty(); run(s, 2, { swing: 1 }); let peak = 0; for (let i = 0; i < 90; i++) { step(s); peak = Math.max(peak, lean(s)); } expect(peak).toBeGreaterThan(0.2); expect(peak).toBeLessThan(2.5);
    run(s, 6); expect(lean(s)).toBeLessThan(0.1); run(s, 15); expect(frozen(s)).toBe(true);
  });
  it('一直放鋼索:吊鉤停在地面,不會鑽進去也不會越放越長', () => { const s = empty(); run(s, 12, { hoist: -1 }); const { rope, hookY } = s.crane; expect(hookY).toBeGreaterThan(0.2); expect(hookY).toBeLessThan(0.35); run(s, 5, { hoist: -1 }); expect(s.crane.rope).toBeCloseTo(rope, 1); run(s, 1.5, { hoist: 1 }); expect(s.crane.hookY).toBeGreaterThan(1.2); });
  it('吊著東西時開得比較慢', () => { const top = (s: Site) => { run(s, 5, { drive: 1, brake: false }); return s.crane.vel.drive; }; expect(top(empty())).toBeCloseTo(cfg.speed.drive, 1); expect(top(lifted(0))).toBeCloseTo(cfg.speed.carry, 1); });
});

describe('吊掛', () => {
  it.each([[0, '水管'], [5, '鋼梁']])('掛上、吊起、移動、放下(第 %i 件:%s)', (i) => {
    const s = lifted(i), c = s.yard.items[i], a = shapeOf(c, params); expect(c.y).toBeGreaterThan(3); expect(c.slope).toBeCloseTo(0, 3);
    aim(s, 8, 5.5, 5, 8); expect(Math.hypot(c.x - 8, c.z - 5)).toBeLessThan(0.3); aim(s, 8, 0, 5, 6); expect(s.crane.slack).toBe(true); expect(c.y).toBeCloseTo(rise(a), 2);
    step(s, { hook: 1 }); expect(s.crane.held).toBe(-1); aim(s, 8, 5, 5, 4); expect(c.y).toBeCloseTo(rise(a), 2); run(s, 12); expect(frozen(s)).toBe(true);
  });
  it('沒有東西可掛、離太遠時說明原因,不改變任何東西', () => { const s = empty(); step(s, { hook: 1 }); expect(s.hooked).toBe('far'); expect(s.crane.held).toBe(-1); put(s, 0, 0, 9, 0); aim(s, 0, 4.5, 9, 6); step(s, { hook: 1 }); expect(s.hooked).toBe('far'); });
  it('從高處放開會掉下去、響一聲,最後停在地面', () => { const s = lifted(0), c = s.yard.items[0]; s.takeHappenings(); step(s, { hook: 1 }); let loud = 0; for (let i = 0; i < 240; i++) { step(s); for (const h of s.takeHappenings()) if (h.kind === 'clank') loud = Math.max(loud, h.volume); } expect(loud).toBeGreaterThan(0.5); expect(c.y).toBeCloseTo(pipe.radius, 2); run(s, 15); expect(frozen(s)).toBe(true); });
  it('輕輕放下時聲音很小', () => { const s = lifted(0); s.takeHappenings(); let loud = 0; for (let i = 0; i < 360; i++) { step(s, { hoist: s.crane.slack ? 0 : -0.3 }); for (const h of s.takeHappenings()) if (h.kind === 'clank') loud = Math.max(loud, h.volume); } expect(s.crane.slack).toBe(true); expect(loud).toBeLessThan(0.2); });
  it('下方有機具時不放開', () => { const s = lifted(0); Object.assign(s.dozer, { x: 0, z: 9, heading: 0 }); aim(s, 0, 7, 9, 2); step(s, { hook: 1 }); expect(s.hooked).toBe('machine'); expect(s.crane.held).toBe(0); });
  it('吊著時轉動吊物', () => { const s = lifted(0), h = s.yard.items[0].heading; run(s, 2, { spin: 1 }); expect(s.yard.items[0].heading - h).toBeGreaterThan(0.8); });
  it.each([0.6, 0.9, 1.2])('吊鉤靠著水管掛上(往下壓 %f)時,沒有操作就不會自己升起', (y) => { const s = empty(), c = put(s, 0, 0, 9, Math.PI / 2); aim(s, 0, y, 9, 9); step(s, { hook: 1 }); expect(s.crane.held).toBe(0); const h = s.crane.hookY; let top = 0; for (let i = 0; i < 240; i++) { step(s); top = Math.max(top, s.crane.hookY); } expect(c.y).toBeCloseTo(pipe.radius, 2); expect(top - h).toBeLessThan(0.35); });
  it('從旁邊掛上時慢慢拉近,不會一下跳過去', () => {
    const s = empty(), c = put(s, 0, 0, 9, Math.PI / 2), was = { ...c }, hook = { x: 0, y: 1.6, z: 10.39 };
    s.yard.carry(0, hook, { x: 0, z: 0 }, 1.95, 0, dt, []); expect(Math.hypot(c.x - was.x, c.y - was.y, c.z - was.z) / dt).toBeLessThan(5); for (let i = 0; i < 60; i++) s.yard.carry(0, hook, { x: 0, z: 0 }, 1.95, 0, dt, []); expect(c.z).toBeCloseTo(9.39, 1);
  });
  it('幾件一直互推停不下來時,沒有外力 20 秒後就停住;地面一動又會醒來', () => {
    const s = empty(), c = put(s, 0, 0, 9, 0); let n = 0; s.yard['separate'] = () => { n++; c.x += n % 2 ? 0.01 : -0.01; return true; };
    run(s, 25); const was = n; expect(was).toBeGreaterThan(100); run(s, 2); expect(n).toBe(was); s.terrain.deposit(20, 20, 0.5, 1); step(s); expect(n).toBeGreaterThan(was);
  });
  it('互相交叉卡住的兩支會落下來,不會一起往上升', () => {
    const s = empty(), a = s.yard.items[0], b = s.yard.items[1]; Object.assign(a, { x: 1.815, y: 6.028, z: 12.617, heading: 1.943, slope: 0.9 }); Object.assign(b, { x: 3.28, y: 5.436, z: 13.652, heading: 1.061, slope: -0.9 });
    let top = 0; for (let i = 0; i < 300; i++) { step(s); top = Math.max(top, a.y, b.y); } expect(top).toBeLessThan(6.5); expect(Math.max(a.y, b.y)).toBeLessThan(2);
  });
  it('水管可以疊在兩支中間,放開後不會滾走', () => {
    const s = empty(); for (const [i, z] of [[1, 8.54], [2, 9.46]] as const) put(s, i, 0, z, Math.PI / 2); put(s, 0, 6, 6, Math.PI / 2);
    aim(s, 6, 2, 6, 8); step(s, { hook: 1 }); aim(s, 6, 6, 6, 4); aim(s, 0, 6, 9, 9); aim(s, 0, 1, 9, 6); expect(s.crane.slack).toBe(true); step(s, { hook: 1 }); aim(s, 0, 6, 9, 5); const c = s.yard.items[0];
    expect(c.y).toBeGreaterThan(1.1); expect(c.z).toBeCloseTo(9, 1); run(s, 12); expect(frozen(s)).toBe(true);
  });
  it('單獨一支水管頂上放不住,會滾下來', () => { const s = empty(); put(s, 1, 0, 9, 0); put(s, 0, 0.12, 9, 0, 0.9); run(s, 6); expect(s.yard.items[0].y).toBeCloseTo(pipe.radius, 1); expect(Math.abs(s.yard.items[0].x - s.yard.items[1].x)).toBeGreaterThan(0.85); });
  it('放進溝裡再回填:水管留在溝底,埋住後掛不到,挖開又掛得到', () => {
    const s = empty(), t = s.terrain; for (let x = -4; x <= 4; x += 0.25) for (let z = 8; z <= 10; z += 0.25) t.cut(x, z, -1.5); run(s, 3);
    const c = put(s, 0, 0, 9, Math.PI / 2, -1.5); aim(s, 0, 0.5, 9, 8); step(s, { hook: 1 }); expect(s.crane.held).toBe(0); aim(s, 0, 4, 9, 4); aim(s, 0, -1, 9, 6); step(s, { hook: 1 }); aim(s, 0, 4, 9, 4); expect(c.y).toBeLessThan(-0.7); const y = c.y;
    for (let x = -3.5; x <= 3.5; x += 0.5) for (let k = 0; k < 4; k++) t.deposit(x, 9, 0.4, 1.2); run(s, 4); expect(t.heightAt(0, 9)).toBeGreaterThan(c.y + pipe.radius + 0.25); expect(c.y).toBeCloseTo(y, 1);
    aim(s, 0, 0.5, 9, 4); step(s, { hook: 1 }); expect(s.hooked).toBe('buried'); expect(s.crane.held).toBe(-1);
    aim(s, 0, 4, 9, 3); for (let x = -4; x <= 4; x += 0.25) for (let z = 7.5; z <= 10.5; z += 0.25) t.cut(x, z, y - 0.2); run(s, 1); aim(s, 0, y + 1.4, 9, 4); step(s, { hook: 1 }); expect(s.crane.held).toBe(0);
  });
  it('底下的土挖掉就往下落', () => {
    const s = empty(), t = s.terrain, c = put(s, 0, 0, 9, 0); run(s, 0.5); for (let x = -2; x <= 2; x += 0.25) for (let z = 5; z <= 13; z += 0.25) t.cut(x, z, -1); run(s, 3); expect(c.y).toBeLessThan(-0.45);
  });
  it('機具開過去會推開吊物,自己不受阻;之後靜止', () => {
    const s = empty(), c = put(s, 0, 12, 12, Math.PI / 2); Object.assign(s.dozer, { x: 12, z: 5, heading: 0 }); const alone = empty(); Object.assign(alone.dozer, { x: 12, z: 5, heading: 0 });
    for (let i = 0; i < 360; i++) for (const q of [s, alone]) q.step(idleCommand(), dt, undefined, { ...idleDozerCommand(), drive: 1, blade: 0 }); expect(s.dozer.z).toBeCloseTo(alone.dozer.z, 6); expect(c.z - 12).toBeGreaterThan(1); run(s, 5); expect(frozen(s, 2)).toBe(true);
  });
  it('吊物撞到停著的機具會被擋住,不會穿過去', () => {
    const s = lifted(0, 0); Object.assign(s.dozer, { x: 8, z: 5, heading: 0 }); aim(s, 0, 2.8, 9, 3); let worst = 9; const c = s.yard.items[0];
    const gap = () => Math.min(...bodies(s, params).filter((b) => Math.hypot(b.x - 8, b.z - 5) < 4).map((b) => { const fx = Math.sin(c.heading), fz = Math.cos(c.heading), t = Math.max(-pipe.half, Math.min(pipe.half, (b.x - c.x) * fx + (b.z - c.z) * fz)); return Math.hypot(b.x - c.x - fx * t, b.z - c.z - fz * t) - b.radius - pipe.radius; }));
    for (let i = 0; i < 220; i++) { step(s, { swing: 0.5 }); worst = Math.min(worst, gap()); } const at = { ...c }; for (let i = 0; i < 60; i++) { step(s, { swing: 0.5 }); worst = Math.min(worst, gap()); }
    // 碰到就停在原地,不會貼著機具滑過去
    expect(worst).toBeGreaterThan(-0.02); expect(worst).toBeLessThan(0.1); expect(Math.hypot(c.x - at.x, c.z - at.z)).toBeLessThan(0.05); expect(Number.isFinite(s.crane.hookX)).toBe(true);
  });
  it('吊得太低碰到地上的水管:被擋住或搭上去,不會互相穿過', () => {
    const s = lifted(0, 0), o = put(s, 1, 4, 8, 0); s.crane.held = 0; aim(s, 0, 2.8, 9, 3); const c = s.yard.items[0]; let worst = 9;
    for (let i = 0; i < 240; i++) { step(s, { swing: 0.4 }); for (let p = -1; p <= 1; p += 0.05) for (let q = -1; q <= 1; q += 0.05) { const [a, b] = [[c, p], [o, q]].map(([v, k]) => { const m = v as typeof c, l = (k as number) * pipe.half; return [m.x + Math.sin(m.heading) * l, m.y + m.slope * l, m.z + Math.cos(m.heading) * l]; }); worst = Math.min(worst, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])); } }
    expect(worst).toBeGreaterThan(2 * pipe.radius - 0.1); expect(worst).toBeLessThan(2 * pipe.radius + 0.1);
  });
  it.each([10, 20, 30])('推上 %i 度的坡時跟著坡面抬高,不會鑽進去', (deg) => {
    for (const i of [0, 5]) {
      const s = empty(), t = s.terrain, k = Math.tan((deg * Math.PI) / 180); for (let q = 0; q < t.hard.length; q++) t.hard[q] = Math.max(0, ((Math.floor(q / t.n) + 0.5) * t.cell - t.half - 10) * k);
      const c = put(s, i, 15, 8, Math.PI / 2); Object.assign(s.dozer, { x: 15, z: 3, heading: 0 }); const a = shapeOf(c, params); let worst = 0;
      for (let q = 0; q < 600; q++) { s.step(idleCommand(), dt, undefined, { ...idleDozerCommand(), drive: 1 }); for (const e of [-0.8, 0, 0.8]) { const l = e * a.half; worst = Math.max(worst, t.heightAt(c.x + Math.sin(c.heading) * l, c.z + Math.cos(c.heading) * l) - (c.y + c.slope * l - rise(a))); } }
      expect(c.z).toBeGreaterThan(9.5); expect(worst, String(i)).toBeLessThan(0.35);
    }
  }, 30000);
  it('斜放、互相交叉的兩支不會互相墊著一直往上升,最後都停住', () => {
    let r = 3 * 7919 + 13; const R = () => (r = (r * 16807) % 2147483647) / 2147483647;
    for (let q = 0; q < 60; q++) {
      const s = empty(); put(s, 0, 12, 12, R() * 3.1, 0.1 + R()); put(s, 1, 11 + R() * 2, 11 + R() * 2, R() * 3.1, 0.1 + R()); const [a, b] = s.yard.items; a.slope = R() * 1.2 - 0.6; b.slope = R() * 1.2 - 0.6;
      let top = 0; for (let i = 0; i < 600; i++) { s.yard.step(dt, [], -1); top = Math.max(top, a.y, b.y); } expect(top, String(q)).toBeLessThan(3.4);
      const was = JSON.stringify([a, b]); for (let i = 0; i < 60; i++) s.yard.step(dt, [], -1); expect(JSON.stringify([a, b]), String(q)).toBe(was);
    }
  });
  it('疊著又靠在停好的機具旁也會停住,機具再開動時仍推得動', () => {
    let r = 5 * 7919 + 13; const R = () => (r = (r * 16807) % 2147483647) / 2147483647, stuck: number[] = [];
    for (let q = 0; q < 60; q++) {
      const s = empty(); put(s, 0, 12, 12, R() * 3.1, 0.1 + R()); put(s, 1, 11 + R() * 2, 11 + R() * 2, R() * 3.1, 0.1 + R()); const [a, b] = s.yard.items; const body = (x: number, z: number) => ({ x, z, radius: 1.4, base: 0, top: 2.5, ball: false });
      const parked = [body(12 + R() * 3, 10 + R() * 2), body(9 + R() * 2, 12 + R() * 3)], now = () => JSON.stringify([a, b], (_, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 || 0 : v));
      for (let i = 0; i < 1800; i++) s.yard.step(dt, parked, -1); const was = now(); for (let i = 0; i < 120; i++) s.yard.step(dt, parked, -1); if (now() !== was) stuck.push(q);
      const { x, z } = a; for (let i = 0; i < 300; i++) s.yard.step(dt, [body(x - 4 + i / 60, z), parked[1]], -1); expect(Math.hypot(a.x - x, a.z - z), String(q)).toBeGreaterThan(0.3);
    }
    expect(stuck).toEqual([]);
  }, 30000);
  it.each(['roller', 'truck', 'loader'] as const)('夾在推土機與 %s 之間停住後,拉走推土機,吊物會從另一台裡鬆開', (other) => {
    const s = empty(); s.crane.x = 30; Object.assign(s.dozer, { x: 0, z: 0, heading: 0 }); Object.assign(s[other], { x: 2.9, z: 0, heading: 0 }); put(s, 0, 1.45, 0, 0.05); put(s, 1, 1.45, 1, 0.6, 0.9);
    const deep = () => Math.max(...s.yard.items.flatMap((c) => { const a = shapeOf(c, params); return bodies(s, params).map((b) => { const fx = Math.sin(c.heading), fz = Math.cos(c.heading), at = Math.max(-a.half, Math.min(a.half, (b.x - c.x) * fx + (b.z - c.z) * fz)); return c.y + at * c.slope - rise(a) > b.top - 0.1 ? 0 : b.radius + a.radius + a.flat - Math.hypot(b.x - c.x - fx * at, b.z - c.z - fz * at); }); }));
    run(s, 30); expect(deep()).toBeGreaterThan(0.2); expect(s.recover('dozer')).toBe(true); run(s, 10); expect(deep()).toBeLessThan(0.05);
  });
  it('長按 R 不會把機具放進水管堆', () => {
    const s = new Site(params, 0.25, desertLand), was = JSON.stringify(s.yard.items); expect(s.recover('crane')).toBe(true); run(s, 3); const moved = JSON.parse(was) as typeof s.yard.items;
    s.yard.items.forEach((c, i) => expect(Math.hypot(c.x - moved[i].x, c.z - moved[i].z)).toBeLessThan(0.01));
  });
  it('不影響土量', () => { const s = lifted(0), v = s.totalVolume(); step(s, { hook: 1 }); run(s, 3); expect(s.totalVolume()).toBe(v); });
  it.each([1, 2, 3, 4, 5, 6])('隨意操作:不出現壞數值、吊鉤不入地、鋼索不過長,最後仍會靜止(種子 %i)', (seed) => {
    const s = new Site(params, 0.25, desertLand), c = s.crane; let r = seed * 7919; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647, pick = () => Math.round(rnd() * 2.6 - 1.3); let deep = 0, long = 0, sunk = 0;
    for (let k = 0; k < 90; k++) { const cmd = { swing: pick(), boom: pick(), extend: pick(), hoist: pick(), spin: pick(), drive: rnd() < 0.3 ? pick() : 0, steer: pick() };
      for (let i = 0; i < 40; i++) { step(s, { ...cmd, brake: !cmd.drive, hook: i === 20 && rnd() < 0.7 ? 1 : 0 }); const t = boomTip(c, cfg); deep = Math.max(deep, s.terrain.heightAt(c.hookX, c.hookZ) - c.hookY); long = Math.max(long, Math.hypot(c.hookX - t.x, c.hookY - t.y, c.hookZ - t.z) - c.rope); }
      for (const o of s.yard.items) { sunk = Math.max(sunk, s.terrain.heightAt(o.x, o.z) - o.y); expect([o.x, o.y, o.z, o.heading, o.slope].every(Number.isFinite)).toBe(true); expect(Math.abs(o.x)).toBeLessThan(61); } }
    expect(deep).toBeLessThan(0.3); expect(long).toBeLessThan(1.2); expect(sunk).toBeLessThan(0.3); run(s, 30); expect(frozen(s)).toBe(true);
  });
});

describe('操作', () => {
  const key = (...c: string[]) => craneCommand(new Set(c), null, 0.15);
  it('左手迴轉與伸縮,右手吊鉤與吊臂;Shift 改為開車與轉動吊物', () => {
    expect(key('KeyW', 'KeyA', 'KeyK', 'KeyJ')).toMatchObject({ extend: 1, swing: 1, hoist: 1, boom: 1, drive: 0, steer: 0, spin: 0, brake: true });
    expect(key('KeyS', 'KeyD', 'KeyI', 'KeyL')).toMatchObject({ extend: -1, swing: -1, hoist: -1, boom: -1 });
    expect(key('ShiftLeft', 'KeyW', 'KeyA', 'KeyK', 'KeyJ')).toMatchObject({ drive: 1, steer: 1, hoist: 1, spin: 1, extend: 0, swing: 0, boom: 0, brake: false });
    const buttons = Array(16).fill(false) as boolean[]; expect(craneCommand(new Set(), { axes: [-1, -1, -1, 1], buttons }, 0.15)).toMatchObject({ swing: 1, extend: 1, boom: 1, hoist: 1 });
    buttons[4] = true; expect(craneCommand(new Set(), { axes: [-1, -1, -1, 1], buttons }, 0.15)).toMatchObject({ steer: 1, drive: 1, spin: 1, hoist: 1, boom: 0 });
  });
  const ground = (x: number, z: number): CraneAim => ({ x, y: 0, z, truck: false, item: -1 });
  const pointAt = (s: Site, i: number): CraneAim => { const c = s.yard.items[i]; return { x: c.x, y: c.y + rise(shapeOf(c, params)), z: c.z, truck: false, item: i }; };
  const mouse = (s: Site, h: CraneHand, seconds: number, at: CraneAim | null, until: () => boolean = () => false) => { let i = 0; for (; i < seconds / dt && !until(); i++) step(s, h.command(s, at, new Set(), dt)); return i * dt; };
  it('滑鼠模式:點吊物自動吊起,再點地面自動放下', () => {
    for (const [i, x, z, tx, tz] of [[0, 6, 6, -8, 3], [5, -5, 7, 10, 8], [1, 9, -6, 3, 12], [6, 0, 13, 0, -6]]) {
      const s = empty(), h = new CraneHand(); put(s, i, x, z, 0.4); expect(h.press(s, pointAt(s, i))).toBeNull(); const up = mouse(s, h, 40, null, () => s.crane.held === i && h.phase === 'follow'); expect(s.crane.held, `${i}`).toBe(i); expect(up).toBeLessThan(25);
      expect(h.press(s, ground(tx, tz))).toBeNull(); const down = mouse(s, h, 45, null, () => s.crane.held < 0); expect(s.crane.held).toBe(-1); expect(down).toBeLessThan(35); const c = s.yard.items[i]; mouse(s, h, 5, null); expect(Math.hypot(c.x - tx, c.z - tz)).toBeLessThan(0.5); expect(c.y).toBeCloseTo(rise(shapeOf(c, params)), 1);
    }
  });
  it('滑鼠模式:從起點的水管堆吊一支上層的,途中不碰倒其他的', () => {
    const s = new Site(params, 0.25, desertLand), h = new CraneHand(); run(s, 2); const was = s.yard.items.map((c) => ({ ...c })); h.press(s, pointAt(s, 4)); mouse(s, h, 40, null, () => s.crane.held === 4 && h.phase === 'follow'); expect(s.crane.held).toBe(4);
    h.press(s, ground(9, -20)); mouse(s, h, 45, null, () => s.crane.held < 0); mouse(s, h, 4, null); s.yard.items.forEach((c, i) => { if (i !== 4) expect(Math.hypot(c.x - was[i].x, c.y - was[i].y, c.z - was[i].z), `第 ${i} 件`).toBeLessThan(0.05); });
  });
  it('滑鼠模式:越過停著的卡車時不碰到它;右鍵轉 45 度;搆不到與沒指到東西會說明', () => {
    const s = empty(), h = new CraneHand(); Object.assign(s.truck, { x: 0, z: 9, heading: Math.PI / 2 }); put(s, 0, 8, 4, 0); h.press(s, pointAt(s, 0)); mouse(s, h, 40, null, () => s.crane.held === 0 && h.phase === 'follow'); h.press(s, ground(-8, 4));
    let low = 99; const c = s.yard.items[0]; mouse(s, h, 45, null, () => { if (Math.hypot(c.x, c.z - 9) < 4) low = Math.min(low, c.y - pipe.radius); return s.crane.held < 0; }); expect(s.crane.held).toBe(-1); expect(low).toBeGreaterThan(params.truck.cabHeight);
    mouse(s, h, 5, null); h.press(s, pointAt(s, 0)); mouse(s, h, 40, null, () => s.crane.held === 0 && h.phase === 'follow'); mouse(s, h, 4, null); const at = c.heading; h.spin(s); mouse(s, h, 5, null); expect(Math.abs(c.heading - at - Math.PI / 4)).toBeLessThan(0.1);
    expect(h.press(s, ground(40, 0))).toBe('reach'); const e = new CraneHand(), q = empty(); expect(e.press(q, ground(0, 9))).toBe('far');
  });
  it.each([[5, 6, 2, 1.57], [5, 0, 2, 1.57], [0, 1, 1.8, 1.57], [0, 5, 1.8, 1.57], [0, 1, 1.5, 0.8]])('滑鼠模式:吊起上面壓著東西的物件也不會卡住(%i 被 %i 壓著)', (low, high, off, turn) => {
    const s = empty(), h = new CraneHand(), a = put(s, low, 0, 9, 1.57); put(s, high, off, 9, 1.57 - turn, 2 * rise(shapeOf(a, params))); run(s, 4); expect(s.yard.onTop(low)).toEqual([high]);
    const go = (end: () => boolean) => { for (let i = 0; i < 60 / dt && !end(); i++) step(s, h.command(s, null, new Set(), dt)); };
    h.press(s, { x: a.x, y: a.y, z: a.z, truck: false, item: low }); go(() => h.phase === 'follow'); expect(h.phase).toBe('follow'); expect(s.crane.held).toBeGreaterThanOrEqual(0);
    h.press(s, { x: -9, y: 0, z: 5, truck: false, item: -1 }); go(() => s.crane.held < 0); expect(s.crane.held).toBe(-1); expect(h.takeFailure()).toBe(false);
  }, 30000);
  it('滑鼠模式:點下層時改指最上面那件', () => {
    const s = empty(), a = put(s, 0, 0, 9, 0); put(s, 1, 0, 9, 1.57, 0.9); run(s, 2); const from = { x: 0, y: 1.4, z: -9 }, d = { x: 0, y: a.y - from.y, z: a.z - a.y - from.z }, l = Math.hypot(d.y, d.z); expect(findCargo(s, from, { x: 0, y: d.y / l, z: d.z / l })!.item).toBe(1);
  });
  it('游標指得到吊物,吊著的那件不算', () => {
    const s = empty(), c = put(s, 0, 0, 9, Math.PI / 2), from = { x: 0, y: 8, z: -4 }, d = Math.hypot(1.5, 7.55, 13), at = findCargo(s, from, { x: 1.5 / d, y: -7.55 / d, z: 13 / d }); expect(at?.item).toBe(0); expect(at?.x).toBeCloseTo(c.x);
    s.crane.held = 0; expect(findCargo(s, from, { x: 1.5 / d, y: -7.55 / d, z: 13 / d })?.item).toBe(-1); s.crane.held = -1; expect(findCargo(s, from, { x: 0, y: -1, z: 0 })?.item).toBe(-1);
  });
});

describe('存檔與聲音', () => {
  it('吊著東西時存檔,接續後仍吊著;放在地上的位置也相同', () => {
    const s = lifted(0), b = new Site(params, 0.25); run(s, 8); expect(b.load(structuredClone(s.save()), s.terrain.takeUnsaved())).toBe(true); expect(b.crane.held).toBe(0); expect(b.yard.items).toEqual(s.yard.items); run(b, 5); expect(b.yard.items[0].y).toBeCloseTo(s.yard.items[0].y, 1); step(b, { hook: 1 }); run(b, 3); expect(b.yard.items[0].y).toBeCloseTo(pipe.radius, 1);
  });
  it('吊著時長按 R 拉回平地:放開吊物,收好吊臂', () => { const s = lifted(0); expect(s.recover('crane')).toBe(true); expect(s.crane.held).toBe(-1); expect(lean(s)).toBeLessThan(1e-6); run(s, 3); expect(s.yard.items[0].y).toBeCloseTo(pipe.radius, 1); });
  it('靜止後自動存檔不會一直寫', async () => {
    let writes = 0; const store = { read: async () => ({}), write: async () => { writes++; }, setAside: async () => {} } as never, s = new Site(params, 0.25, desertLand); run(s, 5); const auto = new AutoSave(s, store, () => ({ active: 'crane', cab: false }), () => {}); await auto.flush(); const before = writes;
    for (let i = 0; i < 60 * 40; i++) { step(s); auto.update(dt); if (i % 60 === 0) await Promise.resolve(); } expect(writes).toBe(before);
  });
  it('碰撞聲只響一下,越重越大聲;開車與捲揚時引擎出力', () => {
    const s = lifted(0), f = new FeelMeter(); f.update(s, s.takeHappenings(), 'crane', dt); step(s, { hook: 1 }); let rings = 0, loud = 0; for (let i = 0; i < 240; i++) { step(s); f.update(s, s.takeHappenings(), 'crane', dt); if (f.now.clank > 0) { rings++; loud = Math.max(loud, mix(f.now, params.audio).clank); } } expect(rings).toBeLessThan(4); expect(loud).toBeGreaterThan(0.15);
    for (let i = 0; i < 60; i++) { step(s, { hoist: 1, swing: 1 }); f.update(s, s.takeHappenings(), 'crane', dt); } expect(f.now.craneLoad).toBeGreaterThan(0.2); expect(f.now.hydraulics).toBeGreaterThan(0.5); expect(f.now.load).toBeLessThan(0.05); f.update(s, [], 'crane', 0); expect(f.now.clank).toBe(0);
  });
});
