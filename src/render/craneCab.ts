import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import { t } from '../i18n';
import type { CraneCommand } from '../sim/command';
import type { CraneState } from '../sim/crane';
import { dirtyGlass } from './cabGlass';
import { pedals } from './cabMotion';
import { Pedal, seal, skins, slopes, SteeringWheel, tremble, type CabFeel } from './cabParts';
import { cranePicture } from './cabScreen';
import { ExcavatorCab } from './excavatorCab';
import { block, Kit } from './machineParts';

/** 方向盤一側打到底的轉角:前輪轉角的倍數 */
const RATIO = 7;
/** 吊車駕駛艙:與挖土機同一種艙,改裝方向盤與踏板,車頂是玻璃,抬頭看得到臂端與吊鉤 */
export class CraneCab extends ExcavatorCab {
  readonly steering: SteeringWheel; readonly gas: Pedal; readonly brake: Pedal;

  constructor(private crane: Params['crane'], base: Params['excavator'], dig: Params['dig']) {
    super(base, dig);
    this.steering = new SteeringWheel(this.group, 0, 0.79, 0.47, 0.155, 34, 0.5);
    this.gas = new Pedal(this.group, -0.15, 0.12, 0.5, 0.07, 0.18); this.brake = new Pedal(this.group, 0.15, 0.14, 0.5, 0.1, 0.12);
    this.group.add(dirtyGlass([[[-0.36, 1.633, 0.42], [0.36, 1.633, 0.42]], [[-0.36, 1.633, -0.6], [0.36, 1.633, -0.6]]], { seed: 4 }));
    seal(this.group);
  }
  /** 不需要履帶的行走桿 */
  protected override track() { return new THREE.Group(); }
  protected override roof(k: Kit, s: ReturnType<typeof skins>) {
    for (const x of [-0.385, 0.405]) k.add(s.frame, block(0.07, 0.05, 1.3, 0.015), x, 1.63, -0.07);
    for (const z of [0.5, -0.68]) k.add(s.frame, block(0.82, 0.05, 0.09, 0.015), 0.01, 1.63, z);
    k.add(s.frame, block(0.76, 0.03, 0.035, 0.01), 0.01, 1.625, -0.1);
  }

  operate(cmd: CraneCommand, s: CraneState, ground: number, feel: CabFeel, dt: number) {
    const [left, right] = this.joysticks, jitter = (k: number) => tremble(this.time, k, feel), { boomPivot } = this.crane;
    this.time += dt;
    left.update(cmd.extend, cmd.swing, dt, jitter(0), jitter(1));
    right.update(-cmd.hoist, cmd.boom || cmd.spin, dt, jitter(2), jitter(3));
    const foot = pedals(cmd.drive, s.vel.drive), driving = cmd.drive !== 0 || cmd.steer !== 0 || Math.abs(s.vel.drive) > 0.1;
    this.steering.update(s.steer * RATIO, foot.gear, dt, jitter(4)); this.gas.update(foot.gas, dt); this.brake.update(foot.brake, dt);
    const tip = { r: boomPivot.r + Math.cos(s.boom) * s.extend, y: boomPivot.y + Math.sin(s.boom) * s.extend }, high = Math.max(0, s.hookY - ground);
    this.panel.update([0.22 + 0.6 * feel.load, 0.08 + 0.8 * feel.hydraulics], [driving, cmd.swing !== 0, s.held >= 0], {
      mode: t(s.held >= 0 ? 'cab.lifting' : driving ? 'cab.travel' : 'cab.work'), moving: driving || s.held >= 0, ...slopes(this.group),
      picture: cranePicture(boomPivot, tip, { r: tip.r, y: tip.y - s.rope }, s.held >= 0 ? 1 : 0),
      amount: { label: t('cab.hook'), value: high, full: 20, text: `${high.toFixed(1)} m` }, effort: feel.load, swing: s.swing,
    }, dt, jitter);
  }
}
