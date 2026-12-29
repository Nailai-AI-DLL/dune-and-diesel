import { describe, expect, it } from 'vitest';
import { mix } from '../src/audio/mix';
import { params } from '../src/config/params';
import { FeelMeter } from '../src/feel/feel';
import { laid, Particles } from '../src/feel/particles';
import { TrackLayer } from '../src/feel/tracks';
import { tankerCommand } from '../src/input/mapping';
import { simpleTanker } from '../src/input/simple';
import { NOZZLES, SprayMesh } from '../src/render/sprayMesh';
import { idleCommand, idleTankerCommand, type TankerCommand } from '../src/sim/command';
import { Site } from '../src/sim/site';
import { createTanker, sprayCenter } from '../src/sim/tanker';

const dt = 1 / params.sim.hz, { spray } = params.tanker;
/** 其他機具移開的平坦工地 */
const empty = () => {
  const s = new Site(params); Object.assign(s.crane, { x: 57, z: -57 });
  (['excavator', 'truck', 'dozer', 'loader', 'roller', 'grader'] as const).forEach((v, i) => Object.assign(s[v], { x: -45, z: -45 + i * 12 }));
  Object.assign(s.tanker, { x: 0, z: -20, heading: 0 });
  return s;
};
const run = (s: Site, seconds: number, cmd: Partial<TankerCommand> = {}) => { for (let i = 0; i < seconds * params.sim.hz; i++) s.step(idleCommand(), dt, undefined, undefined, undefined, undefined, undefined, { ...idleTankerCommand(), ...cmd }); };
const wetCells = (s: Site) => s.terrain.wet.filter((v) => v > s.terrain.dried + 0.05).length;

describe('灑水', () => {
  it('I 開始、K 停止,放開維持;水壓漸增漸減', () => {
    const s = empty(), t = s.tanker;
    run(s, 0.2, { spray: 1 }); expect(t.flow).toBeGreaterThan(0.2); expect(t.flow).toBeLessThan(0.5);
    run(s, 1); expect(t).toMatchObject({ spraying: true, flow: 1 }); run(s, 0.2, { spray: -1 }); expect(t.flow).toBeGreaterThan(0.5); run(s, 1); expect(t).toMatchObject({ spraying: false, flow: 0, soak: 0 });
  });
  it('開過去留下一條濕帶:寬度與設定相符,車前與兩旁不濕,地形與土量完全不變', () => {
    const s = empty(), t = s.terrain, hard = t.hard.slice(), loose = t.loose.slice();
    run(s, 6, { drive: 1, spray: 1 });
    const z = s.tanker.z - 9, across = Array.from({ length: 81 }, (_, i) => -5 + i * 0.125).filter((x) => t.wetAt(x, z) > 0.1);
    expect(across[across.length - 1] - across[0]).toBeGreaterThan(spray.width - 1.2); expect(across[across.length - 1] - across[0]).toBeLessThanOrEqual(spray.width + 0.25);
    expect(t.wetAt(0, z)).toBeGreaterThan(0.6); expect(t.wetAt(0, s.tanker.z + 3)).toBe(0); expect(t.wetAt(4, z)).toBe(0);
    expect(t.hard).toEqual(hard); expect(t.loose).toEqual(loose); expect(t.activeCells).toBe(0);
  });
  it('開得越慢越濕;同一處灑兩次更濕,但不超過 1', () => {
    const at = (drive: number) => { const s = empty(); run(s, 5, { drive, spray: 1 }); run(s, 3, { drive, spray: 1 }); return s.terrain.wetAt(0, s.tanker.z - 10); };
    const fast = at(1), slow = at(0.4); expect(slow).toBeGreaterThan(fast + 0.1); expect(slow).toBeLessThanOrEqual(1);
    const s = empty(); run(s, 60, { spray: 1 }); const c = sprayCenter(s.tanker, params.tanker), top = s.terrain.wetAt(c.x, c.z); expect(top).toBeGreaterThan(0.98); expect(top).toBeLessThanOrEqual(1); expect(s.tanker.soak).toBeGreaterThan(0.9);
  });
  it('倒車與轉彎時,水仍落在車尾後方', () => {
    for (const heading of [0, 1, 2.5, -2]) {
      const s = empty(); Object.assign(s.tanker, { x: 0, z: 0, heading }); run(s, 1.5, { spray: 1 });
      const back = [-Math.sin(heading) * 5.1, -Math.cos(heading) * 5.1] as const; expect(s.terrain.wetAt(...back)).toBeGreaterThan(0.6); expect(s.terrain.wetAt(-back[0], -back[1])).toBe(0);
    }
  });
  it('依設定的分鐘數變乾,越乾越快停止不了也不會變成負值', () => {
    const s = empty(), t = s.terrain; run(s, 3, { spray: 1 }); const c = sprayCenter({ ...s.tanker, flow: 1 }, params.tanker); run(s, 1, { spray: -1 });
    const was = t.wetAt(c.x, c.z); run(s, 60); expect(t.wetAt(c.x, c.z)).toBeCloseTo(was - 1 / spray.dry, 3);
    t.dried += 2; expect(t.wetAt(c.x, c.z)).toBe(0); run(s, 2, { spray: 1 }); expect(t.wetAt(c.x, c.z)).toBeGreaterThan(0.9);
  });
  it('挖開或蓋上乾土後露出乾的表面;壓路機壓過仍是濕的', () => {
    const s = empty(), t = s.terrain, soak = () => { for (let i = 0; i < 40; i++) t.moisten(0, 0, 0, 6, 6, 9, 0.3); };
    soak(); expect(t.wetAt(0, 0)).toBeGreaterThan(0.95); t.cut(0, 0, -0.5); expect(t.wetAt(0, 0)).toBeLessThan(0.05); expect(t.wetAt(1.5, 0)).toBeGreaterThan(0.95);
    t.deposit(1.5, 1.5, 0.6, 0.5); expect(t.wetAt(1.5, 1.5)).toBeLessThan(0.05);
    // 薄薄刮掉一層還是濕的
    t.cut(-1.5, -1.5, -0.01); expect(t.wetAt(-1.5, -1.5)).toBeGreaterThan(0.8);
    const r = empty(); Object.assign(r.tanker, { x: 40 }); for (let i = 0; i < 40; i++) r.terrain.deposit((i % 5) * 0.4 - 0.8, i * 0.1 - 2, 0.05, 0.6); run(r, 1);
    for (let i = 0; i < 40; i++) r.terrain.moisten(0, 0, 0, 6, 6, 9, 0.3); Object.assign(r.roller, { x: 0, z: -4, heading: 0 });
    for (let i = 0; i < 360; i++) r.step(idleCommand(), dt, undefined, undefined, undefined, { drive: 1, steer: 0, shake: 1 });
    expect(r.terrain.packed.some((v) => v > 0)).toBe(true); expect(r.terrain.wetAt(0, 0)).toBeGreaterThan(0.6);
  });
  it('比噴嘴高的土堆頂端淋不到,旁邊的平地照樣濕,地圖邊緣不出錯', () => {
    const s = empty(), t = s.terrain; for (let i = 0; i < 16; i++) t.deposit(2.2, -25.1, 0.5, 0.4); run(s, 3);
    expect(t.topAt(2.2, -25.1)).toBeGreaterThan(1.1); run(s, 2, { spray: 1 }); expect(t.wetAt(2.2, -25.1)).toBe(0); expect(t.wetAt(-2, -25.1)).toBeGreaterThan(0.6); expect(wetCells(s)).toBeGreaterThan(50);
    expect(() => t.moisten(63.9, 63.9, 0.7, 10, 3, 5, 0.5)).not.toThrow();
  });
  it('拉回平地時停水;灑水不改變其他機具與土壤', () => {
    const s = empty(); run(s, 2, { spray: 1, drive: 1 }); expect(s.recover('tanker')).toBe(true); expect(s.tanker).toMatchObject({ spraying: false, flow: 0, steer: 0 });
    const dry = empty(), wet = empty(); for (let i = 0; i < 40; i++) wet.terrain.moisten(-45, -20, 0, 20, 60, 9, 0.5);
    for (const q of [dry, wet]) for (let i = 0; i < 300; i++) q.step({ ...idleCommand(), stick: -1, boom: -0.6 }, dt, { drive: 1, steer: 0.3, bed: 0 }, { drive: 1, turn: 0, blade: -1 });
    expect(wet.terrain.hard).toEqual(dry.terrain.hard); expect(wet.terrain.loose).toEqual(dry.terrain.loose);
    for (const v of ['excavator', 'truck', 'dozer'] as const) expect(wet[v]).toEqual(dry[v]);
  });
});

describe('揚塵、壓痕、操作與聲音', () => {
  it('濕地揚塵大幅減少,乾地不變', () => {
    expect(laid(0)).toBe(1); expect(laid(1)).toBeLessThan(0.1); expect(laid(0.3)).toBeLessThan(0.55);
    const count = (wet: number) => { let r = 5; const p = new Particles(() => 0, 260, 900, () => (r = (r * 16807) % 2147483647) / 2147483647); p.react([{ kind: 'land', x: 0, y: 0, z: 0, volume: 2, mix: 1 }], 1, () => wet); return p.dust.length; };
    expect(count(0)).toBeGreaterThan(15); expect(count(1)).toBeLessThan(count(0) * 0.2);
  });
  it('水霧與塵土分開標記,會消散', () => {
    const p = new Particles(() => 0); for (let i = 0; i < 20; i++) p.mist(0, 0, 0, 1, 0.7, 0.2); expect(p.dust.length).toBeGreaterThan(5); expect(p.dust.every((d) => d.water)).toBe(true);
    for (let i = 0; i < 180; i++) p.update(dt); expect(p.dust).toHaveLength(0);
  });
  it('左手開車、右手開關;滑鼠模式按住灑水', () => {
    const k = (...c: string[]) => new Set(c.map((v) => `Key${v}`));
    expect(tankerCommand(k('W', 'A', 'I'), null, 0.15)).toEqual({ drive: 1, steer: 1, spray: 1 }); expect(tankerCommand(k('K'), null, 0.15).spray).toBe(-1); expect(tankerCommand(k(), null, 0.15).spray).toBe(0);
    expect(tankerCommand(k(), { axes: [0, -1, 0, -1], buttons: [] }, 0.15)).toEqual({ drive: 1, steer: 0, spray: 1 });
    expect(simpleTanker(k('S'), { work: true, dump: false })).toEqual({ drive: -1, steer: 0, spray: 1 }); expect(simpleTanker(k(), { work: false, dump: false }).spray).toBe(-1);
  });
  it('灑水聲跟著水壓,沒灑時安靜;行駛時留下胎痕', () => {
    const s = empty(), f = new FeelMeter(), tracks = new TrackLayer(params); tracks.update(s);
    const step = (cmd: Partial<TankerCommand>) => { run(s, 1, cmd); for (let i = 0; i < 60; i++) f.update(s, [], 'tanker', dt); return mix(f.now, params.audio); };
    expect(step({}).spray).toBe(0); const on = step({ spray: 1, drive: 1 }); expect(on.spray).toBeGreaterThan(0.1); expect(on.tanker.level).toBeGreaterThan(mix({ ...f.now, tankerThrottle: 0 }, params.audio).tanker.level); expect(on.wheels).toBeGreaterThan(0);
    expect(tracks.update(s).filter((q) => q.tyre).length).toBeGreaterThan(4); expect(step({ spray: -1 }).spray).toBe(0);
  });
  it('水扇的頂點屬性不使用著色器保留字,否則 WebGL2 看不到水', () => {
    const names = Object.keys(new SprayMesh(params.tanker).mesh.geometry.attributes); expect(names.length).toBeGreaterThan(2);
    for (const n of names) expect(['in', 'out', 'inout', 'flat', 'smooth', 'sample', 'uniform', 'buffer', 'shared', 'filter', 'input', 'output', 'active', 'common', 'var', 'let']).not.toContain(n);
  });
  it('噴嘴的水扇涵蓋的寬度與淋濕的範圍相近', () => {
    // 水由離地 0.95 公尺噴出、略往上,落地時離中心最遠的距離
    const air = (1.6 + Math.sqrt(1.6 ** 2 + 2 * 9.8 * spray.y)) / 9.8, reach = Math.max(...NOZZLES.flatMap(([x, yaw, half, v]) => [-1, 0, 1].map((k) => Math.abs(x + Math.sin(yaw + k * half) * v * air))));
    expect(reach).toBeGreaterThan(spray.width / 2 - 0.4); expect(reach).toBeLessThan(spray.width / 2 + 0.6);
    const s = createTanker(params.tanker); s.flow = 1; const c = sprayCenter(s, params.tanker), behind = s.z + spray.r - c.z; expect(behind).toBeCloseTo(spray.reach, 5);
    expect(Math.abs(NOZZLES[0][3] * air - behind)).toBeLessThan(0.7);
  });
});
