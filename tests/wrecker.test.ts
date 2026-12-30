import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { mix } from '../src/audio/mix';
import { params } from '../src/config/params';
import { FeelMeter } from '../src/feel/feel';
import { wreckerCommand } from '../src/input/mapping';
import { WreckerHand } from '../src/input/simpleWrecker';
import { WallMesh } from '../src/render/wallMesh';
import { WreckerModel } from '../src/render/wreckerModel';
import { AutoSave } from '../src/save/autosave';
import type { SiteStore } from '../src/save/siteStore';
import { bodiesOf, booms, fleetContacts, VEHICLES } from '../src/sim/collide';
import type { WallState } from '../src/sim/rubble';
import { idleCommand, idleDozerCommand, idleWreckerCommand, type DozerCommand, type WreckerCommand } from '../src/sim/command';
import { desertLand } from '../src/sim/land';
import { COLUMN, MOST, PANEL } from '../src/sim/rubble';
import { Site, type SiteState } from '../src/sim/site';
import { hang, wreckerTip } from '../src/sim/wrecker';

const WHOLE = 190, FRONT = (params.wall.rows * params.wall.bay) / 2;
const dt = 1 / 60, cfg = params.wrecker, fresh = () => new Site(params, 0.5, desertLand);
const step = (s: Site, cmd: Partial<WreckerCommand> = {}, dozer: Partial<DozerCommand> = {}) => s.step(idleCommand(), dt, undefined, { ...idleDozerCommand(), ...dozer }, undefined, undefined, undefined, undefined, undefined, undefined, { ...idleWreckerCommand(), ...cmd });
const run = (s: Site, seconds: number, cmd: Partial<WreckerCommand> = {}, each?: () => void) => { for (let i = 0; i < seconds / dt; i++) { step(s, cmd); each?.(); } };
const speed = (s: Site) => Math.hypot(s.wrecker.vel.x, s.wrecker.vel.y, s.wrecker.vel.z);
const lean = (s: Site) => { const t = wreckerTip(s.wrecker, cfg); return Math.hypot(s.wrecker.ballX - t.x, s.wrecker.ballZ - t.z); };
const up = (s: Site) => s.wall.pieces.filter((b) => b.fixed).length;
/** 停住、沒有懸空、沒有陷進地裡 */
const settled = (s: Site, label = '') => {
  const all = s.wall.pieces, off = all.filter((b) => !b.fixed), ground = (b: { x: number; z: number }) => s.terrain.heightAt(b.x, b.z);
  expect(off.filter((b) => !b.asleep), `${label} 還在動`).toHaveLength(0);
  expect(off.filter((b) => b.y < ground(b) - 0.8), `${label} 陷進地裡`).toHaveLength(0);
type Q = (typeof all)[number];
  const spots = (b: Q, down: number) => { const out: number[][] = []; for (const i of [-1, -0.5, 0, 0.5, 1]) for (const j of [-1, -0.5, 0, 0.5, 1]) for (const k of [-1, -0.5, 0, 0.5, 1]) if (Math.max(Math.abs(i), Math.abs(j), Math.abs(k)) === 1) out.push([0, 1, 2].map((t) => [b.x, b.y - down, b.z][t] + b.m[t] * i * b.hx + b.m[t + 3] * j * b.hy + b.m[t + 6] * k * b.hz)); return out; };
  const has = (o: Q, q: number[], down: number) => [o.hx, o.hy, o.hz].every((h, t) => Math.abs((q[0] - o.x) * o.m[t * 3] + (q[1] - o.y + down) * o.m[t * 3 + 1] + (q[2] - o.z) * o.m[t * 3 + 2]) < h + 0.03);
  // 往下挪 10 公分一定要碰到地面或別的構件
  expect(off.filter((b) => { const mine = spots(b, 0.1); return !mine.some((q) => q[1] < s.terrain.heightAt(q[0], q[2])) && !all.some((o) => o !== b && Math.hypot(o.x - b.x, o.y - b.y, o.z - b.z) < o.reach + b.reach + 0.1 && (mine.some((q) => has(o, q, 0)) || spots(o, 0).some((q) => has(b, q, 0.1)))); }), `${label} 懸空`).toHaveLength(0);
};
/** 用一顆很快的球正面撞到構件掉下來為止 */
const smash = (s: Site, which: (b: Site['wall']['pieces'][number]) => boolean) => {
  const { at } = s.wall, nx = Math.sin(at.heading), nz = Math.cos(at.heading);
  for (const b of s.wall.pieces.filter((o) => o.fixed && which(o))) for (let k = 0; k < 20 && b.fixed && s.wall.pieces.includes(b); k++) s.wall.ram({ x: b.x + nx * (b.hz + 0.15), y: b.y, z: b.z + nz * (b.hz + 0.15), vx: -nx * 12, vy: 0, vz: -nz * 12, radius: 0.2, mass: 3200 }, dt / 4);
};
const low = (s: Site) => (b: { y: number; hy: number }) => b.y - b.hy < s.wall.at.y + 0.5;
/** 破壞球移到遠處、牆拿掉 */
const away = (s: Site) => { s.wall.clear(); Object.assign(s.wrecker, { x: 50, z: 50, ballX: 50, ballZ: 50 }); return s; };

describe('鋼球的擺動', () => {
  it('按住拉回、放開盪出;沒有自動消晃,十秒後還在大幅擺動', () => {
    const s = fresh(); s.wall.clear(); run(s, 1); expect(lean(s)).toBeLessThan(0.05);
    run(s, 3, { pull: 1 }); expect(lean(s)).toBeGreaterThan(3); expect(speed(s)).toBeLessThan(1);
    let top = 0, late = 0; run(s, 3, {}, () => { top = Math.max(top, speed(s)); }); expect(top).toBeGreaterThan(4);
    run(s, 7); run(s, 5, {}, () => { late = Math.max(late, lean(s)); }); expect(late).toBeGreaterThan(1.5);
  });
  it('鋼索不會變長;跟著擺動左右迴轉,越甩越快', () => {
    const s = fresh(); s.wall.clear(); let long = 0, top = 0, dir = 1; for (const v of VEHICLES) if (v !== 'wrecker') Object.assign(s[v], { x: -45, z: -45 });
    for (let i = 0; i < 25 / dt; i++) {
      const w = s.wrecker, t = wreckerTip(w, cfg), h = w.heading + w.swing, side = w.vel.x * Math.cos(h) - w.vel.z * Math.sin(h); if (Math.abs(side) > 0.3) dir = Math.sign(side);
      step(s, { swing: dir }); long = Math.max(long, Math.hypot(w.ballX - t.x, w.ballY - t.y, w.ballZ - t.z) - w.rope); top = Math.max(top, speed(s));
    }
    expect(long).toBeLessThan(0.25); expect(top).toBeGreaterThan(5);
  });
  it('放到地上會停住,不會鑽進土裡;收索又吊得起來', () => {
    const s = fresh(), w = s.wrecker; s.wall.clear(); run(s, 9, { hoist: -1 }); const floor = s.terrain.heightAt(w.ballX, w.ballZ);
    expect(w.ballY - cfg.ball.radius - floor).toBeGreaterThan(-0.1); expect(w.ballY - cfg.ball.radius - floor).toBeLessThan(0.1); expect(s.takeHappenings().some((h) => h.kind === 'thud')).toBe(true);
    run(s, 4, { hoist: 1 }); expect(w.ballY - floor).toBeGreaterThan(3);
  });
  it('撞到機具會彈開,機具不受影響', () => {
    const s = fresh(), t = s.truck; s.wall.clear(); const tip = wreckerTip(s.wrecker, cfg); const h = s.wrecker.heading; Object.assign(t, { x: tip.x + Math.sin(h) * 2.4, z: tip.z + Math.cos(h) * 2.4, heading: h + Math.PI / 2 }); run(s, 1, { hoist: -1 }); const at = { x: t.x, z: t.z };
    run(s, 3, { pull: 1 }); s.takeHappenings(); run(s, 4); expect(s.takeHappenings().some((h) => h.kind === 'clank')).toBe(true); expect({ x: t.x, z: t.z }).toEqual(at);
  });
});

describe('殘破的建物', () => {
  it('沒有人碰就一直站著,也不和任何機具重疊', () => {
    const s = fresh(), n = s.wall.pieces.length; expect(n).toBe(WHOLE); run(s, 5); expect(up(s)).toBe(n); expect(s.wall.moving).toBe(false);
    for (const v of VEHICLES) expect(Math.max(...fleetContacts(v, s, params)), v).toBeLessThan(-0.5);
  });
  it('停放的位置不擋別台的正前方,自己也退得出來', () => {
    const s = fresh(), blocks = [s.wrecker, ...s.wall.pieces];
    for (const v of VEHICLES) if (v !== 'wrecker') for (const b of blocks) { const q = s[v], dx = b.x - q.x, dz = b.z - q.z, ahead = dx * Math.sin(q.heading) + dz * Math.cos(q.heading), side = Math.abs(dx * Math.cos(q.heading) - dz * Math.sin(q.heading)); expect(ahead > 0 && ahead < 20 && side < 2.4, v).toBe(false); }
    const { x, z } = s.wrecker; run(s, 5, { drive: -1 }); expect(Math.hypot(s.wrecker.x - x, s.wrecker.z - z)).toBeGreaterThan(4);
  });
  it('起步位置直接拉放一次就打得到:牆破、有撞擊聲,之後全部停住,體積不變', () => {
    const s = fresh(), v = s.totalVolume(), n = up(s); run(s, 3, { pull: 1 }); s.takeHappenings(); let crash = 0; run(s, 14, {}, () => { for (const h of s.takeHappenings()) if (h.kind === 'crash') crash = Math.max(crash, h.volume); });
    expect(up(s)).toBeLessThan(n); expect(crash).toBeGreaterThan(0.4); expect(Math.abs(s.totalVolume() - v)).toBeLessThan(1e-3); settled(s);
  });
  it('底層的柱子都沒了,上面整片垮下來', () => {
    const s = fresh(), v = s.totalVolume();
    smash(s, low(s));
    run(s, 16); expect(up(s)).toBe(0); expect(s.wall.pieces.length).toBeGreaterThan(3); expect(Math.abs(s.totalVolume() - v)).toBeLessThan(1e-3); settled(s);
  });
  it('敲掉一根角柱只垮那一角,其餘站得住', () => {
    const s = fresh(), { at } = s.wall, corner = s.wall.pieces.filter((b) => b.fixed && b.kind === COLUMN && low(s)(b)).sort((a, b) => a.x + a.z - b.x - b.z)[0];
    smash(s, (b) => b === corner); run(s, 14); const lost = WHOLE - up(s); expect(lost).toBeGreaterThan(4); expect(lost).toBeLessThan(WHOLE / 3); expect(s.wall.moving).toBe(false); expect(at).toEqual(fresh().wall.at); settled(s);
  });
  it('底層柱子剩太少時整棟倒下,只留得住貼地的牆', () => {
    const s = fresh(), v = s.totalVolume(), feet = s.wall.pieces.filter((b) => b.fixed && b.kind === COLUMN && low(s)(b)); expect(feet).toHaveLength(12);
    smash(s, (b) => feet.indexOf(b as never) >= 0 && feet.indexOf(b as never) < 12 - params.wall.brace); run(s, 18);
    const left = s.wall.pieces.filter((b) => b.fixed); expect(left.length).toBeLessThan(30); for (const b of left) { expect(b.kind).toBe(PANEL); expect(b.y - s.wall.at.y).toBeLessThan(params.wall.storey); }
    expect(s.wall.pieces.length - left.length).toBeLessThanOrEqual(MOST); expect(Math.abs(s.totalVolume() - v)).toBeLessThan(1e-3); settled(s);
  });
  it('掉落的水泥會砸壞下方的構件', () => {
    const count = (fall: number) => { const s = new Site({ ...params, wall: { ...params.wall, fall, brace: 0 } }, 0.5, desertLand); smash(s, (b) => low(s)(b) && b.kind === COLUMN && Math.abs(b.x - s.wall.at.x) < 2); run(s, 14); return up(s); };
    expect(count(2)).toBeLessThan(count(0));
  });
  it('接續舊存檔時,建物不蓋在放低的吊臂上', () => {
    const { x, z } = params.wall; let hit = 0;
    for (const a of [0, 0.5, 1, 1.5]) {
      const s = fresh(); s.wall.clear(); Object.assign(s.wrecker, { x: 40, z: -40, ballX: 40, ballZ: -40 }); Object.assign(s.crane, { x: x + Math.sin(a) * 12, z: z - Math.cos(a) * 10, heading: Math.atan2(-Math.sin(a) * 12, Math.cos(a) * 10), boom: 0.3, extend: 14 });
      const q = structuredClone({ state: s.save(), tiles: [] }); delete q.state.wall; const b = fresh(); expect(b.load(q.state, q.tiles)).toBe(true); expect(up(b)).toBe(WHOLE); if (b.wall.at.x !== x || b.wall.at.z !== z) hit++;
      for (const v of VEHICLES) { expect(b.wall.depth(bodiesOf(v, b, params)), v).toBeLessThan(0); expect(b.wall.depth(booms(v, b, params)), v).toBeLessThan(0); }
    }
    expect(hit).toBeGreaterThan(0);
  });
  it('先前測試牆的存檔換成現在的建物', () => {
    const q = structuredClone({ state: fresh().save(), tiles: [] }); delete q.state.wall!.edition; q.state.wall!.blocks.length = 44; const b = fresh(); expect(b.load(q.state, q.tiles)).toBe(true); expect(up(b)).toBe(WHOLE); expect(b.wall.at.z).toBe(params.wall.z);
  });
  it('把牆腳下的土挖空也會垮', () => {
    const s = fresh(), { at } = s.wall, n = up(s), c = Math.cos(at.heading), k = Math.sin(at.heading);
    for (let u = -6; u <= 6; u += 0.25) for (let w = -4.5; w <= 4.5; w += 0.25) s.terrain.cut(at.x + c * u + k * w, at.z - k * u + c * w, at.y - 2.5);
    run(s, 14); expect(up(s)).toBeLessThan(n / 2);
  });
  it('小碎塊落地變成碎石,大塊留著;落地的大塊數量有上限', () => {
    const s = fresh(), gravel = () => { let n = 0; const t = s.terrain; for (let i = 0; i < t.loose.length; i++) if (t.mix[i] > 1.5) n += t.loose[i] * t.cell ** 2; return n; }, was = gravel();
    smash(s, (b) => (b as { kind?: number }).kind === COLUMN);
    run(s, 16); expect(gravel() - was).toBeGreaterThan(0.3);
    for (const b of s.wall.pieces) if (!b.fixed) expect(8 * b.hx * b.hy * b.hz).toBeGreaterThan(params.wall.small * 0.5);
    expect(s.wall.pieces.filter((b) => !b.fixed).length).toBeLessThanOrEqual(MOST);
  });
  // 這幾組曾出現懸空的水泥塊:109 是撐著它的先滑走、199 是兩塊頭對頭插進彼此
  it.each([10, 109, 199])('亂數操作第 %i 組:停得住、不懸空、體積守恆', (seed) => {
    let a = seed * 7919 + 13; const rnd = () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 2 ** 32; }, pick = () => [-1, 0, 0, 1][Math.floor(rnd() * 4)];
    const s = fresh(), v = s.totalVolume(); let c: Partial<WreckerCommand> = {}, next = 0;
    for (let i = 0; i < 80 / dt; i++) {
      if (i >= next) { next = i + 30 + rnd() * 150; c = { drive: rnd() < 0.3 ? pick() : 0, turn: rnd() < 0.2 ? pick() : 0, swing: pick(), boom: rnd() < 0.3 ? pick() : 0, hoist: rnd() < 0.4 ? pick() : 0, pull: rnd() < 0.4 ? 1 : 0 }; }
      // 球還在擺就會一直擦到碎堆,先移開才看得出碎堆自己停不停得住
      if (i === 60 / dt) Object.assign(s.wrecker, { x: 50, z: -50, ballX: 50, ballZ: -50 });
      step(s, i < 55 / dt ? c : {});
    }
    expect(Math.abs(s.totalVolume() - v)).toBeLessThan(1e-3); settled(s, `${seed}`);
  });
  it('機具開不進還立著的牆;掉在地上的大塊推得動', () => {
    const s = fresh(), d = s.dozer, { at } = s.wall, nx = Math.sin(at.heading), nz = Math.cos(at.heading); Object.assign(s.wrecker, { x: 50, z: -50, ballX: 50, ballZ: -50 });
    Object.assign(d, { x: at.x + nx * (FRONT + 9), z: at.z + nz * (FRONT + 9), heading: at.heading + Math.PI }); for (let i = 0; i < 12 / dt; i++) step(s, {}, { drive: 1 });
    expect((d.x - at.x) * nx + (d.z - at.z) * nz).toBeGreaterThan(FRONT + 0.5); expect(up(s)).toBe(WHOLE);
    smash(s, low(s));
    run(s, 16); const was = s.wall.pieces.map((b) => [b, b.x, b.z] as const); for (let i = 0; i < 6 / dt; i++) step(s, {}, { drive: 1 });
    expect(was.some(([b, x, z]) => Math.hypot(b.x - x, b.z - z) > 0.5)).toBe(true);
  });
  it('有牆和破壞球時,離得遠的九台動作完全相同', () => {
    const a = fresh(), b = away(fresh()); for (const s of [a, b]) for (let i = 0; i < 10 / dt; i++) s.step({ ...idleCommand(), swing: i % 200 < 90 ? 0.5 : -0.5, stick: 0.4, boom: i % 90 < 45 ? 0.3 : -0.3 }, dt, { drive: -0.4, steer: 0.3, bed: 0.2, brake: false } as never, { drive: -0.5, turn: 0.2, blade: -0.2 });
    for (const v of VEHICLES) if (v !== 'wrecker') expect(a[v], v).toEqual(b[v]);
  });
});

describe('存檔', () => {
  const take = (s: Site) => structuredClone({ state: s.save(), tiles: s.terrain.takeUnsaved() });
  const older = (s: Site) => { const q = take(s); delete (q.state.fleet as Partial<SiteState['fleet']>).wrecker; delete q.state.wall; return q; };
  it('垮到一半存檔,接回來每一塊都在原位;之後停得住', () => {
    const a = fresh(); run(a, 3, { pull: 1 }); for (let i = 0; i < 600 && !(a.wall.moving && a.wall.pieces.some((b) => !b.fixed)); i++) step(a); run(a, 0.1); expect(a.wall.pieces.some((b) => !b.fixed)).toBe(true); const q = take(a), b = fresh(); expect(b.load(q.state, q.tiles)).toBe(true);
    expect(b.wall.save()).toEqual(q.state.wall); expect(b.totalVolume()).toBeCloseTo(a.totalVolume(), 2); run(b, 16); settled(b);
  });
  it('停住的碎堆存檔再接回來,一塊都不會再動', () => {
    let s = fresh(); for (let k = 0; k < 3; k++) { run(s, 3, { pull: 1 }); run(s, 4, { swing: k % 2 ? 0.4 : -0.4 }); } Object.assign(s.wrecker, { x: 50, z: -50, ballX: 50, ballZ: -50 }); run(s, 14); settled(s); const tiles: ReturnType<typeof take>['tiles'] = [];
    for (let k = 0; k < 3; k++) { const q = take(s), b = fresh(); tiles.push(...q.tiles); expect(b.load(q.state, tiles)).toBe(true); run(b, 6); expect(b.wall.save()).toEqual(q.state.wall); s = b; }
  });
  it('正要鬆脫時存檔,接回來仍會掉,不會懸在空中', () => {
    const a = fresh(); smash(a, low(a)); expect(up(a)).toBeGreaterThan(5); const q = take(a), b = fresh(); expect(b.load(q.state, q.tiles)).toBe(true); run(b, 16); expect(up(b)).toBe(0); settled(b);
  });
  it('沒有破壞球的舊存檔:補上機具和牆;原定位置挖過就改放別處,不壓到機具', () => {
    const { x, z } = params.wall, plain = fresh(), dug = fresh(); for (let i = -8; i <= 8; i += 0.5) for (let j = -7; j <= 7; j += 0.5) dug.terrain.cut(x + i, z + j, -3);
    for (const a of [plain, dug]) {
      const q = older(a), b = fresh(); expect(b.load(q.state, q.tiles)).toBe(true); expect(up(b)).toBe(WHOLE); run(b, 3); expect(up(b)).toBe(WHOLE);
      const off = Math.hypot(b.wall.at.x - x, b.wall.at.z - z); if (a === plain) expect(off).toBe(0); else expect(off).toBeGreaterThan(6);
      for (const v of VEHICLES) expect(Math.max(...fleetContacts(v, b, params)), v).toBeLessThan(0);
    }
  });
  it('牆的資料壞掉時整份不收,不做任何改變', () => {
    for (const spoil of [(b: Record<string, unknown>) => { b.x = NaN; }, (b: Record<string, unknown>) => { b.hx = 99; }, (b: Record<string, unknown>) => { b.qw = 5; }, (b: Record<string, unknown>) => { b.kind = 7; }, (b: Record<string, unknown>) => { delete b.y; }, null]) {
      const q = take(fresh()); if (spoil) spoil(q.state.wall!.blocks[3] as unknown as Record<string, unknown>); else q.state.wall!.blocks[3] = null as never; const b = fresh(), was = JSON.stringify(b.save()); expect(b.load(q.state, q.tiles)).toBe(false); expect(JSON.stringify(b.save())).toBe(was);
    }
  });
  it('牆的位置、損傷或總體積離譜時也不收', () => {
    for (const spoil of [(w: WallState) => { w.at.x = 1e300; }, (w: WallState) => { w.at.y = 1e6; }, (w: WallState) => { w.blocks[3].wear = -1e9; }, (w: WallState) => { w.blocks[3].wear = 1e9; }, (w: WallState) => { w.blocks[3].cuts = 1e6; }, (w: WallState) => { for (const b of w.blocks) Object.assign(b, { hx: 2.9, hy: 2.9, hz: 2.9 }); }]) {
      const q = take(fresh()); spoil(q.state.wall!); const b = fresh(), was = JSON.stringify(b.save()); expect(b.load(q.state, q.tiles)).toBe(false); expect(JSON.stringify(b.save())).toBe(was);
    }
  });
  it('推土機把水管、鋼梁推向牆,推不穿', () => {
    for (const [k, x] of [[0, -23], [0, -26], [5, -23]]) {
      const s = fresh(), c = s.yard.items[k]; Object.assign(s.wrecker, { x: 50, z: -50, ballX: 50, ballZ: -50 }); Object.assign(c, { x, z: 37, heading: Math.PI / 2, y: s.terrain.heightAt(x, 37) + 0.5 }); Object.assign(s.dozer, { x, z: 42, heading: Math.PI });
      for (let i = 0; i < 12 / dt; i++) { step(s, {}, { drive: 1 }); expect(c.z).toBeGreaterThan(s.wall.at.z + FRONT + 0.2); }
    }
  });
  it('按 R 拉回平地後,球不會在牆裡', () => {
    const wall = fresh().wall.at;
    for (let i = 0; i < 40; i++) { const s = fresh(); Object.assign(s.wrecker, { x: wall.x - 9 + (i % 8) * 2.5, z: wall.z - FRONT - 13 + Math.floor(i / 8) * 1, heading: 0 }); s.recover('wrecker'); const b = s.wrecker, r = cfg.ball.radius; expect(s.wall.depth([{ x: b.ballX, z: b.ballZ, radius: r, base: b.ballY - r, top: b.ballY + r, ball: true }])).toBeLessThan(0); }
  });
  it('只有牆變了也會自動存檔', async () => {
    let writes = 0; const store = { read: async () => ({}), write: async () => { writes++; }, setAside: async () => {}, replace: async () => {} } as unknown as SiteStore, s = fresh(); const save = new AutoSave(s, store, () => ({ active: 'wrecker', cab: false }), () => {});
    await save.flush(); const n = writes; await save.flush(); expect(writes).toBe(n); const b = s.wall.pieces[0]; b.x += 0.5; await save.flush(); expect(writes).toBe(n + 1);
  });
});

describe('操作、畫面與聲音', () => {
  const keys = (...k: string[]) => wreckerCommand(new Set(k), null, 0.15);
  it('按鍵:空白鍵或 S 拉球、A 迴轉、K 升球、J 吊臂抬起;按住 Shift 改為行走', () => {
    expect(keys('Space').pull).toBe(1); expect(keys('KeyS').pull).toBe(1); expect(keys('KeyA').swing).toBe(1); expect(keys('KeyK').hoist).toBe(1); expect(keys('KeyJ').boom).toBe(1); expect(keys('KeyW')).toEqual(idleWreckerCommand());
    expect(keys('ShiftLeft', 'KeyW', 'KeyA')).toMatchObject({ drive: 1, turn: 1, swing: 0 }); expect(keys('ShiftLeft', 'KeyS')).toMatchObject({ drive: -1, pull: 0 });
  });
  it('滑鼠模式:指著牆、按住再放開,就會撞上去', () => {
    const s = fresh(), hand = new WreckerHand(), { at } = s.wall, n = up(s), aim = { x: at.x, y: at.y + 3, z: at.z - FRONT }, go = (seconds: number, hold: boolean) => { for (let i = 0; i < seconds / dt; i++) step(s, hand.command(s, aim, hold, new Set(), dt)); };
    go(6, false); go(3, true); expect(up(s)).toBe(n); expect(lean(s)).toBeGreaterThan(2); go(6, false); expect(up(s)).toBeLessThan(n);
  });
  it('滑鼠模式:停在建物四面都瞄得準,背面是斜坡也一樣', () => {
    const { at } = fresh().wall;
    for (const [nx, nz, out] of [[0, -1, FRONT], [0, 1, FRONT], [1, 0, 4.8], [-1, 0, 4.8]]) {
      const s = fresh(), hand = new WreckerHand(), aim = { x: at.x + nx * out, y: at.y + 2, z: at.z + nz * out }; s.wall.clear(); Object.assign(s.wrecker, { x: at.x + nx * (out + 11.5), z: at.z + nz * (out + 11.5), heading: Math.atan2(-nx, -nz) }); run(s, 0.2); hang(s.wrecker, cfg);
      let miss = Infinity; const go = (seconds: number, hold: boolean) => { for (let i = 0; i < seconds / dt; i++) { step(s, hand.command(s, aim, hold, new Set(), dt)); miss = Math.min(miss, Math.hypot(s.wrecker.ballX - aim.x, s.wrecker.ballY - aim.y, s.wrecker.ballZ - aim.z)); } };
      go(12, false); go(3, true); miss = Infinity; go(3, false); expect(miss, `${nx},${nz}`).toBeLessThan(1);
    }
  });
  it('撞擊有聲音、有震動;坐別台時鏡頭不震', () => {
    const s = fresh(), mine = new FeelMeter(), other = new FeelMeter(); let loud = 0, shake = 0, far = 0; run(s, 3, { pull: 1 }); s.takeHappenings();
    for (let i = 0; i < 4 / dt; i++) { step(s); const h = s.takeHappenings(); mine.update(s, h, 'wrecker', dt); other.update(s, h, 'grader', dt); loud = Math.max(loud, mix(mine.now, params.audio).crash); shake = Math.max(shake, mine.now.shake); far = Math.max(far, other.now.shake); }
    expect(loud).toBeGreaterThan(0.1); expect(shake).toBeGreaterThan(0.2); expect(far).toBeLessThan(0.1);
  });
  it('畫面上的球、鋼索和臂端對得上模擬的位置', () => {
    const s = fresh(), m = new WreckerModel(cfg, params.excavator, params.dig); s.wall.clear(); run(s, 3, { pull: 1 }); run(s, 0.4); m.update(s.wrecker); m.root.updateMatrixWorld(true);
    const near = (p: { x: number; y: number; z: number }) => { const v = new THREE.Vector3(p.x, p.y, p.z), box = new THREE.Box3(); let best = Infinity; m.root.traverse((o) => { if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh)) best = Math.min(best, box.setFromObject(o).distanceToPoint(v)); }); return best; };
    expect(near({ x: s.wrecker.ballX, y: s.wrecker.ballY, z: s.wrecker.ballZ })).toBeLessThan(0.05); expect(near(wreckerTip(s.wrecker, cfg))).toBeLessThan(0.05);
  });
  it('每一塊水泥都有畫出來', () => {
    const s = fresh(), m = new WallMesh(params); run(s, 3, { pull: 1 }); run(s, 5); m.update(s.wall, 1);
    const drawn = m.group.children.slice(0, 4).reduce((n, o) => n + (o as THREE.InstancedMesh).count, 0); expect(drawn).toBe(s.wall.pieces.length);
  });
});
