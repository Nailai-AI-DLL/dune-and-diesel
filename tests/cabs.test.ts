import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { setLang } from '../src/i18n';
import { params } from '../src/config/params';
import { simpleTruck } from '../src/input/simple';
import { breakerCommand, craneCommand, dozerCommand, graderCommand, loaderCommand, rollerCommand, tankerCommand, truckCommand } from '../src/input/mapping';
import { BOX } from '../src/render/cabScreen';
import { pedals, restingBed } from '../src/render/cabMotion';
import { DozerModel } from '../src/render/dozerModel';
import { ExcavatorModel } from '../src/render/excavatorModel';
import { LoaderModel } from '../src/render/loaderModel';
import { GraderModel } from '../src/render/graderModel';
import { RollerModel } from '../src/render/rollerModel';
import { BreakerModel } from '../src/render/breakerModel';
import { TankerModel } from '../src/render/tankerModel';
import { TruckModel } from '../src/render/truckModel';
import { bladeEdge, bladeHeight, createDozer } from '../src/sim/dozer';
import { createLoader, loaderLip } from '../src/sim/loader';
import { createGrader, moldboardHeight } from '../src/sim/grader';
import { createRoller, drumContact } from '../src/sim/roller';
import { createBreaker } from '../src/sim/breaker';
import { CraneModel } from '../src/render/craneModel';
import { createCrane, plumb } from '../src/sim/crane';
import { createTanker } from '../src/sim/tanker';
import { createTruck } from '../src/sim/truck';
import { holes } from './holes';
import { loose, meshes } from './loose';

const quiet = { load: 0, hydraulics: 0, tremor: 0 }, home = { x: 0, z: 0 };
const truck = () => { const model = new TruckModel(params.truck), s = Object.assign(createTruck(params.truck), home); return open(model, s); };
const dozer = () => { const model = new DozerModel(params.dozer), s = Object.assign(createDozer(params.dozer), home); return open(model, s); };
const loader = () => { const model = new LoaderModel(params.loader), s = Object.assign(createLoader(params.loader), home); return open(model, s); };
const roller = () => { const model = new RollerModel(params.roller), s = Object.assign(createRoller(params.roller), home); return open(model, s); };
const grader = () => { const model = new GraderModel(params.grader), s = Object.assign(createGrader(params.grader), home); return open(model, s); };
const tanker = () => { const model = new TankerModel(params.tanker), s = Object.assign(createTanker(params.tanker), home); return open(model, s); };
const breaker = () => { const model = new BreakerModel(params.breaker, params.dig), s = Object.assign(createBreaker(params.breaker), home); return open(model, s); };
const crane = () => { const model = new CraneModel(params.crane, params.excavator, params.dig), s = Object.assign(createCrane(params.crane), home); plumb(s, params.crane); return open(model, s); };
function open<M extends { root: THREE.Group; update(s: S): void; setInterior(v: boolean): void }, S>(model: M, s: S) { model.update(s); model.setInterior(true); model.root.updateMatrixWorld(true); return { model, s }; }
type Cab<C, S> = { group: THREE.Group; update(c: C, s: S, f: typeof quiet, dt: number): void };
const settle = <C, S>(cab: Cab<C, S>, cmd: C, s: S, feel = quiet) => { for (let i = 0; i < 120; i++) cab.update(cmd, s, feel, 1 / 60); cab.group.updateMatrixWorld(true); };
const keys = (...k: string[]) => [new Set(k), null, 0.15] as const;
const lean = (g: THREE.Object3D) => new THREE.Vector3(0, 1, 0).applyQuaternion(g.quaternion);
const points = (cab: THREE.Object3D, part: THREE.Object3D) => {
  const back = cab.matrixWorld.clone().invert(), out: THREE.Vector3[] = [];
  for (const m of meshes(part)) { const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) out.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld).applyMatrix4(back)); }
  return out;
};
/** 世界座標的一點,從眼睛看過去是否被儀表擋住 */
const hidden = (cab: { group: THREE.Group; eye: THREE.Vector3; panel: { pod: THREE.Group } }, at: { x: number; y: number; z: number }) => {
  const into = cab.panel.pod.matrixWorld.clone().invert(), e = cab.eye.clone().applyMatrix4(cab.group.matrixWorld).applyMatrix4(into), q = new THREE.Vector3(at.x, at.y, at.z).applyMatrix4(into), h = e.z / (e.z - q.z);
  const x = e.x + (q.x - e.x) * h, y = e.y + (q.y - e.y) * h;
  return h > 0 && h < 1 && Math.abs(x) < 0.12 && y < 0.09 && y > -0.21;
};
const inPod = (pod: THREE.Object3D, p: THREE.Vector3) => { const q = p.clone().applyMatrix4(pod.matrix.clone().invert()); return Math.abs(q.x) < 0.12 && q.y < 0.09 && q.y > -0.21 && q.z > -0.015 && q.z < 0.08; };

// 螢幕文字以繁體中文檢查
setLang('zh-Hant');

describe('八台駕駛艙共通', () => {
  const all = () => ({ 挖土機: new ExcavatorModel(params.excavator, params.dig), 卡車: truck().model, 推土機: dozer().model, 裝載機: loader().model, 壓路機: roller().model, 平地機: grader().model, 灑水車: tanker().model });
  it('外部艙殼與內裝不同時出現', () => {
    for (const m of [truck().model, dozer().model, loader().model, roller().model, grader().model, tanker().model]) for (const inside of [true, false]) {
      m.setInterior(inside);
      const shell = (m as unknown as { cab: THREE.Group }).cab;
      expect(m.interior.group.visible).toBe(inside); expect(shell.visible).toBe(!inside);
    }
  });
  it('內裝沒有懸空的零件', () => {
    for (const [name, m] of Object.entries(all())) {
      m.setInterior(true); m.root.updateMatrixWorld(true);
      const g = m.interior.group, panes = meshes(g).filter((o) => (o.material as THREE.Material).transparent);
      // 玻璃是單片,嵌在窗框之間,不列入
      for (const p of panes) p.removeFromParent();
      expect({ name, loose: loose(g) }).toEqual({ name, loose: [] });
    }
  }, 60000);
  it('踏板踩到底也不穿進儀表台', () => {
    const { model, s } = truck(), cab = model.interior;
    s.vel.drive = 0; settle(cab, truckCommand(...keys('KeyW')), s);
    const front = params.truck.front, gap = (p: THREE.Vector3) => front - 0.43 + Math.max(0, (1.52 - p.y) / 0.22) * 0.11 - p.z;
    for (const p of points(cab.group, cab.gas.plate)) if (p.y > 1.3) expect(gap(p)).toBeGreaterThan(0);
    s.vel.drive = 5; settle(cab, truckCommand(...keys('KeyS')), s);
    for (const p of points(cab.group, cab.brake.plate)) if (p.y > 1.3) expect(gap(p)).toBeGreaterThan(0);
  });
  it('從眼睛往任何方向看都有零件或玻璃,沒有漏縫', () => {
    const found = Object.entries(all()).map(([name, m]) => { const g = m.interior.group; g.removeFromParent(); g.position.set(0, 0, 0); return { name, holes: holes(g, m.interior.eye) }; });
    expect(found).toEqual(found.map(({ name }) => ({ name, holes: [] })));
  }, 60000);
  it('四面都有玻璃,點畫面選機具時不會點到內裝,眼睛周圍 12 公分淨空', () => {
    for (const [name, m] of Object.entries(all())) {
      m.setInterior(true); m.root.updateMatrixWorld(true);
      const cab = m.interior, from = cab.eye.clone().applyMatrix4(cab.group.matrixWorld);
      expect(meshes(cab.group).filter((o) => (o.material as THREE.Material).transparent), name).toHaveLength(4);
      for (const z of [-1, 0, 1]) for (const x of [-1, 0, 1]) if (x || z) expect(new THREE.Raycaster(from, new THREE.Vector3(x, -0.4, z).normalize()).intersectObject(cab.group, true)).toHaveLength(0);
      let near = Infinity; const tri = new THREE.Triangle(), at = new THREE.Vector3();
      for (const o of meshes(cab.group)) { const p = points(cab.group, Object.assign(new THREE.Mesh(o.geometry.index ? o.geometry.toNonIndexed() : o.geometry), { matrixWorld: o.matrixWorld })); for (let i = 0; i < p.length; i += 3) near = Math.min(near, tri.set(p[i], p[i + 1], p[i + 2]).closestPointToPoint(cab.eye, at).distanceTo(cab.eye)); }
      expect(near, name).toBeGreaterThan(0.12);
    }
  });
  it('網格數與三角形數有上限', () => {
    for (const [name, m] of Object.entries(all())) {
      const list = meshes(m.interior.group); let tris = 0;
      for (const o of list) tris += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3;
      expect(list.length, name).toBeLessThan(60); expect(tris, name).toBeLessThan(45000);
    }
  });
  it('與行進方向相反時踩煞車,停下後才換檔', () => {
    expect(pedals(1, 0)).toEqual({ gas: 1, brake: 0, gear: 1 }); expect(pedals(-1, 5)).toEqual({ gas: 0, brake: 1, gear: 1 });
    expect(pedals(-1, 0)).toEqual({ gas: 1, brake: 0, gear: -1 }); expect(pedals(1, -3)).toEqual({ gas: 0, brake: 1, gear: -1 });
    expect(pedals(0, 5)).toMatchObject({ gas: 0, brake: 0, gear: 0 });
  });
});

describe('方向盤', () => {
  it('前輪左轉時盤面上緣往左,右轉往右;盤面不碰儀表與操作桿', () => {
    for (const { model, s } of [truck(), loader(), roller(), grader(), tanker()]) for (const way of [1, -1]) {
      const cab = model.interior; s.steer = way * 0.15;
      settle(cab as unknown as Cab<object, typeof s>, { drive: 0, steer: way, bed: 0, arm: 0, tilt: 0, shake: 0, blade: 0, angle: 0, spray: 0 }, s);
      // 盤面上緣原本朝前(+Z);+X 為左
      const rim = new THREE.Vector3(0, 0, 1).applyQuaternion(cab.steering.wheel.quaternion);
      expect(rim.x * way).toBeGreaterThan(0.5);
      for (const p of points(cab.group, cab.steering.column)) expect(inPod(cab.panel.pod, p)).toBe(false);
    }
  });
  it('裝載機撥桿:前進往前、倒退往後', () => {
    const { model, s } = loader(), cab = model.interior, tip = () => new THREE.Vector3(1, 0, 0).applyQuaternion(cab.steering.stalk.quaternion).z;
    settle(cab, loaderCommand(...keys('KeyW')), s); expect(tip()).toBeGreaterThan(0.2);
    settle(cab, loaderCommand(...keys('KeyS')), s); expect(tip()).toBeLessThan(-0.2);
    settle(cab, loaderCommand(...keys()), s); expect(Math.abs(tip())).toBeLessThan(0.01);
  });
});

describe('卡車駕駛室', () => {
  it('油門、煞車、排檔桿與車斗桿對應操作', () => {
    const { model, s } = truck(), cab = model.interior, rest = cab.gas.plate.rotation.x;
    settle(cab, truckCommand(...keys('KeyW')), s);
    expect(cab.gas.plate.rotation.x).toBeGreaterThan(rest + 0.2); expect(cab.brake.plate.rotation.x).toBeCloseTo(rest, 2); expect(lean(cab.gear.handle).z).toBeGreaterThan(0.2);
    s.vel.drive = 5; settle(cab, truckCommand(...keys('KeyS')), s);
    expect(cab.brake.plate.rotation.x).toBeGreaterThan(rest + 0.2); expect(cab.gas.plate.rotation.x).toBeCloseTo(rest, 2);
    s.vel.drive = 0; settle(cab, truckCommand(...keys('KeyS')), s); expect(lean(cab.gear.handle).z).toBeLessThan(-0.2);
    // K 為往後拉,升起車斗
    settle(cab, truckCommand(...keys('KeyK')), s); expect(lean(cab.bedLever.handle).z).toBeLessThan(-0.2); expect(Math.abs(lean(cab.gear.handle).z)).toBeLessThan(0.01);
    settle(cab, truckCommand(...keys('KeyI')), s); expect(lean(cab.bedLever.handle).z).toBeGreaterThan(0.2);
  });
  it('簡易模式放開按鍵、車斗到底時,車斗桿回中;升起與下降途中仍會動', () => {
    const { model, s } = truck(), cab = model.interior;
    const show = (dump: boolean, bed: number) => { const cmd = simpleTruck(new Set(), { work: false, dump }); s.bed = bed; settle(cab, { ...cmd, bed: restingBed(cmd.bed, bed, true) }, s); return lean(cab.bedLever.handle).z; };
    expect(Math.abs(show(false, 0))).toBeLessThan(0.01); expect(show(true, 0)).toBeLessThan(-0.2); expect(show(false, 0.4)).toBeGreaterThan(0.2);
    expect(restingBed(-1, 0, false)).toBe(-1);
  });
  it('前方 8 公尺外的路面不被儀表擋住', () => {
    const cab = truck().model.interior;
    for (let z = 8; z <= 40; z += 4) for (let x = -1.5; x <= 1.5; x += 0.5) expect(hidden(cab, { x, y: 0, z }), `${x},${z}`).toBe(false);
  });
});

describe('推土機與裝載機駕駛艙', () => {
  it('推土機:左桿開車與轉向,右桿往後拉升刀', () => {
    const { model, s } = dozer(), { left, right } = model.interior, cases: [string, THREE.Object3D, 'x' | 'z', number][] = [['KeyW', left.handle, 'z', 1], ['KeyS', left.handle, 'z', -1], ['KeyA', left.handle, 'x', 1], ['KeyD', left.handle, 'x', -1], ['KeyK', right.handle, 'z', -1], ['KeyI', right.handle, 'z', 1]];
    for (const [key, stick, axis, way] of cases) {
      settle(model.interior, dozerCommand(...keys(key)), s);
      expect(lean(stick)[axis] * way, key).toBeGreaterThan(0.2);
      const other = lean(stick === left.handle ? right.handle : left.handle); expect(Math.hypot(other.x, other.z), key).toBeLessThan(0.01);
    }
  });
  it('裝載機:右桿往後拉舉臂,往左捲斗', () => {
    const { model, s } = loader(), { right } = model.interior;
    for (const [key, axis, way] of [['KeyK', 'z', -1], ['KeyI', 'z', 1], ['KeyJ', 'x', 1], ['KeyL', 'x', -1]] as const) { settle(model.interior, loaderCommand(...keys(key)), s); expect(lean(right.handle)[axis] * way, key).toBeGreaterThan(0.2); }
  });
  it('操作桿推到底不穿進儀表、側窗與方向盤', () => {
    const d = dozer(), l = loader();
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) {
      settle(d.model.interior, { drive: a, turn: b, blade: a }, d.s); settle(l.model.interior, { drive: 0, steer: 0, arm: a, tilt: b }, l.s);
      for (const [cab, sticks] of [[d.model.interior, [d.model.interior.left, d.model.interior.right]], [l.model.interior, [l.model.interior.right]]] as const) for (const j of sticks) for (const p of points(cab.group, j.handle)) { expect(Math.abs(p.x)).toBeLessThan(0.62); expect(p.z).toBeLessThan(0.52); expect(inPod(cab.panel.pod, p)).toBe(false); }
      for (const p of points(l.model.interior.group, l.model.interior.right.handle)) expect(Math.abs(p.x)).toBeGreaterThan(0.215);
    }
  });
  it('推土刀兩角與裝載機斗刃在任何高度都不被儀表擋住', () => {
    const d = dozer(), l = loader(), { blade } = params.dozer, { arm, tilt } = params.loader.limits;
    for (let i = 0; i <= 10; i++) {
      d.s.lift = blade.min + ((blade.max - blade.min) * i) / 10; d.model.update(d.s); d.model.root.updateMatrixWorld(true);
      const e = bladeEdge(d.s, params.dozer);
      for (const q of [e.left, e.right]) for (const up of [0, blade.height / 2, blade.height]) expect(hidden(d.model.interior, { ...q, y: q.y + up }), `刀高 ${d.s.lift.toFixed(2)}`).toBe(false);
      for (let j = 0; j <= 6; j++) {
        Object.assign(l.s, { arm: arm.min + ((arm.max - arm.min) * i) / 10, tilt: tilt.min + ((tilt.max - tilt.min) * j) / 6 });
        const lip = loaderLip(l.s, params.loader); for (const q of [lip.left, lip.right]) expect(hidden(l.model.interior, q), `舉臂 ${l.s.arm.toFixed(2)}`).toBe(false);
      }
    }
  });
});

describe('壓路機駕駛艙', () => {
  it('右桿往前推為振動、往後拉為停止,推到底不穿進儀表、側窗與方向盤', () => {
    const { model, s } = roller(), cab = model.interior;
    for (const [key, way] of [['KeyI', 1], ['KeyK', -1]] as const) {
      settle(cab, rollerCommand(...keys(key)), s); expect(lean(cab.right.handle).z * way).toBeGreaterThan(0.2);
      for (const p of points(cab.group, cab.right.handle)) { expect(Math.abs(p.x)).toBeLessThan(0.62); expect(Math.abs(p.x)).toBeGreaterThan(0.215); expect(inPod(cab.panel.pod, p)).toBe(false); }
    }
  });
  it('坐著看得到鋼輪前緣,任何轉角都不被儀表擋住中央', () => {
    const { model, s } = roller();
    for (const steer of [-0.6, -0.3, 0, 0.3, 0.6]) {
      s.steer = steer; model.update(s); model.root.updateMatrixWorld(true);
      const d = drumContact(s, params.roller); expect(hidden(model.interior, { x: d.x, y: params.roller.drum.radius * 2, z: d.z }), String(steer)).toBe(false);
    }
  });
});

describe('破碎錘駕駛艙', () => {
  it('兩支搖桿照指令傾斜;螢幕顯示敲擊與碎裂進度,放開後回到作業', () => {
    let words: string[] = []; const ctx = new Proxy({ fillText: (v: string) => words.push(v) } as Record<string, unknown>, { get: (o, k) => o[k as string] ?? (() => {}), set: () => true });
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
    try {
      const { model, s } = breaker(), cab = model.interior, still = breakerCommand(...keys()), draw = () => { words = []; cab.update(still, s, quiet, 0.2); };
      settle(cab, breakerCommand(...keys('KeyW', 'KeyL')), s); const left = lean(cab.sticks.left), right = lean(cab.sticks.right); settle(cab, still, s);
      expect(left.distanceTo(lean(cab.sticks.left))).toBeGreaterThan(0.1); expect(right.distanceTo(lean(cab.sticks.right))).toBeGreaterThan(0.1);
      Object.assign(s, { power: 1, touching: true, crack: 0.4 }); draw(); expect(words).toContain('敲擊'); expect(words).toContain('40%'); expect(words).toContain('碎裂進度');
      Object.assign(s, { power: 0, touching: false, crack: 0 }); draw(); expect(words).toContain('作業'); expect(words).toContain('0%'); expect(words).not.toContain('敲擊');
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('吊車駕駛艙', () => {
  const run = (cab: ReturnType<typeof crane>['model']['interior'], cmd: ReturnType<typeof craneCommand>, s: ReturnType<typeof crane>['s'], dt = 1 / 60, n = 120) => { for (let i = 0; i < n; i++) cab.operate(cmd, s, 0, quiet, dt); cab.group.updateMatrixWorld(true); };
  it('兩支搖桿照指令傾斜;開車時轉方向盤、踩踏板;沒有行走桿', () => {
    const { model, s } = crane(), cab = model.interior, still = craneCommand(...keys()); run(cab, still, s); const base = [lean(cab.sticks.left), lean(cab.sticks.right)], wheel = cab.steering.wheel.quaternion.clone();
    run(cab, craneCommand(...keys('KeyW', 'KeyA', 'KeyK', 'KeyJ')), s); const [left, right] = [lean(cab.sticks.left), lean(cab.sticks.right)];
    // 往前推伸出、往左扳左轉;往後拉吊鉤上升、往左扳吊臂抬起
    expect(left.z - base[0].z).toBeGreaterThan(0.1); expect(left.x - base[0].x).toBeGreaterThan(0.1); expect(right.z - base[1].z).toBeLessThan(-0.1); expect(right.x - base[1].x).toBeGreaterThan(0.1);
    s.steer = 0.4; run(cab, craneCommand(...keys('ShiftLeft', 'KeyW', 'KeyA')), s); expect(cab.steering.wheel.quaternion.angleTo(wheel)).toBeGreaterThan(0.5); expect(lean(cab.sticks.left).distanceTo(base[0])).toBeLessThan(0.02);
  });
  it('螢幕顯示吊鉤高度與吊掛狀態', () => {
    let words: string[] = []; const ctx = new Proxy({ fillText: (v: string) => words.push(v) } as Record<string, unknown>, { get: (o, k) => o[k as string] ?? (() => {}), set: () => true });
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
    try { const { model, s } = crane(), draw = () => { words = []; model.interior.operate(craneCommand(...keys()), s, 0, quiet, 0.2); }; draw(); expect(words).toContain('作業'); expect(words).toContain(`${s.hookY.toFixed(1)} m`); s.held = 0; draw(); expect(words).toContain('吊掛'); } finally { vi.unstubAllGlobals(); }
  });
  it('抬頭看得到臂端與吊鉤,不被艙頂擋住', () => { const { model, s } = crane(); for (const boom of [0.85, 1.1]) { s.boom = boom; plumb(s, params.crane); model.update(s); model.root.updateMatrixWorld(true); expect(hidden(model.interior, { x: s.hookX, y: s.hookY, z: s.hookZ }), String(boom)).toBe(false); } });
});

describe('灑水車駕駛室', () => {
  it('黃色桿往前推開始灑水、往後拉停止,放開回中', () => {
    const { model, s } = tanker(), cab = model.interior;
    for (const [key, way] of [['KeyI', 1], ['KeyK', -1]] as const) {
      settle(cab, tankerCommand(...keys(key)), s); expect(lean(cab.lever.handle).z * way).toBeGreaterThan(0.1);
      for (const p of points(cab.group, cab.lever.handle)) expect(inPod(cab.panel.pod, p)).toBe(false);
    }
    settle(cab, tankerCommand(...keys()), s); expect(Math.abs(lean(cab.lever.handle).z)).toBeLessThan(0.02);
  });
});

describe('平地機駕駛艙', () => {
  it('右桿往後拉升刀、往前推放刀,左右轉刀;推到底不穿進儀表、側窗與方向盤', () => {
    const { model, s } = grader(), cab = model.interior;
    for (const [key, axis, way] of [['KeyI', 'z', 1], ['KeyK', 'z', -1], ['KeyJ', 'x', 1], ['KeyL', 'x', -1]] as const) {
      settle(cab, graderCommand(...keys(key)), s); expect(lean(cab.right.handle)[axis] * way).toBeGreaterThan(0.1);
      for (const p of points(cab.group, cab.right.handle)) { expect(Math.abs(p.x)).toBeLessThan(0.66); expect(Math.abs(p.x)).toBeGreaterThan(0.215); expect(inPod(cab.panel.pod, p)).toBe(false); }
    }
  });
  it('坐進去時,車身零件不伸進艙內蓋住踏板', () => {
    const { model } = grader(), inside = new THREE.Box3(new THREE.Vector3(-0.6, 0.02, -0.55), new THREE.Vector3(0.6, 1.6, 0.6)), at = model.interior.group.position, tri = new THREE.Triangle(); let hit = 0;
    model.interior.group.removeFromParent(); model['cab'].removeFromParent();
    for (const m of meshes(model.root)) { const p = m.geometry.attributes.position, order = m.geometry.index, n = order?.count ?? p.count; for (let i = 0; i < n; i += 3) { for (const [k, v] of [[0, tri.a], [1, tri.b], [2, tri.c]] as const) v.fromBufferAttribute(p, order ? order.getX(i + k) : i + k).applyMatrix4(m.matrixWorld).sub(at); if (inside.intersectsTriangle(tri)) hit++; } }
    expect(hit).toBe(0);
  });
  it('坐著看得到兩個前輪與刀的左端,不被儀表擋住', () => {
    const { model, s } = grader(), { halfTrack, wheelRadius, wheelbase, rearAxle, blade } = params.grader; model.root.updateMatrixWorld(true);
    for (const side of [-1, 1]) expect(hidden(model.interior, { x: side * halfTrack, y: wheelRadius * 2, z: rearAxle + wheelbase }), String(side)).toBe(false);
    expect(hidden(model.interior, { x: Math.cos(s.angle) * blade.width / 2, y: moldboardHeight(s, params.grader), z: blade.reach })).toBe(false);
  });
});

describe('螢幕', () => {
  it('各台的側面圖任何姿勢都在框內,讀數與燈號正確', () => {
    let path: number[][] = [], all: number[][][] = [], words: string[] = [];
    const ctx = new Proxy({ beginPath: () => { path = []; }, moveTo: (x: number, y: number) => path.push([x, y]), lineTo: (x: number, y: number) => path.push([x, y]), fill: () => all.push(path), stroke: () => all.push(path), fillText: (v: string) => words.push(v) } as Record<string, unknown>, { get: (o, k) => o[k as string] ?? (() => {}), set: () => true });
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
    try {
      const t = truck(), d = dozer(), l = loader(), o = roller(), g = grader(), w = tanker(), lit = (o: Record<string, THREE.MeshStandardMaterial>) => Object.values(o).map((m) => m.emissiveIntensity > 0);
      const draw = <C, S>(cab: Cab<C, S>, cmd: C, s: S) => {
        all = []; words = []; cab.update(cmd, s, quiet, 0.2);
        expect(all.length).toBeGreaterThan(3);
        // 地面線本來就畫滿整個寬度
        for (const p of all) if (p.length > 2 || (p.length === 2 && p[0][1] !== p[1][1])) for (const [x, y] of p) { expect(x).toBeGreaterThan(BOX.x); expect(x).toBeLessThan(BOX.x + BOX.w); expect(y).toBeGreaterThan(BOX.y); expect(y).toBeLessThan(BOX.y + BOX.h); }
      };
      const idle = { drive: 0, steer: 0, bed: 0, turn: 0, blade: 0, arm: 0, tilt: 0 };
      for (let i = 0; i <= 8; i++) for (const load of [0, 10]) { Object.assign(t.s, { bed: (params.truck.bed.maxAngle * i) / 8, load }); draw(t.model.interior, idle, t.s); }
      const { blade } = params.dozer, { arm, tilt } = params.loader.limits;
      for (let i = 0; i <= 8; i++) for (const heap of [0, 5]) { Object.assign(d.s, { lift: blade.min + ((blade.max - blade.min) * i) / 8, heap }); draw(d.model.interior, idle, d.s); expect(words).toContain(`${Math.round(bladeHeight(d.s, params.dozer) * 100)} cm`); }
      for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) { Object.assign(l.s, { arm: arm.min + ((arm.max - arm.min) * i) / 8, tilt: tilt.min + ((tilt.max - tilt.min) * j) / 8, load: 2.5 }); draw(l.model.interior, idle, l.s); }

      Object.assign(t.s, { bed: 0, load: 6.25 }); t.s.vel.drive = -2; draw(t.model.interior, idle, t.s);
      expect(words).toContain('倒車'); expect(words).toContain('6.25 m³'); expect(words).toContain('7 km/h'); expect(lit(t.model.interior.lamps)).toEqual([true, false, false]);
      Object.assign(t.s, { bed: 0.5, load: 10 }); t.s.vel.drive = 0; draw(t.model.interior, idle, t.s); expect(words).toContain('車斗升起'); expect(lit(t.model.interior.lamps)).toEqual([false, true, true]);
      Object.assign(d.s, { heap: 3.5 }); draw(d.model.interior, { ...idle, drive: 1 }, d.s); expect(words).toContain('推土'); expect(words).toContain('3.50 m³'); expect(lit(d.model.interior.lamps)).toEqual([true, false, true]);
      draw(d.model.interior, { ...idle, blade: 1 }, Object.assign(d.s, { heap: 0 })); expect(lit(d.model.interior.lamps)).toEqual([false, true, false]);
      Object.assign(l.s, { load: 1.2 }); l.s.vel.drive = 4; draw(l.model.interior, { ...idle, arm: 1 }, l.s); expect(words).toContain('行駛'); expect(words).toContain('1.20 m³'); expect(words).toContain('14 km/h'); expect(lit(l.model.interior.lamps)).toEqual([false, true, false]);
      for (let i = 0; i <= 8; i++) { Object.assign(o.s, { travel: i * 0.7, buzz: i / 8, steer: i / 20 }); draw(o.model.interior, { ...idle, shake: 0 }, o.s); }
      Object.assign(o.s, { shaking: true, firm: 0.42 }); o.s.vel.drive = -1; draw(o.model.interior, { ...idle, shake: 0 }, o.s); expect(words).toContain('振動'); expect(words).toContain('42%'); expect(lit(o.model.interior.lamps)).toEqual([true, true, false]);
      Object.assign(o.s, { shaking: false, firm: 1 }); o.s.vel.drive = 0; draw(o.model.interior, { ...idle, shake: 0 }, o.s); expect(words).toContain('停車'); expect(lit(o.model.interior.lamps)).toEqual([false, false, true]);
      for (let i = 0; i <= 8; i++) for (const a of [-1, -0.5, 0, 0.5, 1]) { const b = params.grader.blade; Object.assign(g.s, { lift: b.min + ((b.max - b.min) * i) / 8, angle: a * b.maxAngle }); draw(g.model.interior, { ...idle, angle: 0 }, g.s); expect(words).toContain(`${Math.round(moldboardHeight(g.s, params.grader) * 100) || 0} cm`); }
      Object.assign(g.s, { lift: 0, heap: 1.2 }); g.s.vel.drive = 2; draw(g.model.interior, { ...idle, angle: 0 }, g.s); expect(words).toContain('整平'); expect(words).toContain('1.20 m³'); expect(lit(g.model.interior.lamps)).toEqual([false, false, true]);
      Object.assign(g.s, { heap: 0 }); g.s.vel.drive = -2; draw(g.model.interior, { ...idle, angle: 1 }, g.s); expect(words).toContain('倒車'); expect(lit(g.model.interior.lamps)).toEqual([true, true, false]);
      const spray = { ...idle, spray: 0 };
      for (let i = 0; i <= 8; i++) { Object.assign(w.s, { flow: i / 8, spraying: i > 0, soak: i / 8 }); draw(w.model.interior, spray, w.s); expect(words).toContain(i ? `${Math.round((i / 8) * 100)}%` : '–'); }
      expect(words).toContain('灑水'); expect(lit(w.model.interior.lamps)).toEqual([false, true, true]);
      Object.assign(w.s, { flow: 0, spraying: false, soak: 0 }); w.s.vel.drive = -2; draw(w.model.interior, spray, w.s); expect(words).toContain('倒車'); expect(lit(w.model.interior.lamps)).toEqual([true, false, false]);
    } finally { vi.unstubAllGlobals(); }
  });
});
