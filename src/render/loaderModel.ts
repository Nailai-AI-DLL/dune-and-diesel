import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import { bucketPin, type LoaderState } from '../sim/loader';
import { cabin, Ram, shadows, surfaces, wheel, type Skin } from './machineFittings';
import { SoilLoad } from './soilLoad';
import { LoaderCab } from './tractorCab';
import { block, Kit, pipe, rod, slab, soften, tray } from './machineParts';
import { type P2 } from './parts';

/** 斗背凹槽的左右範圍,中央為舉臂(x = 0.62) */
const SLOT = { from: 0.47, to: 0.77 };

/** 輪式裝載機:四個大輪、後置引擎、舉臂與寬鏟斗。 */
export class LoaderModel {
  readonly root = new THREE.Group();
  readonly eye = new THREE.Object3D();
  private arm = new THREE.Group();
  private bucket = new THREE.Group();
  private soil: SoilLoad;
  private cab = new THREE.Group();
  /** 坐進去才顯示的內裝 */ readonly interior: LoaderCab;
  private wheels: { hub: THREE.Group; spin: THREE.Object3D; steers: boolean }[] = [];
  private rams: Ram[];
  private tiltRam: Ram;

  constructor(private cfg: Params['loader']) {
    const s = surfaces({ body: [1.6, 0.75], cab: [0.4, -0.35] }), { armPivot, wheelRadius: R, rearAxle, wheelbase } = cfg;
    this.body(s);
    this.cab.position.set(0, 1.25, -0.4);
    cabin(this.cab, s, { half: 0.7, depth: 1.3, sill: 0.6, roof: 1.78, overhang: 0.05, wheel: true });
    this.arm.position.set(0, armPivot.y, armPivot.r);
    this.lift(s);
    const { lip, width: W } = cfg.bucket;
    this.scoop(s);
    this.soil = new SoilLoad({ exposed: [[-0.03, 0.45], [0.12, 0.92], [0.28, 1.12], [0.6, 1.03], [lip.u - 0.05, 0.05]], back: [[-0.03, 0.3], [0.04, 0.12], [0.14, 0.03], [lip.u - 0.05, 0.03]], width: W - 0.14, shoulder: 0.62, clods: 240, notch: { ...SLOT, start: 0.2 } });
    this.soil.position.y = lip.v;
    this.bucket.add(this.soil);
    this.rams = [new Ram(0.95, 0.09, s), new Ram(0.95, 0.09, s)];
    this.tiltRam = new Ram(1.15, 0.09, s);
    this.root.add(this.cab, this.eye, this.arm, this.bucket, ...this.rams.map((r) => r.group), this.tiltRam.group);
    for (const [z, steers] of [[rearAxle + wheelbase, true], [rearAxle, false]] as const) for (const side of [-1, 1]) {
      const hub = new THREE.Group(), spin = wheel({ radius: R, width: 0.52, rim: 0.4, outer: side, chunky: true }, s);
      hub.position.set(side * cfg.halfTrack, R, z);
      hub.add(spin);
      this.root.add(hub);
      this.wheels.push({ hub, spin, steers });
    }
    shadows(this.root, s);
    this.interior = new LoaderCab(cfg, { half: 0.7, depth: 1.3, sill: 0.6, top: 1.73 });
    this.interior.group.position.copy(this.cab.position); this.interior.group.visible = false;
    this.eye.position.copy(this.cab.position).add(this.interior.eye);
    this.root.add(this.interior.group);
  }

  private body(s: Skin) {
    const k = new Kit(), { rearAxle, wheelbase, wheelRadius: R, armPivot } = this.cfg;
    k.add(s.frame, block(1.06, 0.48, 4.15, 0.05), 0, 0.95, -0.55);
    for (const z of [rearAxle, rearAxle + wheelbase]) k.add(s.frame, rod(0.13, 2 * this.cfg.halfTrack + 0.1, 'x', 20), 0, R, z).add(s.frame, rod(0.25, 0.34, 'x', 24), 0, R, z);
    // 引擎室:側門、百葉、蓋上格柵、排氣管與進氣筒
    k.add(s.body, block(1.6, 1.0, 1.9, 0.09), 0, 1.6, -1.95).add(s.body, block(1.15, 0.07, 1.35, 0.03), 0, 2.11, -1.95);
    for (const a of [-1, 1]) {
      const at = a * 0.8;
      k.add(s.body, block(0.035, 0.62, 0.8, 0.015), at, 1.72, -1.5).add(s.body, block(0.035, 0.62, 0.8, 0.015), at, 1.72, -2.35);
      k.add(s.trim, block(0.012, 0.38, 0.62, 0.004), at + a * 0.015, 1.75, -2.35);
      for (let i = 0; i < 7; i++) k.add(s.body, block(0.012, 0.036, 0.6, 0.005), at + a * 0.02, 1.59 + i * 0.053, -2.35, { z: a * 28 });
      k.add(s.trim, block(0.03, 0.035, 0.12, 0.01), at + a * 0.022, 1.72, -1.2);
      // 後輪葉子板
      const arc = (r: number): P2[] => Array.from({ length: 15 }, (_, i) => { const t = (-20 + i * 13.5) * (Math.PI / 180); return [rearAxle + Math.cos(t) * r, R + Math.sin(t) * r]; });
      k.add(s.body, slab([...arc(0.83), ...arc(0.795).reverse()], 0.46, 0.01), a * 1.02);
      // 登車梯、油箱與電瓶箱
      k.add(s.dark, block(0.38, 0.34, 0.62, 0.05), a * 0.74, 0.98, -0.02);
      for (const y of [0.55, 0.85]) k.add(s.dark, block(0.3, 0.03, 0.42, 0.01), a * 1.02, y, -0.02).add(s.pin, block(0.26, 0.012, 0.03, 0.004), a * 1.02, y + 0.018, 0.08);
      for (const z of [-0.22, 0.18]) k.add(s.dark, block(0.03, 0.62, 0.03, 0.008), a * 1.14, 0.84, z);
      k.add(s.dark, block(0.44, 0.04, 0.9, 0.012), a * 0.95, 1.17, -0.02).add(s.dark, pipe([[a * 1.14, 1.18, 0.36], [a * 1.14, 1.95, 0.32], [a * 0.8, 2.1, 0.24]], 0.016, false));
      // 前後車燈(前燈在車架前端、兩支舉升油壓缸之間)、登車梯座
      k.add(s.dark, block(0.2, 0.1, 0.4, 0.015), a * 0.56, 1.0, -0.02);
      k.add(s.trim, block(0.2, 0.15, 0.1, 0.025), a * 0.21, 1.08, 1.56).add(s.lamp, block(0.16, 0.11, 0.03, 0.012), a * 0.21, 1.08, 1.61);
      k.add(s.red, block(0.16, 0.08, 0.03, 0.012), a * 0.52, 1.45, -3.15, { y: a * -13 });
      k.add(s.pin, pipe([[a * 0.4 - 0.08, 2.1, -2.72], [a * 0.4 - 0.08, 2.19, -2.72], [a * 0.4 + 0.08, 2.19, -2.72], [a * 0.4 + 0.08, 2.1, -2.72]], 0.018, false));
    }
    k.add(s.trim, block(0.6, 0.02, 0.6, 0.006), 0.1, 2.15, -2.05);
    for (let i = 0; i < 9; i++) k.add(s.dark, block(0.6, 0.018, 0.02, 0.005), 0.1, 2.163, -2.31 + i * 0.065);
    k.add(s.dark, rod(0.1, 0.05, 'y', 20), -0.5, 2.13, -1.7).add(s.dark, rod(0.085, 0.24, 'y', 20), -0.5, 2.26, -1.7).add(s.dark, rod(0.055, 0.32, 'y', 20), -0.5, 2.49, -1.7);
    k.add(s.dark, rod(0.05, 0.12, 'y', 16), 0.52, 2.15, -1.5).add(s.dark, rod(0.1, 0.11, 'y', 20), 0.52, 2.25, -1.5);
    // 後方水箱罩與弧形配重
    k.add(s.trim, block(1.2, 0.5, 0.03, 0.01), 0, 1.86, -2.9);
    for (let i = 0; i < 8; i++) k.add(s.dark, block(1.16, 0.022, 0.03, 0.006), 0, 1.65 + i * 0.058, -2.915);
    k.add(s.dark, tray([[-0.75, -2.84], [-0.75, -3.0], [-0.62, -3.12], [-0.3, -3.185], [0, -3.195], [0.3, -3.185], [0.62, -3.12], [0.75, -3.0], [0.75, -2.84]], 0.56, 0.035), 0, 1.03, 0);
    for (const a of [-1, 1]) k.add(s.hazard, block(0.36, 0.11, 0.025, 0.008), a * 0.3, 1.2, -3.18, { y: a * -7 });
    k.add(s.frame, block(0.2, 0.14, 0.2, 0.03), 0, 0.92, -2.85).add(s.pin, rod(0.03, 0.22, 'y', 12), 0, 0.94, -2.9);
    // 舉臂座:兩片耳板與橫軸
    const ear = soften([[0.35, 1.0], [0.7, 2.02], [0.86, 2.14], [1.04, 2.12], [1.16, 1.95], [1.5, 1.3], [1.5, 1.0]], 0.1);
    for (const a of [-1, 1]) k.add(s.body, slab(ear, 0.07, 0.012), a * 0.25);
    k.add(s.body, block(0.5, 0.55, 0.7, 0.04), 0, 1.35, 0.92).add(s.ram, rod(0.1, 1.08, 'x', 24), 0, armPivot.y, armPivot.r).add(s.pin, rod(0.06, 1.46, 'x', 20), 0, armPivot.y, armPivot.r);
    k.add(s.pin, rod(0.05, 0.56, 'x', 16), 0, 2.05, 0.95).add(s.pin, rod(0.05, 1.08, 'x', 16), 0, 1.1, 1.0);
    k.into(this.root);
  }

  /** 舉臂:原點在轉軸,沿 +Z 伸出 */
  private lift(s: Skin) {
    const k = new Kit(), L = this.cfg.armLength, w = 0.62;
    // 臂端就是鏟斗真正的轉軸;臂身收窄,全部角度都留在斗背凹槽內
    const side = soften([[-0.15, -0.14], [-0.15, 0.16], [L * 0.45, 0.34], [L - 0.95, 0.15], [L - 0.45, 0.08], [L + 0.085, 0.08], [L + 0.085, -0.08], [L - 0.45, -0.08], [L * 0.5, 0.02]], 0.08, 7);
    for (const a of [-1, 1]) {
      k.add(s.arm, slab(side, 0.16, 0.02), a * w);
      k.add(s.dark, rod(0.12, 0.19, 'x', 24), a * w).add(s.dark, rod(0.095, 0.2, 'x', 24), a * w, 0, L).add(s.pin, rod(0.05, 0.38, 'x', 16), a * w, 0, L);
      k.add(s.dark, block(0.05, 0.22, 0.24, 0.03), a * 0.515, 0.12, L * 0.6);
      for (const g of [0, 0.04]) k.add(s.pin, pipe([[a * (w - 0.095), 0.14 + g, 0.2], [a * (w - 0.095), 0.24 + g, L * 0.44], [a * (w - 0.095), 0.12 + g, L * 0.64]], 0.012));
    }
    k.add(s.arm, rod(0.1, 2 * w - 0.14, 'x', 24), 0, 0.06, L * 0.66).add(s.pin, rod(0.05, 1.0, 'x', 16), 0, 0.1, L * 0.6);
    k.into(this.arm);
  }

  /** 鏟斗:原點在鉸接點 */
  private scoop(s: Skin) {
    const k = new Kit(), { lip, width: W } = this.cfg.bucket, X = W / 2;
    const back = soften([[lip.u - 0.08, lip.v + 0.005], [0.1, lip.v - 0.04], [-0.12, lip.v + 0.2], [-0.13, 0.45], [0.18, 0.86]], 0.24, 7).slice(8, -8);
    const outer: P2[] = [[lip.u - 0.08, lip.v + 0.005], ...back, [0.18, 0.86]], inner = outer.map(([u, v], i): P2 => {
      const a = outer[Math.max(0, i - 1)], b = outer[Math.min(outer.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [u + ((b[1] - a[1]) / l) * 0.045, v - ((b[0] - a[0]) / l) * 0.045];
    });
    // 斗背在兩支舉臂處內凹,讓轉軸露在斗外;凹槽兩側的側板就是插銷座
    const { from, to } = SLOT, shell: P2[] = [...outer, ...inner.reverse()];
    k.add(s.steel, slab(shell, 2 * from, 0.008));
    for (const a of [-1, 1]) {
      const edge = W / 2 - 0.03;
      k.add(s.steel, slab(shell, edge - to, 0.008), (a * (edge + to)) / 2);
      k.add(s.steel, slab([[0.7, lip.v + 0.005], [0.22, lip.v - 0.01], [0.15, -0.17], [0.15, 0.62], [0.18, 0.86], [0.225, 0.86], [0.195, 0.62], [0.195, -0.15], [0.24, lip.v + 0.035], [0.7, lip.v + 0.05]], to - from, 0.006), (a * (from + to)) / 2);
      k.add(s.steel, slab([[lip.u - 0.6, lip.v + 0.005], [lip.u - 0.6, lip.v + 0.05], [lip.u - 0.08, lip.v + 0.05], [lip.u - 0.08, lip.v + 0.005]], to - from, 0.006), (a * (from + to)) / 2);
      for (const x of [from, to]) k.add(s.steel, slab([...back, [0.18, 0.86], [0.23, 0.86], [0.2, 0.6], [0.2, -0.14], [0.26, lip.v + 0.02]], 0.035, 0.006), a * x).add(s.dark, rod(0.1, 0.055, 'x', 24), a * x);
    }
    // 斗刃:整片刀板、螺栓與兩端護角
    k.add(s.steel, slab([[lip.u - 0.34, lip.v], [lip.u - 0.32, lip.v + 0.05], [lip.u - 0.06, lip.v + 0.045], [lip.u, lip.v + 0.012], [lip.u, lip.v]], W - 0.04, 0.005));
    for (let i = 0; i < 12; i++) k.add(s.pin, rod(0.024, 0.02, 'y', 6), (i / 11 - 0.5) * (W - 0.3), lip.v + 0.055, lip.u - 0.17);
    for (const a of [-1, 1]) {
      const x = a * (X - 0.045);
      k.add(s.steel, slab([[lip.u - 0.06, lip.v + 0.01], ...outer.slice(1), [0.26, 0.86], [0.4, 0.62]], 0.045, 0.01), x);
      k.add(s.steel, slab(soften([[lip.u - 0.02, lip.v], [lip.u - 0.05, lip.v + 0.12], [0.42, 0.62], [0.34, 0.56], [lip.u - 0.3, lip.v + 0.06], [lip.u - 0.3, lip.v]], 0.03), 0.035, 0.008), a * (X - 0.018));
      // 與傾斜缸相接的耳板
      k.add(s.steel, slab(soften([[-0.24, 0.5], [-0.2, 0.66], [0.04, 0.74], [-0.06, 0.52], [-0.12, 0.4]], 0.04), 0.035, 0.008), a * 0.13);
      for (const at of [0.95, 0.38]) k.add(s.steel, slab([...outer.slice(3, -1), ...outer.slice(3, -1).map(([u, v]): P2 => { const l = Math.hypot(u - 0.6, v - 0.3); return [u + ((u - 0.6) / l) * 0.03, v + ((v - 0.3) / l) * 0.03]; }).reverse()], 0.06, 0.005), a * at);
    }
    k.add(s.pin, rod(0.045, 0.34, 'x', 16), 0, 0.58, -0.15);
    // 上緣防溢板
    k.add(s.steel, block(W - 0.08, 0.05, 0.08, 0.015), 0, 0.85, 0.21, { x: 35 });
    k.into(this.bucket);
  }
  /** 駕駛艙視角時,外部艙殼換成內裝 */
  setInterior(inside: boolean) { this.cab.visible = !inside; this.interior.group.visible = inside; }

  update(s: LoaderState) {
    const { cfg } = this;
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.set(-s.pitch, s.heading, s.roll, 'YXZ');
    this.arm.rotation.x = -s.arm; this.arm.updateMatrix();
    const pin = bucketPin(s, cfg);
    this.bucket.position.set(0, pin.y, pin.r); this.bucket.rotation.x = -s.tilt; this.bucket.updateMatrix();
    const fill = Math.min(1, s.load / cfg.bucket.capacity);
    this.soil.set(fill, s.mix, s.tilt + s.pitch);
    const on = (o: THREE.Object3D, x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(o.matrix);
    this.rams.forEach((r, i) => { const x = i ? -0.42 : 0.42; r.set(new THREE.Vector3(x, 1.1, 1), on(this.arm, x, 0.1, cfg.armLength * 0.6)); });
    this.tiltRam.set(new THREE.Vector3(0, 2.05, 0.95), on(this.bucket, 0, 0.58, -0.15));
    for (const w of this.wheels) { if (w.steers) w.hub.rotation.y = s.steer; w.spin.rotation.x = s.travel / cfg.wheelRadius; }
  }
}
