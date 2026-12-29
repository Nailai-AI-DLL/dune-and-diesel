import { idleCommand, type ExcavatorCommand } from './command';
import { bucketLip } from './excavator';
import type { Site } from './site';

/** 重複「放下、收臂切土、捲斗抬起、轉到旁邊、倒土」的示範操作,供測試與效能量測。 */
export class Autopilot {
  cycles = 0;
  private phase = 0;
  private time = 0;
  /** 斗刃碰到地面時的高度 */ private surface = 0;
  /** 每次挖的方向與倒土方向 */
  constructor(private digAt: (cycle: number) => { swing: number; stick: number }, private dumpAt = 1.9) {}

  command(site: Site, dt: number): ExcavatorCommand {
    const s = site.excavator, cmd = idleCommand(), spot = this.digAt(this.cycles);
    const toward = (now: number, goal: number, gain = 5) => Math.min(1, Math.max(-1, (goal - now) * gain));
    const lip = bucketLip(s, site.p.excavator), x = (lip.left.x + lip.right.x) / 2, z = (lip.left.z + lip.right.z) / 2;
    const y = (lip.left.y + lip.right.y) / 2, ground = site.terrain.topAt(x, z);
    const next = () => { this.phase++; this.time = 0; };
    this.time += dt;
    switch (this.phase) {
      case 0: // 轉到挖掘位置,手臂伸出
        cmd.swing = toward(s.swing, spot.swing); cmd.stick = -toward(s.stick, spot.stick);
        cmd.bucket = toward(s.bucket, 0.25); cmd.boom = toward(s.boom, 0.75);
        if ((Math.abs(s.swing - spot.swing) < 0.04 && Math.abs(s.stick - spot.stick) < 0.05) || this.time > 6) next();
        break;
      case 1: // 放下切入
        cmd.boom = -1;
        if (y > ground + 0.05) this.surface = ground;
        if (y < this.surface - 0.3 || this.time > 4) next();
        break;
      case 2: // 收臂切土
        cmd.stick = -1; cmd.bucket = 0.25; cmd.boom = y < this.surface - 0.5 ? 1 : 0;
        if (s.load >= site.p.dig.capacity * 0.95 || this.time > 4) next();
        break;
      case 3: // 捲斗抬起
        cmd.bucket = 1; cmd.boom = this.time > 0.6 ? 1 : 0.3;
        if (this.time > 2.6) next();
        break;
      case 4: // 轉到倒土處
        cmd.swing = toward(s.swing, this.dumpAt); cmd.boom = toward(s.boom, 0.9); cmd.bucket = 0.2; cmd.stick = -toward(s.stick, 1.2);
        if (Math.abs(s.swing - this.dumpAt) < 0.05 || this.time > 6) next();
        break;
      default: // 倒土
        cmd.bucket = -1;
        if (this.time > 2.2) { this.phase = 0; this.time = 0; this.cycles++; }
    }
    return cmd;
  }
}
