import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import { moldboardHeight, type GraderState } from '../sim/grader';
import { cabin, Ram, shadows, surfaces, wheel, type Skin } from './machineFittings';
import { block, Kit, pipe, rod, slab, soften, tray } from './machineParts';
import type { P2 } from './parts';
import { GraderCab } from './tractorCab';

/** 牽引架前端的球接頭 */
const NOSE = new THREE.Vector3(0, 1.02, 2.5);
/** 轉盤比刀刃高多少 */
const RING = 0.78;

/** 平地機:拱形長樑、六個大輪,刮刀掛在前後輪之間的轉盤下。 */
export class GraderModel {
  readonly root = new THREE.Group();
  readonly eye = new THREE.Object3D();
  private cab = new THREE.Group();
  /** 坐進去才顯示的內裝 */ readonly interior: GraderCab;
  /** 牽引架:由前端接頭指向轉盤 */ private draw = new THREE.Group();
  /** 轉盤與刮刀,原點在刀刃中央;外層側傾、內層轉斜角 */ private tilt = new THREE.Group(); private blade = new THREE.Group();
  private wheels: THREE.Object3D[] = [];
  /** 前輪的轉向節 */ private knuckles: THREE.Group[] = [];
  private rams: Ram[];

  constructor(private cfg: Params['grader']) {
    const s = surfaces({ body: [1.6, 0.7], cab: [0.4, -0.35] }), { rearAxle, tandem, wheelbase, halfTrack, wheelRadius: R } = cfg;
    this.body(s); this.drawbar(s); this.moldboard(s);
    this.cab.position.set(0, 1.28, -1.3);
    cabin(this.cab, s, { half: 0.7, depth: 1.3, sill: 0.5, roof: 1.75, overhang: 0.06, wheel: true });
    this.rams = [new Ram(0.36, 0.05, s), new Ram(0.36, 0.05, s)];
    this.root.add(this.cab, this.eye, this.draw, this.tilt, ...this.rams.map((r) => r.group));
    this.tilt.add(this.blade);
    const tyre = (side: number) => wheel({ radius: R, width: 0.4, rim: 0.31, outer: side, chunky: true }, s);
    for (const side of [-1, 1]) {
      for (const z of [rearAxle - tandem, rearAxle + tandem]) { const w = tyre(side); w.position.set(side * halfTrack, R, z); this.root.add(w); this.wheels.push(w); }
      const k = new THREE.Group(), w = tyre(side), arm = new Kit();
      arm.add(s.frame, rod(0.075, 0.34, 'y', 16), -side * 0.3, 0, 0).add(s.frame, rod(0.06, 0.32, 'x', 16), -side * 0.16, 0, 0).into(k);
      k.position.set(side * halfTrack, R, rearAxle + wheelbase); k.rotation.order = 'YXZ'; k.add(w);
      this.root.add(k); this.knuckles.push(k); this.wheels.push(w);
    }
    shadows(this.root, s);
    this.interior = new GraderCab(cfg, { half: 0.7, depth: 1.3, sill: 0.5, top: 1.7 });
    this.interior.group.position.copy(this.cab.position); this.interior.group.visible = false;
    this.eye.position.copy(this.cab.position).add(this.interior.eye);
    this.root.add(this.interior.group);
  }

  private body(s: Skin) {
    const k = new Kit(), { rearAxle, tandem, wheelbase, halfTrack, wheelRadius: R } = this.cfg, front = rearAxle + wheelbase;
    // 後車架、雙軸平衡箱與輪軸
    k.add(s.frame, block(0.8, 0.4, 3.3, 0.05), 0, 1.02, -2.4);
    k.add(s.frame, rod(0.15, 2 * halfTrack - 0.3, 'x', 20), 0, 0.72, rearAxle);
    for (const a of [-1, 1]) {
      k.add(s.frame, slab(soften([[rearAxle - tandem - 0.2, R - 0.16], [rearAxle - tandem - 0.2, R + 0.14], [rearAxle, R + 0.24], [rearAxle + tandem + 0.2, R + 0.14], [rearAxle + tandem + 0.2, R - 0.16]], 0.1), 0.2, 0.02), a * 0.66);
      for (const z of [rearAxle - tandem, rearAxle + tandem]) k.add(s.frame, rod(0.09, 0.36, 'x', 18), a * 0.88, R, z);
    }
    // 引擎蓋:往後略低,兩側門板與百葉
    k.add(s.body, slab(soften([[-4.0, 1.2], [-4.0, 1.86], [-3.84, 2.02], [-1.98, 2.12], [-1.98, 1.2]], 0.12), 1.12, 0.05));
    for (const a of [-1, 1]) {
      const at = a * 0.562;
      for (const [z0, z1] of [[-3.88, -3.0], [-2.92, -2.1]] as const) k.add(s.body, slab(soften([[z0, 1.28], [z0, 1.84], [z1, 1.92], [z1, 1.28]], 0.05), 0.03, 0.01), at);
      k.add(s.trim, block(0.012, 0.36, 0.6, 0.004), at + a * 0.014, 1.58, -3.44);
      for (let i = 0; i < 7; i++) k.add(s.body, block(0.012, 0.034, 0.58, 0.005), at + a * 0.018, 1.43 + i * 0.05, -3.44, { z: a * 28 });
      k.add(s.trim, block(0.03, 0.035, 0.12, 0.01), at + a * 0.02, 1.6, -2.25);
      // 艙側踏台、梯子與扶手
      k.add(s.dark, block(0.26, 0.04, 1.0, 0.012), a * 0.79, 1.24, -1.35).add(s.dark, block(0.3, 0.3, 0.6, 0.03), a * 0.54, 1.08, -1.0);
      for (const y of [0.62, 0.92]) k.add(s.dark, block(0.22, 0.03, 0.3, 0.01), a * 0.8, y, -0.93);
      for (const z of [-1.08, -0.78]) k.add(s.dark, block(0.03, 0.68, 0.03, 0.008), a * 0.9, 0.92, z);
      k.add(s.dark, pipe([[a * 0.9, 1.25, -0.86], [a * 0.9, 2.0, -0.86], [a * 0.7, 2.12, -0.86]], 0.016, false));
      k.add(s.red, block(0.13, 0.08, 0.03, 0.012), a * 0.42, 1.76, -4.01);
      k.add(s.hazard, block(0.3, 0.1, 0.025, 0.008), a * 0.3, 1.02, -4.235);
      // 前輪座與大燈
      k.add(s.frame, rod(0.07, 0.36, 'y', 16), a * (halfTrack - 0.3), R + 0.02, front);
      k.add(s.trim, block(0.17, 0.14, 0.1, 0.02), a * 0.3, 1.34, 3.06).add(s.lamp, block(0.13, 0.1, 0.025, 0.01), a * 0.3, 1.34, 3.115);
    }
    // 後保險桿、水箱罩、排氣管與進氣管
    k.add(s.dark, tray([[-0.56, -3.9], [-0.56, -4.12], [-0.42, -4.22], [0.42, -4.22], [0.56, -4.12], [0.56, -3.9]], 0.34, 0.03), 0, 0.86, 0);
    k.add(s.trim, block(0.8, 0.42, 0.03, 0.01), 0, 1.52, -4.0);
    for (let i = 0; i < 7; i++) k.add(s.dark, block(0.76, 0.022, 0.03, 0.006), 0, 1.36 + i * 0.054, -4.015);
    k.add(s.dark, rod(0.08, 0.24, 'y', 20), 0.28, 2.18, -2.6).add(s.dark, rod(0.05, 0.36, 'y', 20), 0.28, 2.44, -2.6).add(s.dark, rod(0.09, 0.12, 'y', 20), -0.28, 2.2, -2.75).add(s.dark, rod(0.05, 0.14, 'y', 16), -0.28, 2.1, -2.75);
    // 拱形主樑:由艙底伸出、在艙前升起(不可伸進艙內),跨過刮刀,再彎到前軸
    const top: P2[] = [[-0.9, 1.22], [-0.6, 1.22], [-0.57, 1.62], [-0.3, 1.78], [0.3, 1.9], [1.5, 1.86], [2.3, 1.62], [2.9, 1.3]], low: P2[] = [[2.9, 0.92], [2.3, 1.12], [1.5, 1.5], [0.3, 1.58], [-0.3, 1.46], [-0.9, 1.04]];
    k.add(s.body, slab(soften([...top, ...low], 0.14), 0.32, 0.03));
    k.add(s.frame, block(0.5, 0.36, 0.42, 0.04), 0, 1.08, front + 0.22);
    k.add(s.frame, slab(soften([[front - 0.13, 0.56], [front - 0.13, 0.82], [front + 0.13, 0.82], [front + 0.13, 0.56]], 0.04), 2 * halfTrack - 0.5, 0.02)).add(s.frame, block(0.26, 0.4, 0.24, 0.03), 0, 0.86, front);
    // 車頭橫樑與燈座
    k.add(s.dark, block(0.9, 0.08, 0.1, 0.015), 0, 1.24, 3.02).add(s.dark, block(0.42, 0.24, 0.12, 0.02), 0, 1.12, 3.06);
    // 刮刀油壓缸的鞍座
    k.add(s.frame, block(1.24, 0.14, 0.24, 0.03), 0, 1.92, 0.4).add(s.frame, block(0.4, 0.42, 0.26, 0.03), 0, 1.74, 0.4);
    k.add(s.pin, pipe([[0.12, 1.66, -0.54], [0.12, 1.94, 0.1], [0.12, 1.93, 0.4]], 0.018)).add(s.pin, pipe([[-0.12, 1.66, -0.54], [-0.12, 1.94, 0.1], [-0.12, 1.93, 0.4]], 0.018));
    k.into(this.root);
  }

  /** 牽引架:三角形骨架,沿 +Z 由前端接頭到轉盤中心 */
  private drawbar(s: Skin) {
    const k = new Kit(), L = NOSE.z - this.cfg.blade.reach;
    k.add(s.pin, rod(0.09, 0.2, 'x', 18));
    for (const a of [-1, 1]) k.add(s.frame, block(0.1, 0.13, L - 0.1, 0.02).rotateY(a * 0.2), a * 0.24, 0, L / 2);
    k.add(s.frame, block(0.7, 0.1, 0.12, 0.02), 0, 0, L * 0.68);
    k.into(this.draw);
  }

  /** 轉盤、刀架與弧形刮刀。刀刃在 y=0 */
  private moldboard(s: Skin) {
    const k = new Kit(), { width, height: H } = this.cfg.blade, h = width / 2;
    k.add(s.frame, rod(0.6, 0.08, 'y', 40), 0, RING, 0).add(s.dark, rod(0.52, 0.12, 'y', 36), 0, RING, 0).add(s.pin, rod(0.14, 0.16, 'y', 20), 0, RING, 0);
    for (const a of [-1, 1]) {
      k.add(s.frame, slab(soften([[-0.3, 0.2], [-0.42, 0.42], [-0.3, RING], [0.12, RING], [0.12, RING - 0.1], [-0.12, 0.5], [-0.16, 0.2]], 0.05), 0.09, 0.015), a * 0.46);
      k.add(s.steel, block(0.03, H * 0.62, 0.22, 0.01), a * (h - 0.015), H * 0.36, -0.08);
    }
    k.add(s.dark, block(1.1, 0.1, 0.1, 0.02), 0, 0.36, -0.22);
    // 弧面:中間往後凹,上緣往前捲
    const face: P2[] = [[0.0, 0.0], [-0.09, 0.16], [-0.12, 0.32], [-0.08, 0.48], [0.02, H]], back = [...face].reverse().map(([z, y]): P2 => [z - 0.035, y]);
    k.add(s.body, slab([...face, ...back], width - 0.02, 0.006)).add(s.steel, slab([[0.012, 0], [-0.075, 0.15], [-0.055, 0.155], [0.03, 0.005]], width, 0.004));
    for (let i = 0; i < 11; i++) k.add(s.pin, rod(0.014, 0.02, 'z', 6), -h + 0.2 + (i * (width - 0.4)) / 10, 0.09, -0.02);
    k.into(this.blade);
  }

  /** 駕駛艙視角時,外部艙殼換成內裝 */
  setInterior(inside: boolean) { this.cab.visible = !inside; this.interior.group.visible = inside; }

  update(s: GraderState) {
    const { cfg } = this, { reach } = cfg.blade, nod = s.grade - s.pitch, lean = s.bank - s.roll, y = moldboardHeight(s, cfg) + Math.tan(nod) * reach;
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.set(-s.pitch, s.heading, s.roll, 'YXZ');
    this.tilt.position.set(0, y, reach); this.tilt.rotation.set(-nod, 0, lean); this.blade.rotation.y = s.angle;
    this.tilt.updateMatrix();
    const ring = new THREE.Vector3(0, RING, 0).applyMatrix4(this.tilt.matrix);
    this.draw.position.copy(NOSE); this.draw.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), ring.clone().sub(NOSE).normalize());
    this.rams.forEach((r, i) => { const a = i ? -1 : 1; r.set(new THREE.Vector3(a * 0.55, 1.9, 0.4), new THREE.Vector3(a * 0.5, RING + 0.02, 0.1).applyMatrix4(this.tilt.matrix)); });
    // 前輪轉向時往彎內傾
    for (const k of this.knuckles) k.rotation.set(0, s.steer, -s.steer * 0.25);
    for (const w of this.wheels) w.rotation.x = s.travel / cfg.wheelRadius;
  }
}
