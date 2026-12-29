import { t } from '../i18n';
import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import type { TankerCommand, TruckCommand } from '../sim/command';
import type { TankerState } from '../sim/tanker';
import type { TruckState } from '../sim/truck';
import { dirtyGlass } from './cabGlass';
import { pedals } from './cabMotion';
import { chair, Instruments, lampSkin, lathe, Lever, Pedal, seal, skins, slopes, SteeringWheel, switches, tremble, type CabFeel, type CabSkin } from './cabParts';
import { tankerPicture, truckPicture } from './cabScreen';
import { block, Kit, pipe, rod, slab, soften } from './machineParts';

/** 地板高度、駕駛座左右位置 */
const FLOOR = 1.18, SEAT = 0.6;
/** 方向盤一側打到底的轉角:前輪轉角的倍數 */
const RATIO = 8;

/** 卡車與灑水車共用的駕駛室內裝。原點與車身相同,+Z 向前、+X 為左。方向盤、踏板與排檔桿跟著真實操作動,黃色桿為各車的工作裝置。 */
class Room {
  readonly group = new THREE.Group();
  readonly eye: THREE.Vector3;
  readonly steering: SteeringWheel; readonly gas: Pedal; readonly brake: Pedal; readonly gear: Lever; readonly lever: Lever; readonly panel: Instruments;
  private time = 0;

  constructor(private body: Pick<Params['truck'], 'front' | 'cabRear'>, lamps: readonly THREE.MeshStandardMaterial[]) {
    const s = skins(), k = new Kit(), { front } = body;
    this.eye = new THREE.Vector3(SEAT, 2.35, front - 0.92);
    this.shell(k, s); this.furniture(k, s);
    k.into(this.group);
    this.steering = new SteeringWheel(this.group, SEAT, 1.92, front - 0.57, 0.215, 38, 0.24);
    this.gas = new Pedal(this.group, SEAT - 0.17, FLOOR + 0.05, front - 0.55, 0.075, 0.2);
    this.brake = new Pedal(this.group, SEAT + 0.0, FLOOR + 0.09, front - 0.55, 0.11, 0.12);
    this.gear = new Lever(this.group, 0.28, 1.604, front - 0.6, 0.3, s.grip);
    this.lever = new Lever(this.group, 0.12, 1.604, front - 0.6, 0.25, s.yellow);
    // 踏板的腳跟座
    k.add(s.frame, block(0.05, 0.05, 0.03, 0.006), SEAT - 0.17, FLOOR + 0.03, front - 0.55).add(s.frame, block(0.08, 0.09, 0.03, 0.006), SEAT, FLOOR + 0.05, front - 0.55);
    this.panel = new Instruments(this.group, [...lamps]);
    this.panel.place([0.16, 1.99, front - 0.33], 26, -30);
    // 螢幕支臂:由機背接到儀表台頂面
    const back = new THREE.Vector3(0, -0.05, 0.03).applyMatrix4(this.panel.pod.matrix);
    k.add(s.plastic, pipe([[back.x, back.y, back.z], [back.x - 0.01, 1.88, front - 0.24], [back.x - 0.01, 1.76, front - 0.23]], 0.018, true, 12)).add(s.plastic, rod(0.04, 0.02, 'y', 20), back.x - 0.01, 1.79, front - 0.23).into(this.group);
    this.glass();
    seal(this.group);
  }

  private shell(k: Kit, s: CabSkin) {
    const { front: f, cabRear: r } = this.body, W = 1.17, mid = (f + r) / 2;
    for (const a of [-1, 1]) {
      const x = a * W, near = a * (W - 0.035);
      // 門板與後側板、窗台、上框
      k.add(s.panel, slab(soften([[2.6, 1.19], [2.6, 1.76], [f - 0.1, 1.76], [f - 0.06, 1.19]], 0.04), 0.05, 0.012), x).add(s.panel, slab(soften([[r + 0.04, 1.19], [r + 0.04, 1.76], [2.59, 1.76], [2.59, 1.19]], 0.04), 0.05, 0.012), x);
      k.add(s.frame, block(0.075, 0.035, f - r - 0.12, 0.014), x, 1.775, mid).add(s.frame, block(0.075, 0.07, 1.74, 0.02), x, 2.71, f - 1.09).add(s.frame, block(0.062, 0.6, 0.08, 0.015), x, 1.48, 2.6);
      // 前柱、門柱、後柱
      k.add(s.frame, slab([[f - 0.16, 1.28], [f - 0.13, 1.74], [f - 0.29, 2.75], [f - 0.2, 2.75], [f - 0.045, 1.74], [f - 0.045, 1.28]], 0.075, 0.014), x).add(s.frame, block(0.07, 0.98, 0.13, 0.02), x, 2.25, 2.62).add(s.frame, block(0.08, 1.0, 0.12, 0.02), x, 2.25, r + 0.09);
      // 門把、置物袋、扶手、窗簾桿下的掛鉤
      k.add(s.plastic, slab(soften([[2.85, 1.24], [2.85, 1.42], [3.6, 1.42], [3.6, 1.24]], 0.05), 0.045, 0.012), near).add(s.fabric, block(0.06, 0.06, 0.42, 0.024), near, 1.62, 3.05).add(s.metal, block(0.02, 0.03, 0.12, 0.008), near, 1.7, 3.42).add(s.grip, block(0.03, 0.05, 0.05, 0.012), near, 1.7, 3.35);
      k.add(s.grip, pipe([[a * (W - 0.02), 2.02, f - 0.13], [a * (W - 0.075), 2.05, f - 0.165], [a * (W - 0.075), 2.4, f - 0.22], [a * (W - 0.02), 2.43, f - 0.2]], 0.0125, false, 12));
      // 車外後視鏡
      k.add(s.grip, pipe([[a * 1.19, 2.62, f - 0.22], [a * 1.41, 2.6, f - 0.045], [a * 1.41, 2.05, f - 0.045], [a * 1.19, 1.95, f - 0.12]], 0.014, false));
      k.add(s.grip, block(0.2, 0.44, 0.07, 0.03), a * 1.41, 2.3, f - 0.07, { y: a * -16 }).add(s.mirror, block(0.17, 0.39, 0.004, 0.001), a * 1.4, 2.3, f - 0.108, { y: a * -16 });
    }
    // 後壁、後窗框與中柱
    k.add(s.panel, block(2.3, 0.6, 0.05, 0.015), 0, 1.48, r + 0.1).add(s.frame, block(2.3, 0.05, 0.07, 0.015), 0, 1.785, r + 0.1).add(s.frame, block(2.3, 0.09, 0.07, 0.02), 0, 2.71, r + 0.1).add(s.frame, block(0.09, 0.95, 0.05, 0.015), 0, 2.25, r + 0.1);
    // 車頂內襯、頂置物架、遮陽板、頂燈
    k.add(s.lining, block(2.36, 0.045, 1.73, 0.018), 0, 2.765, f - 1.09).add(s.frame, block(2.3, 0.06, 0.07, 0.02), 0, 2.72, f - 0.245);
    for (const x of [-0.6, 0.6]) k.add(s.plastic, block(0.74, 0.13, 0.014, 0.006), x, 2.665, f - 0.33, { x: 58 });
    k.add(s.white, block(0.16, 0.02, 0.09, 0.008), 0, 2.735, 2.9).add(s.panel, block(0.3, 0.045, 0.2, 0.012), 0, 2.725, 3.2);
    // 地板與止滑墊
    k.add(s.mat, block(2.3, 0.04, f - r - 0.2, 0.01), 0, FLOOR, mid);
    for (const x of [-SEAT, SEAT]) for (let i = 0; i < 9; i++) k.add(s.mat, block(0.62, 0.012, 0.02, 0.005), x, FLOOR + 0.022, 2.98 + i * 0.05);
    k.add(s.frame, block(2.38, 0.05, 0.06, 0.012), 0, 1.712, f - 0.04);
    // 車外的雨刷停在擋風玻璃下緣,由左右兩支軸掃過
    for (const x of [-0.95, 0.15]) k.add(s.grip, pipe([[x, 1.735, f + 0.012], [x + 0.2, 1.8, f + 0.006], [x + 0.36, 1.84, f]], 0.008)).add(s.grip, block(0.74, 0.012, 0.012, 0.003), x + 0.42, 1.85, f - 0.008, { z: 8 }).add(s.metal, rod(0.02, 0.05, 'z', 16), x, 1.735, f + 0.005);
  }

  private furniture(k: Kit, s: CabSkin) {
    const f = this.body.front;
    for (const x of [-SEAT, SEAT]) { chair(k, x, FLOOR - 0.055, 2.88); k.add(s.fabric, block(0.26, 0.18, 0.1, 0.04), x, FLOOR + 1.13, 2.35, { x: -8 }); for (const a of [-0.07, 0.07]) k.add(s.metal, rod(0.007, 0.16, 'y', 10), x + a, FLOOR + 1.04, 2.365, { x: -8 }); }
    // 儀表台:橫過整個車頭,駕駛側有儀表罩
    k.add(s.plastic, slab(soften([[f - 0.07, 1.3], [f - 0.07, 1.735], [f - 0.24, 1.785], [f - 0.4, 1.74], [f - 0.43, 1.52], [f - 0.32, 1.3]], 0.05), 2.28, 0.02));
    k.add(s.panel, slab(soften([[f - 0.395, 1.7], [f - 0.425, 1.54], [f - 0.44, 1.54], [f - 0.41, 1.705]], 0.006), 1.0, 0.004), -0.6).add(s.plastic, block(0.42, 0.012, 0.012, 0.004), -0.6, 1.64, f - 0.428, { x: 10 });
    k.add(s.plastic, slab(soften([[f - 0.42, 1.72], [f - 0.36, 1.86], [f - 0.2, 1.84], [f - 0.12, 1.74]], 0.05), 0.5, 0.02), SEAT).add(s.panel, block(0.86, 0.46, 0.05, 0.015), SEAT, 1.32, f - 0.2);
    // 出風口與除霜口
    for (const x of [-1.0, -0.2, 0.98]) { k.add(s.grip, block(0.15, 0.075, 0.012, 0.004), x, 1.655, f - 0.418, { x: 9 }); for (let i = 0; i < 4; i++) k.add(s.plastic, block(0.14, 0.006, 0.012, 0.002), x, 1.63 + i * 0.017, f - 0.426, { x: 30 }); }
    for (const x of [-0.6, 0.62]) k.add(s.grip, block(0.6, 0.006, 0.03, 0.002), x, 1.768, f - 0.16, { x: 14 });
    // 中央引擎隆起與排檔台
    k.add(s.mat, slab(soften([[2.05, 1.19], [2.05, 1.42], [3.0, 1.44], [3.12, 1.59], [f - 0.44, 1.6], [f - 0.3, 1.5], [f - 0.3, 1.19]], 0.06), 0.5, 0.03), 0.1);
    k.add(s.panel, block(0.4, 0.012, 0.3, 0.005), 0.12, 1.598, f - 0.6);
    // 儀表台右側的開關組、放在副駕儀表台上的手套與保溫杯
    switches(k, 0.02, 0.943, 3.0);
    k.add(s.metal, lathe([[0, 0], [0.034, 0], [0.036, 0.01], [0.036, 0.13], [0.03, 0.14], [0, 0.14]], 28), -0.06, 1.434, 2.8).add(s.red, lathe([[0, 0], [0.031, 0], [0.033, 0.035], [0.026, 0.05], [0, 0.052]], 24), -0.06, 1.572, 2.8);
  }

  private glass() {
    const { front: f, cabRear: r } = this.body, W = 1.145;
    this.group.add(
      dirtyGlass([[[-W, 1.73, f - 0.05], [W, 1.73, f - 0.05]], [[-W, 2.75, f - 0.218], [W, 2.75, f - 0.218]]], { wipers: [[-0.95, 0.0, 0.14, 0.86], [0.15, 0.0, 0.14, 0.86]], seed: 4 }),
      dirtyGlass([[[1.2, 1.78, r + 0.1], [1.2, 1.78, f - 0.12]], [[1.2, 2.72, r + 0.1], [1.2, 2.72, f - 0.25]]], { seed: 5, heavy: 1.1 }),
      dirtyGlass([[[-1.2, 1.78, f - 0.12], [-1.2, 1.78, r + 0.1]], [[-1.2, 2.72, f - 0.25], [-1.2, 2.72, r + 0.1]]], { seed: 6, heavy: 1.1 }),
      dirtyGlass([[[W, 1.78, r + 0.09], [-W, 1.78, r + 0.09]], [[W, 2.72, r + 0.09], [-W, 2.72, r + 0.09]]], { seed: 7, heavy: 1.6 }),
    );
  }

  /** 開車的動作;work 為黃色桿的推拉(+ 往前)。回傳儀表共用的讀數 */
  protected drive(cmd: { drive: number; steer: number }, s: { steer: number; vel: { drive: number } }, work: number, feel: CabFeel, dt: number) {
    const p = pedals(cmd.drive, s.vel.drive), kmh = Math.abs(s.vel.drive) * 3.6;
    this.time += dt;
    const jitter = (k: number) => tremble(this.time, k, feel);
    this.steering.update(s.steer * RATIO, p.gear, dt, jitter(0));
    this.gas.update(p.gas, dt); this.brake.update(p.brake, dt);
    this.gear.update(p.gear, dt, jitter(1) * 1.5);
    this.lever.update(work, dt, jitter(2) * 1.5);
    const backing = s.vel.drive < -0.1;
    return { kmh, backing, jitter, mode: backing ? 'cab.reverse' : kmh > 0.5 ? 'cab.drive' : 'cab.stop', reading: { label: t('cab.speed'), text: `${Math.round(kmh)} km/h` } } as const;
  }
}

/** 卡車:黃色桿控制車斗 */
export class TruckCab extends Room {
  readonly lamps: Record<'reverse' | 'bed' | 'full', THREE.MeshStandardMaterial>;
  constructor(private cfg: Params['truck']) {
    const lamps = { reverse: lampSkin(0x4fb4ff), bed: lampSkin(0xffb02e), full: lampSkin(0xff5a2a) };
    super(cfg, Object.values(lamps)); this.lamps = lamps;
  }
  get bedLever() { return this.lever; }

  /** 只在駕駛艙視角時每幀呼叫 */
  update(cmd: TruckCommand, s: TruckState, feel: CabFeel, dt: number) {
    // 往後拉為升起車斗
    const { bed, speed } = this.cfg, { kmh, backing, jitter, mode, reading } = this.drive(cmd, s, -cmd.bed, feel, dt);
    this.panel.update([0.2 + 0.65 * feel.load, 0.02 + 0.93 * (kmh / 3.6 / speed.drive)], [backing, s.bed > 0.03, s.load > bed.capacity * 0.95], {
      mode: t(s.bed > 0.03 ? 'cab.bedUp' : mode), moving: kmh > 0.5, ...slopes(this.group),
      picture: truckPicture(bed.hinge, bed.length, bed.wall, s.bed, s.load / bed.capacity),
      amount: { label: t('cab.bed'), value: s.load, full: bed.capacity }, effort: feel.load, reading,
    }, dt, jitter);
  }
}

/** 灑水車:黃色桿往前推開始灑水、往後拉停止 */
export class TankerCab extends Room {
  readonly lamps: Record<'reverse' | 'spray' | 'soaked', THREE.MeshStandardMaterial>;
  constructor(private cfg: Params['tanker']) {
    const lamps = { reverse: lampSkin(0x4fb4ff), spray: lampSkin(0xffb02e), soaked: lampSkin(0x45d17a) };
    super(cfg, Object.values(lamps)); this.lamps = lamps;
  }

  update(cmd: TankerCommand, s: TankerState, feel: CabFeel, dt: number) {
    const { kmh, backing, jitter, mode, reading } = this.drive(cmd, s, cmd.spray, feel, dt);
    this.panel.update([0.2 + 0.65 * feel.load, 0.02 + 0.93 * (kmh / 3.6 / this.cfg.speed.drive)], [backing, s.spraying, s.soak > 0.85], {
      mode: t(s.spraying ? 'cab.spraying' : mode), moving: kmh > 0.5, ...slopes(this.group),
      picture: tankerPicture(this.cfg.spray, s.flow),
      amount: { label: t('cab.soak'), value: s.soak, full: 1, text: s.flow > 0.05 ? `${Math.round(s.soak * 100)}%` : '–' }, effort: feel.load, reading,
    }, dt, jitter);
  }
}
