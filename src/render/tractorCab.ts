import { t } from '../i18n';
import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import type { DozerCommand, GraderCommand, LoaderCommand, RollerCommand } from '../sim/command';
import { bladeHeight, type DozerState } from '../sim/dozer';
import { moldboardHeight, type GraderState } from '../sim/grader';
import { bucketPin, type LoaderState } from '../sim/loader';
import type { RollerState } from '../sim/roller';
import { dirtyGlass } from './cabGlass';
import { pedals } from './cabMotion';
import { armConsole, chair, Instruments, Joystick, lampSkin, Pedal, seal, skins, slopes, SteeringWheel, switches, tremble, type CabFeel } from './cabParts';
import { dozerPicture, graderPicture, loaderPicture, rollerPicture } from './cabScreen';
import { block, Kit, pipe, rod, slab, soften } from './machineParts';

/** 艙內尺寸,與外部艙殼(machineFittings 的 cabin)相同:半寬、半深、窗台與頂框高度 */
export interface Room { half: number; depth: number; sill: number; top: number }
/** 操作台左右位置 */
const ARM = 0.33;

/** 推土機、裝載機、壓路機與平地機共用的座艙:四柱、門板、車頂、座椅、右側操作台與髒玻璃。原點在艙底中央。 */
function room(group: THREE.Group, o: Room, seed: number, leftStick: boolean) {
  const s = skins(), k = new Kit(), { half: w, sill, top } = o, d = o.depth / 2, W = w - 0.045;
  for (const a of [-1, 1]) {
    const x = a * W, near = a * (W - 0.03);
    // 前柱、門柱、後柱
    k.add(s.frame, slab([[d - 0.09, sill - 0.12], [d - 0.09, sill + 0.08], [d - 0.19, top], [d - 0.105, top], [d - 0.012, sill + 0.08], [d - 0.012, sill - 0.12]], 0.06, 0.012), x);
    k.add(s.grip, slab([[d - 0.085, sill], [d - 0.085, sill + 0.08], [d - 0.18, top - 0.04], [d - 0.167, top - 0.04], [d - 0.07, sill + 0.08], [d - 0.07, sill]], 0.014, 0.003), a * (W - 0.036));
    k.add(s.frame, block(0.055, top - sill + 0.04, 0.085, 0.018), x, (top + sill) / 2, -0.165).add(s.frame, block(0.06, top - 0.05, 0.09, 0.02), x, top / 2 + 0.02, -d + 0.07);
    // 門板、窗台、上框、置物袋、門把、扶手
    k.add(s.panel, slab(soften([[-d + 0.05, 0.06], [-d + 0.05, sill], [d - 0.04, sill], [d - 0.03, 0.06]], 0.04), 0.045, 0.012), x).add(s.frame, block(0.06, 0.035, o.depth - 0.08, 0.014), x, sill + 0.01, 0).add(s.frame, block(0.06, 0.08, o.depth - 0.2, 0.02), x, top - 0.04, -0.05);
    k.add(s.plastic, slab(soften([[0.0, 0.14], [0.0, 0.3], [d - 0.1, 0.3], [d - 0.1, 0.14]], 0.05), 0.03, 0.01), near).add(s.metal, block(0.02, 0.03, 0.12, 0.008), near, sill - 0.08, 0.28).add(s.grip, block(0.03, 0.05, 0.05, 0.012), near, sill - 0.08, 0.21);
    k.add(s.grip, pipe([[x, sill + 0.4, d - 0.09], [a * (W - 0.07), sill + 0.43, d - 0.125], [a * (W - 0.07), sill + 0.75, d - 0.165], [x, sill + 0.78, d - 0.145]], 0.0115, false, 12));
    // 操作台與門板之間的側櫃
    k.add(s.plastic, block(0.17, 0.36, 0.78, 0.03), a * 0.52, 0.27, -0.1).add(s.mat, block(0.15, 0.01, 0.7, 0.004), a * 0.52, 0.452, -0.1);
    // 車外後視鏡
    k.add(s.grip, pipe([[a * (w - 0.02), top - 0.12, d - 0.12], [a * (w + 0.13), top - 0.08, d + 0.03], [a * (w + 0.17), top - 0.24, d + 0.05]], 0.011)).add(s.grip, block(0.16, 0.26, 0.045, 0.02), a * (w + 0.17), top - 0.37, d + 0.05, { y: a * -16 }).add(s.mirror, block(0.135, 0.23, 0.004, 0.001), a * (w + 0.163), top - 0.37, d + 0.026, { y: a * -16 });
  }
  const span = 2 * w - 0.1;
  k.add(s.panel, block(span, sill - 0.05, 0.045, 0.015), 0, sill / 2 + 0.01, d - 0.05).add(s.frame, block(span, 0.05, 0.07, 0.015), 0, sill + 0.005, d - 0.05).add(s.frame, block(span, 0.07, 0.07, 0.02), 0, top - 0.035, d - 0.15);
  k.add(s.panel, block(span, sill - 0.05, 0.05, 0.015), 0, sill / 2 + 0.01, -d + 0.06).add(s.frame, block(span, 0.05, 0.07, 0.015), 0, sill + 0.01, -d + 0.06).add(s.frame, block(span, 0.07, 0.07, 0.02), 0, top - 0.035, -d + 0.06);
  // 車頂內襯、遮陽板、頂燈、地墊
  k.add(s.lining, block(span + 0.06, 0.045, o.depth - 0.16, 0.018), 0, top - 0.005, -0.04).add(s.panel, block(0.6, 0.02, 0.5, 0.008), 0, top - 0.035, -0.08).add(s.plastic, block(0.86, 0.11, 0.014, 0.006), 0, top - 0.08, d - 0.24, { x: 60 }).add(s.white, block(0.13, 0.018, 0.07, 0.008), 0.42, top - 0.036, 0.08);
  k.add(s.mat, block(span, 0.03, o.depth - 0.1, 0.01), 0, 0.065, 0);
  for (let i = 0; i < 9; i++) k.add(s.mat, block(0.5, 0.012, 0.018, 0.005), 0, 0.085, 0.12 + i * 0.045);
  // 車外雨刷:停在一側,掃過中央
  const y = sill + 0.02;
  k.add(s.grip, pipe([[0.02, y, d + 0.012], [0.2, y + 0.3, d - 0.012], [0.29, y + 0.45, d - 0.032]], 0.007)).add(s.grip, block(0.012, 0.5, 0.01, 0.003), 0.33, y + 0.52, d - 0.05, { x: -5, z: -30 }).add(s.metal, rod(0.018, 0.04, 'z', 16), 0.02, y, d + 0.008);
  chair(k);
  armConsole(k, -ARM); switches(k, -ARM);
  if (leftStick) armConsole(k, ARM);
  else k.add(s.fabric, block(0.12, 0.06, 0.4, 0.026), ARM, 0.665, -0.12).add(s.plastic, block(0.07, 0.56, 0.12, 0.02), ARM, 0.36, -0.12);
  k.into(group);
  // 玻璃邊緣要伸進窗框裡,切齊會從斜角看到細縫
  const g = w - 0.05, e = w - 0.022;
  group.add(
    dirtyGlass([[[-g, sill + 0.01, d - 0.02], [g, sill + 0.01, d - 0.02]], [[-g, sill + 0.08, d - 0.02], [g, sill + 0.08, d - 0.02]], [[-g, top - 0.05, d - 0.112], [g, top - 0.05, d - 0.112]]], { wipers: [[0.02, -0.01, 0.18, 0.84]], seed }),
    dirtyGlass([[[e, sill + 0.01, -d + 0.06], [e, sill + 0.01, d - 0.05]], [[e, top - 0.06, -d + 0.06], [e, top - 0.06, d - 0.15]]], { seed: seed + 1, heavy: 1.15 }),
    dirtyGlass([[[-e, sill + 0.01, d - 0.05], [-e, sill + 0.01, -d + 0.06]], [[-e, top - 0.06, d - 0.15], [-e, top - 0.06, -d + 0.06]]], { seed: seed + 2 }),
    dirtyGlass([[[g, sill + 0.01, -d + 0.065], [-g, sill + 0.01, -d + 0.065]], [[g, top - 0.06, -d + 0.065], [-g, top - 0.06, -d + 0.065]]], { seed: seed + 3, heavy: 1.6 }),
  );
}
/** 儀表掛在右前柱旁並轉向駕駛,不擋前方的刀或斗 */
function panel(group: THREE.Group, o: Room, lamps: THREE.MeshStandardMaterial[]) {
  const s = skins(), k = new Kit(), p = new Instruments(group, lamps), d = o.depth / 2;
  p.place([-0.395, 1.2, 0.35], 9, -47);
  const back = new THREE.Vector3(0, -0.05, 0.03).applyMatrix4(p.pod.matrix), W = o.half - 0.05;
  k.add(s.plastic, pipe([[back.x, back.y, back.z], [-W + 0.1, 1.14, d - 0.2], [-W, 1.14, d - 0.13]], 0.016, true, 12)).add(s.plastic, block(0.03, 0.07, 0.06, 0.01), -W + 0.018, 1.14, d - 0.13).into(group);
  return p;
}

/** 推土機駕駛艙:左桿前後開車、左右轉向;右桿升降推土刀 */
export class DozerCab {
  readonly group = new THREE.Group(); readonly eye = new THREE.Vector3(0, 1.4, -0.06);
  readonly left: Joystick; readonly right: Joystick; readonly brake: Pedal; readonly slow: Pedal; readonly panel: Instruments;
  readonly lamps = { travel: lampSkin(0x4fb4ff), blade: lampSkin(0xffb02e), full: lampSkin(0xff5a2a) };
  private time = 0;
  constructor(private cfg: Params['dozer'], o: Room) {
    room(this.group, o, 8, true);
    this.left = new Joystick(this.group, ARM); this.right = new Joystick(this.group, -ARM);
    this.brake = new Pedal(this.group, 0.07, 0.11, 0.42, 0.1, 0.13); this.slow = new Pedal(this.group, -0.09, 0.09, 0.42, 0.08, 0.19);
    this.panel = panel(this.group, o, Object.values(this.lamps));
    seal(this.group);
  }
  update(cmd: DozerCommand, s: DozerState, feel: CabFeel, dt: number) {
    const { blade, speed } = this.cfg, p = pedals(cmd.drive, s.vel.drive), jitter = (k: number) => tremble(this.time, k, feel), edge = bladeHeight(s, this.cfg), heap = Math.min(1, s.heap / blade.capacity);
    this.time += dt;
    this.left.update(cmd.drive, cmd.turn, dt, jitter(0), jitter(1));
    // 往後拉為升刀
    this.right.update(-cmd.blade, 0, dt, jitter(2), jitter(3));
    this.brake.update(p.brake, dt);
    // 推不動時引擎吃力,減速踏板跟著下沉
    this.slow.update(cmd.drive > 0 ? 1 - s.ease : 0, dt);
    const v = Math.abs(s.vel.drive), driving = cmd.drive !== 0 || cmd.turn !== 0;
    this.panel.update([0.22 + 0.6 * feel.load, 0.02 + 0.93 * (v / Math.max(speed.drive, speed.reverse))], [driving, cmd.blade !== 0, heap > 0.95], {
      mode: t(driving ? (heap > 0.1 && cmd.drive > 0 ? 'cab.push' : 'cab.travel') : 'cab.idle'), moving: driving, ...slopes(this.group),
      picture: dozerPicture(blade.reach, blade.height, edge, heap),
      amount: { label: t('cab.blade'), value: s.heap, full: blade.capacity }, effort: feel.load, reading: { label: t('cab.edge'), text: `${Math.round(edge * 100) || 0} cm` },
    }, dt, jitter);
  }
}

/** 裝載機駕駛艙:方向盤與前進倒退撥桿;右桿前後舉臂、左右翻斗 */
export class LoaderCab {
  readonly group = new THREE.Group(); readonly eye = new THREE.Vector3(0, 1.36, -0.08);
  readonly steering: SteeringWheel; readonly right: Joystick; readonly gas: Pedal; readonly brake: Pedal; readonly panel: Instruments;
  readonly lamps = { reverse: lampSkin(0x4fb4ff), tool: lampSkin(0xffb02e), full: lampSkin(0xff5a2a) };
  private time = 0;
  constructor(private cfg: Params['loader'], o: Room) {
    const s = skins(), k = new Kit();
    room(this.group, o, 12, false);
    this.steering = new SteeringWheel(this.group, 0, 0.88, 0.34, 0.185, 34, 0.26, { knob: true, stalk: true });
    // 轉向柱下半段的護罩,接到前下板
    k.add(s.plastic, slab(soften([[0.4, 0.08], [0.4, 0.5], [0.45, 0.66], [0.55, 0.68], [0.6, 0.6], [0.6, 0.08]], 0.05), 0.13, 0.02)).into(this.group);
    this.right = new Joystick(this.group, -ARM);
    this.gas = new Pedal(this.group, -0.16, 0.09, 0.42, 0.075, 0.19); this.brake = new Pedal(this.group, 0.15, 0.11, 0.42, 0.11, 0.12);
    this.panel = panel(this.group, o, Object.values(this.lamps));
    seal(this.group);
  }
  update(cmd: LoaderCommand, s: LoaderState, feel: CabFeel, dt: number) {
    const { bucket, speed, armPivot } = this.cfg, p = pedals(cmd.drive, s.vel.drive), jitter = (k: number) => tremble(this.time, k, feel), kmh = Math.abs(s.vel.drive) * 3.6, backing = s.vel.drive < -0.1;
    this.time += dt;
    this.steering.update(s.steer * 7, p.gear, dt, jitter(0));
    this.right.update(-cmd.arm, cmd.tilt, dt, jitter(1), jitter(2));
    this.gas.update(p.gas, dt); this.brake.update(p.brake, dt);
    this.panel.update([0.2 + 0.65 * feel.load, 0.02 + 0.93 * (kmh / 3.6 / speed.drive)], [backing, cmd.arm !== 0 || cmd.tilt !== 0, s.load > bucket.capacity * 0.95], {
      mode: t(backing ? 'cab.reverse' : kmh > 0.5 ? 'cab.drive' : cmd.arm || cmd.tilt ? 'cab.work' : 'cab.stop'), moving: kmh > 0.5, ...slopes(this.group),
      picture: loaderPicture(armPivot, bucketPin(s, this.cfg), s.tilt, bucket.lip, s.load / bucket.capacity),
      amount: { label: t('cab.bucket'), value: s.load, full: bucket.capacity }, effort: feel.load, reading: { label: t('cab.speed'), text: `${Math.round(kmh)} km/h` },
    }, dt, jitter);
  }
}

/** 壓路機駕駛艙:方向盤與前進倒退撥桿;右桿往前推開始振動、往後拉停止 */
export class RollerCab {
  readonly group = new THREE.Group(); readonly eye = new THREE.Vector3(0, 1.36, -0.08);
  readonly steering: SteeringWheel; readonly right: Joystick; readonly gas: Pedal; readonly brake: Pedal; readonly panel: Instruments;
  readonly lamps = { reverse: lampSkin(0x4fb4ff), shaking: lampSkin(0xffb02e), firm: lampSkin(0x58d078) };
  private time = 0;
  constructor(private cfg: Params['roller'], o: Room) {
    const s = skins(), k = new Kit();
    room(this.group, o, 16, false);
    this.steering = new SteeringWheel(this.group, 0, 0.88, 0.34, 0.185, 34, 0.26, { knob: true, stalk: true });
    k.add(s.plastic, slab(soften([[0.4, 0.08], [0.4, 0.5], [0.45, 0.66], [0.55, 0.68], [0.6, 0.6], [0.6, 0.08]], 0.05), 0.13, 0.02)).into(this.group);
    this.right = new Joystick(this.group, -ARM);
    this.gas = new Pedal(this.group, -0.16, 0.09, 0.42, 0.075, 0.19); this.brake = new Pedal(this.group, 0.15, 0.11, 0.42, 0.11, 0.12);
    this.panel = panel(this.group, o, Object.values(this.lamps));
    seal(this.group);
  }
  update(cmd: RollerCommand, s: RollerState, feel: CabFeel, dt: number) {
    const { speed, hitch, rearAxle, wheelbase, wheelRadius, drum } = this.cfg, p = pedals(cmd.drive, s.vel.drive), jitter = (k: number) => tremble(this.time, k, feel) * (1 + s.buzz), kmh = Math.abs(s.vel.drive) * 3.6, backing = s.vel.drive < -0.1;
    this.time += dt;
    this.steering.update(s.steer * 7, p.gear, dt, jitter(0));
    this.right.update(cmd.shake, 0, dt, jitter(1), jitter(2));
    this.gas.update(p.gas, dt); this.brake.update(p.brake, dt);
    this.panel.update([0.2 + 0.65 * feel.load, 0.02 + 0.93 * (kmh / 3.6 / speed.drive)], [backing, s.shaking, s.firm > 0.95], {
      mode: t(s.shaking ? 'cab.shake' : backing ? 'cab.reverse' : kmh > 0.5 ? 'cab.drive' : 'cab.stop'), moving: kmh > 0.5, ...slopes(this.group),
      picture: rollerPicture(rearAxle, wheelRadius, hitch, rearAxle + wheelbase, drum.radius, s.travel / drum.radius, s.buzz),
      amount: { label: t('cab.firm'), value: s.firm, full: 1, text: `${Math.round(s.firm * 100)}%` }, effort: feel.load, reading: { label: t('cab.speed'), text: `${Math.round(kmh)} km/h` },
    }, dt, jitter);
  }
}

/** 平地機駕駛艙:方向盤與前進倒退撥桿;右桿前後升降刮刀、左右轉刀的斜角 */
export class GraderCab {
  readonly group = new THREE.Group(); readonly eye = new THREE.Vector3(0, 1.4, -0.02);
  readonly steering: SteeringWheel; readonly right: Joystick; readonly gas: Pedal; readonly brake: Pedal; readonly panel: Instruments;
  readonly lamps = { reverse: lampSkin(0x4fb4ff), blade: lampSkin(0xffb02e), full: lampSkin(0xff5a2a) };
  private time = 0;
  constructor(private cfg: Params['grader'], o: Room) {
    const s = skins(), k = new Kit();
    room(this.group, o, 20, false);
    this.steering = new SteeringWheel(this.group, 0, 0.88, 0.34, 0.185, 34, 0.26, { knob: true, stalk: true });
    k.add(s.plastic, slab(soften([[0.4, 0.08], [0.4, 0.5], [0.45, 0.66], [0.55, 0.68], [0.6, 0.6], [0.6, 0.08]], 0.05), 0.13, 0.02)).into(this.group);
    this.right = new Joystick(this.group, -ARM);
    this.gas = new Pedal(this.group, -0.16, 0.09, 0.42, 0.075, 0.19); this.brake = new Pedal(this.group, 0.15, 0.11, 0.42, 0.11, 0.12);
    this.panel = panel(this.group, o, Object.values(this.lamps));
    seal(this.group);
  }
  update(cmd: GraderCommand, s: GraderState, feel: CabFeel, dt: number) {
    const { speed, blade } = this.cfg, p = pedals(cmd.drive, s.vel.drive), jitter = (k: number) => tremble(this.time, k, feel), kmh = Math.abs(s.vel.drive) * 3.6, backing = s.vel.drive < -0.1, edge = moldboardHeight(s, this.cfg), grading = edge < 0.1 && s.vel.drive > 0.1;
    this.time += dt;
    this.steering.update(s.steer * 7, p.gear, dt, jitter(0));
    this.right.update(-cmd.blade, cmd.angle, dt, jitter(1), jitter(2));
    this.gas.update(p.gas, dt); this.brake.update(p.brake, dt);
    this.panel.update([0.2 + 0.65 * feel.load, 0.02 + 0.93 * (kmh / 3.6 / speed.drive)], [backing, cmd.blade !== 0 || cmd.angle !== 0, s.heap > blade.capacity * 0.95], {
      mode: t(backing ? 'cab.reverse' : grading ? 'cab.grade' : kmh > 0.5 ? 'cab.drive' : cmd.blade || cmd.angle ? 'cab.work' : 'cab.stop'), moving: kmh > 0.5, ...slopes(this.group),
      picture: graderPicture(this.cfg, edge, s.angle),
      amount: { label: t('cab.moldLoad'), value: s.heap, full: blade.capacity }, effort: feel.load, reading: { label: t('cab.moldEdge'), text: `${Math.round(edge * 100) || 0} cm` },
    }, dt, jitter);
  }
}
