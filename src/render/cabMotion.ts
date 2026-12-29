import type { ExcavatorCommand } from '../sim/command';

/** 有慣性的跟隨:推桿有重量、放開會彈回並微微晃一下。只影響畫面,不影響操作。 */
export class Spring {
  value = 0; private speed = 0;
  constructor(private readonly stiffness = 24, private readonly damping = 0.6) {}
  to(goal: number, dt: number) {
    // 切成小步計算,掉幀時也不會發散
    const n = Math.max(1, Math.ceil(dt / 0.004)), h = dt / n, w = this.stiffness;
    for (let i = 0; i < n; i++) { this.speed += (w * w * (goal - this.value) - 2 * this.damping * w * this.speed) * h; this.value += this.speed * h; }
    return this.value;
  }
}

/** 桿件的推動方向,皆為 -1 至 1:forward 往前推、left 往左扳 */
export interface Levers { left: { forward: number; left: number }; right: { forward: number; left: number }; trackLeft: number; trackRight: number }
const cap = (v: number) => Math.min(1, Math.max(-1, v));
/** ISO 配置:左桿管小臂與迴轉,右桿管大臂與鏟斗;左右行走桿各管一側履帶。 */
export const excavatorLevers = (c: ExcavatorCommand): Levers => ({
  left: { forward: c.stick, left: c.swing }, right: { forward: -c.boom, left: c.bucket },
  // 左轉時右側履帶往前
  trackLeft: cap(c.drive - c.turn), trackRight: cap(c.drive + c.turn),
});

/** 簡易模式沒卸土時會一直送出「降」;車斗已到底就讓桿子回中 */
export const restingBed = (bed: number, angle: number, simple: boolean) => (simple && bed < 0 && angle <= 0.001 ? 0 : bed);

/** 油門、煞車與檔位:與行進方向相反時踩煞車,停下後才換檔 */
export function pedals(drive: number, speed: number) {
  const against = drive * speed < 0 && Math.abs(speed) > 0.3;
  return { gas: against ? 0 : Math.abs(drive), brake: against ? Math.abs(drive) : 0, gear: against ? Math.sign(speed) : Math.sign(drive) };
}
