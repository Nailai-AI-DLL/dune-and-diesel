import { t } from '../i18n';
import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import type { ExcavatorCommand } from '../sim/command';
import { armPose, type ExcavatorState } from '../sim/excavator';
import { dirtyGlass } from './cabGlass';
import { excavatorLevers, Spring } from './cabMotion';
import { armConsole, chair, DEG, Instruments, Joystick, lampSkin, lathe, seal, skins, slopes, switches, tremble, type CabFeel } from './cabParts';
import { excavatorPicture } from './cabScreen';
import { block, Kit, pipe, rod, slab, soften } from './machineParts';

/** 螢幕上的狀態文字、讀數與第三顆燈;省略時為挖土機的斗內土量 */
export type Gauge = (s: ExcavatorState) => { mode: string | null; amount: { label: string; value: number; full: number; text?: string }; lamp: boolean };

/** 左右側柱的位置。右側較窄:大臂油壓缸緊貼在外,內裝須讓開 */
const SIDE = { left: 0.425, right: -0.383 }, wall = (a: number) => (a > 0 ? SIDE.left : SIDE.right);
/**
 * 挖土機駕駛艙內裝,只在駕駛艙視角顯示。原點與外部艙殼相同(艙底中央),+Z 向前、+X 為左。
 * 操作桿、行走桿、踏板、儀表與螢幕跟著真實操作動。
 */
export class ExcavatorCab {
  readonly group = new THREE.Group();
  /** 眼睛位置 */ readonly eye = new THREE.Vector3(0, 1.28, -0.08);
  readonly sticks: { left: THREE.Group; right: THREE.Group }; readonly travel: { left: THREE.Group; right: THREE.Group };
  readonly boots: { left: THREE.Mesh; right: THREE.Mesh };
  readonly needles: THREE.Group[]; readonly panel: Instruments;
  protected joysticks: Joystick[]; private springs = [new Spring(), new Spring()];
  readonly lamps = { travel: lampSkin(0x4fb4ff), swing: lampSkin(0xffb02e), full: lampSkin(0xff5a2a) };
  protected time = 0;

  constructor(private cfg: Params['excavator'], private dig: Params['dig'], private gauge?: Gauge) {
    const s = skins(), k = new Kit();
    this.shell(k, s); this.furniture(k, s);
    k.into(this.group);
    const [l, r] = (this.joysticks = [new Joystick(this.group, 0.3), new Joystick(this.group, -0.283)]);
    this.sticks = { left: l.handle, right: r.handle }; this.boots = { left: l.boot, right: r.boot };
    this.travel = { left: this.track(s, 0.085), right: this.track(s, -0.085) };
    // 掛在右前柱旁並轉向駕駛:手臂挖土的位置在它左邊,右桿在它下面,都不能擋到
    this.panel = new Instruments(this.group, Object.values(this.lamps)); this.needles = this.panel.needles;
    this.panel.place([-0.274, 1.2, 0.4], 9, -42);
    // 固定臂:由機背接到前柱
    const back = new THREE.Vector3(0, -0.05, 0.03).applyMatrix4(this.panel.pod.matrix);
    k.add(s.plastic, pipe([[back.x, back.y, back.z], [-0.335, 1.14, 0.53], [-0.375, 1.14, 0.61]], 0.016, true, 12)).add(s.plastic, block(0.03, 0.07, 0.06, 0.01), -0.366, 1.14, 0.6).into(this.group);
    this.glass();
    seal(this.group);
  }

  /** 骨架、內襯、車頂、地墊;外面看得到的雨刷與後視鏡也在這裡 */
  private shell(k: Kit, s: ReturnType<typeof skins>) {
    for (const a of [-1, 1]) {
      const x = wall(a), near = Math.abs(x) - 0.025;
      // 前柱沿擋風玻璃往後斜,內側有膠條
      k.add(s.frame, slab([[0.655, 0.36], [0.655, 0.75], [0.495, 1.6], [0.565, 1.6], [0.73, 0.76], [0.73, 0.36]], 0.05, 0.012), x);
      k.add(s.grip, slab([[0.66, 0.4], [0.66, 0.75], [0.505, 1.56], [0.518, 1.56], [0.675, 0.75], [0.675, 0.4]], 0.014, 0.003), a * (near - 0.006));
      k.add(s.frame, slab(soften([[-0.14, 0.56], [-0.13, 1.6], [-0.05, 1.6], [-0.06, 0.56]], 0.02), 0.05, 0.012), x).add(s.frame, block(0.05, 1.55, 0.08, 0.02), x, 0.8, -0.67);
      // 門板內襯、窗台、置物袋、門把
      k.add(s.panel, slab(soften([[-0.68, 0.06], [-0.68, 0.57], [0.69, 0.57], [0.7, 0.06]], 0.04), 0.045, 0.012), x).add(s.frame, block(0.052, 0.035, 1.38, 0.014), x, 0.585, 0.01);
      k.add(s.plastic, slab(soften([[-0.02, 0.14], [-0.02, 0.32], [0.46, 0.32], [0.46, 0.14]], 0.05), 0.03, 0.01), a * (near - 0.012));
      k.add(s.frame, block(0.052, 0.08, 1.28, 0.02), x, 1.575, -0.06);
      // 前柱扶手
      k.add(s.grip, pipe([[x, 0.95, 0.62], [a * (near - 0.035), 0.98, 0.575], [a * (near - 0.035), 1.3, 0.515], [x, 1.33, 0.55]], 0.0115, false, 12));
    }
    k.add(s.metal, block(0.02, 0.03, 0.12, 0.008), 0.385, 0.47, 0.32).add(s.grip, block(0.03, 0.05, 0.05, 0.012), 0.385, 0.47, 0.25);
    // 前下板、橫樑、後壁
    const mid = 0.018, span = 0.84;
    k.add(s.panel, block(span, 0.34, 0.045, 0.015), mid, 0.21, 0.71).add(s.frame, block(span, 0.045, 0.06, 0.015), mid, 0.385, 0.7).add(s.frame, block(span, 0.07, 0.07, 0.02), mid, 1.575, 0.535);
    k.add(s.panel, block(span, 0.56, 0.05, 0.015), mid, 0.3, -0.68).add(s.frame, block(span, 0.05, 0.07, 0.015), mid, 0.6, -0.67).add(s.frame, block(span, 0.07, 0.07, 0.02), mid, 1.575, -0.67);
    // 車頂內襯:中央天窗蓋、遮陽板、頂燈
    this.roof(k, s);
    k.add(s.plastic, block(0.6, 0.1, 0.014, 0.006), 0, 1.545, 0.46, { x: 62 }).add(s.white, block(0.11, 0.018, 0.06, 0.008), 0.29, 1.6, 0.1);
    // 地墊與止滑條
    k.add(s.mat, block(0.8, 0.03, 1.36, 0.01), 0.02, 0.065, 0.01);
    for (let i = 0; i < 13; i++) k.add(s.mat, block(0.6, 0.012, 0.018, 0.005), 0, 0.085, 0.14 + i * 0.041);
    // 雨刷與後視鏡在玻璃外
    k.add(s.grip, pipe([[0.05, 0.43, 0.735], [0.18, 0.75, 0.732], [0.25, 0.92, 0.695]], 0.007)).add(s.grip, block(0.012, 0.46, 0.01, 0.003), 0.285, 1.0, 0.68, { x: -10.5, z: -22 }).add(s.metal, rod(0.018, 0.04, 'z', 16), 0.05, 0.43, 0.735);
    k.add(s.grip, pipe([[0.46, 1.42, 0.6], [0.6, 1.47, 0.76], [0.64, 1.28, 0.78]], 0.011)).add(s.grip, block(0.16, 0.28, 0.045, 0.02), 0.64, 1.16, 0.78, { y: -14 }).add(s.mirror, block(0.135, 0.25, 0.004, 0.001), 0.6345, 1.16, 0.756, { y: -14 });
  }

  /** 車頂內襯與中央天窗蓋 */
  protected roof(k: Kit, s: ReturnType<typeof skins>) {
    k.add(s.lining, block(0.86, 0.05, 1.3, 0.02), 0.025, 1.635, -0.07).add(s.panel, block(0.5, 0.02, 0.5, 0.008), 0, 1.605, -0.05).add(s.grip, block(0.16, 0.025, 0.03, 0.01), 0, 1.587, 0.12);
  }

  /** 座椅、左右操作台、開關 */
  private furniture(k: Kit, s: ReturnType<typeof skins>) {
    chair(k);
    armConsole(k, 0.3); armConsole(k, -0.283);
    switches(k, -0.283);
    // 左側:安全鎖桿
    k.add(s.metal, pipe([[0.215, 0.6, 0.24], [0.2, 0.74, 0.3], [0.2, 0.78, 0.38]], 0.008, true, 10)).add(s.red, block(0.026, 0.026, 0.09, 0.011), 0.2, 0.785, 0.405, { x: -12 }).add(s.frame, block(0.03, 0.055, 0.075, 0.01), 0.213, 0.605, 0.24).add(s.metal, rod(0.012, 0.04, 'x', 16), 0.208, 0.61, 0.24);
  }

  /** 行走桿連踏板,一起前後擺 */
  protected track(s: ReturnType<typeof skins>, x: number) {
    const g = new THREE.Group(), k = new Kit(), out = Math.sign(x);
    k.add(s.metal, pipe([[0, 0, 0], [0, 0.16, 0], [out * 0.03, 0.34, -0.03], [out * 0.03, 0.47, -0.035]], 0.0095, true, 12)).add(s.grip, lathe([[0.012, 0], [0.018, 0.01], [0.0165, 0.05], [0.019, 0.09], [0.0165, 0.108], [0, 0.112]]), out * 0.03, 0.45, -0.035, { x: -4 });
    k.add(s.frame, rod(0.02, 0.07, 'x', 16)).add(s.pedal, block(0.1, 0.016, 0.2, 0.006), out * 0.045, 0.045, -0.03, { x: -14 });
    for (let i = 0; i < 5; i++) k.add(s.pedal, block(0.085, 0.006, 0.008, 0.002), out * 0.045, 0.034 + i * 0.0095, -0.105 + i * 0.037, { x: -14 });
    k.into(g); g.position.set(x, 0.2, 0.52);
    this.group.add(g);
    const base = new Kit(); base.add(s.frame, block(0.09, 0.12, 0.1, 0.015), x, 0.14, 0.52).into(this.group);
    return g;
  }

  private glass() {
    this.group.add(
      dirtyGlass([[[-0.4, 0.4, 0.707], [0.4, 0.4, 0.707]], [[-0.4, 0.75, 0.707], [0.4, 0.75, 0.707]], [[-0.4, 1.56, 0.553], [0.4, 1.56, 0.553]]], { wipers: [[0.05, 0.03, 0.16, 0.86]] }),
      dirtyGlass([[[0.44, 0.59, -0.65], [0.44, 0.59, 0.68]], [[0.44, 0.75, -0.65], [0.44, 0.75, 0.68]], [[0.44, 1.56, -0.65], [0.44, 1.56, 0.53]]], { seed: 1, heavy: 1.15 }),
      dirtyGlass([[[-0.403, 0.59, 0.68], [-0.403, 0.59, -0.65]], [[-0.403, 0.75, 0.68], [-0.403, 0.75, -0.65]], [[-0.403, 1.56, 0.53], [-0.403, 1.56, -0.65]]], { seed: 2 }),
      dirtyGlass([[[0.4, 0.61, -0.69], [-0.4, 0.61, -0.69]], [[0.4, 1.55, -0.69], [-0.4, 1.55, -0.69]]], { seed: 3, heavy: 1.6 }),
    );
  }

  /** 只在駕駛艙視角時每幀呼叫 */
  update(cmd: ExcavatorCommand, s: ExcavatorState, feel: CabFeel, dt: number) {
    const l = excavatorLevers(cmd), [e, f] = this.springs, [left, right] = this.joysticks;
    this.time += dt;
    // 引擎運轉時桿子有極細微的抖動,負載越大越明顯
    const jitter = (k: number) => tremble(this.time, k, feel);
    left.update(l.left.forward, l.left.left, dt, jitter(0), jitter(1));
    right.update(l.right.forward, l.right.left, dt, jitter(2), jitter(3));
    this.travel.left.rotation.x = e.to(l.trackLeft, dt) * 15 * DEG + jitter(4) * 1.5;
    this.travel.right.rotation.x = f.to(l.trackRight, dt) * 15 * DEG + jitter(5) * 1.5;
    const driving = cmd.drive !== 0 || cmd.turn !== 0, { capacity } = this.dig, { boomPivot, boomLength, bucketLength } = this.cfg, pose = armPose(s, this.cfg), tip = pose.bucketPivot, bend = pose.boomAngle + 0.33;
    const own = this.gauge?.(s);
    // 指針:左為引擎、右為液壓
    this.panel.update([0.22 + 0.6 * feel.load, 0.08 + 0.8 * feel.hydraulics], [driving, cmd.swing !== 0, own ? own.lamp : s.load > capacity * 0.95], {
      mode: own?.mode ?? t(driving ? 'cab.travel' : 'cab.work'), moving: driving || !!own?.mode, ...slopes(this.group),
      picture: excavatorPicture([boomPivot, { r: boomPivot.r + Math.cos(bend) * boomLength * 0.5, y: boomPivot.y + Math.sin(bend) * boomLength * 0.5 }, pose.stickPivot, tip, { r: tip.r + Math.cos(pose.bucketAngle) * bucketLength, y: tip.y + Math.sin(pose.bucketAngle) * bucketLength }]),
      amount: own?.amount ?? { label: t('cab.bucket'), value: s.load, full: capacity }, effort: feel.load, swing: s.swing,
    }, dt, jitter);
  }
}
