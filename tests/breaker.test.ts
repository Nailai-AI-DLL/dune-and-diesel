import { describe, expect, it } from 'vitest';
import { mix } from '../src/audio/mix';
import { params } from '../src/config/params';
import { FeelMeter } from '../src/feel/feel';
import { Particles } from '../src/feel/particles';
import { breakerCommand } from '../src/input/mapping';
import { MouseArm, type Aim } from '../src/input/simple';
import { HammerArm } from '../src/input/simpleBreaker';
import { bodyDepth, chiselTip, groundDepth } from '../src/sim/breaker';
import { fleetContacts } from '../src/sim/collide';
import { idleBreakerCommand, idleCommand, type BreakerCommand } from '../src/sim/command';
import { armPose } from '../src/sim/excavator';
import { desertLand, OUTCROP, ROCK } from '../src/sim/land';
import { Site } from '../src/sim/site';

const dt = 1 / params.sim.hz, cfg = params.breaker, { hammer } = cfg;
/** 其他機具移開的工地 */
const empty = (land?: typeof desertLand) => {
  const s = new Site(params, 0.25, land);
  (['excavator', 'truck', 'dozer', 'loader', 'roller', 'grader', 'tanker'] as const).forEach((v, i) => Object.assign(s[v], { x: -45, z: -45 + i * 12 }));
  // 平地上、往前開一小段就到露頭;不跟著遊戲的起點變動
  Object.assign(s.breaker, { x: 11.5, z: 12.5, heading: (55 * Math.PI) / 180 });
  return s;
};
const step = (s: Site, cmd: Partial<BreakerCommand>) => s.step(idleCommand(), dt, undefined, undefined, undefined, undefined, undefined, undefined, { ...idleBreakerCommand(), ...cmd });
const run = (s: Site, seconds: number, cmd: Partial<BreakerCommand> = {}) => { for (let i = 0; i < seconds * params.sim.hz; i++) step(s, cmd); };
/** 停在露頭旁、鋼釺懸在岩石上方 */
const onRock = () => { const s = empty(desertLand); run(s, 4.4, { drive: 1 }); run(s, 0.5); return s; };
const tipOf = (s: Site) => chiselTip(s.breaker, cfg);
const count = (s: Site, seconds: number, cmd: Partial<BreakerCommand>) => { let hit = 0, smash = 0, volume = 0, kind = 0; s.takeHappenings(); for (let i = 0; i < seconds * params.sim.hz; i++) { step(s, cmd); for (const h of s.takeHappenings()) if (h.kind === 'hit') hit++; else if (h.kind === 'smash') { smash++; volume += h.volume; kind = h.mix; } } return { hit, smash, volume, kind }; };

describe('岩石露頭', () => {
  it('地面高度不受影響;中心露出地表、往外沒入沙下;其他地方與起點旁都沒有', () => {
    const s = empty(desertLand), t = s.terrain, land = desertLand(params.world.size, s.zone), { rock: _, ...plain } = land, p = new Site(params, 0.25, () => plain).terrain;
    expect(t.hard).toEqual(p.hard); let shown = 0; for (let i = 0; i < t.rock.length; i++) if (t.rock[i] > t.hard[i] - 0.005) { shown++; const x = ((i % t.n) + 0.5) * t.cell - t.half, z = (Math.floor(i / t.n) + 0.5) * t.cell - t.half; if (Math.hypot(x - OUTCROP.x, z - OUTCROP.z) > 11) throw new Error(`(${x}, ${z}) 不該有岩石`); }
    expect(shown * t.cell ** 2).toBeGreaterThan(55); expect(shown * t.cell ** 2).toBeLessThan(140); expect(t.groundAt(OUTCROP.x, OUTCROP.z)).toBe(ROCK); expect(t.rockAt(0, 0)).toBe(-params.soil.bedrock);
  });
  it('挖土機的鏟斗挖不動,會標示正刮著岩石;不敲就不減少', () => {
    const s = empty(desertLand), t = s.terrain, e = s.excavator, g = t.heightAt(OUTCROP.x, OUTCROP.z - 7); Object.assign(e, { x: OUTCROP.x, z: OUTCROP.z - 7, y: g }); const rock = t.rock.slice(); let scraped = 0;
    for (let k = 0; k < 4; k++) for (const [c, n] of [[{ boom: -1 }, 90], [{ stick: -1, bucket: 0.3 }, 120], [{ boom: 1, stick: 1 }, 90]] as const) for (let i = 0; i < n; i++) { s.step({ ...idleCommand(), ...c }, dt); if (s.scraping) scraped++; }
    expect(scraped).toBeGreaterThan(20); expect(t.rock).toEqual(rock);
    for (let i = 0; i < rock.length; i++) if (t.hard[i] < rock[i] - 1e-6) throw new Error('岩石被挖掉了');
  });
  it.each(['dozer', 'grader', 'loader'] as const)('%s 開過露頭不會削掉岩石,也不會卡在裡面', (name) => {
    const s = empty(desertLand), t = s.terrain, rock = t.rock.slice(), m = s[name], before = s.totalVolume(); Object.assign(s.breaker, { x: 57, z: 57 }); Object.assign(m, { x: OUTCROP.x, z: OUTCROP.z - 14, heading: 0, y: t.heightAt(OUTCROP.x, OUTCROP.z - 14) });
    const go = (drive: number, n: number) => { for (let i = 0; i < n; i++) s.step(idleCommand(), dt, undefined, name === 'dozer' ? { drive, turn: 0, blade: i < 60 ? -1 : 0 } : undefined, name === 'loader' ? { drive, steer: 0, arm: i < 60 ? -1 : 0, tilt: 0 } : undefined, undefined, name === 'grader' ? { drive, steer: 0, blade: i < 60 ? -1 : 0, angle: 0 } : undefined); };
    go(1, 900); const z = m.z; for (let i = 0; i < rock.length; i++) if (t.hard[i] < rock[i] - 1e-6) throw new Error('岩石被削掉了');
    go(-1, 240); expect(m.z).toBeLessThan(z - 1); expect(Math.abs(s.totalVolume() - before)).toBeLessThan(1e-6);
  });
});

describe('敲擊', () => {
  it('按住就自動往下壓住、開始敲;時間到敲碎一處,變成可挖的碎石,總土量不變', () => {
    const s = onRock(), t = s.terrain, before = s.totalVolume(), high = tipOf(s).y; run(s, 0.8, { hit: 1 });
    expect(s.breaker.touching).toBe(true); expect(tipOf(s).y).toBeLessThan(high - 0.3); expect(s.breaker.crack).toBeGreaterThan(0.1); const q = tipOf(s), top = t.rockAt(q.x, q.z);
    const n = count(s, hammer.rock + 0.6, { hit: 1 }); expect(n.smash).toBeGreaterThanOrEqual(1); expect(n.kind).toBeGreaterThan(2); expect(n.volume).toBeGreaterThan(0.5); expect(t.rockAt(q.x, q.z)).toBeLessThan(top - 0.3); expect(t.topAt(q.x, q.z) - t.hardAt(q.x, q.z)).toBeGreaterThan(0.3);
    expect(Math.abs(s.totalVolume() - before)).toBeLessThan(1e-6);
  });
  it('敲擊次數與設定相同;越硬的地面敲越久;放開就停', () => {
    const s = onRock(); run(s, 0.8, { hit: 1 }); const n = count(s, 2, { hit: 1 }); expect(n.hit).toBeGreaterThanOrEqual(2 * hammer.rate - 4); expect(n.hit).toBeLessThanOrEqual(2 * hammer.rate + 1);
    run(s, 0.3); const strokes = s.breaker.strokes; expect(count(s, 1, {})).toMatchObject({ hit: 0, smash: 0 }); expect(s.breaker).toMatchObject({ power: 0, strokes });
    // 從頂住地面起,到敲碎第一處要多久
    const first = (q: Site) => { let n = 0; q.takeHappenings(); for (let i = 0; i < 600; i++) { step(q, { hit: 1, boom: q.breaker.touching ? 0 : -0.5 }); if (q.breaker.touching) n++; if (q.takeHappenings().some((h) => h.kind === 'smash')) return n * dt; } return Infinity; };
    const rock = first(onRock()), soft = first(empty()); expect(rock).toBeGreaterThan(hammer.rock * 0.8); expect(rock).toBeLessThan(hammer.rock * 1.4); expect(soft).toBeLessThan(rock / 2);
  });
  it('懸在空中時敲不碎東西,也不會自己掉下去', () => {
    const s = empty(); run(s, 1.5, { boom: 1 }); const y = tipOf(s).y; expect(y).toBeGreaterThan(1.5); expect(count(s, 2, { hit: 1 })).toMatchObject({ hit: 0, smash: 0 }); expect(tipOf(s).y).toBeGreaterThan(y - 0.05); expect(s.breaker.touching).toBe(false);
  });
  it('在土裡敲出好幾公尺深的洞,往上抬一定離得開洞', () => {
    for (const x of [15, 18]) { const s = empty(desertLand), arm = new HammerArm(), z = x === 15 ? 16.5 : 11.5; for (let i = 0; i < 660; i++) step(s, arm.command(s, { x, z, y: s.terrain.heightAt(x, z), truck: false }, i >= 360, new Set())); expect(tipOf(s).y).toBeLessThan(-1.8); run(s, 5, { boom: 1 }); const q = tipOf(s); expect(q.y).toBeGreaterThan(s.terrain.topAt(q.x, q.z) + 1); }
  });
  it('同一處一直敲,到達行程後完全靜止不抖;抬起後能離開', () => {
    const s = onRock(); run(s, 22, { hit: 1 }); const at = tipOf(s), y: number[] = []; for (let i = 0; i < 90; i++) { step(s, { hit: 1 }); y.push(tipOf(s).y); }
    expect(Math.max(...y) - Math.min(...y)).toBeLessThan(0.02); run(s, 2, { boom: 1 }); expect(tipOf(s).y).toBeGreaterThan(at.y + 1.5);
  });
  it('敲到最深處就停,不會低於下限', () => {
    const s = empty(), t = s.terrain, d = -params.soil.deepest; for (let k = 0; k < 60; k++) t.shatter(4, 4, hammer.radius, hammer.depth); expect(t.hardAt(4, 4)).toBeCloseTo(d, 4); expect(t.shatter(4, 4, 0.5, 0.45).volume).toBeLessThan(0.2);
  });
  it('敲碎的岩石壓實後算碎石:挖得動,太高的直壁會塌', () => {
    const t = empty().terrain; for (let i = 0; i < t.hard.length; i++) { const x = ((i % t.n) + 0.5) * t.cell - t.half, z = (Math.floor(i / t.n) + 0.5) * t.cell - t.half; if (Math.abs(x) < 3 && Math.abs(z) < 3) { t.hard[i] = 2; t.packed[i] = 2; t.packedMix[i] = 3; t['touch'](i); } }
    expect(t.groundAt(0, 0)).toBe(2); for (let i = 0; i < 900; i++) t.relax(); let wall = 0; for (let x = 0; x < 8; x += 0.25) wall = Math.max(wall, t.topAt(x, 0.1) - t.topAt(x + 0.25, 0.1)); expect(wall).toBeLessThan(1.2);
  });
  it('停在起點時不擋路:其他七台往前開,跟沒有破碎錘時開得一樣遠', () => {
    const go = { drive: 1, turn: 0, steer: 0, bed: 0, blade: 0, arm: 0, tilt: 0, shake: 0, angle: 0, spray: 0, brake: false } as never;
    const run = (v: 'excavator' | 'truck' | 'dozer' | 'loader' | 'roller' | 'grader' | 'tanker', away: boolean) => { const s = new Site(params, 0.5, desertLand); if (away) Object.assign(s.breaker, { x: 57, z: 57 }); const at = (n: string) => (n === v ? go : undefined);
      for (let i = 0; i < 480; i++) s.step(v === 'excavator' ? { ...idleCommand(), drive: 1 } : idleCommand(), dt, at('truck'), at('dozer'), at('loader'), at('roller'), at('grader'), at('tanker')); return s[v].z; };
    for (const v of ['excavator', 'truck', 'dozer', 'loader', 'roller', 'grader', 'tanker'] as const) expect(run(v, false), v).toBeCloseTo(run(v, true), 1);
  });
  it('地圖外敲不動', () => { const t = empty().terrain, before = t.totalVolume(); expect(t.shatter(params.world.size, 0, 0.9, 0.45).volume).toBe(0); expect(t.totalVolume()).toBe(before); });
  it.each([1, 2, 3, 4, 5, 6])('隨意操作:不深陷硬土、不穿過車身、土量守恆,最後都抬得起來(種子 %i)', (seed) => {
    const s = onRock(), before = s.totalVolume(), b = s.breaker; let r = seed * 7919; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647, pick = () => Math.round(rnd() * 2.6 - 1.3); let deep = 0;
    for (let k = 0; k < 60; k++) { const c = { boom: pick(), stick: pick(), bucket: pick(), swing: pick(), drive: rnd() < 0.2 ? pick() : 0, hit: rnd() < 0.6 ? 1 : 0 }; for (let i = 0; i < 25; i++) { step(s, c); deep = Math.max(deep, groundDepth(b, cfg, s.terrain)); } expect(bodyDepth(b, cfg)).toBeLessThan(0.05); }
    // 坑壁是直的,車身微沉就可能讓釺尖越過一格,垂直量到的深度會瞬間變大
    expect(deep).toBeLessThan(0.75); expect(Math.abs(s.totalVolume() - before)).toBeLessThan(1e-6); run(s, 4, { boom: 1 }); expect(b.boom).toBeGreaterThan(cfg.limits.boom.max - 0.35);
  });
});

describe('操作', () => {
  const key = (...c: string[]) => breakerCommand(new Set(c), null, 0.15);
  it('兩手與挖土機相同,空白鍵敲擊;手把 RT、RB 都可以', () => {
    expect(key('KeyW', 'KeyK')).toMatchObject({ stick: 1, boom: 1, hit: 0 }); expect(key('Space')).toMatchObject({ hit: 1, drive: 0 }); expect(key('ShiftLeft', 'KeyW', 'Space')).toMatchObject({ drive: 1, hit: 1 });
    for (const n of [5, 7]) { const buttons: boolean[] = Array(12).fill(false); buttons[n] = true; expect(breakerCommand(new Set(), { axes: [0, 0, 0, 0], buttons }, 0.15).hit).toBe(1); }
  });
  const aim = (s: Site, x: number, z: number): Aim => ({ x, z, y: s.terrain.heightAt(x, z), truck: false });
  const mouse = (s: Site, arm: HammerArm, seconds: number, at: Aim | null, hold: boolean) => { for (let i = 0; i < seconds * 60; i++) step(s, arm.command(s, at, hold, new Set())); };
  it.each([[18.5, 15.5], [18, 11.5], [15, 16.5]])('滑鼠:指到 (%d, %d) 會懸在上方且保持垂直;按住敲碎,放開抬起', (x, z) => {
    const s = empty(desertLand), arm = new HammerArm(), t = s.terrain, at = aim(s, x, z), hard = t.hardAt(x, z); mouse(s, arm, 6, at, false);
    let q = tipOf(s); expect(Math.hypot(q.x - x, q.z - z)).toBeLessThan(0.3); expect(q.y - t.topAt(x, z)).toBeGreaterThan(0.6); expect(Math.abs(armPose(s.breaker, cfg).bucketAngle + Math.PI / 2)).toBeLessThan(0.15);
    mouse(s, arm, 4.5, at, true); expect(t.hardAt(x, z)).toBeLessThan(hard - 0.25); expect(arm.striking).toBe(true);
    mouse(s, arm, 3, at, false); q = tipOf(s); expect(q.y - t.topAt(q.x, q.z)).toBeGreaterThan(0.6); expect(s.breaker.power).toBe(0);
  });
  it('滑鼠:按住時移到別處,會先抬起再到新的位置繼續敲', () => {
    const s = onRock(), arm = new HammerArm(), a = tipOf(s), b = { x: a.x + 2, z: a.z }, hard = s.terrain.hardAt(b.x, b.z); mouse(s, arm, 3, aim(s, a.x, a.z), true); let top = -9; const y = tipOf(s).y;
    for (let i = 0; i < 480; i++) { step(s, arm.command(s, aim(s, b.x, b.z), true, new Set())); top = Math.max(top, tipOf(s).y); } expect(top).toBeGreaterThan(y + 0.3); expect(s.terrain.hardAt(b.x, b.z)).toBeLessThan(hard - 0.25);
  });
  it('滑鼠:在高低不平的露頭上連續換位置,每一處都敲得碎,不會懸著空敲', () => {
    const s = onRock(), b = s.breaker, arm = new HammerArm(); let r = 77; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647, bad: number[] = [], log: string[] = [];
    for (let k = 0; k < 40; k++) { const h = b.heading + (rnd() - 0.5) * 1.4, d = 5 + rnd() * 2.4, x = b.x + Math.sin(h) * d, z = b.z + Math.cos(h) * d; let done = false; s.takeHappenings();
      mouse(s, arm, 1.5, aim(s, x, z), false); for (let i = 0; i < 480 && !done; i++) { step(s, arm.command(s, aim(s, x, z), true, new Set())); done = s.takeHappenings().some((q) => q.kind === 'smash'); } if (!done) { bad.push(k); const q = tipOf(s); log.push([k, d, Math.hypot(q.x - x, q.z - z), q.y - s.terrain.hardAt(q.x, q.z), s.terrain.hardAt(x, z), s.terrain.hardAt(q.x, q.z), b.touching, b.power, b.boom, b.stick, b.bucket, arm.striking].map((v) => typeof v === 'number' ? v.toFixed(2) : v).join(' ')); } }
    expect(bad.length, log.join('\n')).toBeLessThanOrEqual(1);
  });
  it('滑鼠:從近處的深坑移到遠處,先直直抬起再順順伸出,不會一抬一放', () => {
    const s = onRock(), b = s.breaker, arm = new HammerArm(), pt = (swing: number, r: number) => { const h = b.heading + swing; return aim(s, b.x + Math.sin(h) * r, b.z + Math.cos(h) * r); };
    mouse(s, arm, 2, pt(-0.06, 4.6), false); mouse(s, arm, 3, pt(-0.06, 4.6), true); let turns = 0, was = 0, t = 0; const goal = pt(0.24, 7.5);
    for (; t < 600; t++) { const c = arm.command(s, goal, false, new Set()), way = Math.abs(b.vel.boom) > 0.05 ? Math.sign(b.vel.boom) : was; if (way !== was) { turns++; was = way; } step(s, c); const q = tipOf(s); if (Math.hypot(q.x - goal.x, q.z - goal.z) < 0.3) break; }
    expect(t / 60).toBeLessThan(4); expect(turns).toBeLessThanOrEqual(3);
  });
  it('滑鼠:繞到別台機具上方時不碰到它', () => {
    const s = empty(), arm = new HammerArm(), b = s.breaker; Object.assign(b, { x: 0, z: 0, heading: 0 }); Object.assign(s.truck, { x: 6, z: 1, heading: 0 }); let worst = -9;
    for (const [x, z] of [[1, 6.5], [6, -3.5], [1, 6.5]]) for (let i = 0; i < 480; i++) { step(s, arm.command(s, aim(s, x, z), i > 420, new Set())); worst = Math.max(worst, ...fleetContacts('breaker', s, params)); } expect(worst).toBeLessThan(0.05);
  });
  it('滑鼠挖土機點到裸露的岩石,回報要先敲碎;敲碎後可以挖', () => {
    const s = empty(desertLand), e = s.excavator, arm = new MouseArm(), { x, z } = OUTCROP; Object.assign(e, { x, z: z - 7, y: s.terrain.heightAt(x, z - 7) });
    expect(arm.dig(s, aim(s, x, z))).toBe('rock'); for (let k = 0; k < 3; k++) s.terrain.shatter(x, z, 1.6, 0.45); expect(arm.dig(s, aim(s, x, z))).toBeUndefined();
    // 真的挖得起來
    for (let i = 0; i < 660; i++) s.step(arm.command(s, aim(s, x, z), new Set(), dt), dt); expect(e.load).toBeGreaterThan(0.3); expect(e.mix).toBeGreaterThan(1.5);
  });
});

describe('回饋', () => {
  it('敲擊時引擎吃力、每一下都有聲音與震動,頂著岩石比懸空強;接續時不補敲', () => {
    const s = onRock(), m = new FeelMeter(); s.breaker.strokes = 500.4; let hits = 0; m.update(s, s.takeHappenings(), 'breaker', dt); expect(m.now.hits).toBe(0);
    for (let i = 0; i < 90; i++) { step(s, { hit: 1 }); m.update(s, s.takeHappenings(), 'breaker', dt); hits += m.now.hits; }
    expect(hits).toBeGreaterThan(8); expect(hits).toBeLessThan(13); expect(m.now.hammer).toBe(1); expect(m.now.stone).toBeCloseTo(1); expect(m.now.breakerLoad).toBeGreaterThan(0.3); expect(m.now.shake).toBeGreaterThan(0.15);
    const loud = mix(m.now, params.audio).strike; expect(loud.level).toBeGreaterThan(0.1); expect(loud.ring).toBeGreaterThan(0.9); m.update(s, [], 'breaker', 0); expect(m.now.hits).toBe(0);
    const air = empty(), f = new FeelMeter(); run(air, 1.5, { boom: 1 }); for (let i = 0; i < 60; i++) { step(air, { hit: 1 }); f.update(air, air.takeHappenings(), 'breaker', dt); } expect(mix(f.now, params.audio).strike.level).toBeLessThan(loud.level * 0.4);
  });
  it('敲一下噴石屑,敲碎時更多', () => {
    const emitted = (kind: 'hit' | 'smash', volume: number) => { const p = new Particles(() => 0, 260, 900, () => 0.5); p.react([{ kind, x: 0, y: 0, z: 0, volume, mix: 3 }], 1); return p.crumbs.length + p.dust.length; };
    expect(emitted('hit', 0)).toBeGreaterThan(0); expect(emitted('smash', 1)).toBeGreaterThan(emitted('hit', 0));
  });
});
