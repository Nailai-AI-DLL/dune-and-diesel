import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import type { RollerState } from '../sim/roller';
import { cabin, Ram, shadows, surfaces, wheel, type Skin } from './machineFittings';
import { block, Kit, pipe, rod, scuff, slab, soften, tray, turned } from './machineParts';
import { RollerCab } from './tractorCab';

/** 單鋼輪壓路機:後段為引擎、駕駛艙與兩個大輪,前段為鋼輪與框架,中間以垂直軸相接。 */
export class RollerModel {
  readonly root = new THREE.Group();
  readonly eye = new THREE.Object3D();
  /** 前段,原點在折點 */ private front = new THREE.Group();
  private drum = new THREE.Group();
  private cab = new THREE.Group();
  /** 坐進去才顯示的內裝 */ readonly interior: RollerCab;
  /** 累計的模擬時間(秒),暫停時不走 */ clock = 0;
  private wheels: THREE.Object3D[] = [];
  private rams: Ram[];

  constructor(private cfg: Params['roller']) {
    const s = surfaces({ body: [1.55, 0.7], cab: [0.4, -0.35] }), { hitch, wheelRadius: R, rearAxle, halfTrack } = cfg;
    this.body(s);
    this.cab.position.set(0, 1.18, -0.66);
    cabin(this.cab, s, { half: 0.7, depth: 1.3, sill: 0.5, roof: 1.75, overhang: 0.06, wheel: true });
    this.front.position.set(0, 0, hitch);
    this.yoke(s);
    this.rams = [new Ram(0.42, 0.055, s), new Ram(0.42, 0.055, s)];
    this.root.add(this.cab, this.eye, this.front, ...this.rams.map((r) => r.group));
    for (const side of [-1, 1]) {
      const spin = wheel({ radius: R, width: 0.5, rim: 0.36, outer: side, chunky: true }, s);
      spin.position.set(side * halfTrack, R, rearAxle);
      this.root.add(spin); this.wheels.push(spin);
    }
    shadows(this.root, s);
    this.interior = new RollerCab(cfg, { half: 0.7, depth: 1.3, sill: 0.5, top: 1.7 });
    this.interior.group.position.copy(this.cab.position); this.interior.group.visible = false;
    this.eye.position.copy(this.cab.position).add(this.interior.eye);
    this.root.add(this.interior.group);
  }

  private body(s: Skin) {
    const k = new Kit(), { rearAxle, wheelRadius: R, halfTrack } = this.cfg;
    // 車架、後軸、折點的上下耳座
    k.add(s.frame, block(0.86, 0.42, 2.55, 0.05), 0, 0.88, -1.42).add(s.frame, rod(0.13, 2 * halfTrack + 0.1, 'x', 20), 0, R, rearAxle).add(s.frame, rod(0.24, 0.36, 'x', 24), 0, R, rearAxle);
    for (const y of [0.62, 1.0]) k.add(s.frame, slab(soften([[-0.4, y - 0.04], [-0.4, y + 0.04], [0.24, y + 0.04], [0.24, y - 0.04]], 0.02), 0.42, 0.012));
    // 引擎蓋:往後下斜,兩側有門板與百葉
    k.add(s.body, slab(soften([[-3.0, 1.08], [-3.0, 1.62], [-2.8, 1.86], [-1.38, 2.0], [-1.38, 1.08]], 0.12), 1.36, 0.05));
    for (const a of [-1, 1]) {
      const at = a * 0.682;
      k.add(s.body, slab(soften([[-2.12, 1.16], [-2.12, 1.8], [-1.46, 1.86], [-1.46, 1.16]], 0.04), 0.03, 0.01), at).add(s.body, slab(soften([[-2.86, 1.16], [-2.86, 1.6], [-2.72, 1.74], [-2.18, 1.79], [-2.18, 1.16]], 0.04), 0.03, 0.01), at);
      k.add(s.trim, block(0.012, 0.36, 0.44, 0.004), at + a * 0.014, 1.47, -2.47);
      for (let i = 0; i < 7; i++) k.add(s.body, block(0.012, 0.034, 0.42, 0.005), at + a * 0.018, 1.32 + i * 0.05, -2.47, { z: a * 28 });
      k.add(s.trim, block(0.03, 0.035, 0.12, 0.01), at + a * 0.02, 1.5, -1.6);
      // 後輪葉子板、登車梯、扶手與側箱
      const arc = (r: number): [number, number][] => Array.from({ length: 13 }, (_, i) => { const t = (12 + i * 13) * (Math.PI / 180); return [rearAxle + Math.cos(t) * r, R + Math.sin(t) * r]; });
      k.add(s.body, slab([...arc(0.81), ...arc(0.775).reverse()], 0.44, 0.01), a * 0.89);
      k.add(s.dark, block(0.34, 0.3, 0.5, 0.04), a * 0.6, 0.96, -0.28);
      // 轉到底時前段框架會擺到梯子旁邊,梯子要收在內側
      for (const y of [0.52, 0.82]) k.add(s.dark, block(0.22, 0.03, 0.34, 0.01), a * 0.81, y, -0.36).add(s.pin, block(0.18, 0.012, 0.03, 0.004), a * 0.81, y + 0.018, -0.28);
      for (const z of [-0.53, -0.19]) k.add(s.dark, block(0.03, 0.62, 0.03, 0.008), a * 0.9, 0.81, z);
      k.add(s.dark, block(0.3, 0.04, 0.5, 0.012), a * 0.79, 1.13, -0.36).add(s.dark, pipe([[a * 0.9, 1.14, -0.14], [a * 0.9, 1.9, -0.15], [a * 0.7, 2.02, -0.16]], 0.016, false));
      k.add(s.red, block(0.15, 0.08, 0.03, 0.012), a * 0.5, 1.52, -3.01);
      k.add(s.pin, pipe([[a * 0.36 - 0.07, 1.86, -2.3], [a * 0.36 - 0.07, 1.97, -2.3], [a * 0.36 + 0.07, 1.97, -2.3], [a * 0.36 + 0.07, 1.86, -2.3]], 0.016, false));
      // 轉向油壓缸座
      k.add(s.frame, block(0.1, 0.12, 0.14, 0.02), a * 0.36, 0.82, -0.2);
    }
    // 後方水箱罩、配重與警示條、排氣管
    k.add(s.trim, block(1.05, 0.34, 0.03, 0.01), 0, 1.36, -3.0);
    for (let i = 0; i < 6; i++) k.add(s.dark, block(1.0, 0.022, 0.03, 0.006), 0, 1.23 + i * 0.054, -3.015);
    k.add(s.dark, tray([[-0.68, -2.6], [-0.68, -2.95], [-0.5, -3.08], [0.5, -3.08], [0.68, -2.95], [0.68, -2.6]], 0.42, 0.035), 0, 0.68, 0);
    for (const a of [-1, 1]) k.add(s.hazard, block(0.34, 0.1, 0.025, 0.008), a * 0.28, 0.9, -3.085);
    k.add(s.dark, rod(0.08, 0.2, 'y', 20), -0.42, 2.02, -1.75).add(s.dark, rod(0.05, 0.34, 'y', 20), -0.42, 2.26, -1.75).add(s.dark, rod(0.05, 0.1, 'y', 16), 0.4, 1.98, -1.75).add(s.dark, rod(0.09, 0.1, 'y', 20), 0.4, 2.07, -1.75);
    k.into(this.root);
  }

  /** 前段:四方框架圍住鋼輪,鋼輪以兩側減震座懸在框內 */
  private yoke(s: Skin) {
    const { drum: { radius: R, width: W }, rearAxle, wheelbase, hitch } = this.cfg, k = new Kit(), z = rearAxle + wheelbase - hitch, X = W / 2;
    k.add(s.pin, rod(0.07, 0.62, 'y', 20), 0, 0.81, 0).add(s.frame, rod(0.14, 0.26, 'y', 24), 0, 0.81, 0).add(s.frame, slab(soften([[0.02, 0.7], [0.02, 0.92], [0.44, 0.98], [0.44, 0.64]], 0.03), 0.34, 0.015));
    // 後橫梁、前橫梁與兩側縱梁(縱梁在鋼輪端面外)
    const x = X + 0.1, back = z - R - 0.12, ahead = z + R + 0.12;
    k.add(s.body, block(2 * x + 0.12, 0.34, 0.16, 0.035), 0, 0.82, back).add(s.body, block(2 * x + 0.12, 0.3, 0.14, 0.035), 0, 0.84, ahead);
    for (const a of [-1, 1]) {
      k.add(s.body, slab(soften([[back - 0.06, 0.66], [back - 0.06, 0.98], [z - 0.3, 1.04], [z + 0.3, 1.04], [ahead + 0.06, 0.98], [ahead + 0.06, 0.7], [z + 0.34, 0.56], [z - 0.34, 0.56]], 0.06), 0.09, 0.015), a * x);
      k.add(s.dark, rod(0.2, 0.07, 'x', 28), a * (x + 0.06), R, z).add(s.pin, rod(0.07, 0.1, 'x', 16), a * (x + 0.08), R, z);
      for (let i = 0; i < 6; i++) { const t = (i / 6) * Math.PI * 2; k.add(s.pin, rod(0.018, 0.03, 'x', 6), a * (x + 0.1), R + Math.cos(t) * 0.15, z + Math.sin(t) * 0.15); }
      k.add(s.hazard, block(0.3, 0.1, 0.02, 0.006), a * 0.86, 0.86, ahead + 0.075);
      k.add(s.trim, block(0.16, 0.13, 0.09, 0.02), a * 0.5, 1.06, ahead).add(s.lamp, block(0.125, 0.095, 0.025, 0.01), a * 0.5, 1.06, ahead + 0.045);
      k.add(s.frame, block(0.1, 0.12, 0.14, 0.02), a * 0.5, 0.82, back - 0.12);
    }
    // 前後刮泥板貼近輪面
    for (const a of [-1, 1]) k.add(s.steel, block(W - 0.06, 0.13, 0.025, 0.006), 0, 0.68, z + a * (R + 0.022), { x: a * 10 }).add(s.dark, block(W - 0.3, 0.05, 0.07, 0.01), 0, 0.75, z + a * (R + 0.055));
    k.into(this.front);

    // 鋼輪:磨亮的輪面、內凹的端面,端面的肋條看得出正在滾動
    const d = new Kit(), h = X - 0.005;
    d.add(s.drum, scuff(turned([[0.001, -h + 0.16], [R * 0.86, -h + 0.16], [R * 0.93, -h], [R - 0.012, -h], [R, -h + 0.02], [R, h - 0.02], [R - 0.012, h], [R * 0.93, h], [R * 0.86, h - 0.16], [0.001, h - 0.16]], 72), (px) => (Math.abs(px) < h - 0.01 ? 0.2 : 0.6)));
    for (const a of [-1, 1]) {
      d.add(s.frame, rod(0.24, 0.1, 'x', 28), a * (h - 0.12));
      for (let i = 0; i < 5; i++) d.add(s.frame, block(0.05, 0.4, 0.05, 0.01).translate(0, 0.42, 0), a * (h - 0.15), 0, 0, { x: i * 72 });
    }
    d.into(this.drum);
    this.drum.position.set(0, R, z);
    this.front.add(this.drum);
  }

  /** 駕駛艙視角時,外部艙殼換成內裝 */
  setInterior(inside: boolean) { this.cab.visible = !inside; this.interior.group.visible = inside; }

  update(s: RollerState) {
    const { cfg } = this;
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.set(-s.pitch, s.heading, s.roll, 'YXZ');
    this.front.rotation.y = s.steer; this.front.updateMatrix();
    this.rams.forEach((r, i) => { const a = i ? -1 : 1; r.set(new THREE.Vector3(a * 0.36, 0.82, -0.2), new THREE.Vector3(a * 0.5, 0.82, cfg.rearAxle + cfg.wheelbase - cfg.hitch - cfg.drum.radius - 0.24).applyMatrix4(new THREE.Matrix4().makeRotationY(s.steer)).add(this.front.position)); });
    for (const w of this.wheels) w.rotation.x = s.travel / cfg.wheelRadius;
    // 振動時鋼輪在框內小幅抖動
    this.drum.rotation.x = s.travel / cfg.drum.radius;
    this.drum.position.y = cfg.drum.radius + Math.sin(this.clock * 190) * 0.004 * s.buzz;
  }
}
