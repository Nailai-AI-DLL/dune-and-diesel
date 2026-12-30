import { Autopilot } from '../sim/autopilot';
import type { DozerCommand, WreckerCommand } from '../sim/command';
import type { Wall } from '../sim/rubble';

/** 網址加 ?bench=秒數:自動連續挖掘並統計幀時間。 */
export class Bench {
  readonly pilot = new Autopilot((c) => ({ swing: ((c % 5) - 2) * 0.17, stick: 0.75 + (Math.floor(c / 5) % 3) * 0.2 }));
  private frames: number[] = [];
  private cost: Record<string, number[]> = { sim: [], mesh: [], draw: [] };
  /** 超過 100 ms 的停頓:[發生秒數, 毫秒] */ private stalls: number[][] = [];
  private active = 0;
  private elapsed = 0;
  private done = false;
  private box = document.createElement('p');

  constructor(private seconds: number, private info: () => Record<string, unknown>) {
    this.box.className = 'bench';
    this.box.textContent = '效能量測中,請保持此分頁在最前面';
    document.body.append(this.box);
  }
  static fromUrl(info: () => Record<string, unknown>): Bench | null {
    const v = new URLSearchParams(location.search).get('bench');
    return v === null ? null : new Bench(Number(v) || 30, info);
  }
  private clock = 0;
  /** 推土機同時來回推土,涵蓋兩台一起動土的情況 */
  dozer(dt: number): DozerCommand {
    const t = (this.clock += dt);
    return { blade: t < 0.85 ? -1 : 0, turn: 0, drive: t < 1.2 ? 0 : (t - 1.2) % 12 < 7 ? 1 : -1 };
  }
  private swung = 0;
  /** 加上 ?wall 時:每 10 秒重新立起建物並讓整棟同時倒下,量最吃力的情況 */
  topple(wall: Wall, dt: number) {
    const { x, z, heading } = wall.at, was = this.fallen; this.fallen += dt;
    if (Math.floor(this.fallen / 10) !== Math.floor(was / 10)) wall.build(x, z, heading);
    if (Math.floor((this.fallen + 7) / 10) !== Math.floor((was + 7) / 10)) wall.topple();
  }
  private fallen = 0;
  /** 同時讓破壞球不停拉放 */
  wrecker(dt: number): WreckerCommand {
    const t = (this.swung += dt) % 6, k = Math.floor(this.swung / 6) % 4;
    return { drive: 0, turn: 0, swing: t > 5 ? [0.7, -0.7, -0.7, 0.7][k] : 0, boom: 0, hoist: t > 5 && k === 3 ? -0.6 : 0, pull: t < 2.4 ? 1 : 0 };
  }
  /** 每幀記錄;前 2 秒暖機不計 */
  frame(ms: number, sim: number, mesh: number, draw: number, active: number) {
    if (this.done) return;
    this.elapsed += ms / 1000;
    if (this.elapsed < 2) return;
    this.frames.push(ms);
    if (ms > 100) this.stalls.push([Math.round(this.elapsed * 10) / 10, Math.round(ms)]);
    this.cost.sim.push(sim); this.cost.mesh.push(mesh); this.cost.draw.push(draw);
    this.active = Math.max(this.active, active);
    if (this.elapsed < this.seconds + 2) return;
    this.done = true;
    const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    const worst = (a: number[]) => [...a].sort((x, y) => y - x).slice(0, Math.max(1, Math.ceil(a.length / 100)));
    const round = (v: number) => Math.round(v * 100) / 100;
    // 每 60 秒一段,用來看會不會越跑越慢
    const minutes: { averageFps: number; low1PercentFps: number }[] = [];
    for (let i = 0, t = 0, seg: number[] = []; i < this.frames.length; i++) {
      seg.push(this.frames[i]); t += this.frames[i];
      if (t >= 60000 || (i === this.frames.length - 1 && t > 20000)) { minutes.push({ averageFps: round(1000 / avg(seg)), low1PercentFps: round(1000 / avg(worst(seg))) }); seg = []; t = 0; }
    }
    const result = {
      averageFps: round(1000 / avg(this.frames)), low1PercentFps: round(1000 / avg(worst(this.frames))), frames: this.frames.length,
      costMs: Object.fromEntries(Object.entries(this.cost).map(([k, a]) => [k, { average: round(avg(a)), worst1Percent: round(avg(worst(a))) }])),
      minutes, maxActiveCells: this.active, stalls: this.stalls, cycles: this.pilot.cycles, viewport: `${innerWidth}x${innerHeight}@${devicePixelRatio}`, ...this.info(),
    };
    Object.assign(window, { __bench: result });
    console.info('BENCH', JSON.stringify(result));
    this.box.textContent = `平均 ${result.averageFps} fps,最慢 1% ${result.low1PercentFps} fps`;
  }
}
