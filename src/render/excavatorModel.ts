import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import { ExcavatorCab, type Gauge } from './excavatorCab';
import { armPose, bucketProfile, type ExcavatorState } from '../sim/excavator';
import { Crawler, Ram, shadows, surfaces, type Skin } from './machineFittings';
import { SoilLoad } from './soilLoad';
import { block, Hoses, inset, Kit, pipe, rod, slab, soften, tray } from './machineParts';
import { setBeam, type P2 } from './parts';

/** 挖土機。前端可換成別的工具(見 BreakerModel),底盤、上車身與手臂相同。 */
export class ExcavatorModel {
  readonly root = new THREE.Group();
  /** 駕駛艙鏡頭位置 */
  readonly eye = new THREE.Object3D();
  private upper = new THREE.Group();
  private boom = new THREE.Group();
  private stick = new THREE.Group();
  /** 鏟斗,或換裝的工具 */ protected bucket = new THREE.Group();
  /** 斗內的土 */ private soil: SoilLoad | null = null;
  private tracks: Crawler;
  private cyl: { boom: Ram[]; stick: Ram; bucket: Ram };
  private rocker = new THREE.Group();
  private link = new THREE.Group();
  private cabShell = new THREE.Group();
  /** 坐進去才顯示的內裝 */ readonly interior: ExcavatorCab;
  private hoses: { base: Hoses; elbow: Hoses };

  constructor(protected cfg: Params['excavator'], private dig: Params['dig'], gauge?: Gauge) {
    const s = surfaces({ body: [1.75, 1.2], cab: [0.42, -0.25] });
    this.tracks = new Crawler({ x: cfg.trackGauge / 2, half: 1.65, radius: 0.42, width: 0.6, shoes: 44, grousers: 3 }, s);
    this.chassis(s); this.house(s); this.cab(s); this.arms(s);
    this.front(s);

    this.cyl = { boom: [new Ram(1.7, 0.12, s), new Ram(1.7, 0.12, s)], stick: new Ram(1.9, 0.12, s), bucket: new Ram(1.45, 0.1, s) };
    const bars = new Kit();
    for (const x of [-0.19, 0.19]) bars.add(s.dark, slab(soften([[-0.07, -0.06], [-0.07, 0.06], [0.62, 0.05], [0.62, -0.05]], 0.05), 0.045, 0.01), x);
    bars.add(s.pin, rod(0.05, 0.48, 'x')).into(this.rocker);
    bars.add(s.dark, slab(soften([[-0.08, -0.07], [-0.08, 0.07], [0.67, 0.06], [0.67, -0.06]], 0.05), 0.2, 0.015)).add(s.pin, rod(0.05, 0.48, 'x')).add(s.pin, rod(0.05, 0.42, 'x'), 0, 0, 0.6).into(this.link);
    this.hoses = { base: new Hoses([-0.15, -0.09, 0.09, 0.15], 0.021, s.rubber), elbow: new Hoses([-0.29, -0.245, 0.245, 0.29], 0.019, s.rubber) };
    this.hoses.base.mesh.name = 'baseHoses'; this.hoses.elbow.mesh.name = 'elbowHoses';

    this.root.add(this.tracks.group, this.upper);
    this.upper.add(this.cabShell, this.eye, this.boom, this.stick, this.bucket, ...this.cyl.boom.map((c) => c.group),
      this.cyl.stick.group, this.cyl.bucket.group, this.rocker, this.link, this.hoses.base.mesh, this.hoses.elbow.mesh);
    shadows(this.root, s);
    this.interior = new ExcavatorCab(cfg, dig, gauge);
    this.interior.group.position.copy(this.cabShell.position); this.interior.group.visible = false;
    this.eye.position.copy(this.cabShell.position).add(this.interior.eye);
    this.upper.add(this.interior.group);
  }

  /** 小臂前端的工具 */
  protected front(s: Skin) {
    const W = this.cfg.bucketWidth;
    this.scoop(s, W);
    // 斗內的土:填滿斗殼、頂面略微隆起,依載量縮放
    this.soil = new SoilLoad({ exposed: [[0.05, 0.1], [0.08, 0.02], [0.4, -0.2], [0.75, -0.27], [1.1, -0.17], [1.38, 0]], back: [[0.05, 0.28], [0.32, 0.54], [0.74, 0.64], [1.1, 0.44], [1.38, 0]], width: W - 0.14, shoulder: 0.62, clods: 150 });
    this.bucket.add(this.soil);
  }

  /** 底盤:中央座、連到兩側履帶架的斜腿、迴轉齒環 */
  private chassis(s: Skin) {
    const k = new Kit();
    k.add(s.frame, tray(soften([[-0.75, -0.75], [0.75, -0.75], [0.75, 0.75], [-0.75, 0.75]], 0.4), 0.4), 0, 0.46, 0);
    for (const a of [-1, 1]) for (const b of [-1, 1]) k.add(s.frame, block(1.0, 0.27, 0.42, 0.04), a * 0.72, 0.55, b * 0.68, { y: -a * b * 28 });
    k.add(s.frame, rod(0.75, 0.16, 'y', 48), 0, 0.93, 0).add(s.dark, rod(0.68, 0.12, 'y', 48), 0, 1.05, 0);
    for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2; k.add(s.pin, rod(0.018, 0.03, 'y', 6), Math.sin(a) * 0.71, 1.02, Math.cos(a) * 0.71); }
    k.into(this.root);
  }

  /** 上車身:引擎室、配重、右側油箱與踏板;駕駛艙在左(+X) */
  private house(s: Skin) {
    const k = new Kit();
    k.add(s.frame, tray(soften([[-1.3, -2.3], [1.3, -2.3], [1.3, 1.25], [-1.3, 1.25]], 0.12), 0.25), 0, 1.095, 0);
    // 引擎室與側門;門板略微凸出,縫隙自然出現陰影
    k.add(s.body, block(2.56, 1.0, 1.9, 0.07), 0, 1.85, -1.25);
    for (const x of [-1.28, 1.28]) {
      const out = Math.sign(x);
      k.add(s.body, block(0.04, 0.8, 0.86, 0.018), x, 1.84, -0.8).add(s.body, block(0.04, 0.8, 0.86, 0.018), x, 1.84, -1.7);
      // 散熱百葉
      k.add(s.trim, block(0.012, 0.42, 0.6, 0.004), x + out * 0.018, 1.93, -1.7);
      for (let i = 0; i < 8; i++) k.add(s.body, block(0.012, 0.035, 0.58, 0.005), x + out * 0.022, 1.75 + i * 0.052, -1.7, { z: out * 28 });
      k.add(s.trim, block(0.03, 0.035, 0.13, 0.01), x + out * 0.025, 1.84, -0.48).add(s.trim, block(0.03, 0.035, 0.13, 0.01), x + out * 0.025, 1.6, -1.38);
      for (const z of [-1.2, -1.27]) for (const y of [1.55, 2.13]) k.add(s.dark, rod(0.016, 0.1, 'y', 8), x + out * 0.012, y, z);
    }
    // 引擎蓋、格柵、排氣管、進氣筒
    k.add(s.body, block(1.75, 0.1, 1.15, 0.045), 0.05, 2.37, -1.5);
    k.add(s.trim, block(0.75, 0.02, 0.6, 0.006), 0.4, 2.425, -1.5);
    for (let i = 0; i < 9; i++) k.add(s.dark, block(0.75, 0.018, 0.02, 0.005), 0.4, 2.436, -1.76 + i * 0.065);
    for (const x of [-0.35, 0.75]) k.add(s.trim, block(0.12, 0.03, 0.03, 0.01), x, 2.43, -0.95);
    k.add(s.dark, rod(0.1, 0.06, 'y', 20), -0.8, 2.37, -1.4).add(s.dark, rod(0.062, 0.42, 'y', 20), -0.8, 2.56, -1.4);
    k.add(s.dark, rod(0.05, 0.16, 'y', 20), -0.8, 2.82, -1.43, {}).add(s.dark, rod(0.085, 0.24, 'y', 20), -0.8, 2.52, -1.4);
    k.add(s.dark, rod(0.05, 0.14, 'y', 16), -0.98, 2.42, -0.75).add(s.dark, rod(0.1, 0.12, 'y', 20), -0.98, 2.53, -0.75);
    k.add(s.dark, block(2.0, 0.015, 0.36, 0.006), -0.1, 2.355, -0.52);
    // 配重:後緣弧形
    const back: P2[] = [[-1.3, -2.16], [-1.3, -2.32], [-1.16, -2.48], [-0.8, -2.59], [-0.4, -2.64], [0, -2.65], [0.4, -2.64], [0.8, -2.59], [1.16, -2.48], [1.3, -2.32], [1.3, -2.16]];
    k.add(s.dark, tray(back, 0.95, 0.045), 0, 1.33, 0);
    k.add(s.hazard, block(0.52, 0.13, 0.03, 0.01), -0.62, 1.5, -2.615, { y: 6.5 }).add(s.hazard, block(0.52, 0.13, 0.03, 0.01), 0.62, 1.5, -2.615, { y: -6.5 });
    for (const x of [-1, 1]) {
      k.add(s.trim, block(0.2, 0.1, 0.04, 0.015), x * 0.98, 1.95, -2.545, { y: x * -17 }).add(s.red, block(0.16, 0.06, 0.03, 0.012), x * 0.985, 1.95, -2.562, { y: x * -17 });
      k.add(s.pin, pipe([[x * 0.45 - 0.09, 2.26, -2.38], [x * 0.45 - 0.09, 2.36, -2.38], [x * 0.45 + 0.09, 2.36, -2.38], [x * 0.45 + 0.09, 2.26, -2.38]], 0.022, false));
    }
    // 右前方:油箱與工具箱、加油口、防滑踏板、扶手
    k.add(s.body, block(0.73, 0.8, 0.74, 0.05), -0.9, 1.74, 0.02).add(s.body, block(0.73, 0.5, 0.76, 0.05), -0.9, 1.59, 0.77);
    k.add(s.dark, block(0.6, 0.015, 0.6, 0.006), -0.9, 1.845, 0.78).add(s.dark, block(0.6, 0.015, 0.58, 0.006), -0.9, 2.145, 0.02);
    for (let i = 0; i < 6; i++) k.add(s.pin, block(0.5, 0.01, 0.018, 0.004), -0.9, 1.857, 0.57 + i * 0.085);
    k.add(s.trim, rod(0.065, 0.06, 'y', 18), -1.08, 2.17, -0.14).add(s.body, block(0.03, 0.34, 0.6, 0.012), -1.265, 1.57, 0.78).add(s.trim, block(0.03, 0.03, 0.11, 0.01), -1.285, 1.66, 0.78);
    k.add(s.dark, pipe([[-1.22, 1.84, 1.08], [-1.22, 2.34, 0.98], [-1.22, 2.5, 0.3], [-1.22, 2.5, -0.25], [-1.22, 2.3, -0.3]], 0.018, false)).add(s.dark, pipe([[-1.22, 2.14, 0.3], [-1.22, 2.5, 0.3]], 0.016, false));
    k.add(s.lamp, rod(0.06, 0.05, 'z', 18), -0.75, 1.62, 1.155).add(s.trim, rod(0.078, 0.05, 'z', 18), -0.75, 1.62, 1.14);
    k.add(s.dark, block(0.34, 0.03, 0.16, 0.01), -1.06, 1.2, 1.3).add(s.dark, block(0.34, 0.03, 0.16, 0.01), 0.9, 1.2, 1.3);
    // 油管出口座
    k.add(s.dark, block(0.44, 0.07, 0.14, 0.02), 0, 2.38, -0.52);
    for (const x of [-0.15, -0.09, 0.09, 0.15]) k.add(s.pin, rod(0.027, 0.07, 'y', 6), x, 2.44, -0.52);
    // 大臂座:兩片厚耳板與插銷
    const ear = soften([[-0.42, 1.33], [-0.2, 1.98], [0.02, 2.11], [0.2, 2.1], [0.34, 1.9], [0.62, 1.55], [0.98, 1.52], [0.98, 1.33]], 0.09);
    for (const x of [-0.26, 0.26]) k.add(s.body, slab(ear, 0.07, 0.012), x);
    k.add(s.pin, rod(0.085, 0.68, 'x'), 0, this.cfg.boomPivot.y, this.cfg.boomPivot.r).add(s.dark, rod(0.13, 0.62, 'x'), 0, this.cfg.boomPivot.y, this.cfg.boomPivot.r);
    k.add(s.pin, rod(0.06, 0.98, 'x'), 0, 1.45, 0.75);
    k.into(this.upper);
  }

  /** 駕駛艙:骨架、門窗、座椅與操縱桿 */
  private cab(s: Skin) {
    const g = this.cabShell, k = new Kit(), w = 0.44;
    g.position.set(0.85, 1.35, 0.45);
    const outline = soften([[-0.72, 0], [-0.72, 1.62], [0.56, 1.62], [0.73, 0.75], [0.73, 0]], 0.1);
    const window1 = soften([[-0.05, 0.62], [-0.05, 1.5], [0.48, 1.5], [0.63, 0.74], [0.6, 0.62]], 0.07).reverse();
    const window2 = soften([[-0.62, 0.62], [-0.62, 1.5], [-0.14, 1.5], [-0.14, 0.62]], 0.07).reverse();
    for (const x of [-w, w]) k.add(s.trim, slab(outline, 0.05, 0.012, [window1, window2]), x);
    // 門板、門把、鉸鏈、扶手只在左側
    k.add(s.cab, slab(soften([[-0.1, 0.06], [-0.1, 0.55], [0.68, 0.55], [0.69, 0.06]], 0.06), 0.03, 0.01), w + 0.025).add(s.cab, slab(soften([[-0.69, 0.06], [-0.69, 0.55], [-0.15, 0.55], [-0.15, 0.06]], 0.06), 0.03, 0.01), w + 0.025);
    k.add(s.cab, slab(soften([[-0.69, 0.06], [-0.69, 0.55], [0.68, 0.55], [0.69, 0.06]], 0.06), 0.03, 0.01), -w - 0.02);
    k.add(s.trim, block(0.03, 0.04, 0.13, 0.01), w + 0.05, 0.48, 0.05).add(s.dark, pipe([[w + 0.03, 0.62, -0.1], [w + 0.08, 0.66, -0.1], [w + 0.08, 1.35, -0.1], [w + 0.03, 1.4, -0.1]], 0.014, false));
    // 前後框、上蓋、底板
    k.add(s.cab, block(0.84, 0.3, 0.05, 0.02), 0, 0.2, 0.72).add(s.trim, block(0.84, 0.05, 0.05, 0.015), 0, 0.38, 0.715).add(s.trim, block(0.84, 0.07, 0.06, 0.015), 0, 1.57, 0.55);
    k.add(s.cab, block(0.84, 0.6, 0.05, 0.02), 0, 0.3, -0.69).add(s.trim, block(0.84, 0.07, 0.05, 0.015), 0, 1.57, -0.69);
    k.add(s.cab, block(0.96, 0.09, 1.42, 0.04), 0, 1.655, -0.05).add(s.trim, block(0.6, 0.02, 0.6, 0.008), 0, 1.705, -0.05).add(s.frame, block(0.86, 0.06, 1.4, 0.02), 0, 0.03, 0);
    for (const x of [-0.3, 0.3]) k.add(s.trim, block(0.15, 0.1, 0.09, 0.02), x, 1.72, 0.6).add(s.lamp, block(0.12, 0.07, 0.03, 0.012), x, 1.72, 0.64);
    k.add(s.trim, rod(0.055, 0.03, 'y', 16), 0.3, 1.72, -0.55).add(s.amber, rod(0.045, 0.1, 'y', 16), 0.3, 1.78, -0.55);
    // 雨刷、後視鏡
    k.add(s.trim, pipe([[0.12, 0.44, 0.745], [-0.05, 0.85, 0.72], [-0.1, 1.2, 0.665]], 0.009));
    k.add(s.trim, pipe([[w, 1.45, 0.6], [w + 0.16, 1.5, 0.72], [w + 0.18, 1.3, 0.74]], 0.012)).add(s.trim, block(0.15, 0.26, 0.04, 0.015), w + 0.18, 1.2, 0.74, { y: -12 }).add(s.chrome, block(0.12, 0.22, 0.006, 0.002), w + 0.183, 1.2, 0.718, { y: 168 });
    // 座椅、扶手箱、操縱桿、螢幕
    k.add(s.rubber, block(0.44, 0.14, 0.44, 0.05), 0, 0.5, -0.12).add(s.rubber, block(0.42, 0.62, 0.13, 0.05), 0, 0.85, -0.36, { x: -8 }).add(s.rubber, block(0.26, 0.17, 0.1, 0.04), 0, 1.24, -0.42).add(s.trim, block(0.3, 0.36, 0.34, 0.03), 0, 0.24, -0.12);
    for (const x of [-0.31, 0.31]) k.add(s.trim, block(0.13, 0.2, 0.55, 0.03), x, 0.55, -0.02).add(s.trim, rod(0.014, 0.18, 'y', 8), x, 0.73, 0.18).add(s.rubber, block(0.045, 0.11, 0.05, 0.018), x, 0.85, 0.18);
    k.add(s.trim, block(0.05, 0.17, 0.24, 0.015), -0.36, 1.0, 0.42, { y: 30 });
    for (const x of [-0.1, 0.1]) k.add(s.trim, rod(0.014, 0.42, 'y', 8), x, 0.28, 0.44, { x: 12 });
    const pane = (outline: P2[]) => slab(outline, 0.012, 0.002);
    k.add(s.glass, pane([[-0.66, 0.58], [-0.66, 1.54], [0.52, 1.54], [0.67, 0.7], [0.66, 0.58]]), w).add(s.glass, pane([[-0.66, 0.58], [-0.66, 1.54], [0.52, 1.54], [0.67, 0.7], [0.66, 0.58]]), -w);
    k.add(s.glass, slab([[0.7, 0.4], [0.7, 0.75], [0.545, 1.55], [0.555, 1.55], [0.712, 0.75], [0.712, 0.4]], 0.82, 0.002)).add(s.glass, block(0.82, 0.95, 0.012, 0.002), 0, 1.07, -0.69);
    k.into(g);
  }

  private arms(s: Skin) {
    const L = this.cfg.boomLength, S = this.cfg.stickLength, k = new Kit();
    const boom = soften([[-0.2, -0.2], [-0.2, 0.22], [L * 0.4, 1.12], [L * 0.52, 1.12], [L + 0.05, 0.22], [L + 0.2, 0], [L + 0.05, -0.2], [L * 0.5, 0.42], [L * 0.4, 0.42]], 0.32, 8);
    k.add(s.arm, slab(boom, 0.36, 0.014)).add(s.arm, slab(inset(boom, 0.035), 0.42, 0.02));
    // 補強板、插銷座、插銷
    for (const x of [-0.215, 0.215]) k.add(s.arm, slab(soften([[L * 0.33, 0.52], [L * 0.36, 0.88], [L * 0.47, 0.9], [L * 0.52, 0.55]], 0.12), 0.03, 0.01), x);
    k.add(s.dark, rod(0.12, 0.5, 'x'), 0, 0.62, L * 0.42).add(s.pin, rod(0.065, 0.96, 'x'), 0, 0.62, L * 0.42);
    k.add(s.dark, rod(0.17, 0.46, 'x', 28)).add(s.dark, rod(0.15, 0.48, 'x', 28), 0, 0, L).add(s.pin, rod(0.075, 0.56, 'x'), 0, 0, L);
    for (const x of [-0.15, 0.15]) k.add(s.arm, slab(soften([[L * 0.4, 1.06], [L * 0.43, 1.33], [L * 0.47, 1.33], [L * 0.53, 1.06]], 0.07), 0.05, 0.01), x);
    k.add(s.pin, rod(0.05, 0.42, 'x'), 0, 1.25, L * 0.45);
    // 沿上緣的油管與管夾
    for (const x of [-0.15, -0.09, 0.09, 0.15]) {
      // 末段由上緣翻到側面,接上跨過肘部的軟管
      const out = Math.sign(x) * (Math.abs(x) > 0.1 ? 0.245 : 0.29);
      k.add(s.pin, pipe([[x, 0.67, 1.0], [x, 0.93, 1.75], [x, 1.14, 2.35], [x, 1.15, 2.9], [x, 0.95, 3.6], [x, 0.74, 4.3], [out, 0.62, 4.62], [out, 0.42, 4.8], [out, 0.2, L - 0.75]], 0.016));
    }
    for (const x of [-0.255, 0.255]) k.add(s.dark, block(0.11, 0.06, 0.1, 0.012), x, 0.2, L - 0.75, { x: 30 });
    k.add(s.dark, block(0.4, 0.05, 0.08, 0.01), 0, 0.68, 1.03, { x: -20 });
    for (const [z, y, tilt] of [[1.35, 0.8, -20], [3.45, 1.0, 18], [4.3, 0.725, 18]]) k.add(s.dark, block(0.4, 0.035, 0.06, 0.008), 0, y, z, { x: tilt });
    // 工作燈
    k.add(s.trim, block(0.13, 0.11, 0.09, 0.02), 0.275, 0.86, L * 0.5).add(s.lamp, block(0.1, 0.08, 0.03, 0.012), 0.275, 0.86, L * 0.5 + 0.04);
    k.into(this.boom);

    const stick = soften([[-0.75, 0.05], [-0.7, 0.3], [0.2, 0.5], [S, 0.16], [S + 0.12, 0], [S, -0.14], [0.1, -0.24]], 0.12, 6);
    k.add(s.stick, slab(stick, 0.27, 0.012)).add(s.stick, slab(inset(stick, 0.03), 0.32, 0.018));
    for (const x of [-0.165, 0.165]) k.add(s.stick, slab(soften([[-0.25, -0.1], [-0.2, 0.3], [0.3, 0.38], [0.45, 0.02], [0.1, -0.18]], 0.12), 0.025, 0.008), x);
    k.add(s.dark, rod(0.16, 0.36, 'x', 28)).add(s.pin, rod(0.05, 0.4, 'x'), 0, 0.2, -0.65).add(s.dark, rod(0.1, 0.36, 'x'), 0, 0.08, S - 0.5).add(s.pin, rod(0.05, 0.5, 'x'), 0, 0.08, S - 0.5);
    k.add(s.dark, rod(0.12, 0.36, 'x', 24), 0, 0, S);
    for (const x of [-0.12, 0.12]) k.add(s.stick, slab(soften([[-0.05, 0.4], [0.05, 0.68], [0.23, 0.68], [0.42, 0.42]], 0.07), 0.045, 0.01), x);
    k.add(s.pin, rod(0.045, 0.34, 'x'), 0, 0.6, 0.15);
    for (const x of [-1, 1]) {
      k.add(s.dark, block(0.15, 0.06, 0.1, 0.012), x * 0.24, 0.1, 0.7);
      for (const [w, y] of [[0.205, 0.12], [0.19, 0.075]]) k.add(s.pin, pipe([[x * w, y, 0.7], [x * w, y, 1.4], [x * w, y - 0.02, S - 0.85]], 0.014));
      k.add(s.dark, block(0.08, 0.13, 0.1, 0.012), x * 0.185, 0.08, S - 0.82).add(s.dark, block(0.07, 0.12, 0.05, 0.01), x * 0.185, 0.095, 1.4);
    }
    k.into(this.stick);
  }

  /** 鏟斗:弧形斗殼、側板、側刃、斗背耐磨條與斗齒 */
  private scoop(s: Skin, W: number) {
    const k = new Kit(), U = this.cfg.bucketLength;
    // 斗刃退後一點,讓斗齒明顯突出;齒尖仍在原本的位置
    const lipEdge: P2 = [U - 0.06, 0.1];
    const outer = [...bucketProfile].map(({ u, v }) => [u, v] as P2), curved = [lipEdge, ...soften(outer, 0.2, 6).slice(7, -7), outer[outer.length - 1]];
    const inner = curved.map(([u, v], i) => {
      const a = curved[Math.max(0, i - 1)], b = curved[Math.min(curved.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [u + ((a[1] - b[1]) / l) * -0.05, v + ((b[0] - a[0]) / l) * 0.05] as P2;
    }).reverse();
    k.add(s.steel, slab([...curved, ...inner], W - 0.07, 0.008));
    const cheek: P2[] = [[0, 0], ...[...curved].reverse()];
    for (const side of [-1, 1]) {
      // 含側刃與螺栓的總寬等於模擬的斗寬
      const x = side * (W / 2 - 0.06);
      k.add(s.steel, slab(cheek, 0.05, 0.01), x);
      // 側刃與斗口加強邊
      k.add(s.steel, slab(soften([[0.7, -0.02], [0.72, 0.1], [1.22, 0.16], [1.4, 0.02], [1.34, -0.03]], 0.04), 0.035, 0.008), x + side * 0.035).add(s.steel, slab([[0.05, -0.02], [0.05, 0.06], [0.75, 0.06], [0.75, -0.02]], 0.03, 0.008), x + side * 0.03);
      for (const u of [0.86, 1.02, 1.18]) k.add(s.pin, rod(0.024, 0.03, 'x', 6), x + side * 0.045, 0.06, u);
      // 與小臂、連桿相接的耳板
      k.add(s.steel, slab(soften([[-0.12, -0.08], [-0.1, 0.46], [0.12, 0.52], [0.42, 0.7], [0.3, 0.36], [0.14, -0.06]], 0.07), 0.05, 0.012), side * 0.225);
    }
    k.add(s.pin, rod(0.06, 0.56, 'x')).add(s.pin, rod(0.05, 0.54, 'x'), 0, 0.38, 0.05);
    // 斗背耐磨條
    const strip = curved.slice(1, -3), thick = strip.map(([u, v]) => { const l = Math.hypot(u - 0.7, v - 0.1); return [u + ((u - 0.7) / l) * 0.02, v + ((v - 0.1) / l) * 0.02] as P2; }).reverse();
    for (const x of [-0.42, -0.14, 0.14, 0.42]) k.add(s.steel, slab([...strip, ...thick], 0.07, 0.004), x);
    k.add(s.steel, slab([[U - 0.3, 0.04], [U - 0.1, 0.085], [U - 0.07, 0.06], [U - 0.13, 0], [U - 0.3, 0]], W - 0.07, 0.006));
    for (let i = 0; i < 5; i++) {
      const x = (i / 4 - 0.5) * (W - 0.19);
      k.add(s.steel, slab([[U - 0.28, -0.03], [U - 0.27, 0.1], [U - 0.1, 0.085], [U - 0.05, 0.06], [U - 0.05, -0.01], [U - 0.1, -0.035]], 0.115, 0.012), x);
      k.add(s.steel, slab([[U - 0.1, -0.02], [U - 0.1, 0.07], [U + 0.02, 0.04], [U + 0.045, 0.02], [U + 0.02, 0]], 0.085, 0.01), x);
    }
    k.into(this.bucket);
  }

  /** 駕駛艙視角時,外部艙殼換成內裝 */
  setInterior(inside: boolean) { this.cabShell.visible = !inside; this.interior.group.visible = inside; }

  /** 目前姿勢下,o 上一點在上車身座標的位置 */
  protected on(o: THREE.Object3D, u: number, v: number, x = 0) { return new THREE.Vector3(x, v, u).applyMatrix4(o.matrix); }
  protected get armEnd() { return this.stick; }
  protected get turret() { return this.upper; }

  update(s: ExcavatorState) {
    const cfg = this.cfg;
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.set(-s.pitch, s.heading, s.roll, 'YXZ');
    const fill = Math.min(1, s.load / this.dig.capacity);
    this.upper.rotation.y = s.swing;
    const pose = armPose(s, cfg);
    const place = (o: THREE.Object3D, p: { r: number; y: number }, angle: number) => {
      o.position.set(0, p.y, p.r); o.rotation.x = -angle; o.updateMatrix();
    };
    place(this.boom, cfg.boomPivot, pose.boomAngle);
    place(this.stick, pose.stickPivot, pose.stickAngle);
    place(this.bucket, pose.bucketPivot, pose.bucketAngle);
    this.soil?.set(fill, s.mix, pose.bucketAngle + s.pitch * Math.cos(s.swing));
    const on = this.on;

    this.cyl.boom.forEach((c, i) => {
      const x = i ? 0.32 : -0.32;
      c.set(new THREE.Vector3(x, 1.45, 0.75), on(this.boom, cfg.boomLength * 0.42, 0.62, x));
    });
    this.cyl.stick.set(on(this.boom, cfg.boomLength * 0.45, 1.25), on(this.stick, -0.65, 0.2));

    // 搖桿:以兩圓交點求出鏟斗連桿的關節
    const a = on(this.stick, cfg.stickLength - 0.5, 0.08), b = on(this.bucket, 0.05, 0.38);
    const r1 = 0.55, r2 = 0.6, ab = b.clone().sub(a), d = Math.min(Math.max(ab.length(), 0.1), r1 + r2 - 0.001);
    const t = (r1 * r1 - r2 * r2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, r1 * r1 - t * t));
    ab.normalize();
    const joint = a.clone().addScaledVector(ab, t).add(new THREE.Vector3(0, ab.z, -ab.y).multiplyScalar(h));
    setBeam(this.rocker, a, joint);
    setBeam(this.link, joint, b);
    this.cyl.bucket.set(on(this.stick, 0.15, 0.6), joint);

    // 跨過關節的油管,留有鬆弛
    this.hoses.base.arch(new THREE.Vector3(0, 2.39, -0.52), new THREE.Vector3(0, 2.95, -0.52), on(this.boom, 0.5, 0.72), on(this.boom, 1.02, 0.67));
    this.hoses.elbow.around(on(this.boom, cfg.boomLength, 0), on(this.boom, cfg.boomLength - 0.75, 0.2), on(this.stick, 0.7, 0.1), 0.3);

    this.tracks.update(s.trackL, s.trackR);
  }
}
