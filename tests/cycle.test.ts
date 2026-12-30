import { describe, expect, it } from 'vitest';
import { params } from '../src/config/params';
import { HammerArm } from '../src/input/simpleBreaker';
import { blockAt } from '../src/input/simpleWrecker';
import { chiselTip } from '../src/sim/breaker';
import { idleBreakerCommand, idleCommand, type BreakerCommand } from '../src/sim/command';
import { desertLand, GRAVEL } from '../src/sim/land';
import { Site } from '../src/sim/site';
import { Cycle } from './cycle';

const dt = 1 / params.sim.hz, none: ReadonlySet<string> = new Set();
type Piece = Site['wall']['pieces'][number];
const step = (s: Site, cmd: Partial<BreakerCommand> = {}) => s.step(idleCommand(), dt, undefined, undefined, undefined, undefined, undefined, undefined, { ...idleBreakerCommand(), ...cmd });
const run = (s: Site, seconds: number) => { for (let t = 0; t < seconds; t += dt) step(s); };
/** 整棟已倒、其他機具都不在附近的工地 */
const down = () => { const s = new Site(params, undefined, desertLand); Object.assign(s.wrecker, { x: 40, z: -40, ballX: 40, ballZ: -40 }); s.wall.topple(); run(s, 16); return s; };
/** 平地上擺好的幾塊水泥,[x, z, 半寬, 半高, 半深];位置固定,不受倒塌時亂數與不同電腦的小數誤差影響 */
const placed = (...list: number[][]) => {
  const s = new Site(params, undefined, desertLand), { at } = s.wall; Object.assign(s.wrecker, { x: 40, z: -40, ballX: 40, ballZ: -40 });
  s.wall.load({ at: { ...at }, blocks: list.map(([x, z, hx, hy, hz]) => ({ kind: 0, x: at.x + x, y: s.terrain.heightAt(at.x + x, at.z - 6 + z) + hy, z: at.z - 6 + z, qx: 0, qy: 0, qz: 0, qw: 1, hx, hy, hz, fixed: false, wear: 0, cuts: 0, asleep: false })) });
  run(s, 2); return s;
};
/** 破碎錘站在 b 旁邊 6 公尺,在建物外側 */
const beside = (s: Site, b: Piece) => { const { at } = s.wall, a = Math.atan2(b.x - at.x, b.z - at.z); Object.assign(s.breaker, { x: b.x + Math.sin(a) * 6, z: b.z + Math.cos(a) * 6, heading: a + Math.PI, swing: 0, boom: 1, stick: 1.66, bucket: 0.57 }); };
const outermost = (s: Site, ok: (b: Piece) => boolean) => { const { at } = s.wall, d = (b: Piece) => Math.hypot(b.x - at.x, b.z - at.z); return s.wall.pieces.filter(ok).sort((a, b) => d(b) - d(a))[0]; };
/** 滑鼠按住敲 b,回傳花了幾秒;沒敲碎為 Infinity */
const crack = (s: Site, b: Piece, limit = 15) => { const arm = new HammerArm(); for (let i = 0; i < limit / dt; i++) { step(s, arm.command(s, { x: b.x, y: b.y, z: b.z, truck: false }, i > 60, none)); if (!s.wall.pieces.includes(b)) return i * dt; } return Infinity; };

describe('破碎錘敲水泥塊', () => {
  it('地上的塊由外往內連敲 12 塊都會碎,變成碎石,體積不變', () => {
    const s = down(), total = s.totalVolume(); let slow = 0;
    for (let n = 0; n < 12; n++) { const b = outermost(s, (q) => !q.fixed && q.y + q.reach < s.wall.at.y + 2.5); beside(s, b); slow = Math.max(slow, crack(s, b)); }
    run(s, 3); expect(slow).toBeLessThan(10); expect(s.totalVolume()).toBeCloseTo(total, 4);
  });
  it('頂著塊敲滿設定的時間才碎;錘身靠近不會把塊推走', () => {
    const s = placed([0, 0, 0.6, 0.3, 0.6]), [b] = s.wall.pieces, from = { x: b.x, z: b.z }; beside(s, b);
    const arm = new HammerArm(); let on = 0, moved = 0, top = 0;
    for (let i = 0; i < 15 / dt && s.wall.pieces.includes(b); i++) { step(s, arm.command(s, { ...from, y: b.y, truck: false }, i > 60, none)); if (s.breaker.touching && s.breaker.power === 1) { on += dt; top = chiselTip(s.breaker, params.breaker).y - s.terrain.hardAt(from.x, from.z); } if (s.wall.pieces.includes(b)) moved = Math.max(moved, Math.hypot(b.x - from.x, b.z - from.z)); }
    expect(s.wall.pieces.includes(b)).toBe(false); expect(moved).toBeLessThan(0.05); expect(top).toBeGreaterThan(0.1);
    expect(on).toBeGreaterThan(params.breaker.hammer.concrete * 0.8); expect(on).toBeLessThan(params.breaker.hammer.concrete * 1.5);
    run(s, 2); expect(s.terrain.mixAt(from.x, from.z)).toBeGreaterThan(GRAVEL - 0.7);
  });
  it('立著的矮牆,車身停在坡上也對得準、敲得掉', () => {
    const s = new Site(params, undefined, desertLand), b = s.wall.pieces.find((q) => q.fixed && q.kind === 0 && q.y + q.hy < s.wall.at.y + 1.5)!;
    // 只留這一片牆,並在車身下墊出斜坡
    s.wall.pieces.splice(0, s.wall.pieces.length, b); Object.assign(s.wrecker, { x: 40, z: -40, ballX: 40, ballZ: -40 }); beside(s, b);
    const fx = Math.sin(s.breaker.heading), fz = Math.cos(s.breaker.heading), { x, z } = s.breaker;
    for (let r = 0.4; r < 2.2; r += 0.4) for (let w = -1.6; w <= 1.6; w += 0.4) s.terrain.deposit(x - fx * r + fz * w, z - fz * r - fx * w, r * 0.09, 0.3);
    run(s, 1); expect(Math.abs(s.breaker.pitch)).toBeGreaterThan(0.12); expect(crack(s, b)).toBeLessThan(10);
  });
  it('瞄在塊的最邊緣、或釺尖被擋在旁邊較高的塊上時,不會按著卻一直敲不到', () => {
    // 前者指著薄板邊緣內側 2 公分;後者指著緊貼高塊的矮塊,三個方向各試一次
    for (const [list, x, z] of [[[[0, 0, 0.8, 0.2, 0.8]], 0.78, 0], [[[0, 0, 0.8, 0.2, 0.8]], 0, -0.78], [[[0, 0, 0.5, 0.25, 0.5], [0, -0.75, 0.6, 1.2, 0.2]], 0, -0.42], [[[0, 0, 0.5, 0.25, 0.5], [0.75, 0, 0.2, 1.2, 0.6]], 0.42, 0]] as [number[][], number, number][]) for (const turn of [-1.2, 0, 1.2]) {
      const s = placed(...list), [b] = s.wall.pieces, arm = new HammerArm(), a = Math.PI + turn; let t = 0;
      Object.assign(s.breaker, { x: b.x + Math.sin(a) * 6, z: b.z + Math.cos(a) * 6, heading: a + Math.PI, swing: 0, boom: 1, stick: 1.66, bucket: 0.57 });
      const at = { x: b.x + x, y: b.y, z: b.z + z, truck: false }; for (; t < 15 && s.wall.pieces.includes(b); t += dt) step(s, arm.command(s, at, t > 1, none));
      expect([x, z, turn, t < 12]).toEqual([x, z, turn, true]);
    }
  });
  it('塊碎了還按著,會抬起來,不會接著往地裡挖洞', () => {
    const s = placed([0, 0, 0.6, 0.3, 0.6]), [b] = s.wall.pieces, at = { x: b.x, y: b.y, z: b.z, truck: false }; beside(s, b);
    const arm = new HammerArm(); for (let t = 0; t < 12; t += dt) step(s, arm.command(s, at, t > 1, none));
    expect(s.wall.pieces.includes(b)).toBe(false); expect(s.terrain.hardAt(at.x, at.z)).toBeGreaterThan(s.wall.at.y - 0.6);
  });
  it('鋼釺從旁邊橫掃過來會推開塊,不會穿進去', () => {
    for (const side of [1, -1]) {
      const s = placed([0, 0, 0.6, 0.6, 0.6]), [b] = s.wall.pieces, from = { x: b.x, z: b.z }; Object.assign(s.breaker, { x: b.x, z: b.z - 6, heading: 0, swing: side * 0.35, boom: 0.9, stick: 1.75, bucket: 0.45 });
      for (let i = 0; i < 240 && chiselTip(s.breaker, params.breaker).y > s.wall.at.y + 0.25; i++) step(s, { boom: -0.5 });
      for (let i = 0; i < 90; i++) step(s, { swing: -side * 0.5 }); run(s, 1);
      expect(Math.hypot(b.x - from.x, b.z - from.z)).toBeGreaterThan(0.3);
      const q = chiselTip(s.breaker, params.breaker), top = s.wall.top(q.x, q.z, Infinity).y; expect(top - q.y).toBeLessThan(0.35);
    }
  });
  it('提醒先敲碎:只在挖土機搆得到的散落塊;遠處、立著的建物與地面都不會', () => {
    const s = down(), { at } = s.wall, down1 = { x: 0, y: -1, z: 0 }, over = (q: { x: number; z: number }) => ({ x: q.x, y: at.y + 20, z: q.z });
    const b = outermost(s, (q) => !q.fixed), wall = s.wall.pieces.find((q) => q.fixed)!;
    Object.assign(s.excavator, { x: b.x, z: b.z - 7 }); expect(blockAt(s, over(b), down1)).toBe(true); expect(blockAt(s, over({ x: at.x, z: at.z - 14 }), down1)).toBe(false);
    Object.assign(s.excavator, { x: wall.x, z: wall.z - 7 }); expect(blockAt(s, over(wall), down1)).toBe(false);
    Object.assign(s.excavator, { x: b.x, z: b.z - 25 }); expect(blockAt(s, over(b), down1)).toBe(false);
  });
  it('附近沒有水泥塊時,和沒有這項功能完全相同', () => {
    const go = (bare: boolean) => { const s = new Site(params, undefined, desertLand); if (bare) s.wall.pieces.length = 0; for (let i = 0; i < 12 / dt; i++) step(s, { drive: i < 240 ? 1 : 0, hit: i > 240 ? 1 : 0, boom: i > 240 && i < 360 ? -0.4 : 0 }); return JSON.stringify([s.breaker, s.terrain.totalVolume()]); };
    expect(go(false)).toBe(go(true));
  });
});

describe('拆除循環', () => {
  it('甩球拆樓 → 敲碎 → 挖碎石裝滿卡車 → 載到卸土區離場;中途存檔重開兩次,總量不變', () => {
    const c = new Cycle(), { at } = c.site.wall, reach = [
      () => c.drive('wrecker', { x: -20, z: 2 }, 2), () => c.drive('breaker', { x: 10, z: 14 }, 2), () => c.drive('breaker', { x: at.x + 3, z: at.z - 13 }, 2)];
    expect(c.demolish()).toBeLessThan(40); expect(c.standing.some((b) => b.kind === 2)).toBe(false);
    reach.forEach((go, i) => expect([i, go()]).toEqual([i, true]));
    const lying = c.lying.length; expect(c.crack(24)).toBe(24); expect(c.lying.length).toBeLessThan(lying - 15);
    c.reopen();
    const road = [['breaker', -5, 20, 1.5], ['truck', 3, 8, 2], ['truck', -9, 13, 2.5], ['truck', -27, 17.5, 2], ['excavator', -8, 11.5, 1.5], ['excavator', -15, 15, 1.5], ['excavator', at.x + 1, at.z - 9.5, 1]] as const;
    for (const [v, x, z, near] of road) expect([v, x, c.drive(v, { x, z }, near)]).toEqual([v, x, true]);
    for (let k = 0; k < 14 && c.site.truck.load < 6; k++) c.scoop(c.richest());
    const { load, mix } = c.site.truck; expect(load).toBeGreaterThan(6); expect(mix).toBeGreaterThan(1.2);
    c.reopen(); expect(c.site.truck.load).toBe(load);
    const { zone } = c.site, gone = c.site.gone;
    expect(c.drive('truck', { x: -42, z: 22 }, 4) && c.drive('truck', { x: zone.x, z: zone.z + 3 }, 2.5)).toBe(true);
    c.tip(); c.wait(30);
    expect(c.site.truck.load).toBe(0); expect(c.site.gone - gone).toBeCloseTo(load, 2); expect(c.drift).toBeLessThan(1e-4);
  }, 120000);
});
