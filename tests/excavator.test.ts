import { describe, expect, it } from 'vitest';
import { params } from '../src/config/params';
import { idleCommand, type ExcavatorCommand } from '../src/sim/command';
import { approach } from '../src/sim/chassis';
import { armPose, createExcavator, penetration, stepExcavator, type ExcavatorState } from '../src/sim/excavator';
import { flatTerrain, type Terrain } from '../src/sim/terrain';

const cfg = params.excavator, dt = 1 / params.sim.hz;
/** 機具腳下是平地,鏟斗下方是深坑 */
const pit: Terrain = { ...flatTerrain, hardAt: () => -100 };
const run = (s: ExcavatorState, c: Partial<ExcavatorCommand>, sec: number, t = flatTerrain) => {
  for (let i = 0; i < Math.round(sec / dt); i++) stepExcavator(s, { ...idleCommand(), ...c }, params, t, dt);
  return s;
};
/** 固定種子亂數 */
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const randomDrive = (seed: number, steps: number, check?: (s: ExcavatorState) => void) => {
  const r = rng(seed), s = createExcavator(cfg);
  let c = idleCommand();
  for (let i = 0; i < steps; i++) {
    if (i % 25 === 0) for (const k of Object.keys(c) as (keyof ExcavatorCommand)[]) c[k] = Math.round(r() * 2 - 1);
    stepExcavator(s, c, params, flatTerrain, dt);
    check?.(s);
  }
  return s;
};

describe('方向', () => {
  it('伸出讓斗尖變遠、抬起讓斗尖變高、捲入讓斗尖靠近車身', () => {
    const tip = (c: Partial<ExcavatorCommand>) => armPose(run(createExcavator(cfg), c, 0.4), cfg).tip;
    const base = armPose(createExcavator(cfg), cfg).tip;
    expect(tip({ stick: 1 }).r).toBeGreaterThan(base.r);
    expect(tip({ boom: 1 }).y).toBeGreaterThan(base.y);
    expect(tip({ bucket: 1 }).r).toBeLessThan(base.r);
  });
  it('前進朝車頭;左轉往 +X', () => {
    const s = run(createExcavator(cfg), { drive: 1 }, 2);
    expect(s.z).toBeGreaterThan(1.5); expect(s.x).toBeCloseTo(0);
    const l = run(createExcavator(cfg), { drive: 1, turn: 1 }, 2);
    expect(l.x).toBeGreaterThan(0); expect(l.trackR).toBeGreaterThan(l.trackL);
  });
  it('行走不改變上車身與手臂', () => {
    const a = createExcavator(cfg), s = run(createExcavator(cfg), { drive: 1 }, 2);
    expect([s.swing, s.boom, s.stick, s.bucket]).toEqual([a.swing, a.boom, a.stick, a.bucket]);
  });
});

describe('尺寸接近規劃書第 5 節', () => {
  it('地面最大伸距約 9.5 m、挖深約 6 m', () => {
    let reach = 0, depth = 0;
    const L = cfg.limits, N = 60;
    const at = (l: { min: number; max: number }, i: number) => l.min + (l.max - l.min) * i / N;
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) for (let k = 0; k <= N; k++) {
      const { tip } = armPose({ boom: at(L.boom, i), stick: at(L.stick, j), bucket: at(L.bucket, k) }, cfg);
      if (Math.abs(tip.y) < 0.15) reach = Math.max(reach, tip.r);
      depth = Math.min(depth, tip.y);
    }
    expect(reach).toBeGreaterThan(9.2); expect(reach).toBeLessThan(9.8);
    expect(depth).toBeLessThan(-5.7); expect(depth).toBeGreaterThan(-6.5);
  });
});

describe('隱形輔助', () => {
  it('0.25 秒加到全速,0.15 秒停下', () => {
    const s = run(createExcavator(cfg), { swing: 1 }, 0.1);
    expect(s.vel.swing).toBeLessThan(cfg.speed.swing * 0.5);
    run(s, { swing: 1 }, 0.17);
    expect(s.vel.swing).toBeCloseTo(cfg.speed.swing);
    run(s, {}, 0.17);
    expect(s.vel.swing).toBe(0);
  });
  it('反向時先減到零', () => expect(approach(0.1, -1, 1, 100, 0.1)).toBe(0));
  it('四個動作可同時進行', () => {
    const s = run(createExcavator(cfg), { swing: 1, boom: 1, stick: 1, bucket: 1 }, 0.3);
    for (const k of ['swing', 'boom', 'stick', 'bucket'] as const) expect(Math.abs(s.vel[k])).toBeGreaterThan(0.1);
  });
  it.each([['boom', 1, 'max'], ['boom', -1, 'min'], ['stick', 1, 'min'], ['stick', -1, 'max'], ['bucket', 1, 'max'], ['bucket', -1, 'min']] as const)(
    '%s 指令 %d 柔和停在極限', (joint, dir, end) => {
      // 關掉車身碰撞,只測關節極限
      const s = createExcavator({ ...cfg, bodyRadius: -100 } as typeof cfg);
      const p = { ...params, excavator: { ...cfg, bodyRadius: -100 } };
      let last = 0;
      for (let i = 0; i < 600; i++) {
        stepExcavator(s, { ...idleCommand(), [joint]: dir }, p, pit, dt);
        if (Math.abs(s.vel[joint]) > 0) last = Math.abs(s.vel[joint]);
        expect(s[joint]).toBeGreaterThanOrEqual(cfg.limits[joint].min - 1e-9);
        expect(s[joint]).toBeLessThanOrEqual(cfg.limits[joint].max + 1e-9);
      }
      expect(s[joint]).toBeCloseTo(cfg.limits[joint][end], 2);
      expect(last).toBeLessThan(cfg.speed[joint] * 0.3);
    });
  it('鏟斗壓到地面會停住,之後仍可抬起', () => {
    const s = run(createExcavator(cfg), { boom: -1 }, 5);
    expect(penetration(s, params, flatTerrain)).toBeLessThan(1e-4);
    const before = armPose(s, cfg).tip.y;
    run(s, { boom: 1 }, 0.5);
    expect(armPose(s, cfg).tip.y).toBeGreaterThan(before + 0.2);
  });
  it('四面邊界都會停下,且能倒車離開', () => {
    const edge = params.world.size / 2 - params.world.edgeMargin;
    for (let i = 0; i < 8; i++) {
      const s = run(createExcavator(cfg, 0, 0, i * Math.PI / 4), { drive: 1 }, 90);
      expect(Math.max(Math.abs(s.x), Math.abs(s.z))).toBeLessThanOrEqual(edge + 1e-9);
      const d = Math.hypot(s.x, s.z);
      expect(d).toBeGreaterThan(edge - 0.5);
      run(s, { drive: -1 }, 2);
      expect(Math.hypot(s.x, s.z)).toBeLessThan(d - 1);
    }
  });
});

/** 停下後,有幾個單一手臂動作能在 1 秒內移動超過 0.5 度 */
const freeMoves = (s: ExcavatorState) => (['boom', 'stick', 'bucket'] as const).flatMap((j) => [1, -1].map((d) => {
  const t = run(structuredClone(s), { [j]: d }, 1);
  return Math.abs(t[j] - s[j]) > 0.5 * Math.PI / 180;
})).filter(Boolean).length;

describe('不卡死', () => {
  it('捲滿鏟斗後抬臂、收小臂、翻斗,仍能單鍵脫困', () => {
    const s = run(createExcavator(cfg), { bucket: 1 }, 2);
    run(s, {}, 0.5); run(s, { boom: 1, stick: -1, bucket: -1 }, 3); run(s, {}, 0.5);
    expect(freeMoves(s)).toBeGreaterThan(0);
  });
  it('隨機組合鍵停下後,至少一個單鍵能動', () => {
    const r = rng(42), pick = () => Math.round(r() * 2 - 1);
    let stuck = 0;
    for (let i = 0; i < 150; i++) {
      const s = createExcavator(cfg);
      for (let k = 0; k < 12; k++) {
        run(s, { boom: pick(), stick: pick(), bucket: pick(), swing: pick(), drive: pick() }, 0.5 + r() * 2);
        run(s, {}, 0.3);
        if (freeMoves(s) === 0) stuck++;
      }
    }
    expect(stuck).toBe(0);
  }, 30000);
});

describe('穩定性', () => {
  it('隨機亂按:關節不超限、鏟斗不穿地也不穿車身、無 NaN', () => {
    for (let seed = 1; seed <= 8; seed++) randomDrive(seed, 2500, (s) => {
      for (const j of ['boom', 'stick', 'bucket'] as const)
        if (!(s[j] >= cfg.limits[j].min - 1e-9 && s[j] <= cfg.limits[j].max + 1e-9)) throw new Error(`${j} 超限 ${s[j]}`);
      if (!(penetration(s, params, flatTerrain) < 1e-3)) throw new Error('鏟斗穿入');
    });
  });
  it('相同輸入重播得到相同結果', () => expect(randomDrive(7, 1500)).toEqual(randomDrive(7, 1500)));
});
