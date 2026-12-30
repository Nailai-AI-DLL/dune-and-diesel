import { params } from '../src/config/params';
import { MouseArm, simpleTruck } from '../src/input/simple';
import { HammerArm } from '../src/input/simpleBreaker';
import { WreckerHand } from '../src/input/simpleWrecker';
import { idleBreakerCommand, idleCommand, idleTruckCommand, idleWreckerCommand, type BreakerCommand, type ExcavatorCommand, type TruckCommand, type WreckerCommand } from '../src/sim/command';
import { worldToBody } from '../src/sim/chassis';
import { restore, snapshot } from '../src/save/autosave';
import { desertLand } from '../src/sim/land';
import { Site } from '../src/sim/site';

type At = { x: number; z: number };
type Piece = Site['wall']['pieces'][number];
const dt = 1 / params.sim.hz, none: ReadonlySet<string> = new Set();
/**
 * 只用滑鼠簡易模式的按鍵與游標,從頭到尾跑拆除循環:甩球拆樓、敲碎水泥塊、挖碎石裝車、開到卸土區倒掉。
 * 不搬動機具、不直接改地形;每一步都檢查總體積。
 */
export class Cycle {
  site = new Site(params, undefined, desertLand);
  readonly start = this.site.totalVolume();
  /** 全程體積最大偏差 */ drift = 0;
  /** 遊戲內經過的秒數 */ clock = 0;
  readonly log: string[] = [];
  private hand = new WreckerHand(); private hammer = new HammerArm(); private arm = new MouseArm();

  private step(c: { dig?: ExcavatorCommand; truck?: TruckCommand; hit?: BreakerCommand; ball?: WreckerCommand } = {}) {
    this.site.step(c.dig ?? idleCommand(), dt, c.truck ?? idleTruckCommand(), undefined, undefined, undefined, undefined, undefined, c.hit ?? idleBreakerCommand(), undefined, c.ball ?? idleWreckerCommand());
    this.site.takeHappenings(); this.clock += dt;
    if (Math.floor(this.clock / dt) % 30 === 0) this.drift = Math.max(this.drift, Math.abs(this.site.totalVolume() - this.start));
  }
  wait(seconds: number) { for (let t = 0; t < seconds; t += dt) this.step(); }
  /** 朝目標開要按的鍵;到了回傳空集合 */
  private keys(name: 'wrecker' | 'breaker' | 'excavator' | 'truck', to: At, near: number): Set<string> {
    const s = this.site[name], q = worldToBody(s, { ...to, y: s.y }), a = Math.atan2(q.w, q.r), out = new Set<string>();
    if (Math.hypot(q.w, q.r) < near) return out;
    if (name === 'truck' || Math.abs(a) < 0.5) out.add('KeyW');
    if (Math.abs(a) > 0.06) out.add(a > 0 ? 'KeyA' : 'KeyD');
    return out;
  }
  private send(name: 'wrecker' | 'breaker' | 'excavator' | 'truck', keys: ReadonlySet<string>) {
    const w = this.site;
    this.step(name === 'wrecker' ? { ball: this.hand.command(w, null, false, keys, dt) } : name === 'breaker' ? { hit: this.hammer.command(w, null, false, keys) } : name === 'excavator' ? { dig: this.arm.command(w, null, keys, dt) } : { truck: simpleTruck(keys, { work: false, dump: false }) });
  }
  /** 開到某處;被擋住就倒車、換邊繞開;逾時回傳 false */
  drive(name: 'wrecker' | 'breaker' | 'excavator' | 'truck', to: At, near = 1.5, limit = 90): boolean {
    let from = { x: Infinity, z: 0, heading: 0 }, side = 1;
    for (let t = 0, i = 0; t < limit; t += dt, i++) {
      const s = this.site[name], k = this.keys(name, to, near);
      if (!k.size) { for (let n = 0; n < 180; n++) this.send(name, name === 'truck' && this.site.truck.vel.drive > 0.2 ? new Set(['KeyS']) : none); return true; }
      if (i % 180 === 179) {
        if (Math.hypot(s.x - from.x, s.z - from.z) < 0.3 && Math.abs(s.heading - from.heading) < 0.1) {
          for (let n = 0; n < 150; n++, t += dt) this.send(name, new Set(['KeyS', side > 0 ? 'KeyA' : 'KeyD']));
          for (let n = 0; n < 120; n++, t += dt) this.send(name, new Set(['KeyW'])); side = -side;
        }
        from = { x: s.x, z: s.z, heading: s.heading };
      }
      this.send(name, k);
    }
    return false;
  }
  get lying() { return this.site.wall.pieces.filter((b) => !b.fixed); }
  get standing() { return this.site.wall.pieces.filter((b) => b.fixed); }

  /** 從起點甩球,直到沒有柱子立著 */
  demolish(max = 40): number {
    const { site } = this, s = site.wrecker; let n = 0;
    const swing = (aim: { x: number; y: number; z: number } | null, hold: boolean, seconds: number) => { for (let t = 0; t < seconds; t += dt) this.step({ ball: this.hand.command(site, aim, hold, none, dt) }); };
    swing(null, false, 1);
    while (n < max && this.standing.some((b) => b.kind === 2)) {
      const d = (b: Piece) => Math.hypot(b.x - s.x, b.z - s.z), near = this.standing.filter((b) => b.kind !== 3).sort((a, b) => d(a) + a.y * 0.3 - d(b) - b.y * 0.3)[0];
      if (d(near) > 15 && !this.drive('wrecker', { x: s.x + (near.x - s.x) * 0.25, z: s.z + (near.z - s.z) * 0.25 }, 1, 8)) break;
      const aim = { x: near.x, y: Math.max(1.2, near.y), z: near.z };
      swing(aim, false, 4); swing(aim, true, 3); swing(aim, false, 5); n++;
    }
    swing(null, false, 12);
    return n;
  }
  /** 敲碎最靠近的塊(含還立著的矮牆),直到 count 塊 */
  crack(count: number): number {
    const { site } = this, s = site.breaker, skip = new Set<Piece>(); let n = 0;
    while (n < count) {
      const d = (b: Piece) => Math.hypot(b.x - s.x, b.z - s.z), t = site.wall.pieces.filter((b) => !skip.has(b) && (!b.fixed || b.y + b.hy < site.terrain.heightAt(b.x, b.z) + 1.6)).sort((a, b) => d(a) - d(b))[0];
      if (!t) break;
      if (d(t) > 7 && !this.drive('breaker', t, 6, 15)) { skip.add(t); continue; }
      else if (d(t) < 4) { const from = d(t); for (let i = 0; i < 240 && d(t) < Math.max(4.8, from); i++) this.send('breaker', new Set(['KeyS'])); }
      let i = 0; this.hammer.reset();
      for (; i < 12 / dt && site.wall.pieces.includes(t); i++) this.step({ hit: this.hammer.command(site, { x: t.x, y: t.y, z: t.z, truck: false }, i > 40, none) });
      if (site.wall.pieces.includes(t)) skip.add(t); else n++;
    }
    return n;
  }
  /** 挖一斗倒進卡車;回傳裝進車斗的量 */
  scoop(at: At): number {
    const { site } = this, { excavator: s, truck } = site, before = truck.load, aim = { ...at, y: site.terrain.heightAt(at.x, at.z), truck: false };
    this.arm.dig(site, aim); for (let t = 0; t < 14 && (t < 1 || this.arm.digging); t += dt) this.step({ dig: this.arm.command(site, aim, none, dt) });
    const bed = { x: truck.x, y: truck.y + 2, z: truck.z, truck: true };
    if (s.load > 0.02) this.arm.dump(site, bed);
    for (let t = 0; t < 14 && (t < 1 || this.arm.phase === 'dump'); t += dt) this.step({ dig: this.arm.command(site, bed, none, dt) });
    this.wait(1);
    return truck.load - before;
  }
  /** 升斗倒光再放平 */
  tip(): void {
    for (let t = 0; t < 14; t += dt) this.step({ truck: simpleTruck(none, { work: false, dump: true }) });
    for (let t = 0; t < 6; t += dt) this.step({ truck: simpleTruck(none, { work: false, dump: false }) });
  }
  /** 存檔後放進新的工地繼續,和關掉頁面再打開相同 */
  reopen(): void {
    const file = structuredClone(snapshot(this.site, { active: 'excavator', cab: false })), next = new Site(params, undefined, desertLand);
    if (!restore(next, file.state, file.tiles)) throw new Error('存檔讀不回來');
    this.site = next;
    this.hand = new WreckerHand(); this.hammer = new HammerArm(); this.arm = new MouseArm();
  }

  /** 手臂搆得到、碎石最厚的位置 */
  richest(): At {
    const { excavator: e, truck, terrain: t } = this.site; let best = { x: e.x, z: e.z, v: -1 };
    for (let x = e.x - 7; x <= e.x + 7; x += 0.5) for (let z = e.z - 7; z <= e.z + 7; z += 0.5) {
      const r = Math.hypot(x - e.x, z - e.z); if (r < 4.5 || r > 7 || Math.hypot(x - truck.x, z - truck.z) < 4) continue;
      let v = 0; for (const a of [-0.5, 0, 0.5]) for (const b of [-0.5, 0, 0.5]) if (t.mixAt(x + a, z + b) > 1.2) v += t.topAt(x + a, z + b) - t.hardAt(x + a, z + b);
      if (v > best.v) best = { x, z, v };
    }
    return best;
  }
}
