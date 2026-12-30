import type { Params } from '../config/params';
import { t } from '../i18n';
import type { WreckerCommand } from '../sim/command';
import { wreckerTip, type WreckerState } from '../sim/wrecker';
import { dirtyGlass } from './cabGlass';
import { Spring } from './cabMotion';
import { DEG, seal, skins, slopes, tremble, type CabFeel } from './cabParts';
import { wreckerPicture } from './cabScreen';
import { ExcavatorCab } from './excavatorCab';
import { block, Kit } from './machineParts';

/** 破壞球駕駛艙:與挖土機同一種艙,車頂是玻璃,抬頭看得到臂端 */
export class WreckerCab extends ExcavatorCab {
  private pedals = [new Spring(), new Spring()];
  constructor(private wrecker: Params['wrecker'], base: Params['excavator'], dig: Params['dig']) {
    super(base, dig);
    this.group.add(dirtyGlass([[[-0.36, 1.633, 0.42], [0.36, 1.633, 0.42]], [[-0.36, 1.633, -0.6], [0.36, 1.633, -0.6]]], { seed: 6 }));
    seal(this.group);
  }
  protected override roof(k: Kit, s: ReturnType<typeof skins>) {
    for (const x of [-0.385, 0.405]) k.add(s.frame, block(0.07, 0.05, 1.3, 0.015), x, 1.63, -0.07);
    for (const z of [0.5, -0.68]) k.add(s.frame, block(0.82, 0.05, 0.09, 0.015), 0.01, 1.63, z);
    k.add(s.frame, block(0.76, 0.03, 0.035, 0.01), 0.01, 1.625, -0.1);
  }

  operate(cmd: WreckerCommand, s: WreckerState, ground: number, feel: CabFeel, dt: number) {
    const [left, right] = this.joysticks, jitter = (k: number) => tremble(this.time, k, feel), { boomPivot, boomLength, ball } = this.wrecker, clip = (v: number) => Math.min(1, Math.max(-1, v));
    this.time += dt;
    left.update(-cmd.pull, cmd.swing, dt, jitter(0), jitter(1)); right.update(-cmd.hoist, cmd.boom, dt, jitter(2), jitter(3));
    this.travel.left.rotation.x = this.pedals[0].to(clip(cmd.drive - cmd.turn), dt) * 15 * DEG + jitter(4) * 1.5;
    this.travel.right.rotation.x = this.pedals[1].to(clip(cmd.drive + cmd.turn), dt) * 15 * DEG + jitter(5) * 1.5;
    const driving = cmd.drive !== 0 || cmd.turn !== 0, tip = { r: boomPivot.r + Math.cos(s.boom) * boomLength, y: boomPivot.y + Math.sin(s.boom) * boomLength }, high = Math.max(0, s.ballY - ball.radius - ground);
    // 球相對臂端往前盪了多少
    const T = wreckerTip(s, this.wrecker), h = s.heading + s.swing, out = (s.ballX - T.x) * Math.sin(h) + (s.ballZ - T.z) * Math.cos(h);
    this.panel.update([0.22 + 0.6 * feel.load, 0.08 + 0.8 * feel.hydraulics], [driving, cmd.swing !== 0, s.pull > 0], {
      mode: t(s.pull > 0 ? 'cab.pulling' : driving ? 'cab.travel' : 'cab.work'), moving: driving || s.pull > 0, ...slopes(this.group),
      picture: wreckerPicture(boomPivot, tip, { r: tip.r + out, y: tip.y + s.ballY - T.y }, ball.radius),
      amount: { label: t('cab.ball'), value: high, full: 12, text: `${high.toFixed(1)} m` }, effort: feel.load, swing: s.swing,
    }, dt, jitter);
  }
}
