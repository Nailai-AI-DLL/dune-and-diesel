import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import { bladeHeight, type DozerState } from '../sim/dozer';
import { cabin, Crawler, Ram, shadows, surfaces, type Skin } from './machineFittings';
import { DozerCab } from './tractorCab';
import { block, Kit, pipe, rod, scuff, slab, soften } from './machineParts';
import type { P2 } from './parts';

/** 刀架油壓缸的左右位置:引擎蓋外側、履帶內側 */
const RAM = 0.635;

/** 推土機:履帶底盤、引擎蓋、駕駛艙、前方推土刀與推臂。 */
export class DozerModel {
  readonly root = new THREE.Group();
  readonly eye = new THREE.Object3D();
  private blade = new THREE.Group();
  private arms = new THREE.Group();
  private cab = new THREE.Group();
  /** 坐進去才顯示的內裝 */ readonly interior: DozerCab;
  private tracks: Crawler;
  private rams: Ram[];

  constructor(private cfg: Params['dozer']) {
    const s = surfaces({ body: [1.55, 0.75], cab: [0.4, -0.3] });
    this.tracks = new Crawler({ x: cfg.halfTrack, half: 1.35, radius: 0.42, width: cfg.shoe, shoes: 38, grousers: 1 }, s);
    this.body(s);
    this.cab.position.set(0, 1.1, -0.55);
    cabin(this.cab, s, { half: 0.7, depth: 1.25, sill: 0.55, roof: 1.8, overhang: 0.075, wheel: false });
    this.front(s);
    // 缸筒比縮到最短時的距離短,不會穿過刀面
    this.rams = [new Ram(0.42, 0.07, s), new Ram(0.42, 0.07, s)];
    this.arms.position.set(0, 0.5, -0.1);
    this.root.add(this.tracks.group, this.cab, this.eye, this.blade, this.arms, ...this.rams.map((r) => r.group));
    shadows(this.root, s);
    this.interior = new DozerCab(cfg, { half: 0.7, depth: 1.25, sill: 0.55, top: 1.75 });
    this.interior.group.position.copy(this.cab.position); this.interior.group.visible = false;
    this.eye.position.copy(this.cab.position).add(this.interior.eye);
    this.root.add(this.interior.group);
  }

  private body(s: Skin) {
    const k = new Kit(), x = this.cfg.halfTrack;
    k.add(s.frame, block(1.36, 0.55, 2.85, 0.05), 0, 0.8, -0.1);
    for (const z of [-0.75, 0.6]) k.add(s.frame, block(1.8, 0.2, 0.3, 0.04), 0, 0.5, z);
    // 履帶上方的葉子板與防滑踏板
    for (const a of [-1, 1]) {
      k.add(s.body, block(0.58, 0.06, 2.2, 0.025), a * x, 1.13, -0.3).add(s.dark, block(0.42, 0.014, 0.8, 0.006), a * (x + 0.03), 1.165, 0.25);
      for (let i = 0; i < 8; i++) k.add(s.pin, block(0.36, 0.01, 0.018, 0.004), a * (x + 0.03), 1.176, -0.08 + i * 0.095);
      k.add(s.body, block(0.42, 0.26, 0.66, 0.045), a * (x + 0.04), 1.28, -1.03).add(s.trim, block(0.12, 0.03, 0.03, 0.01), a * (x + 0.04), 1.3, -0.69);
    }
    // 引擎蓋往前略微下斜,兩側有門板與百葉
    k.add(s.body, slab(soften([[0.1, 1.05], [1.75, 1.05], [1.75, 1.75], [0.1, 1.95]], 0.1), 1.1, 0.04));
    for (const a of [-1, 1]) {
      const at = a * 0.552;
      k.add(s.body, slab(soften([[0.2, 1.14], [0.92, 1.14], [0.92, 1.76], [0.2, 1.84]], 0.04), 0.035, 0.01), at).add(s.body, slab(soften([[0.97, 1.14], [1.62, 1.14], [1.62, 1.67], [0.97, 1.75]], 0.04), 0.035, 0.01), at);
      k.add(s.trim, block(0.012, 0.36, 0.5, 0.004), at + a * 0.016, 1.44, 1.3);
      for (let i = 0; i < 7; i++) k.add(s.body, block(0.012, 0.034, 0.48, 0.005), at + a * 0.02, 1.29 + i * 0.05, 1.3, { z: a * 28 });
      k.add(s.trim, block(0.03, 0.035, 0.12, 0.01), at + a * 0.022, 1.5, 0.82);
      // 油壓缸座
      k.add(s.dark, block(0.14, 0.2, 0.2, 0.03), a * 0.6, 1.55, 1.62).add(s.pin, rod(0.045, 0.2, 'x', 16), a * 0.63, 1.55, 1.7);
      k.add(s.trim, block(0.17, 0.13, 0.08, 0.02), a * 0.4, 1.8, 1.66).add(s.lamp, block(0.14, 0.1, 0.03, 0.012), a * 0.4, 1.8, 1.7);
    }
    k.add(s.trim, block(0.9, 0.56, 0.03, 0.012), 0, 1.4, 1.75);
    for (let i = 0; i < 9; i++) k.add(s.dark, block(0.86, 0.022, 0.03, 0.006), 0, 1.17 + i * 0.057, 1.768);
    for (const a of [-0.45, 0, 0.45]) k.add(s.body, block(0.045, 0.6, 0.045, 0.012), a, 1.4, 1.77);
    k.add(s.dark, rod(0.095, 0.05, 'y', 20), 0.3, 1.85, 1.1).add(s.dark, rod(0.085, 0.26, 'y', 20), 0.3, 1.99, 1.1).add(s.dark, rod(0.055, 0.5, 'y', 20), 0.3, 2.3, 1.1);
    k.add(s.dark, rod(0.045, 0.14, 'y', 16), -0.3, 1.94, 0.6).add(s.dark, rod(0.095, 0.11, 'y', 20), -0.3, 2.04, 0.6);
    k.add(s.pin, pipe([[-0.1, 1.84, 0.98], [-0.1, 1.9, 0.98], [0.1, 1.9, 0.98], [0.1, 1.84, 0.98]], 0.016, false));
    // 後方油箱、加油口、扶手、尾燈與拖鉤
    k.add(s.body, block(1.5, 0.74, 0.58, 0.07), 0, 1.45, -1.45).add(s.body, block(1.2, 0.5, 0.03, 0.012), 0, 1.45, -1.738);
    k.add(s.trim, rod(0.07, 0.05, 'y', 18), 0.45, 1.84, -1.45).add(s.dark, block(0.5, 0.014, 0.4, 0.006), -0.3, 1.825, -1.45);
    for (const a of [-1, 1]) {
      k.add(s.red, block(0.13, 0.06, 0.03, 0.012), a * 0.62, 1.7, -1.745).add(s.hazard, block(0.3, 0.09, 0.02, 0.008), a * 0.42, 1.2, -1.75);
      k.add(s.dark, pipe([[a * 0.7, 1.8, -1.68], [a * 0.7, 2.0, -1.68], [a * 0.7, 2.0, -1.25], [a * 0.7, 1.8, -1.25]], 0.015, false));
    }
    k.add(s.frame, block(0.3, 0.14, 0.34, 0.03), 0, 0.72, -1.6).add(s.pin, rod(0.035, 0.24, 'y', 12), 0, 0.74, -1.68);
    k.into(this.root);
  }

  /** 推土刀:原點在刀刃,刀面往後彎;推臂從履帶架外側伸到刀背 */
  private front(s: Skin) {
    const { width: W, height: H, reach } = this.cfg.blade, k = new Kit(), x = this.cfg.halfTrack;
    const curve: P2[] = Array.from({ length: 13 }, (_, i) => { const t = i / 12; return [-0.72 * t * (1 - t) - 0.02 * t, H * t]; });
    // 刀面越往下磨得越亮
    k.add(s.arm, scuff(slab([...curve, ...curve.map(([u, v]): P2 => [u - 0.1, v]).reverse()], W, 0.012), (_x, y, _z, w) => Math.max(w, 1.15 - (y / H) * 1.5)));
    k.add(s.steel, slab([[0.005, 0], [-0.07, 0.17], [-0.1, 0.17], [-0.03, 0]], W, 0.006));
    for (let i = 0; i < 12; i++) k.add(s.pin, rod(0.022, 0.03, 'z', 6), (i / 11 - 0.5) * (W - 0.3), 0.115, -0.045);
    for (const a of [-1, 1]) {
      k.add(s.steel, slab(soften([[0.05, 0], [0.05, H * 0.86], [-0.05, H * 0.95], [-0.3, H * 0.9], [-0.3, 0]], 0.08), 0.05, 0.012), a * W / 2);
      k.add(s.steel, block(0.3, 0.2, 0.03, 0.01), a * (W / 2 - 0.18), 0.1, 0.0, { x: -20 });
    }
    // 刀背:橫樑、直肋、推臂與油壓缸的接座
    for (const y of [0.24, H * 0.86]) k.add(s.arm, block(W - 0.1, 0.15, 0.13, 0.025), 0, y, y < 0.5 ? -0.25 : -0.24);
    for (let i = 0; i < 7; i++) k.add(s.arm, slab([[-0.21, 0.2], [-0.25, 0.6], [-0.18, H * 0.88], [-0.31, H * 0.86], [-0.34, 0.5], [-0.31, 0.2]], 0.05, 0.01), (i / 6 - 0.5) * (W - 0.5));
    for (const a of [-1, 1]) {
      for (const g of [-0.085, 0.085]) k.add(s.dark, slab(soften([[-0.23, H * 0.4], [-0.23, H * 0.72], [-0.33, H * 0.64], [-0.35, H * 0.48]], 0.04), 0.03, 0.008), a * RAM + g);
      for (const g of [-0.11, 0.11]) k.add(s.dark, slab(soften([[-0.2, 0.14], [-0.22, 0.48], [-0.38, 0.42], [-0.38, 0.18]], 0.04), 0.035, 0.008), a * (x + 0.4) + g);
      k.add(s.pin, rod(0.045, 0.3, 'x', 16), a * (x + 0.4), 0.3, -0.31);
    }
    k.into(this.blade);
    const L = reach - 0.1;
    for (const a of [-1, 1]) {
      const at = a * (x + 0.4);
      k.add(s.arm, slab(soften([[-0.1, -0.08], [0, 0.11], [L - 0.2, 0.11], [L, 0.05], [L, -0.05], [L - 0.2, -0.11], [0, -0.11]], 0.07), 0.16, 0.018), at);
      k.add(s.dark, rod(0.1, 0.19, 'x', 20), at).add(s.pin, rod(0.055, 0.36, 'x', 16), at - a * 0.08).add(s.dark, block(0.18, 0.05, 0.3, 0.015), at, 0.1, L * 0.55);
    }
    k.into(this.arms);
  }
  /** 駕駛艙視角時,外部艙殼換成內裝 */
  setInterior(inside: boolean) { this.cab.visible = !inside; this.interior.group.visible = inside; }

  update(s: DozerState) {
    const { reach, height } = this.cfg.blade;
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.set(-s.pitch, s.heading, s.roll, 'YXZ');
    const y = bladeHeight(s, this.cfg) + (Math.tan(s.grade) - Math.tan(s.pitch)) * reach;
    this.blade.position.set(0, y, reach);
    this.blade.rotation.z = s.bank - s.roll;
    this.arms.rotation.x = -Math.atan2(y + 0.3 - this.arms.position.y, reach);
    this.rams.forEach((r, i) => { const w = i ? -RAM : RAM; r.set(new THREE.Vector3(w, 1.55, 1.7), new THREE.Vector3(w, y + height * 0.55, reach - 0.3)); });
    this.tracks.update(s.trackL, s.trackR);
  }
}
