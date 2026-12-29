import { describe, expect, it } from 'vitest';
import { params } from '../src/config/params';
import { mix } from '../src/audio/mix';
import { FeelMeter } from '../src/feel/feel';
import { TrackLayer } from '../src/feel/tracks';
import { graderCommand } from '../src/input/mapping';
import { simpleGrader } from '../src/input/simple';
import { support } from '../src/sim/chassis';
import { fleetContacts } from '../src/sim/collide';
import { idleCommand, idleGraderCommand, type GraderCommand } from '../src/sim/command';
import { moldboardEdge } from '../src/sim/grader';
import { desertLand } from '../src/sim/land';
import { Site } from '../src/sim/site';

const dt = 1 / params.sim.hz, RIGHT = 25 * Math.PI / 180;
/** 把平地機擺在地面上 */
const put = (s: Site, x: number, z: number, heading = 0, more = {}) => {
  const f = support(x, z, heading, params.grader.halfLength, params.grader.halfTrack, s.terrain);
  Object.assign(s.grader, { x, z, heading, y: f.y, pitch: f.pitch, roll: f.roll, grade: f.pitch, bank: 0, float: 0, trim: 0, steer: 0, lift: 0, ease: 1, ...more }); s.grader.vel = { drive: 0, lift: 0, angle: 0 };
};
/** 其他機具移開的平坦工地 */
const empty = (land = false, p = params) => {
  const s = new Site(p, undefined, land ? desertLand : undefined); Object.assign(s.crane, { x: 57, z: -57 });
  (['excavator', 'truck', 'dozer', 'loader', 'roller'] as const).forEach((v, i) => Object.assign(s[v], { x: -45, z: -40 + i * 12 }));
  put(s, 0, -14); return s;
};
const run = (s: Site, seconds: number, cmd: Partial<GraderCommand> = {}) => { for (let i = 0; i < seconds * params.sim.hz; i++) s.step(idleCommand(), dt, undefined, undefined, undefined, undefined, { ...idleGraderCommand(), ...cmd }); };
/** 在前方鋪一層高低不平的鬆土 */
const spread = (s: Site, thick = 0.08) => {
  let r = 7; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 420; i++) s.terrain.deposit(-3.5 + rnd() * 7, -7 + rnd() * 20, thick, 0.5, 1);
  run(s, 1.5);
};
const strip = (s: Site, x: number) => { let sum = 0, n = 0; for (let z = -4; z <= 9; z += 0.25) { sum += s.terrain.topAt(x, z); n++; } return sum / n; };
/** 輪距內的地面:相隔 1.5 公尺的凹凸、左右平均高低差 */
const look = (s: Site) => {
  let bump = 0, n = 0; const h = (x: number, z: number) => s.terrain.topAt(x, z);
  for (const x of [-1, -0.5, 0, 0.5, 1]) for (let z = -4; z <= 9; z += 0.25) { bump += Math.abs(h(x, z) - (h(x, z - 1.5) + h(x, z + 1.5)) / 2); n++; }
  const across = [-1, -0.5, 0, 0.5, 1].map((x) => strip(s, x));
  return { bump: bump / n, tilt: Math.max(...across) - Math.min(...across) };
};
const pass = (s: Site, angle = RIGHT) => { put(s, 0, -14, 0, { angle }); for (let i = 0; i < 1100 && s.grader.z < 17; i++) run(s, dt, { drive: 1 }); expect(s.grader.z).toBeGreaterThan(16.9); };

describe('整平', () => {
  it('鬆土一趟比一趟平,四趟後很平,左右也不歪;總土量不變', () => {
    const s = empty(); spread(s); const total = s.totalVolume(), looks = [look(s)];
    for (let k = 0; k < 4; k++) { pass(s); looks.push(look(s)); }
    expect(looks[0].bump).toBeGreaterThan(0.08); expect(looks[1].bump).toBeLessThan(looks[0].bump * 0.65); expect(looks[4].bump).toBeLessThan(looks[0].bump * 0.3);
    expect(looks[4].bump).toBeLessThan(looks[1].bump); expect(looks[4].tilt).toBeLessThan(0.05);
    expect(s.totalVolume()).toBeCloseTo(total, 6);
  }, 30000);
  it('厚的鬆土也不會因為輪子壓上土埂而越刮越斜', () => {
    const s = empty(); spread(s, 0.15); for (let k = 0; k < 4; k++) pass(s);
    expect(look(s).tilt).toBeLessThan(0.06); expect(Math.abs(s.grader.roll)).toBeLessThan(0.08);
  }, 30000);
  it('波浪狀的硬土刮平,切下的土填進低處', () => {
    const s = empty(), t = s.terrain; for (let x = -4; x < 4; x += 0.25) for (let z = -10; z < 14; z += 0.25) t.cut(x, z, -0.18 + 0.15 * Math.sin(z * 1.3) * Math.cos(x * 1.1));
    run(s, 1); const before = look(s), total = s.totalVolume(); for (let k = 0; k < 3; k++) pass(s, 0);
    expect(before.bump).toBeGreaterThan(0.08); expect(look(s).bump).toBeLessThan(before.bump * 0.35); expect(s.totalVolume()).toBeCloseTo(total, 6);
  }, 30000);
  it('刀斜放時土排到後端那一側,留下輪子外側的土埂;換邊就排到另一側', () => {
    for (const way of [1, -1]) {
      const s = empty(); spread(s); const ridge = () => Math.max(strip(s, 1.8 * way), strip(s, 2.4 * way)), before = ridge(), other = strip(s, -2.4 * way); for (let k = 0; k < 4; k++) pass(s, RIGHT * way);
      expect(ridge()).toBeGreaterThan(before + 0.12); expect(ridge()).toBeGreaterThan(strip(s, way) + 0.12); expect(strip(s, -2.4 * way)).toBeLessThan(other + 0.08);
    }
  }, 30000);
  it('刀舉起時開過平地,地面不變;刀貼地時平地也不會被刮出溝', () => {
    const s = empty(true); put(s, 0, -6, 0, { lift: params.grader.blade.initial }); run(s, 2); const changes = s.terrain.changes; run(s, 5, { drive: 1 });
    expect(s.grader.travel).toBeGreaterThan(12); expect(s.terrain.changes).toBe(changes);
    const t = empty(); run(t, 10, { drive: 1 }); let low = 0; for (const v of t.terrain.hard) low = Math.min(low, v); expect(low).toBeGreaterThan(-0.005);
  });
  it('一直往下壓,每次切深有上限,而且不會越挖越深', () => {
    const s = empty(); run(s, 14, { drive: 1, blade: -1 }); let low = 0; for (const v of s.terrain.hard) low = Math.min(low, v);
    expect(s.grader.z).toBeGreaterThan(5); expect(low).toBeLessThan(-0.08); expect(low).toBeGreaterThan(-0.3);
  });
  it('遇到高低起伏的硬土會自動抬刀,不會一次切太深而卡住', () => {
    const s = empty(), t = s.terrain; for (let x = -4; x < 4; x += 0.25) for (let z = -8; z < 14; z += 0.25) t.cut(x, z, -0.4 + 0.35 * Math.sin(z * 0.9));
    run(s, 1); const was = t.hard.slice(); run(s, 10, { drive: 1, blade: -1 });
    let deep = 0; t.hard.forEach((v, i) => { deep = Math.max(deep, was[i] - v); }); expect(deep).toBeGreaterThan(0.1); expect(deep).toBeLessThan(0.38); expect(s.grader.travel).toBeGreaterThan(15);
  });
  it('倒車只拖平鬆土,不切硬土', () => {
    const s = empty(); spread(s); put(s, 0, 15); const total = s.totalVolume(), before = look(s).bump; run(s, 13, { drive: -1, blade: -1 });
    expect(s.grader.z).toBeLessThan(-7); let low = 0; for (const v of s.terrain.hard) low = Math.min(low, v); expect(low).toBe(0); expect(look(s).bump).toBeLessThan(before); expect(s.totalVolume()).toBeCloseTo(total, 6);
  });
});

describe('平地機行駛', () => {
  it('刀放低時減到整平的速度;前進後退同速,調參都有作用', () => {
    const p = structuredClone(params), s = empty(false, p); Object.assign(p.grader.speed, { drive: 5, grading: 3 });
    put(s, 0, -30, 0, { lift: 0.35 }); run(s, 5, { drive: 1 }); expect(s.grader.vel.drive).toBeCloseTo(5, 1);
    put(s, 0, 20, 0, { lift: 0.35 }); run(s, 4, { drive: -1 }); expect(s.grader.vel.drive).toBeCloseTo(-5, 1);
    put(s, 0, -30); run(s, 4, { drive: 1 }); expect(s.grader.vel.drive).toBeCloseTo(3, 1);
    // 放下刀不會比舉高時快
    Object.assign(p.grader.speed, { drive: 2, grading: 4 }); put(s, 0, -30); run(s, 4, { drive: 1 }); expect(s.grader.vel.drive).toBeCloseTo(2, 1);
  });
  it('左轉往左,後輪不側滑', () => {
    const s = empty(), g = s.grader, rear = () => ({ x: g.x + Math.sin(g.heading) * params.grader.rearAxle, z: g.z + Math.cos(g.heading) * params.grader.rearAxle }); g.lift = 0.35;
    run(s, 4, { drive: 1, steer: 1 }); expect(g.x).toBeGreaterThan(0.5); expect(g.heading).toBeGreaterThan(0.3);
    const a = rear(), h = g.heading; run(s, dt, { drive: 1, steer: 1 }); const b = rear(); expect(Math.abs((b.x - a.x) * Math.cos(h) - (b.z - a.z) * Math.sin(h))).toBeLessThan(0.002);
  });
  it('放刀後放開按鍵,接近地面會自動齊平;升降與轉角都有限度', () => {
    const s = empty(), g = s.grader, { blade } = params.grader; g.lift = blade.snap * 0.8; run(s, 1); expect(Math.abs(g.lift)).toBeLessThan(0.001);
    run(s, 4, { blade: 1, angle: 1 }); expect(g.lift).toBeCloseTo(blade.max, 3); expect(g.angle).toBeCloseTo(blade.maxAngle, 3); run(s, 6, { blade: -1, angle: -1 }); expect(g.lift).toBeCloseTo(blade.min, 3); expect(g.angle).toBeCloseTo(-blade.maxAngle, 3);
  });
  it('正值的角度讓刀的左端在後', () => { const s = empty(); s.grader.angle = 0.4; const e = moldboardEdge(s.grader, params.grader); expect(e.left.x).toBeGreaterThan(e.right.x); expect(e.left.z).toBeLessThan(e.right.z); });
  it('大土丘上下坡都開得過去;車底過不去的土堆會先停下,倒得出來', () => {
    const up = empty(true); put(up, 17, -6, Math.PI, { lift: 0.35 }); run(up, 9, { drive: 1 }); expect(up.grader.z).toBeLessThan(-38);
    const down = empty(true); put(down, 17, -28); run(down, 9, { drive: 1 }); expect(down.grader.z).toBeGreaterThan(-10);
    const pile = empty(); pile.terrain.deposit(0, 0, 6, 1.2, 1); put(pile, 0, -14, 0, { lift: 0.35 }); run(pile, 9, { drive: 1 });
    const { grader: g, terrain: t } = pile, { belly } = params.grader; expect(g.z).toBeLessThan(1); expect(g.steep).toBe(true);
    for (const r of belly.at) expect(t.heightAt(g.x, g.z + r) - g.y - Math.tan(g.pitch) * r).toBeLessThan(belly.clear + 0.1);
    // 尖頂只在幾公分的範圍頂到,各種大小的土堆停下時都要有提示
    for (const load of [7, 8, 10, 12, 15]) { const q = empty(); q.terrain.deposit(0, 0, load, 1.2, 1); run(q, 2); put(q, 0, -14, 0, { lift: 0.35 }); run(q, 8, { drive: 1 }); expect(q.grader.vel.drive).toBe(0); expect({ load, steep: q.grader.steep }).toEqual({ load, steep: true }); }
    const z = g.z; run(pile, 3, { drive: -1 }); expect(g.z).toBeLessThan(z - 4);
  });
  it('有舊的坑和土堆時隨意操作:土量守恆,刀刃與高度都是有限數值', () => {
    let r = 11; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647, pick = () => Math.round(rnd() * 2.4 - 1.2);
    const s = empty(true); put(s, 0, 0); for (let i = 0; i < 40; i++) { const x = rnd() * 24 - 12, z = rnd() * 24 - 12; if (i % 2) s.terrain.deposit(x, z, 1.5, 1.2, rnd() * 2); else for (let a = -1; a <= 1; a += 0.25) for (let b = -1; b <= 1; b += 0.25) s.terrain.cut(x + a, z + b, -rnd() * 1.5); }
    const total = s.totalVolume(); for (let k = 0; k < 150; k++) run(s, 0.4, { drive: pick(), steer: pick(), blade: pick(), angle: pick() });
    expect(s.totalVolume()).toBeCloseTo(total, 5); expect([s.grader.y, s.grader.float, s.grader.trim, s.grader.heap].every(Number.isFinite)).toBe(true); expect(s.grader.travel).not.toBe(0); expect(Math.max(...fleetContacts('grader', s, params))).toBeLessThan(0);
  });
});

describe('平地機操作與回饋', () => {
  it('I 放刀、K 升刀、J 往左排、L 往右排;滑鼠模式按住左鍵放刀,換邊轉刀', () => {
    expect(graderCommand(new Set(['KeyI', 'KeyW', 'KeyA', 'KeyJ']), null, 0.1)).toMatchObject({ drive: 1, steer: 1, blade: -1, angle: 1 });
    expect(graderCommand(new Set(['KeyK', 'KeyL', 'KeyS']), null, 0.1)).toMatchObject({ drive: -1, blade: 1, angle: -1 });
    const s = empty(); s.grader.lift = 0.35; s.grader.angle = 0; const at = (work: boolean, side: number) => simpleGrader(s, new Set(), { work, dump: false }, side);
    expect(at(true, 1).blade).toBeLessThan(0); expect(at(true, 1).angle).toBeGreaterThan(0); expect(at(false, -1).angle).toBeLessThan(0); s.grader.lift = 0; expect(at(false, 1).blade).toBeGreaterThan(0); expect(Math.abs(at(true, 1).blade)).toBeLessThan(0.01);
  });
  it('刮土時引擎吃力、有切土聲,位置在刀旁;空車時沒有', () => {
    const hear = (soil: boolean) => { const s = empty(), f = new FeelMeter(); if (soil) spread(s, 0.12); s.takeHappenings(); for (let i = 0; i < 300; i++) { run(s, dt, { drive: 1 }); f.update(s, s.takeHappenings(), 'grader', dt); } return { s, f }; };
    const a = hear(true), b = hear(false); expect(a.f.now.dig).toBeGreaterThan(b.f.now.dig + 0.1); expect(a.f.now.graderThrottle).toBeGreaterThan(b.f.now.graderThrottle + 0.05);
    expect(Math.hypot(a.f.spots.cut.x - a.s.grader.x, a.f.spots.cut.z - a.s.grader.z)).toBeLessThan(3); expect(mix(a.f.now, params.audio).grader.level).toBeGreaterThan(mix(new FeelMeter().now, params.audio).grader.level);
  });
  it('刀貼地前進時留下刀寬的平滑痕跡,後輪壓在上面;刀舉起時只有胎痕', () => {
    for (const lift of [0, 0.35]) {
      const s = empty(), t = new TrackLayer(params); s.grader.lift = lift; t.update(s); let all: ReturnType<TrackLayer['update']> = [];
      for (let i = 0; i < 240; i++) { run(s, dt, { drive: 1 }); all = all.concat(t.update(s)); }
      expect(all.some((q) => q.tyre)).toBe(true); expect(all.some((q) => q.smooth && q.width > 3)).toBe(lift === 0);
    }
  });
  it('困住時能拉回平地,刀升起', () => { const s = empty(true); for (let x = -5; x <= 5; x += 0.25) for (let z = -19; z <= -9; z += 0.25) s.terrain.cut(x, z, -3); run(s, 2, { blade: -1 }); expect(s.recover('grader')).toBe(true); run(s, 1); expect(s.grader.y).toBeGreaterThan(-0.6); expect(s.grader.lift).toBeCloseTo(params.grader.blade.initial, 2); });
});
