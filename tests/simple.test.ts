import { describe, expect, it } from 'vitest';
import { params } from '../src/config/params';
import { DumpLatch, findAim, MouseArm, reach, simpleDozer, simpleLoader, simpleTruck, type Aim, type Buttons } from '../src/input/simple';
import { fleetContacts } from '../src/sim/collide';
import { idleCommand, idleTruckCommand } from '../src/sim/command';
import { armPose, bucketCenter } from '../src/sim/excavator';
import { desertLand } from '../src/sim/land';
import { Site } from '../src/sim/site';
import { bedToWorld } from '../src/sim/truck';

const dt = 1 / 60, none: ReadonlySet<string> = new Set();
const ground = (s: Site, x: number, z: number): Aim => ({ x, z, y: s.terrain.heightAt(x, z), truck: false });
const bed = (s: Site): Aim => ({ ...bedToWorld(s.truck, params.truck, 0, params.truck.bed.wall, 2.3), truck: true });
/** press 在開始時點一下 */
const run = (s: Site, arm: MouseArm, sec: number, aim: () => Aim | null, press?: 'dig' | 'dump', keys = none) => {
  const r = press && arm[press](s, aim());
  for (let i = 0; i < sec / dt; i++) s.step(arm.command(s, aim(), keys, dt), dt, { ...idleTruckCommand(), brake: true });
  return r;
};
const k = (...c: string[]) => new Set(c.map((v) => `Key${v}`));

describe('滑鼠模式:手臂', () => {
  it.each([[5, 0], [8, 3], [6, -3], [4, 1], [6, 5]])('轉軸到達指定位置 r=%d y=%d', (r, y) => {
    const g = reach(params.excavator, r, y), at = armPose({ ...g, bucket: 0 }, params.excavator).bucketPivot;
    expect(at.r).toBeCloseTo(r, 5); expect(at.y).toBeCloseTo(y, 5);
  });
  it.each([[0, 8], [-6, 5], [-5, -5], [2, -7], [0, 5]])('空斗時移動游標只轉車身 (%d, %d),手臂保持抬高,不會準備挖', (x, z) => {
    const s = new Site(params), arm = new MouseArm();
    run(s, arm, 6, () => ground(s, x, z));
    const c = bucketCenter(s.excavator, params.excavator);
    expect(Math.abs(Math.atan2(c.x * z - c.z * x, c.x * x + c.z * z))).toBeLessThan(0.05);
    expect(c.y).toBeGreaterThan(2); expect(arm.phase).toBe('follow'); expect(s.dug).toBe(0);
    run(s, arm, 1, () => ground(s, x, z));
    expect(Math.max(...(['swing', 'boom', 'stick', 'bucket'] as const).map((j) => Math.abs(s.excavator.vel[j])))).toBeLessThan(0.02);
  });
  it('游標遠近改變時,空斗的手臂不跟著伸縮', () => {
    const s = new Site(params), arm = new MouseArm();
    run(s, arm, 4, () => ground(s, 0, 5)); const near = bucketCenter(s.excavator, params.excavator);
    run(s, arm, 4, () => ground(s, 0, 9)); const far = bucketCenter(s.excavator, params.excavator);
    expect(Math.hypot(near.z - far.z, near.y - far.y)).toBeLessThan(0.05);
  });
  it.each([[0, 5.5], [0, 7], [0, 9], [-6, 5], [-7, -4]])('點一下就在點擊處 (%d, %d) 自動挖滿並抬起,途中移動游標不影響', (x, z) => {
    const s = new Site(params), arm = new MouseArm();
    run(s, arm, 2, () => ground(s, 0, 8)); run(s, arm, 0, () => ground(s, x, z), 'dig');
    let deep = 0, at = { x: 0, z: 0 };
    run(s, arm, 11, () => ground(s, 3, 8));
    expect(arm.phase).toBe('follow'); expect(s.excavator.load).toBeGreaterThan(0.8);
    for (let a = -10; a <= 10; a += 0.25) for (let b = -10; b <= 10; b += 0.25) { const h = -s.terrain.heightAt(a, b); if (h > deep) { deep = h; at = { x: a, z: b }; } }
    const R = Math.hypot(x, z), r = Math.hypot(at.x, at.z);
    expect(Math.abs(at.x * z - at.z * x) / R).toBeLessThan(0.8); expect(r).toBeLessThan(R + 0.5); expect(r).toBeGreaterThan(R - 3.5);
  });
  it('載土時移動不漏;點右鍵倒進卡車,倒完自動收回', () => {
    const s = new Site(params), arm = new MouseArm(), before = s.totalVolume();
    run(s, arm, 9, () => ground(s, 0, 8), 'dig');
    const held = s.excavator.load; expect(held).toBeGreaterThan(0.9);
    run(s, arm, 5, () => bed(s)); expect(s.excavator.load).toBeCloseTo(held, 6);
    run(s, arm, 5, () => bed(s), 'dump'); expect(arm.phase).toBe('follow'); expect(s.excavator.load).toBeLessThan(0.01);
    run(s, arm, 1, () => bed(s)); expect(s.truck.load).toBeGreaterThan(0.85); expect(s.totalVolume()).toBeCloseTo(before, 6);
  });
  it('游標還沒到位就點右鍵,會先移過去才倒', () => {
    const s = new Site(params), arm = new MouseArm();
    run(s, arm, 9, () => ground(s, -4, 7), 'dig'); run(s, arm, 9, () => bed(s), 'dump'); run(s, arm, 1, () => null);
    expect(s.truck.load).toBeGreaterThan(0.8);
  });
  it('同一處連續十輪都能挖、能裝車,坑越挖越深', () => {
    const s = new Site(params, 0.25, desertLand), arm = new MouseArm();
    for (let i = 0; i < 10; i++) { run(s, arm, 11, () => ground(s, -1 + (i % 3), 7.5), 'dig'); run(s, arm, 8, () => bed(s), 'dump'); }
    expect(s.truck.load).toBeGreaterThan(8); expect(s.terrain.heightAt(0, 7)).toBeLessThan(-0.6);
  });
  it('鏟斗已滿時不再挖;開車會取消自動動作並保留載土;空斗點右鍵沒有反應', () => {
    const s = new Site(params), arm = new MouseArm(), at = () => ground(s, 0, 8);
    run(s, arm, 0, at, 'dump'); expect(arm.phase).toBe('follow');
    run(s, arm, 0, at, 'dig'); while (s.excavator.load < 0.3) run(s, arm, dt, at);
    run(s, arm, 0.1, at, undefined, k('W')); expect(arm.phase).toBe('follow'); run(s, arm, 0.5, at);
    const kept = s.excavator.load, dug = s.dug; run(s, arm, 3, at); expect(s.excavator.load).toBeCloseTo(kept, 6); expect(s.dug).toBe(dug);
    s.excavator.load = params.dig.capacity; expect(run(s, arm, 1, at, 'dig')).toBe('full'); expect(arm.phase).toBe('follow');
  });
  it('載著土在卡車兩側來回,不撞也不卡住', () => {
    const s = new Site(params), arm = new MouseArm(); s.excavator.load = 1;
    for (const [x, z] of [[4, 8], [5, -7], [4, 8], [0, 8], [6, -6]]) {
      run(s, arm, 9, () => ground(s, x, z));
      const c = bucketCenter(s.excavator, params.excavator);
      expect(Math.hypot(c.x - x, c.z - z), `${x},${z}`).toBeLessThan(1.3);
      expect(Math.max(...fleetContacts('excavator', s, params))).toBeLessThan(0.05);
    }
  });
  it('點太遠時挖搆得到的最遠處;沒有目標時不動;WASD 行走', () => {
    const s = new Site(params), arm = new MouseArm();
    expect(arm.command(s, null, k('W', 'A'), dt)).toEqual({ ...idleCommand(), drive: 1, turn: 1 });
    run(s, arm, 11, () => ground(s, 0, 40), 'dig');
    expect(Math.hypot(arm.spot!.x, arm.spot!.z)).toBeLessThan(10); expect(s.excavator.load).toBeGreaterThan(0.5);
  });
  it.each([[4.2, 0], [5, 0], [7, 0], [9, 0], [4.5, 2], [6, 2]])('離車身 %d m、坑深 %d m 都倒得乾淨,不會卡住', (r, pit) => {
    const s = new Site(params), arm = new MouseArm(), n = s.terrain.n; Object.assign(s.truck, { x: 40, z: 40 }); s.excavator.load = 1;
    for (let i = 0; i < n * n; i++) { const z = (Math.floor(i / n) + 0.5) * 0.25 - 64, x = (i % n + 0.5) * 0.25 - 64; if (z > 2.8 && z < 12 && Math.abs(x) < 3) s.terrain.hard[i] -= pit; }
    run(s, arm, 7, () => ground(s, 0, r), 'dump');
    expect(s.excavator.load).toBeLessThan(0.006); expect(arm.phase).toBe('follow');
  });
  it.each([5, 7, 9])('車斗中心離 %d m 倒得進去', (d) => {
    const s = new Site(params), arm = new MouseArm(); s.excavator.load = 1; s.truck.x = d; s.truck.z = 0;
    run(s, arm, 8, () => bed(s), 'dump'); expect(s.truck.load).toBeGreaterThan(0.95);
  });
  it('卡車搆不到時立刻回報,不倒在旁邊', () => {
    const s = new Site(params), arm = new MouseArm(); s.excavator.load = 1; s.truck.x = 11.5; s.truck.z = 0;
    expect(run(s, arm, 3, () => bed(s), 'dump')).toBe('far'); expect(s.excavator.load).toBe(1); expect(arm.phase).toBe('follow');
  });
  it('空斗轉向會越過推土機與裝載機', () => {
    for (const v of ['dozer', 'loader'] as const) for (const d of [6.6, 7.5]) for (const h of [0, 1, 2]) {
      const s = new Site(params), arm = new MouseArm(); Object.assign(s.truck, { x: 40, z: 40 }); Object.assign(s.dozer, { x: 40, z: 0 }); Object.assign(s.loader, { x: 40, z: -40 });
      run(s, arm, 5, () => ground(s, -8, -1)); Object.assign(s[v], { x: 0, z: d, heading: h });
      run(s, arm, 8, () => ground(s, 8, 1)); expect(Math.sin(s.excavator.swing), `${v} ${d} ${h}`).toBeGreaterThan(0.95);
      expect(Math.max(...fleetContacts('excavator', s, params))).toBeLessThan(0.05);
    }
  });
  it('連點左鍵照樣挖滿;倒土途中點左鍵,倒完才挖', () => {
    const s = new Site(params), arm = new MouseArm(), at = () => ground(s, 0, 8);
    for (let i = 0; i < 40; i++) run(s, arm, 0.2, at, 'dig');
    expect(s.excavator.load).toBeGreaterThan(0.9);
    run(s, arm, 0, () => bed(s), 'dump'); while (s.excavator.load > 0.6) run(s, arm, dt, () => bed(s));
    run(s, arm, 0, at, 'dig'); expect(arm.phase).toBe('dump');
    run(s, arm, 9, at); expect(s.truck.load).toBeGreaterThan(0.8); expect(s.excavator.load).toBeGreaterThan(0.8);
  });
  it('伸到最遠處的途中不會先掃到地面', () => {
    for (const [x, z] of [[-8.8, 0], [8, 3.6], [0, -8.8], [6, 6.5]]) {
      const s = new Site(params), arm = new MouseArm(); Object.assign(s.truck, { x: 40, z: 40 }); run(s, arm, 3, () => ground(s, 0, 8));
      run(s, arm, 0, () => ground(s, x, z), 'dig'); for (let i = 0; i < 600 && arm.phase === 'reach'; i++) run(s, arm, dt, () => null);
      expect(arm.phase).toBe('lower'); expect(s.dug, `${x},${z}`).toBe(0);
    }
  });
  it.each([0.25, -0.25])('坡度 %d 的斜坡也挖得滿', (k) => {
    const s = new Site(params), arm = new MouseArm(), n = s.terrain.n; for (const v of ['truck', 'dozer', 'loader'] as const) Object.assign(s[v], { x: 45, z: 45 });
    for (let i = 0; i < n * n; i++) s.terrain.hard[i] = ((Math.floor(i / n) + 0.5) * 0.25 - 64) * k;
    run(s, arm, 1, () => null); run(s, arm, 12, () => ground(s, 0, 7), 'dig'); expect(s.excavator.load).toBeGreaterThan(0.8);
  });
  it('白圈就是實際下斗的位置,半斗時也一樣', () => {
    const s = new Site(params), arm = new MouseArm(), at = () => ground(s, 0, 4.5); s.excavator.load = 0.5;
    run(s, arm, 1, at); const ring = { ...arm.spot! }; run(s, arm, 0, at, 'dig'); expect(Math.hypot(arm.spot!.x - ring.x, arm.spot!.z - ring.z)).toBeLessThan(0.02);
  });
  it('坡地上挖完再倒,鏟斗還在翻時不會提早放棄', () => {
    for (const k of [0.35, -0.35]) for (const [x, z] of [[-7, 0], [5, -5], [0, 7], [6, 3]]) {
      const s = new Site(params), arm = new MouseArm(), n = s.terrain.n; for (const v of ['truck', 'dozer', 'loader'] as const) Object.assign(s[v], { x: 45, z: 45 });
      for (let i = 0; i < n * n; i++) s.terrain.hard[i] = ((Math.floor(i / n) + 0.5) * 0.25 - 64) * k;
      run(s, arm, 1, () => null); s.excavator.load = 1; run(s, arm, 9, () => ground(s, x, z), 'dump');
      expect(s.excavator.load, `${k} ${x},${z}`).toBeLessThan(0.01); expect(arm.takeFailure()).toBe(false);
    }
  });
  it('四周停滿機具時,載土轉向仍會到位', () => {
    let seed = 31; const R = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < 6; i++) {
      const s = new Site(params), arm = new MouseArm(); s.excavator.load = 1;
      Object.assign(s.truck, { x: 6.5, z: 1 }); Object.assign(s.dozer, { x: -6.5, z: -1, heading: R() * 6 }); Object.assign(s.loader, { x: 1, z: -7.5, heading: R() * 6 });
      run(s, arm, 2, () => null);
      for (let j = 0; j < 5; j++) {
        const a = R() * 6.28, d = 5.5 + R() * 3, x = Math.sin(a) * d, z = Math.cos(a) * d; run(s, arm, 9, () => ground(s, x, z));
        expect(Math.cos(s.excavator.swing - a), `${i}/${j}`).toBeGreaterThan(0.99);
      }
    }
  }, 20000);
  it('整斗以上六成滿時可倒在近處;倒土移動中點左鍵會排到倒完', () => {
    const s = new Site(params), arm = new MouseArm(); Object.assign(s.truck, { x: 40, z: 40 }); s.excavator.load = 0.9;
    run(s, arm, 0, () => ground(s, 0, 4.5), 'dump'); expect(Math.hypot(arm.spot!.x, arm.spot!.z)).toBeCloseTo(4.5, 1);
    run(s, arm, 0, () => ground(s, -7, 3), 'dig'); expect(arm.phase).toBe('dump');
    run(s, arm, 14, () => null); expect(s.excavator.load).toBeGreaterThan(0.8); expect(s.terrain.heightAt(0, 5.5)).toBeGreaterThan(0.1);
  });
  it('點在停著的機具上會回報,不會去挖', () => {
    const s = new Site(params), arm = new MouseArm(); Object.assign(s.dozer, { x: 0, z: 8 });
    expect(run(s, arm, 1, () => ground(s, 0, 8), 'dig')).toBe('blocked'); expect(arm.phase).toBe('follow');
  });
  it('重設後自動動作完全停止', () => {
    const s = new Site(params), arm = new MouseArm(), at = () => ground(s, 0, 8); run(s, arm, 1, at, 'dig'); arm.reset();
    const dug = s.dug; run(s, arm, 5, at); expect(s.dug).toBe(dug); expect(arm.phase).toBe('follow');
  });
  it('點卡車不會去挖卡車', () => { const s = new Site(params), arm = new MouseArm(); run(s, arm, 3, () => bed(s), 'dig'); expect(arm.phase).toBe('follow'); expect(arm.digging).toBe(false); });
});

describe('滑鼠模式:瞄準', () => {
  it('打在地面;打到卡車時對準車斗;朝天空沒有目標', () => {
    const s = new Site(params, 0.25, desertLand), n = (x: number, y: number, z: number) => { const l = Math.hypot(x, y, z); return { x: x / l, y: y / l, z: z / l }; };
    const g = findAim(s, { x: 0, y: 10, z: -10 }, n(0, -10, 16))!;
    expect(Math.hypot(g.x, g.y, g.z - 6)).toBeLessThan(0.01); expect(g.truck).toBe(false);
    const t = findAim(s, { x: 7.5, y: 10, z: -8 }, n(0, -9, 8))!;
    expect(t.truck).toBe(true); expect(t.x).toBeCloseTo(7.5);
    expect(findAim(s, { x: 0, y: 10, z: 0 }, n(1, 0.2, 0))).toBeNull();
  });
});

describe('滑鼠模式:其他機具', () => {
  it('點一下右鍵就把卡車倒光再放下;再點一下可中止;空車點了沒反應', () => {
    const s = new Site(params), latch = new DumpLatch(); s.truck.load = 10;
    const go = (sec: number) => { for (let i = 0; i < sec / dt; i++) s.step(idleCommand(), dt, simpleTruck(none, { work: false, dump: latch.active(s.truck.load) })); };
    latch.press(s.truck.load); go(1); expect(s.truck.bed).toBeGreaterThan(0.05); latch.press(s.truck.load); expect(latch.active(s.truck.load)).toBe(false);
    latch.press(s.truck.load); go(16); expect(s.truck.load).toBe(0); expect(s.truck.bed).toBeCloseTo(0, 2);
    latch.press(0); expect(latch.active(0)).toBe(false);
  });
  it('卡車:按住空白鍵升斗卸光,放開自動放下', () => {
    const s = new Site(params); s.truck.load = 10;
    const go = (sec: number, dump: boolean) => { for (let i = 0; i < sec / dt; i++) s.step(idleCommand(), dt, simpleTruck(none, { work: false, dump })); };
    go(8, true); expect(s.truck.load).toBe(0); go(6, false); expect(s.truck.bed).toBeCloseTo(0, 3);
  });
  it('推土機:按住左鍵推得到土,放開後刀升起', () => {
    const s = new Site(params), go = (sec: number, work: boolean, keys = none) => { for (let i = 0; i < sec / dt; i++) s.step(idleCommand(), dt, idleTruckCommand(), simpleDozer(s, keys, { work, dump: false })); };
    go(1.5, true); go(5, true, k('W')); expect(s.dozer.heap).toBeGreaterThan(0.5); go(2, false); expect(s.dozer.lift).toBeGreaterThan(0.45);
  });
  it('裝載機:左鍵鏟滿、靠近卡車自動舉高、空白鍵倒入', () => {
    const s = new Site(params); Object.assign(s.dozer, { x: 30, z: 30 }); Object.assign(s.excavator, { x: 30, z: -30 });
    Object.assign(s.loader, { x: -9, z: 0, heading: Math.PI / 2 });
    const go = (sec: number, b: Partial<Buttons>, keys = none) => { for (let i = 0; i < sec / dt; i++) s.step(idleCommand(), dt, idleTruckCommand(), undefined, simpleLoader(s, keys, { work: false, dump: false, ...b })); };
    go(1.5, { work: true }); go(3, { work: true }, k('W')); expect(s.loader.load).toBeGreaterThan(2.2);
    go(8, {}, k('W')); go(3, {}); const high = s.loader.arm; go(3, {}, k('W')); go(3, { dump: true });
    expect(high).toBeGreaterThan(0.5); expect(s.truck.load).toBeGreaterThan(2);
  });
});
