import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { params } from '../src/config/params';
import { loose, meshes } from './loose';
import { DozerModel } from '../src/render/dozerModel';
import { ExcavatorModel } from '../src/render/excavatorModel';
import { LoaderModel } from '../src/render/loaderModel';
import type { SoilLoad } from '../src/render/soilLoad';
import { GraderModel } from '../src/render/graderModel';
import { RollerModel } from '../src/render/rollerModel';
import { TruckModel } from '../src/render/truckModel';
import { bladeEdge, createDozer } from '../src/sim/dozer';
import { armPose, bucketLip, createExcavator } from '../src/sim/excavator';
import { createLoader, loaderLip } from '../src/sim/loader';
import { BreakerModel } from '../src/render/breakerModel';
import { Site } from '../src/sim/site';
import { CargoMesh } from '../src/render/cargoMesh';
import { CraneModel } from '../src/render/craneModel';
import { boomTip, createCrane, plumb } from '../src/sim/crane';
import { TankerModel } from '../src/render/tankerModel';
import { chiselTip, createBreaker } from '../src/sim/breaker';
import { createTanker } from '../src/sim/tanker';
import { createGrader, moldboardEdge } from '../src/sim/grader';
import { createRoller, drumContact } from '../src/sim/roller';
import { createTruck } from '../src/sim/truck';

const cfg = params.excavator, { limits } = cfg;
// 駕駛艙內裝與外部艙殼不會同時顯示,另在 cab.test.ts 檢查
const fresh = () => { const model = new ExcavatorModel(cfg, params.dig); model.interior.group.removeFromParent(); return { model, s: createExcavator(cfg) }; };

describe('挖土機外觀', () => {
  it('所有關節姿勢都沒有失效的位置', () => {
    const { model, s } = fresh();
    for (const boom of [limits.boom.min, 0, limits.boom.max]) for (const stick of [limits.stick.min, 1.5, limits.stick.max]) for (const bucket of [limits.bucket.min, 0.8, limits.bucket.max]) {
      Object.assign(s, { boom, stick, bucket, swing: boom, trackL: boom * 40, trackR: -stick * 40 });
      model.update(s); model.root.updateMatrixWorld(true);
      for (const m of meshes(model.root)) {
        expect(m.matrixWorld.elements.every(Number.isFinite)).toBe(true);
        if (m instanceof THREE.InstancedMesh) expect(m.instanceMatrix.array.every(Number.isFinite)).toBe(true);
      }
    }
  });
  it('齒尖仍在模擬的斗刃位置,車身寬度與車尾長度沒有變大', () => {
    const { model, s } = fresh();
    model.update(s); model.root.updateMatrixWorld(true);
    const lip = bucketLip(s, cfg), at = new THREE.Vector3((lip.left.x + lip.right.x) / 2, (lip.left.y + lip.right.y) / 2, (lip.left.z + lip.right.z) / 2), v = new THREE.Vector3();
    let near = Infinity, wide = 0, back = 0, low = Infinity;
    for (const m of meshes(model.root)) {
      if (m instanceof THREE.InstancedMesh) continue;
      const p = m.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
        near = Math.min(near, v.distanceTo(at)); wide = Math.max(wide, Math.abs(v.x)); back = Math.min(back, v.z); low = Math.min(low, v.y);
      }
    }
    expect(near).toBeLessThan(0.08);
    // 履帶外緣 1.5 公尺;原車尾 2.65 公尺
    expect(wide).toBeLessThanOrEqual(1.56); expect(back).toBeGreaterThanOrEqual(-2.68); expect(low).toBeGreaterThan(0);
  });
  it('跨過關節的油管在任何姿勢都不穿進大臂、小臂與引擎室', () => {
    const { model, s } = fresh(), L = cfg.boomLength, S = cfg.stickLength, m = new THREE.Matrix4(), v = new THREE.Vector3(), up = model.root.children[1];
    const boom = [[-0.2, -0.2], [-0.2, 0.22], [L * 0.4, 1.12], [L * 0.52, 1.12], [L + 0.05, 0.22], [L + 0.2, 0], [L + 0.05, -0.2], [L * 0.5, 0.42], [L * 0.4, 0.42]], stick = [[-0.75, 0.05], [-0.7, 0.3], [0.2, 0.5], [S, 0.16], [S + 0.12, 0], [S, -0.14], [0.1, -0.24]];
    const inside = (p: number[][], x: number, y: number) => p.reduce((hit, [ax, ay], i) => { const [bx, by] = p[(i + 1) % p.length]; return (ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !hit : hit; }, false);
    const local = (r: number, y: number, angle: number) => [Math.cos(angle) * r + Math.sin(angle) * y, Math.cos(angle) * y - Math.sin(angle) * r];
    for (let b = 0; b <= 6; b++) for (let k = 0; k <= 6; k++) {
      s.boom = limits.boom.min + ((limits.boom.max - limits.boom.min) * b) / 6; s.stick = limits.stick.min + ((limits.stick.max - limits.stick.min) * k) / 6;
      model.update(s);
      const pose = armPose(s, cfg);
      for (const mesh of up.children) {
        if (!(mesh instanceof THREE.InstancedMesh)) continue;
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, m); v.setFromMatrixPosition(m);
          const [bu, bv] = local(v.z - cfg.boomPivot.r, v.y - cfg.boomPivot.y, pose.boomAngle), [su, sv] = local(v.z - pose.stickPivot.r, v.y - pose.stickPivot.y, pose.stickAngle);
          const at = `${mesh.name} 第 ${i} 段,大臂 ${s.boom.toFixed(2)} 小臂 ${s.stick.toFixed(2)}`;
          expect(Math.abs(v.x) < 0.225 && inside(boom, bu, bv), `${at} 穿進大臂`).toBe(false);
          expect(Math.abs(v.x) < 0.19 && inside(stick, su, sv), `${at} 穿進小臂`).toBe(false);
          expect(v.z < -0.3 && v.z > -2.2 && v.y < 2.35, `${at} 穿進引擎室`).toBe(false);
          // 不碰到插銷端面
          expect(Math.hypot(v.z - pose.stickPivot.r, v.y - pose.stickPivot.y), `${at} 碰到插銷`).toBeGreaterThan(0.15);
        }
      }
    }
  });
  it('細節合併繪製,網格數與三角形數有上限', () => {
    const { model } = fresh(), list = meshes(model.root);
    let tris = 0;
    for (const m of list) { const g = m.geometry; tris += ((g.index?.count ?? g.attributes.position.count) / 3) * (m instanceof THREE.InstancedMesh ? m.count : 1); }
    expect(list.length).toBeLessThan(80); expect(tris).toBeLessThan(145000);
  });
});

describe('破碎錘外觀', () => {
  const make = () => { const model = new BreakerModel(params.breaker, params.dig), s = { ...createBreaker(params.breaker), x: 0, z: 0, heading: 0 }; model.interior.group.removeFromParent(); model.update(s); return { model, s }; };
  const lowest = (root: THREE.Object3D) => { const v = new THREE.Vector3(), best = new THREE.Vector3(0, 99, 0); root.updateWorldMatrix(true, true); for (const m of meshes(root)) { if (m instanceof THREE.InstancedMesh) continue; const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); if (v.y < best.y) best.copy(v); } } return best; };
  it('鋼釺尖端就在模擬的敲擊點,任何姿勢都是;敲擊時會縮回再打出', () => {
    const { model, s } = make(), cfg = params.breaker;
    for (const [boom, stick] of [[0.4, 1.2], [0.7, 1.7], [0.2, 0.9]]) for (const swing of [0, 1.5]) {
      Object.assign(s, { boom, stick, swing }); s.bucket = Math.PI / 2 + (boom - stick); model.update(s); model.root.updateMatrixWorld(true);
      const tip = chiselTip(s, cfg), low = lowest(model['bucket']); expect(Math.hypot(low.x - tip.x, low.y - tip.y, low.z - tip.z)).toBeLessThan(0.03);
    }
    const rest = lowest(model['bucket']).y; Object.assign(s, { power: 1, touching: true, strokes: 3 }); model.update(s); model.root.updateMatrixWorld(true); expect(lowest(model['bucket']).y - rest).toBeGreaterThan(0.05);
    s.strokes = 3.25; model.update(s); model.root.updateMatrixWorld(true); expect(lowest(model['bucket']).y).toBeCloseTo(rest, 3);
  });
  it('沒有懸空的零件;網格與三角形有上限;油管在各姿勢都是有限值', () => {
    const { model, s } = make(), { limits } = params.breaker; 
    // 機身與挖土機共用,只看多出來的;挖土機的駕駛艙座椅等另由外殼遮住
    const base = new ExcavatorModel(params.excavator, params.dig); base.interior.group.removeFromParent(); base.update({ ...createExcavator(params.excavator), x: 0, z: 0, heading: 0 });
    const known = loose(base.root, 99); expect(loose(model.root, 99).filter((v) => !known.includes(v))).toEqual([]);
    let tris = 0; const list = meshes(model.root); for (const m of list) tris += ((m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3) * (m instanceof THREE.InstancedMesh ? m.count : 1);
    expect(list.length).toBeLessThan(80); expect(tris).toBeLessThan(145000);
    for (const b of [limits.bucket.min, 0, limits.bucket.max]) for (const k of [limits.stick.min, limits.stick.max]) { Object.assign(s, { bucket: b, stick: k }); model.update(s); for (const m of meshes(model.root)) if (m instanceof THREE.InstancedMesh) expect(Array.from(m.instanceMatrix.array).every(Number.isFinite)).toBe(true); }
  });
});

describe('吊車與吊物外觀', () => {
  const make = () => { const model = new CraneModel(params.crane, params.excavator, params.dig), s = { ...createCrane(params.crane), x: 0, z: 0, heading: 0 }; plumb(s, params.crane); model.interior.group.removeFromParent(); model.update(s); model.root.updateMatrixWorld(true); return { model, s }; };
  it('輪胎著地、滑輪在模擬的臂端、鋼索接到吊鉤,任何姿勢都是', () => {
    const { model, s } = make(), { limits } = params.crane;
    for (const [boom, extend, swing] of [[limits.boom.min, limits.extend.min, 0], [0.9, 12, 1.2], [limits.boom.max, limits.extend.max, -2]]) {
      Object.assign(s, { boom, extend, swing, rope: 5 }); plumb(s, params.crane); s.hookX += 0.6; model.update(s); model.root.updateMatrixWorld(true); const tip = boomTip(s, params.crane);
      const head = new THREE.Vector3(0, 0, 7.6).applyMatrix4(model['sections'][2].matrixWorld); expect(head.distanceTo(new THREE.Vector3(tip.x, tip.y, tip.z))).toBeLessThan(0.02);
      for (const r of model['ropes']) { const a = new THREE.Vector3().applyMatrix4(r.matrixWorld), b = new THREE.Vector3(0, 0, 1).applyMatrix4(r.matrixWorld); expect(a.distanceTo(head)).toBeLessThan(0.25); expect(b.distanceTo(new THREE.Vector3(s.hookX, s.hookY, s.hookZ))).toBeLessThan(0.85); }
    }
    const box = new THREE.Box3().setFromObject(model['body']); expect(box.min.y).toBeGreaterThan(-0.05); expect(box.min.y).toBeLessThan(0.03);
  });
  it('沒有懸空的零件;網格與三角形有上限', () => {
    const { model } = make(), base = new ExcavatorModel(params.excavator, params.dig); base.interior.group.removeFromParent(); base.update({ ...createExcavator(params.excavator), x: 0, z: 0, heading: 0 });
    // 駕駛艙外殼與挖土機共用,位置不同,只比大小
    const size = (v: string) => v.split('大小')[1], known = loose(base.root, 99).map(size); expect(loose(model.root, 99).filter((v) => !known.includes(size(v)))).toEqual([]);
    let tris = 0; const list = meshes(model.root); for (const m of list) tris += ((m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3) * (m instanceof THREE.InstancedMesh ? m.count : 1); expect(list.length).toBeLessThan(80); expect(tris).toBeLessThan(145000);
  });
  it('水管與鋼梁的大小和模擬一致;吊著時才有吊索', () => {
    const s = new Site(params, 0.5), mesh = new CargoMesh(params, s.yard.items); mesh.update(s.yard.items, -1, { x: 0, y: 0, z: 0 }); expect(mesh['legs'].visible).toBe(false);
    for (const [k, a] of [[0, params.cargo.pipe], [1, params.cargo.beam]] as const) { const g = mesh['kinds'][k].geometry; g.computeBoundingBox(); const b = g.boundingBox!; expect(b.max.z).toBeCloseTo(a.half, 3); expect(b.max.y).toBeCloseTo(a.radius + a.tall, 3); expect(b.max.x).toBeCloseTo(a.radius + a.flat, 3); }
    mesh.update(s.yard.items, 5, { x: 0, y: 4, z: 0 }); expect(mesh['legs'].visible).toBe(true); expect(mesh['loops'].map((l) => l.visible)).toEqual([false, true]);
  });
});

describe('推土機、裝載機、卡車外觀', () => {
  const home = { x: 0, z: 0 }, v = new THREE.Vector3();
  /** 逐點走訪世界座標 */
  const points = (root: THREE.Object3D, visit: (p: THREE.Vector3) => void) => {
    root.updateMatrixWorld(true);
    for (const m of meshes(root)) { if (m instanceof THREE.InstancedMesh) continue; const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) visit(v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld)); }
  };
  const bounds = (root: THREE.Object3D) => { const b = new THREE.Box3(); points(root, (p) => b.expandByPoint(p)); return b; };
  const nearest = (root: THREE.Object3D, at: { x: number; y: number; z: number }) => { let d = Infinity; points(root, (p) => { d = Math.min(d, Math.hypot(p.x - at.x, p.y - at.y, p.z - at.z)); }); return d; };
  const finite = (root: THREE.Object3D) => { root.updateMatrixWorld(true); return meshes(root).every((m) => m.matrixWorld.elements.every(Number.isFinite)); };
  const dozer = { model: new DozerModel(params.dozer), s: { ...createDozer(params.dozer), ...home } }, loader = { model: new LoaderModel(params.loader), s: { ...createLoader(params.loader), ...home } }, truck = { model: new TruckModel(params.truck), s: { ...createTruck(params.truck), ...home } };
  const roller = { model: new RollerModel(params.roller), s: { ...createRoller(params.roller), ...home } };
  const grader = { model: new GraderModel(params.grader), s: { ...createGrader(params.grader), ...home } };
  const tanker = { model: new TankerModel(params.tanker), s: { ...createTanker(params.tanker), ...home } };
  // 內裝只在駕駛艙視角顯示,由 cabs.test.ts 檢查
  for (const m of [dozer.model, loader.model, truck.model, roller.model, grader.model, tanker.model]) m.interior.group.removeFromParent();

  it('外框不超出原本的尺寸', () => {
    dozer.model.update(dozer.s); loader.model.update(loader.s); truck.model.update(truck.s);
    // 舊模型量得的左右半寬、車尾與最高點;車頂燈與警示燈允許高出 20 公分
    for (const [m, half, back, front, top] of [[dozer.model, 1.725, -1.81, 2.55, 2.95], [loader.model, 1.36, -3.21, 4.7, 3.08], [truck.model, 1.47, -3.42, 3.95, 2.9]] as const) {
      const b = bounds(m.root);
      expect(b.max.x).toBeLessThanOrEqual(half + 0.03); expect(-b.min.x).toBeLessThanOrEqual(half + 0.03);
      expect(b.min.z).toBeGreaterThanOrEqual(back - 0.03); expect(b.max.z).toBeLessThanOrEqual(front + 0.01); expect(b.max.y).toBeLessThanOrEqual(top + 0.2); expect(b.min.y).toBeGreaterThan(-0.02);
    }
  });
  it('刀刃與斗刃仍在模擬的位置', () => {
    const { blade } = params.dozer, { limits } = params.loader;
    for (const lift of [blade.min, 0, blade.max]) {
      Object.assign(dozer.s, { lift }); dozer.model.update(dozer.s);
      const e = bladeEdge(dozer.s, params.dozer); expect(nearest(dozer.model.root, e.left)).toBeLessThan(0.06); expect(nearest(dozer.model.root, e.right)).toBeLessThan(0.06);
    }
    for (const arm of [limits.arm.min, 0, limits.arm.max]) for (const tilt of [limits.tilt.min, 0, limits.tilt.max]) {
      Object.assign(loader.s, { arm, tilt }); loader.model.update(loader.s);
      const e = loaderLip(loader.s, params.loader); expect(nearest(loader.model.root, e.left)).toBeLessThan(0.06); expect(nearest(loader.model.root, e.right)).toBeLessThan(0.06);
      expect(finite(loader.model.root)).toBe(true);
    }
  });
  const groups = (root: THREE.Object3D) => root.children.filter((c): c is THREE.Group => c instanceof THREE.Group);
  it('裝載機全部角度:臂端留在鏟斗轉軸上,臂身不穿進斗內', () => {
    const { arm: A, tilt: T } = params.loader.limits, [, arm, bucket] = groups(loader.model.root), back = new THREE.Matrix4(), ray = new THREE.Raycaster();
    for (let j = 0; j <= 6; j++) for (let k = 0; k <= 8; k++) {
      Object.assign(loader.s, { arm: A.min + ((A.max - A.min) * j) / 6, tilt: T.min + ((T.max - T.min) * k) / 8 }); loader.model.update(loader.s);
      loader.model.root.updateMatrixWorld(true); back.copy(bucket.matrixWorld).invert();
      let deep = -Infinity, tip = 0;
      points(arm, (p) => {
        const q = p.clone().applyMatrix4(back), r = Math.hypot(q.y, q.z);
        if (r < 0.11) tip++;
        // 斗的高度範圍內,臂身必須在凹槽底板的後方
        if (q.y > -0.17 && q.y < 0.86) deep = Math.max(deep, q.z);
      });
      expect(tip).toBeGreaterThan(50); expect(deep).toBeLessThan(0.15);
      // 從臂端沿插銷往兩側,20 公分內必須碰到鏟斗的插銷座
      for (const x of [-0.62, 0.62]) for (const side of [-1, 1]) {
        ray.set(new THREE.Vector3(x, 0.07, 0).applyMatrix4(bucket.matrixWorld), new THREE.Vector3(side, 0, 0).transformDirection(bucket.matrixWorld)); ray.far = 0.2;
        expect(ray.intersectObject(bucket, true).length).toBeGreaterThan(0);
      }
    }
  });
  it('推土機升刀油壓缸:缸筒比最短行程短,不會穿出刀面', () => {
    const { min, max } = params.dozer.blade, rams = groups(dozer.model.root).slice(-2);
    for (let i = 0; i <= 10; i++) {
      Object.assign(dozer.s, { lift: min + ((max - min) * i) / 10 }); dozer.model.update(dozer.s);
      for (const r of rams) {
        const long = meshes(r).filter((m) => m.parent === r), shaft = long.find((m) => m.scale.z !== 1)!; let barrel = 0;
        for (const m of long) if (m !== shaft) { m.geometry.computeBoundingBox(); barrel = Math.max(barrel, m.geometry.boundingBox!.max.z); }
        expect(barrel).toBeGreaterThan(0.2); expect(barrel).toBeLessThan(shaft.scale.z - 0.03);
      }
    }
  });
  it('前進時輪子往前滾、履帶接地段往後走', () => {
    for (const { model, s, count } of [{ ...loader, count: 4 }, { ...truck, count: 6 }]) {
      Object.assign(s, { travel: 0.1, steer: 0 }); model.update(s as never); model.root.updateMatrixWorld(true);
      for (const hub of groups(model.root).slice(-count)) expect(new THREE.Vector3(0, 1, 0).transformDirection(hub.children[0].matrixWorld).z).toBeGreaterThan(0.05);
    }
    const shoes = () => { const m = new THREE.Matrix4(), out: THREE.Vector3[] = []; dozer.model.root.traverse((o) => { if (o instanceof THREE.InstancedMesh && !out.length) for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m); out.push(new THREE.Vector3().setFromMatrixPosition(m)); } }); return out; };
    Object.assign(dozer.s, { trackL: 0, trackR: 0 }); dozer.model.update(dozer.s); const before = shoes();
    Object.assign(dozer.s, { trackL: 0.05, trackR: 0.05 }); dozer.model.update(dozer.s); const after = shoes();
    const low = Math.min(...before.map((p) => p.y)); let seen = 0;
    before.forEach((p, i) => { if (p.y < low + 0.01 && Math.abs(p.z) < 1) { seen++; expect(after[i].z).toBeLessThan(p.z - 0.03); } });
    expect(seen).toBeGreaterThan(4);
  });
  it('裝載機任何載量的土都不穿出斗殼', () => {
    const bucket = groups(loader.model.root)[2], load = bucket.children[bucket.children.length - 1] as SoilLoad, soil = load.surface, shell: THREE.Object3D[] = [], ray = new THREE.Raycaster(), p = soil.geometry.attributes.position;
    const { capacity } = params.loader.bucket; let leaks = 0; for (const c of bucket.children) if (c !== load) c.traverse((o) => { if (o instanceof THREE.Mesh) shell.push(o); }); const inward = new THREE.Vector3(0, 0.05, 0.05);
    for (const f of [0.021, 0.05, 0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 1]) for (const lean of [-0.8, 0, 0.7]) {
      // 先讓土隨鏟斗傾斜塌到一邊,再放平檢查
      Object.assign(loader.s, { arm: 0, tilt: lean, load: f * capacity }); loader.model.update(loader.s); loader.s.tilt = 0; loader.model.update(loader.s); loader.model.root.updateMatrixWorld(true);
      const shown = new Set(soil.geometry.index!.array.slice(0, soil.geometry.drawRange.count));
      for (let i = 0; i < p.count; i++) {
        if (!shown.has(i)) continue;
        if (![0.2, 0.62, 1.05].some((x) => Math.abs(Math.abs(p.getX(i)) - x) < 0.05) || p.getZ(i) > 0.5 || p.getY(i) + load.position.y > 0.8) continue;
        // 取中央、凹槽與兩側三帶。高過斗緣的土不算;其餘從土面每一點往後、往下看,都必須先碰到斗殼內側;起點往斗內退 5 公分,嵌在鋼板厚度裡不算穿出
        for (const d of [[0, 0, -1], [0, -1, 0]] as const) { const dir = new THREE.Vector3(...d); ray.set(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(soil.matrixWorld).add(inward), dir); ray.far = 1.5; const hit = shell.findIndex((c) => ray.intersectObject(c, false).length); if (hit < 0) leaks++; else if (hit) shell.unshift(...shell.splice(hit, 1)); }
      }
    }
    expect(leaks).toBe(0);
  }, 30000);
  it('沒有懸空的零件', () => {
    Object.assign(dozer.s, { lift: 0 }); dozer.model.update(dozer.s);
    Object.assign(loader.s, { arm: -0.3, tilt: 0, load: 0 }); loader.model.update(loader.s);
    Object.assign(truck.s, { bed: 0, load: 0 }); truck.model.update(truck.s);
    Object.assign(roller.s, { steer: 0, travel: 0 }); roller.model.update(roller.s); grader.model.update(grader.s); tanker.model.update(tanker.s);
    for (const [name, root] of [['推土機', dozer.model.root], ['裝載機', loader.model.root], ['卡車', truck.model.root], ['壓路機', roller.model.root], ['平地機', grader.model.root], ['灑水車', tanker.model.root]] as const) expect({ name, loose: loose(root) }).toEqual({ name, loose: [] });
  });
  it('壓路機:鋼輪貼地且位置與模擬相同,往前滾;任何轉角前段都不穿進車身', () => {
    const { model, s } = roller, front = model['front'], drum = model['drum'], { radius, width } = params.roller.drum;
    for (const steer of [-params.roller.maxSteer, 0, params.roller.maxSteer]) {
      Object.assign(s, { steer, travel: 0, buzz: 0 }); model.update(s); expect(finite(model.root)).toBe(true);
      const at = drumContact(s, params.roller), c = new THREE.Vector3(); drum.getWorldPosition(c);
      expect(Math.hypot(c.x - at.x, c.z - at.z)).toBeLessThan(0.001); expect(c.y).toBeCloseTo(radius, 5);
      const b = bounds(drum); expect(b.min.y).toBeGreaterThan(-0.01); expect(b.min.y).toBeLessThan(0.01);
      // 前段轉到底也不碰到梯子、踏板與駕駛艙;折點附近的接頭在車架下方,不列入
      let hit = 0; points(front, (p) => { if (Math.hypot(p.x, p.z - params.roller.hitch) > 0.55 && Math.abs(p.x) < 0.96 && p.z < -0.07) hit++; }); expect(hit).toBe(0);
    }
    Object.assign(s, { steer: 0, travel: 0.1 }); model.update(s); model.root.updateMatrixWorld(true);
    expect(new THREE.Vector3(0, 1, 0).transformDirection(drum.matrixWorld).z).toBeGreaterThan(0.05);
    for (const w of model['wheels']) expect(new THREE.Vector3(0, 1, 0).transformDirection(w.matrixWorld).z).toBeGreaterThan(0.05);
    const b = bounds(model.root); expect(b.max.x).toBeLessThan(width / 2 + 0.35); expect(b.min.z).toBeGreaterThan(-3.2); expect(b.max.z).toBeLessThan(2.45); expect(b.max.y).toBeLessThan(3.3);
  });
  it('平地機:刀刃位置與模擬相同;任何高度、斜角與轉向,刮刀都不碰輪胎、車架和地面以下', () => {
    const { model, s } = grader, { blade, maxSteer, wheelRadius } = params.grader, cut = model['blade'], tyres = model['wheels'];
    const near = (at: THREE.Vector3, o: THREE.Object3D) => { const c = o.getWorldPosition(new THREE.Vector3()), q = o.getWorldQuaternion(new THREE.Quaternion()).invert(), d = at.clone().sub(c).applyQuaternion(q); return Math.abs(d.x) < 0.21 && Math.hypot(d.y, d.z) < wheelRadius; };
    for (const lift of [blade.min, 0, blade.max]) for (const k of [-1, 0, 1]) for (const steer of [-maxSteer, 0, maxSteer]) {
      Object.assign(s, { lift, angle: k * blade.maxAngle, steer, travel: 0 }); model.update(s); expect(finite(model.root)).toBe(true);
      const e = moldboardEdge(s, params.grader); expect(nearest(cut, e.left)).toBeLessThan(0.06); expect(nearest(cut, e.right)).toBeLessThan(0.06);
      expect(bounds(cut).min.y).toBeGreaterThan(lift - 0.02);
      let hit = 0; points(cut, (p) => { const v = new THREE.Vector3(p.x, p.y, p.z); if (tyres.some((w) => near(v, w)) || v.y > 1.45) hit++; }); expect({ lift, k, steer, hit }).toEqual({ lift, k, steer, hit: 0 });
    }
    Object.assign(s, { lift: 0, angle: 0, steer: 0.4, travel: 0.1 }); model.update(s); model.root.updateMatrixWorld(true);
    // 往左轉時前輪朝左、往前滾;六輪都貼地
    for (const w of tyres) { expect(new THREE.Vector3(0, 1, 0).transformDirection(w.matrixWorld).z).toBeGreaterThan(0.05); expect(bounds(w).min.y).toBeGreaterThan(-0.06); expect(bounds(w).min.y).toBeLessThan(0.02); }
    for (const n of model['knuckles']) expect(new THREE.Vector3(0, 0, 1).transformDirection(n.matrixWorld).x).toBeGreaterThan(0.3);
    Object.assign(s, { steer: 0, travel: 0, lift: blade.max }); model.update(s);
    const b = bounds(model.root); expect(b.min.z).toBeGreaterThan(-4.4); expect(b.max.z).toBeLessThan(3.4); expect(b.max.y).toBeLessThan(3.3); expect(Math.max(b.max.x, -b.min.x)).toBeLessThan(1.95);
  });
  it('灑水車:外框在避讓範圍內,前輪轉到底不碰車身,六輪貼地;水只在灑的時候出現', () => {
    const { model, s } = tanker, { maxSteer, halfWidth } = params.tanker, water = model['spray'].mesh;
    Object.assign(s, { flow: 0, steer: 0, travel: 0 }); model.update(s); expect(water.visible).toBe(false);
    const holder = water.parent!; water.removeFromParent();
    const b = bounds(model.root); expect(b.min.z).toBeGreaterThan(-3.75); expect(b.max.z).toBeLessThan(3.96); expect(Math.max(b.max.x, -b.min.x)).toBeLessThan(1.5); expect(b.max.y).toBeLessThan(3.15); expect(b.min.y).toBeGreaterThan(-0.02);
    for (const steer of [-maxSteer, maxSteer]) { Object.assign(s, { steer, travel: 0.1 }); model.update(s); expect(finite(model.root)).toBe(true); expect(Math.max(bounds(model.root).max.x, -bounds(model.root).min.x)).toBeLessThan(halfWidth + 0.2); }
    holder.add(water); Object.assign(s, { flow: 1, steer: 0 }); model.update(s); expect(water.visible).toBe(true); Object.assign(s, { flow: 0 }); model.update(s); water.removeFromParent();
  });
  it('車斗往上升、尾門保持近乎垂直;土留在斗內', () => {
    const { bed } = params.truck, tub = groups(truck.model.root)[1], [gate, soil] = [tub.children.find((c) => c instanceof THREE.Group)!, tub.children[tub.children.length - 1]];
    Object.assign(truck.s, { bed: 0, load: bed.capacity, steer: 0 }); truck.model.update(truck.s);
    const b = bounds(soil); expect(b.max.x).toBeLessThanOrEqual(bed.width / 2); expect(-b.min.x).toBeLessThanOrEqual(bed.width / 2); expect(b.min.z).toBeGreaterThanOrEqual(bed.hinge.r); expect(b.max.z).toBeLessThanOrEqual(bed.hinge.r + bed.length);
    const flat = bounds(tub).max.y;
    Object.assign(truck.s, { bed: bed.maxAngle }); truck.model.update(truck.s); truck.model.root.updateMatrixWorld(true);
    expect(bounds(tub).max.y).toBeGreaterThan(flat + 2);
    expect(new THREE.Vector3(0, 1, 0).transformDirection(gate.matrixWorld).y).toBeGreaterThan(0.9);
  });
  it('卡車在車斗任何角度、前輪任何轉角都正常;車斗升起不碰駕駛室', () => {
    const { bed, maxSteer, cabRear } = params.truck, tub = truck.model.root.children.filter((c) => c instanceof THREE.Group)[1];
    for (const steer of [-maxSteer, maxSteer]) for (const angle of [0, 0.02, 0.4, bed.maxAngle]) {
      Object.assign(truck.s, { steer, bed: angle, load: bed.capacity, travel: angle * 90 }); truck.model.update(truck.s);
      expect(finite(truck.model.root)).toBe(true); expect(bounds(tub).max.z).toBeLessThan(cabRear - 0.02);
    }
  });
  it('網格數與三角形數有上限', () => {
    for (const m of [dozer.model, loader.model, truck.model, roller.model, grader.model, tanker.model]) {
      let tris = 0; const list = meshes(m.root);
      for (const x of list) tris += ((x.geometry.index?.count ?? x.geometry.attributes.position.count) / 3) * (x instanceof THREE.InstancedMesh ? x.count : 1);
      expect(list.length).toBeLessThan(80); expect(tris).toBeLessThan(130000);
    }
  });
});
