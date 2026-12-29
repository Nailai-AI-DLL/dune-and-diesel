import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import type { TruckState } from '../sim/truck';
import { seat, shadows, steering, surfaces, wheel, type Skin } from './machineFittings';
import { SoilLoad } from './soilLoad';
import { finish } from './machinePaint';
import { TruckCab } from './truckCab';
import { block, Kit, pipe, rod, slab, soften } from './machineParts';
import { type P2 } from './parts';

const WHEEL = 0.5;
/** 底盤與駕駛室的尺寸;卡車與灑水車共用 */
export type TruckBody = Pick<Params['truck'], 'front' | 'rear' | 'halfWidth' | 'rearAxle' | 'wheelbase' | 'halfTrack' | 'cabRear' | 'cabHeight'>;

/** 車架、車軸、油箱、氣瓶、保險桿與尾燈 */
export function truckChassis(root: THREE.Object3D, s: Skin, cfg: TruckBody) {
  const k = new Kit(), { front, rear, halfWidth: hw, rearAxle, wheelbase, halfTrack } = cfg, len = front - rear - 0.4, mid = (front + rear) / 2;
  for (const a of [-1, 1]) k.add(s.frame, block(0.1, 0.28, len, 0.02), a * 0.4, 0.95, mid);
  for (let i = 0; i < 7; i++) k.add(s.frame, block(0.74, 0.18, 0.09, 0.02), 0, 0.93, rear + 0.35 + i * 0.95);
  k.add(s.frame, rod(0.05, 3.4, 'z', 12), 0, 0.72, 0.3);
  for (const z of [rearAxle - 0.58, rearAxle + 0.58, rearAxle + wheelbase]) {
    k.add(s.frame, rod(0.075, 2 * halfTrack + 0.1, 'x', 16), 0, WHEEL, z);
    if (z < 0) k.add(s.frame, rod(0.19, 0.3, 'x', 20), 0, WHEEL, z);
    for (const a of [-1, 1]) for (let i = 0; i < 4; i++) k.add(s.frame, block(0.09, 0.025, 1.0 - i * 0.18, 0.006), a * 0.62, 0.6 + i * 0.028, z);
    // 車軸與鋼板彈簧的夾座、彈簧兩端的吊耳
    for (const a of [-1, 1]) k.add(s.frame, block(0.13, 0.16, 0.15, 0.015), a * 0.62, 0.55, z);
    for (const a of [-1, 1]) for (const e of [-0.47, 0.47]) k.add(s.frame, block(0.22, 0.3, 0.05, 0.012), a * 0.53, 0.74, z + e);
  }
  // 左側油箱、右側電瓶箱與氣瓶
  k.add(s.pin, block(0.48, 0.5, 1.0, 0.14), hw - 0.35, 0.8, 0.75).add(s.trim, rod(0.06, 0.05, 'y', 16), hw - 0.35, 1.07, 1.05);
  for (const z of [0.45, 1.05]) k.add(s.trim, block(0.5, 0.52, 0.05, 0.15), hw - 0.35, 0.8, z);
  k.add(s.dark, block(0.46, 0.44, 0.5, 0.04), 0.35 - hw, 0.83, 1.0).add(s.pin, rod(0.11, 0.42, 'z', 20), 0.35 - hw - 0.1, 0.72, 0.45).add(s.pin, rod(0.11, 0.42, 'z', 20), 0.35 - hw + 0.13, 0.72, 0.45);
  // 油箱、電瓶箱與氣瓶掛在縱樑上的托架
  for (const z of [0.45, 1.05]) k.add(s.frame, block(0.34, 0.12, 0.08, 0.015), 0.59, 0.95, z);
  for (const z of [0.85, 1.15]) k.add(s.frame, block(0.34, 0.12, 0.08, 0.015), -0.59, 0.95, z);
  for (const z of [0.33, 0.57]) k.add(s.frame, block(0.72, 0.05, 0.05, 0.01), -0.79, 0.845, z);
  // 後輪上方葉子板、擋泥片
  for (const a of [-1, 1]) {
    k.add(s.dark, block(0.34, 0.02, 1.95, 0.008), a * halfTrack, 1.06, rearAxle);
    for (const z of [-0.85, 0, 0.85]) k.add(s.frame, block(0.72, 0.035, 0.05, 0.01), a * 0.78, 1.04, rearAxle + z);
    k.add(s.rubber, block(0.36, 0.5, 0.02, 0.008), a * halfTrack, 0.68, rearAxle - 1.18).add(s.dark, block(0.82, 0.03, 0.04, 0.01), a * 0.82, 0.94, rearAxle - 1.18);
    k.add(s.trim, block(0.3, 0.11, 0.05, 0.015), a * 0.68, 0.92, rear + 0.17).add(s.red, block(0.15, 0.08, 0.03, 0.01), a * 0.74, 0.92, rear + 0.14).add(s.amber, block(0.08, 0.08, 0.03, 0.01), a * 0.6, 0.92, rear + 0.14);
    // 頭燈與保險桿
    k.add(s.frame, block(0.1, 0.3, 0.14, 0.015), a * 0.4, 0.8, front - 0.25);
    k.add(s.trim, block(0.42, 0.24, 0.06, 0.03), a * 0.9, 1.05, front - 0.015).add(s.lamp, block(0.2, 0.16, 0.04, 0.03), a * 0.98, 1.05, front + 0.012).add(s.amber, block(0.1, 0.16, 0.04, 0.02), a * 0.78, 1.05, front + 0.01);
    k.add(s.lamp, rod(0.055, 0.03, 'z', 16), a * 0.75, 0.6, front + 0.01).add(s.pin, block(0.09, 0.12, 0.05, 0.02), a * 0.4, 0.56, front + 0.01);
    // 登車踏板與吊架
    for (const z of [3.235, 3.605]) k.add(s.dark, block(0.05, 0.48, 0.03, 0.008), a * (hw - 0.1), 0.635, z);
    for (const y of [0.42, 0.72]) k.add(s.dark, block(0.22, 0.04, 0.4, 0.012), a * (hw - 0.12), y, 3.42).add(s.pin, block(0.18, 0.012, 0.3, 0.004), a * (hw - 0.12), y + 0.022, 3.42);
  }
  k.add(s.dark, block(2 * hw, 0.34, 0.24, 0.05), 0, 0.6, front - 0.12).add(s.hazard, block(0.9, 0.09, 0.02, 0.006), 0, 0.72, front);
  k.add(s.frame, block(1.5, 0.12, 0.1, 0.02), 0, 0.92, rear + 0.22);
  // 駕駛室後方的排氣管與進氣筒
  k.add(s.dark, rod(0.12, 0.8, 'y', 24), -1.0, 1.5, 1.7).add(s.pin, rod(0.06, 1.0, 'y', 20), -1.0, 2.35, 1.7);
  k.add(s.dark, rod(0.14, 0.5, 'y', 24), 1.0, 1.6, 1.7).add(s.dark, rod(0.06, 0.6, 'y', 16), 1.0, 2.1, 1.7).add(s.dark, rod(0.12, 0.14, 'y', 20), 1.0, 2.45, 1.7);
  // 托架鎖在駕駛室後壁,排氣管由車架下方接上來
  for (const x of [-1, 1]) for (const y of [1.42, 1.78]) k.add(s.frame, block(0.14, 0.05, 0.26, 0.01), x, y, 1.82);
  k.add(s.dark, pipe([[-1, 1.15, 1.7], [-1, 1.0, 1.7], [-0.8, 0.9, 1.7], [-0.4, 0.88, 1.7]], 0.05)).add(s.dark, pipe([[1, 1.4, 1.7], [1, 1.15, 1.7], [0.8, 1.02, 1.7], [0.4, 0.98, 1.7]], 0.05));
  k.into(root);
}

/** 駕駛室:原點與車身相同 */
export function truckCabin(cab: THREE.Object3D, s: Skin, cfg: TruckBody) {
  const k = new Kit(), { front, cabRear: r, cabHeight: H, halfWidth: hw, rearAxle, wheelbase } = cfg, w = hw - 0.05, axle = rearAxle + wheelbase;
  // 側板:輪拱、車門與後窗一體開孔
  const arch: P2[] = Array.from({ length: 13 }, (_, i) => { const t = Math.PI * (1 - i / 12); return [axle + Math.cos(t) * 0.62, Math.max(0.84, WHEEL + Math.sin(t) * 0.62)]; });
  const outline: P2[] = [[r, 0.84], ...arch.filter(([u]) => u > r + 0.02), [front - 0.02, 0.84], [front, 1.6], [front - 0.03, 1.72], [front - 0.2, H - 0.12], [front - 0.32, H - 0.04], [r + 0.1, H - 0.04], [r, H - 0.12]];
  const window1 = soften([[2.72, 1.78], [2.72, 2.62], [front - 0.36, 2.62], [front - 0.2, 1.86], [front - 0.24, 1.78]], 0.08).reverse(), window2 = soften([[r + 0.16, 1.78], [r + 0.16, 2.62], [2.52, 2.62], [2.52, 1.78]], 0.08).reverse();
  for (const a of [-1, 1]) {
    k.add(s.cab, slab(outline, 0.07, 0.015, [window1, window2]), a * (w - 0.035));
    // 車門:略微凸出的門板、門把、扶手
    k.add(s.cab, slab(soften([[2.68, 1.2], [2.68, 1.72], [front - 0.14, 1.72], [front - 0.12, 1.2]], 0.05), 0.025, 0.008), a * w).add(s.trim, block(0.03, 0.045, 0.16, 0.012), a * (w + 0.02), 1.62, 2.82);
    k.add(s.dark, pipe([[a * w, 1.45, 2.6], [a * (w + 0.05), 1.5, 2.6], [a * (w + 0.05), 2.45, 2.6], [a * w, 2.5, 2.6]], 0.014, false));
    k.add(s.trim, slab(arch.map(([u, v]): P2 => [u, v]).concat(arch.map(([u, v]): P2 => [axle + (u - axle) * 0.93, v - 0.035]).reverse()), 0.12, 0.01), a * (w - 0.03));
    k.add(s.glass, slab([[r + 0.1, 1.74], [r + 0.1, 2.68], [front - 0.32, 2.68], [front - 0.16, 1.74]], 0.01, 0.002), a * (w - 0.035));
    // 後視鏡
    k.add(s.trim, pipe([[a * (w - 0.02), 2.62, front - 0.28], [a * (w + 0.16), 2.6, front - 0.1], [a * (w + 0.16), 2.05, front - 0.1], [a * (w - 0.02), 1.95, front - 0.2]], 0.014, false));
    k.add(s.trim, block(0.12, 0.44, 0.2, 0.04), a * (w + 0.16), 2.3, front - 0.1).add(s.chrome, block(0.1, 0.36, 0.01, 0.003), a * (w + 0.16), 2.3, front - 0.203);
  }
  const wide = 2 * w - 0.14;
  // 車頭:面板、水箱罩、擋風玻璃、雨刷、遮陽板
  k.add(s.cab, slab(soften([[front - 0.08, 0.84], [front - 0.08, 1.74], [front - 0.03, 1.72], [front, 1.6], [front - 0.02, 0.84]], 0.02), wide + 0.02, 0.012));
  k.add(s.trim, block(1.16, 0.5, 0.03, 0.02), 0, 1.26, front - 0.005);
  for (let i = 0; i < 6; i++) k.add(s.dark, block(1.1, 0.035, 0.035, 0.01), 0, 1.06 + i * 0.08, front + 0.004);
  k.add(s.glass, slab([[front - 0.055, 1.72], [front - 0.225, H - 0.14], [front - 0.215, H - 0.14], [front - 0.043, 1.72]], wide, 0.002));
  k.add(s.trim, slab([[front - 0.24, H - 0.18], [front - 0.24, H - 0.1], [front - 0.17, H - 0.1], [front - 0.16, H - 0.18]], wide, 0.008)).add(s.trim, block(wide * 0.96, 0.03, 0.22, 0.012), 0, H - 0.12, front - 0.12, {});
  for (const x of [-0.45, 0.45]) k.add(s.trim, pipe([[x, 1.76, front - 0.03], [x + 0.3, 1.86, front - 0.045], [x + 0.62, 1.95, front - 0.065]], 0.01));
  // 車頂、後壁、底板
  k.add(s.cab, block(2 * w, 0.1, front - r - 0.24, 0.045), 0, H - 0.06, (front + r) / 2 - 0.1).add(s.cab, block(wide, 0.95, 0.07, 0.02), 0, 1.32, r + 0.05).add(s.cab, block(wide, 0.18, 0.07, 0.02), 0, H - 0.18, r + 0.05);
  k.add(s.glass, block(wide, 1.0, 0.012, 0.002), 0, 2.25, r + 0.05).add(s.cab, block(0.1, 1.0, 0.07, 0.02), 0, 2.25, r + 0.05).add(s.frame, block(wide, 0.06, front - r - 0.15, 0.02), 0, 1.15, (front + r) / 2);
  for (const x of [-0.8, -0.4, 0, 0.4, 0.8]) k.add(s.amber, block(0.1, 0.05, 0.06, 0.02), x, H, front - 0.4);
  // 內裝
  for (const x of [-0.6, 0.6]) seat(k, s, x, 1.62, 2.72);
  k.add(s.trim, block(wide - 0.02, 0.24, 0.36, 0.07), 0, 1.68, front - 0.26).add(s.trim, block(0.34, 0.34, 0.7, 0.05), 0, 1.33, 2.85);
  steering(k, s, 0.6, 1.98, 3.18); k.add(s.trim, block(0.1, 0.1, 0.22, 0.02), 0.6, 1.57, 3.45);
  k.into(cab);
}
/** 三軸車輪:前軸轉向,後方兩軸 */
export class TruckWheels {
  private wheels: { hub: THREE.Group; spin: THREE.Object3D; steers: boolean }[] = [];
  constructor(root: THREE.Object3D, s: Skin, rim: THREE.Material, cfg: TruckBody) {
    for (const [z, steers] of [[cfg.rearAxle + cfg.wheelbase, true], [cfg.rearAxle + 0.58, false], [cfg.rearAxle - 0.58, false]] as const)
      for (const side of [-1, 1]) {
        const hub = new THREE.Group(), spin = wheel({ radius: WHEEL, width: 0.34, rim: 0.29, outer: side, chunky: false }, s, rim);
        hub.position.set(side * cfg.halfTrack, WHEEL, z);
        hub.add(spin);
        root.add(hub);
        this.wheels.push({ hub, spin, steers });
      }
  }
  update(steer: number, travel: number) { for (const w of this.wheels) { if (w.steers) w.hub.rotation.y = steer; w.spin.rotation.x = travel / WHEEL; } }
}

/** 傾卸卡車:駕駛室、可升起的車斗、三軸車輪。 */
export class TruckModel {
  readonly root = new THREE.Group();
  readonly eye = new THREE.Object3D();
  private bed = new THREE.Group();
  private gate = new THREE.Group();
  private soil: SoilLoad;
  private wheels: TruckWheels;
  private ram = new THREE.Group();
  private cab = new THREE.Group();
  /** 坐進去才顯示的內裝 */ readonly interior: TruckCab;

  constructor(private cfg: Params['truck']) {
    const s = surfaces({ paint: 0xe2dccd, body: [1.5, 0.6], cab: [1.55, 0.6] }), { bed } = cfg, L = bed.length, W = bed.width;
    const grey = finish({ color: 0x7f8486, roughness: 0.6, mud: [0.55, -0.35], dust: 0.45, wear: 0.7 }), rim = finish({ color: 0xa9a69c, roughness: 0.5, dust: 0.6, wear: 0.4, even: true });
    truckChassis(this.root, s, cfg); truckCabin(this.cab, s, cfg);
    this.bed.position.set(0, bed.hinge.y, bed.hinge.r);
    this.tub(s, grey);
    // 土堆:側面輪廓中央隆起,高度依載量縮放
    this.soil = new SoilLoad({ exposed: [[0.03, 0.62], [L * 0.2, 1.1], [L * 0.45, 1.3], [L * 0.7, 1.22], [L - 0.05, 0.8]], back: [[0.03, 0], [L - 0.05, 0]], width: W - 0.02, shoulder: 0.74, clods: 420 });
    this.bed.add(this.gate, this.soil);
    [0.115, 0.095, 0.075, 0.055].forEach((r, i) => {
      const k = new Kit();
      k.add(i ? s.chrome : s.ram, rod(r, 1, 'z', 20, 0.004), 0, 0, 0.5).add(s.ram, rod(r + 0.012, 0.05, 'z', 20, 0.004), 0, 0, 0.975);
      const g = new THREE.Group(); k.into(g); this.ram.add(g);
    });
    this.root.add(this.cab, this.eye, this.bed, this.ram);
    this.wheels = new TruckWheels(this.root, s, rim, cfg);
    shadows(this.root, s);
    this.interior = new TruckCab(cfg);
    this.interior.group.position.copy(this.cab.position); this.interior.group.visible = false;
    this.eye.position.copy(this.cab.position).add(this.interior.eye);
    this.root.add(this.interior.group);
  }

  /** 車斗:原點在後方轉軸;內側磨亮、外側上漆 */
  private tub(s: Skin, grey: THREE.Material) {
    const k = new Kit(), { length: L, wall: H, width: W } = this.cfg.bed;
    k.add(grey, block(W + 0.2, 0.08, L + 0.1, 0.02), 0, -0.08, L / 2).add(s.steel, block(W, 0.04, L, 0.008), 0, -0.02, L / 2);
    for (const a of [-1, 1]) {
      const x = a * (W / 2);
      k.add(grey, block(0.07, H, L, 0.015), x + a * 0.065, H / 2, L / 2).add(s.steel, block(0.03, H - 0.05, L, 0.008), x + a * 0.015, H / 2 - 0.02, L / 2);
      // 上緣框與直肋
      k.add(grey, block(0.15, 0.09, L + 0.04, 0.025), x + a * 0.08, H - 0.01, L / 2).add(grey, block(0.13, 0.1, L, 0.02), x + a * 0.08, -0.03, L / 2);
      for (let i = 0; i < 7; i++) k.add(grey, slab([[-0.055, 0.02], [-0.055, H - 0.05], [0.055, H - 0.05], [0.055, 0.02]], 0.06, 0.018), x + a * 0.125, 0, 0.18 + (i * (L - 0.36)) / 6);
      k.add(s.frame, block(0.1, 0.09, L - 0.3, 0.02), a * 0.4, -0.155, L / 2 + 0.1);
      k.add(s.pin, rod(0.05, 0.2, 'x', 16), x + a * 0.05, H, -0.02).add(s.red, block(0.02, 0.05, 0.12, 0.008), x + a * 0.158, H - 0.01, 0.5).add(s.amber, block(0.02, 0.05, 0.12, 0.008), x + a * 0.158, H - 0.01, L - 0.5);
    }
    // 前擋板
    k.add(grey, block(W + 0.2, H + 0.25, 0.06, 0.015), 0, (H + 0.25) / 2, L + 0.07).add(s.steel, block(W, H + 0.2, 0.04, 0.008), 0, (H + 0.2) / 2, L + 0.02).add(grey, block(W + 0.22, 0.09, 0.12, 0.025), 0, H + 0.22, L + 0.05);
    for (const x of [-0.75, -0.25, 0.25, 0.75]) k.add(grey, block(0.1, H + 0.1, 0.04, 0.012), x, (H + 0.1) / 2, L + 0.11);
    k.into(this.bed);
    // 尾門:掛在上緣轉軸
    this.gate.position.set(0, H, 0);
    k.add(grey, block(W + 0.18, H - 0.02, 0.05, 0.012), 0, -H / 2, -0.03).add(grey, block(W + 0.18, 0.08, 0.04, 0.012), 0, -0.06, -0.065).add(grey, block(W + 0.18, 0.08, 0.04, 0.012), 0, -H + 0.06, -0.065);
    for (const x of [-1.05, -0.52, 0, 0.52, 1.05]) k.add(grey, block(0.09, H - 0.1, 0.04, 0.012), x, -H / 2, -0.065);
    for (const x of [-0.79, 0.79]) k.add(s.hazard, block(0.4, 0.1, 0.015, 0.005), x, -H + 0.2, -0.06);
    k.into(this.gate);
  }

  /** 駕駛艙視角時,外部艙殼換成內裝 */
  setInterior(inside: boolean) { this.cab.visible = !inside; this.interior.group.visible = inside; }

  update(s: TruckState) {
    const { bed } = this.cfg;
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.set(-s.pitch, s.heading, s.roll, 'YXZ');
    this.bed.rotation.x = -s.bed;
    // 尾門隨車斗升起打開,保持近乎垂直
    this.gate.rotation.x = Math.min(1.2, s.bed * 1.25);
    const fill = Math.min(1, s.load / bed.capacity);
    this.soil.set(fill, s.mix, s.bed + s.pitch);
    const a = new THREE.Vector3(0, 0.95, bed.hinge.r + bed.length * 0.62), r = bed.length * 0.8;
    const b = new THREE.Vector3(0, bed.hinge.y - 0.1 + r * Math.sin(s.bed), bed.hinge.r + r * Math.cos(s.bed));
    // 多節油壓缸:各節平均伸出
    this.ram.position.copy(a);
    this.ram.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), b.clone().sub(a).normalize());
    const part = a.distanceTo(b) / this.ram.children.length;
    this.ram.children.forEach((c, i) => { c.scale.z = part * 1.04; c.position.z = part * i; });
    this.ram.visible = s.bed > 0.03;
    this.wheels.update(s.steer, s.travel);
  }
}
