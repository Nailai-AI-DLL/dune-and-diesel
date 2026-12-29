import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { setLang } from '../src/i18n';
import { params } from '../src/config/params';
import { excavatorCommand } from '../src/input/mapping';
import { BOX } from '../src/render/cabScreen';
import { excavatorLevers, Spring } from '../src/render/cabMotion';
import { ExcavatorModel } from '../src/render/excavatorModel';
import { idleCommand, type ExcavatorCommand } from '../src/sim/command';
import { bucketLip, createExcavator } from '../src/sim/excavator';

const cfg = params.excavator, quiet = { load: 0, hydraulics: 0, tremor: 0 };
const fresh = () => { const model = new ExcavatorModel(cfg, params.dig), s = createExcavator(cfg); model.update(s); model.setInterior(true); model.root.updateMatrixWorld(true); return { model, cab: model.interior, s }; };
const press = (...keys: string[]) => excavatorCommand(new Set(keys), null, 0.15);
const settle = (t: ReturnType<typeof fresh>, cmd: ExcavatorCommand, feel = quiet) => { for (let i = 0; i < 120; i++) t.cab.update(cmd, t.s, feel, 1 / 60); t.model.root.updateMatrixWorld(true); };
const meshes = (o: THREE.Object3D) => { const l: THREE.Mesh[] = []; o.traverse((c) => { if (c instanceof THREE.Mesh) l.push(c); }); return l; };
/** 零件所有頂點,換算到駕駛艙座標 */
const points = (cab: THREE.Object3D, part: THREE.Object3D) => {
  const back = cab.matrixWorld.clone().invert(), out: THREE.Vector3[] = [];
  for (const m of meshes(part)) { const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) out.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld).applyMatrix4(back)); }
  return out;
};
/** 桿頭相對桿座的方向:z 為前、x 為左 */
const lean = (g: THREE.Object3D) => new THREE.Vector3(0, 1, 0).applyQuaternion(g.quaternion);

// 螢幕文字以繁體中文檢查
setLang('zh-Hant');

describe('挖土機駕駛艙', () => {
  it('外部視角看艙殼,駕駛艙視角看內裝,兩者不同時出現', () => {
    const { model, cab } = fresh();
    const shell = cab.group.parent!.children.find((c) => c instanceof THREE.Group && c !== cab.group && c.position.equals(cab.group.position))!;
    for (const inside of [true, false]) { model.setInterior(inside); expect(cab.group.visible).toBe(inside); expect(shell.visible).toBe(!inside); }
  });

  it('按鍵推哪一邊,桿子就往哪一邊倒(ISO),放開後回正', () => {
    const t = fresh(), { left, right } = t.cab.sticks;
    const cases: [string, THREE.Object3D, 'x' | 'z', number][] = [
      ['KeyW', left, 'z', 1], ['KeyS', left, 'z', -1], ['KeyA', left, 'x', 1], ['KeyD', left, 'x', -1],
      ['KeyI', right, 'z', 1], ['KeyK', right, 'z', -1], ['KeyJ', right, 'x', 1], ['KeyL', right, 'x', -1],
    ];
    for (const [key, stick, axis, way] of cases) {
      settle(t, press(key));
      const d = lean(stick), other = stick === left ? right : left;
      expect(d[axis] * way, key).toBeGreaterThan(0.2); expect(Math.abs(d[axis === 'x' ? 'z' : 'x']), key).toBeLessThan(0.01);
      expect(Math.hypot(lean(other).x, lean(other).z), `${key} 不該動到另一支桿`).toBeLessThan(0.01);
      settle(t, idleCommand());
      expect(Math.hypot(lean(stick).x, lean(stick).z), `${key} 放開`).toBeLessThan(0.01);
    }
  });

  it('行走時動的是行走桿:前進兩支同向,左轉右前左後', () => {
    const t = fresh(), { left, right } = t.cab.travel;
    settle(t, press('ShiftLeft', 'KeyW'));
    expect(lean(left).z).toBeGreaterThan(0.2); expect(lean(right).z).toBeGreaterThan(0.2); expect(Math.abs(lean(t.cab.sticks.left).z)).toBeLessThan(0.01);
    settle(t, press('ShiftLeft', 'KeyA'));
    expect(lean(left).z).toBeLessThan(-0.2); expect(lean(right).z).toBeGreaterThan(0.2);
    expect(excavatorLevers({ ...idleCommand(), drive: 1, turn: 1 })).toMatchObject({ trackLeft: 0, trackRight: 1 });
  });

  it('操作桿在任何角度都不穿進儀表、側牆與擋風玻璃', () => {
    const t = fresh(), pod = t.cab.needles[0].parent!;
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) {
      settle(t, { ...idleCommand(), stick: a, swing: b, boom: a, bucket: b, drive: 0, turn: 0 });
      const into = pod.matrix.clone().invert();
      for (const stick of Object.values(t.cab.sticks)) for (const p of points(t.cab.group, stick)) {
        expect(p.x, '右窗').toBeGreaterThan(-0.39); expect(p.x, '左牆').toBeLessThan(0.4); expect(p.z, '玻璃').toBeLessThan(0.55);
        const q = p.clone().applyMatrix4(into);
        expect(Math.abs(q.x) < 0.12 && q.y < 0.09 && q.y > -0.21 && q.z > -0.015 && q.z < 0.08, '儀表').toBe(false);
      }
    }
  });

  it('挖土時看得到鏟斗:眼睛到斗刃的視線不被螢幕與儀表擋住', () => {
    const t = fresh(), pod = t.cab.needles[0].parent!, { boom, stick, bucket } = cfg.limits, steps = 14, at = (l: { min: number; max: number }, i: number) => l.min + ((l.max - l.min) * i) / steps;
    let seen = 0;
    for (let a = 0; a <= steps; a++) for (let b = 0; b <= steps; b++) for (let c = 0; c <= steps; c += 2) {
      Object.assign(t.s, { boom: at(boom, a), stick: at(stick, b), bucket: at(bucket, c) });
      const { left, right } = bucketLip(t.s, cfg);
      // 地面上下的挖掘範圍;再近就在履帶旁,本來就要轉頭看
      if (left.y > 0.6 || left.y < -4 || left.z < 3.2) continue;
      seen++;
      // 斗在地面以下時整個斗刃都要看得到;離地後近側與中央要看得到
      for (const k of left.y <= 0 ? [0, 0.5, 1] : [0, 0.5]) {
        const lip = new THREE.Vector3(left.x + (right.x - left.x) * k, left.y, left.z), into = pod.matrixWorld.clone().invert();
        const e = t.cab.eye.clone().applyMatrix4(t.cab.group.matrixWorld).applyMatrix4(into), q = lip.applyMatrix4(into), h = e.z / (e.z - q.z);
        const x = e.x + (q.x - e.x) * h, y = e.y + (q.y - e.y) * h;
        expect(h > 0 && h < 1 && Math.abs(x) < 0.12 && y < 0.09 && y > -0.21, `大臂 ${t.s.boom.toFixed(2)} 小臂 ${t.s.stick.toFixed(2)} 鏟斗 ${t.s.bucket.toFixed(2)}`).toBe(false);
      }
    }
    expect(seen).toBeGreaterThan(50);
  });

  it('眼睛周圍 12 公分內沒有零件,鏡頭不會切進去', () => {
    const { cab } = fresh();
    // 量到面的距離;只量頂點會漏掉大平面的中間
    let near = Infinity; const tri = new THREE.Triangle(), at = new THREE.Vector3();
    for (const m of meshes(cab.group)) {
      const p = points(cab.group, Object.assign(new THREE.Mesh(m.geometry.index ? m.geometry.toNonIndexed() : m.geometry), { matrixWorld: m.matrixWorld }));
      for (let i = 0; i < p.length; i += 3) near = Math.min(near, tri.set(p[i], p[i + 1], p[i + 2]).closestPointToPoint(cab.eye, at).distanceTo(cab.eye));
    }
    expect(near).toBeGreaterThan(0.12);
  });

  it('右側內裝不碰到緊貼在外的大臂油壓缸', () => {
    const { model, cab } = fresh();
    // 油壓缸外緣在上車身座標 0.44;後視鏡只在左側
    const edge = 0.44 - cab.group.position.x;
    for (const p of points(cab.group, cab.group)) expect(p.x).toBeGreaterThan(edge - 0.001);
    expect(model.eye.position.x).toBeCloseTo(0.85);
  });

  it('指針隨引擎與液壓上升,減少動態時桿子不抖', () => {
    const t = fresh();
    settle(t, idleCommand()); const rest = t.cab.needles.map((n) => n.rotation.z);
    settle(t, idleCommand(), { load: 1, hydraulics: 1, tremor: 0 });
    t.cab.needles.forEach((n, i) => expect(n.rotation.z).toBeGreaterThan(rest[i] + 1));
    expect(Math.abs(t.cab.sticks.left.rotation.x)).toBeLessThan(1e-4);
  });

  it('防塵套跟著桿子歪,桿軸不會從側面穿出', () => {
    const t = fresh();
    for (const v of [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 1]]) {
      settle(t, { ...idleCommand(), stick: v[0], swing: v[1], boom: v[0], bucket: v[1] });
      for (const side of ['left', 'right'] as const) for (const h of [0, 0.02, 0.045, 0.068]) {
        const boot = new THREE.Vector3(0, h, 0).applyMatrix4(t.cab.boots[side].matrixWorld), foot = new THREE.Vector3().setFromMatrixPosition(t.cab.sticks[side].matrixWorld);
        const shaft = new THREE.Ray(foot, new THREE.Vector3(0, 1, 0).transformDirection(t.cab.sticks[side].matrixWorld));
        // 套口半徑 1.2 公分、桿軸半徑 0.75 公分
        expect(shaft.distanceToPoint(boot), `${side} ${h}`).toBeLessThan(0.0045);
      }
    }
  });

  it('燈號各自對應行走、迴轉與滿載', () => {
    const t = fresh(), lit = () => { const { travel, swing, full } = t.cab.lamps; return [travel, swing, full].map((m) => m.emissiveIntensity > 0); };
    settle(t, idleCommand()); expect(lit()).toEqual([false, false, false]);
    settle(t, press('ShiftLeft', 'KeyW')); expect(lit()).toEqual([true, false, false]);
    settle(t, press('KeyA')); expect(lit()).toEqual([false, true, false]);
    t.s.load = params.dig.capacity; settle(t, idleCommand()); expect(lit()).toEqual([false, false, true]);
  });

  it('四面都有玻璃,且點畫面選機具時不會點到自己的駕駛艙', () => {
    const { cab } = fresh(), glass = meshes(cab.group).filter((m) => (m.material as THREE.Material).transparent), from = cab.eye.clone().applyMatrix4(cab.group.matrixWorld);
    expect(glass).toHaveLength(4);
    for (const z of [-1, 0, 1]) for (const x of [-1, 0, 1]) if (x || z) expect(new THREE.Raycaster(from, new THREE.Vector3(x, -0.4, z).normalize()).intersectObject(cab.group, true)).toHaveLength(0);
  });

  it('螢幕:手臂圖依關節順序且任何姿勢都在框內,土量、朝向與傾斜正確', () => {
    let path: number[][] = [], paths: number[][][] = [], words: string[] = [], turns: number[] = [];
    const ctx = new Proxy({
      beginPath: () => { path = []; }, moveTo: (x: number, y: number) => path.push([x, y]), lineTo: (x: number, y: number) => path.push([x, y]), stroke: () => paths.push(path), fillText: (v: string) => words.push(v), rotate: (v: number) => turns.push(v),
    } as Record<string, unknown>, { get: (o, k) => o[k as string] ?? (() => {}), set: () => true });
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
    try {
      const t = fresh(), { boom, stick, bucket } = cfg.limits;
      const draw = () => { paths = []; words = []; turns = []; t.model.update(t.s); t.cab.update(idleCommand(), t.s, quiet, 0.2); return paths.find((p) => p.length === 5)!; };
      for (let a = 0; a <= 8; a++) for (let b = 0; b <= 8; b++) for (let c = 0; c <= 4; c++) {
        Object.assign(t.s, { boom: boom.min + ((boom.max - boom.min) * a) / 8, stick: stick.min + ((stick.max - stick.min) * b) / 8, bucket: bucket.min + ((bucket.max - bucket.min) * c) / 4 });
        for (const [x, y] of draw()) { expect(x).toBeGreaterThan(BOX.x + 3); expect(x).toBeLessThan(BOX.x + BOX.w - 3); expect(y).toBeGreaterThan(BOX.y + 3); expect(y).toBeLessThan(BOX.y + BOX.h - 3); }
      }
      // 折點間距與實際長度同比例,順序錯就對不上
      const p = draw(), long = (i: number, j: number) => Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]), scale = long(0, 2) / cfg.boomLength;
      expect(long(2, 3) / scale).toBeCloseTo(cfg.stickLength, 1); expect(long(3, 4) / scale).toBeCloseTo(cfg.bucketLength, 1);
      // 停在前高 0.2 弧度的坡上:朝前時前高;上車身左轉 90 度後,原本的前方在右手邊
      Object.assign(t.s, { load: 0.42, pitch: 0.2, roll: 0, swing: 0 }); draw();
      expect(words).toContain('0.42 m³'); expect(words).toContain('前高 11°  左右 0°');
      t.s.swing = Math.PI / 2; draw();
      expect(words).toContain('前後 0°  右高 11°'); expect(turns[0]).toBeCloseTo(-Math.PI / 2);
    } finally { vi.unstubAllGlobals(); }
  });

  it('掉幀時桿子不會發散', () => {
    const s = new Spring();
    let top = 0;
    for (let i = 0; i < 40; i++) top = Math.max(top, Math.abs(s.to(1, i % 3 ? 0.008 : 0.13)));
    expect(top).toBeLessThan(1.25); expect(s.value).toBeCloseTo(1, 2);
  });

  it('細節合併繪製,網格數與三角形數有上限', () => {
    const list = meshes(fresh().cab.group); let tris = 0;
    for (const m of list) tris += (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3;
    expect(list.length).toBeLessThan(55); expect(tris).toBeLessThan(45000);
  });
});
