import { chiselTip } from '../sim/breaker';
import type { Happening, Site, VehicleName } from '../sim/site';

/** 目前的操作有多「用力」,供聲音與鏡頭震動使用。除速度外皆為 0–1。 */
export interface Feel {
  /** 挖土機引擎負載、液壓動作 */ load: number; hydraulics: number;
  /** 切土、落到地面、落進車斗、坡面滑落 */ dig: number; land: number; bed: number; slide: number;
  /** 履帶與卡車的速度(公尺/秒)、卡車油門 */ tracks: number; truckSpeed: number; throttle: number;
  /** 車斗越空,落土聲越響 */ hollow: number;
  /** 車斗升降 */ ram: number;
  /** 推土機:引擎負載、履帶速度(公尺/秒) */ dozerLoad: number; dozerSpeed: number;
  /** 裝載機:油門、車速 */ loaderThrottle: number; loaderSpeed: number;
  /** 壓路機:油門、車速、振動強度(停著時較輕) */ rollerThrottle: number; rollerSpeed: number; buzz: number; /** 正在壓實鬆土 */ press: number;
  /** 平地機:油門、車速 */ graderThrottle: number; graderSpeed: number;
  /** 灑水車:油門、車速、水壓 */ tankerThrottle: number; tankerSpeed: number; spray: number;
  /** 破碎錘:引擎負載、履帶速度、敲擊力道(沒頂著地面時很輕)、這一幀敲了幾下、敲的地面有多硬 0–1 */ breakerLoad: number; breakerSpeed: number; hammer: number; hits: number; stone: number;
  /** 吊車:引擎負載、車速;這一幀吊物碰撞的力道 0–1 */ craneLoad: number; craneSpeed: number; clank: number;
  /** 破壞球:引擎負載、履帶速度;這一幀水泥撞擊的力道 0–1 */ wreckerLoad: number; wreckerSpeed: number; crash: number;
  /** 推土刀、刮刀與裝載機手臂的液壓動作 */ tool: number;
  /** 正在挖的土質:0 沙、1 土、2 碎石 */ coarse: number;
  /** 鏡頭震動 */ shake: number;
}
export const quiet = (): Feel => ({
  load: 0, hydraulics: 0, dig: 0, land: 0, bed: 0, slide: 0, tracks: 0, truckSpeed: 0, throttle: 0, hollow: 1, ram: 0,
  dozerLoad: 0, dozerSpeed: 0, loaderThrottle: 0, loaderSpeed: 0, rollerThrottle: 0, rollerSpeed: 0, buzz: 0, press: 0, graderThrottle: 0, graderSpeed: 0, tankerThrottle: 0, tankerSpeed: 0, spray: 0, breakerLoad: 0, breakerSpeed: 0, hammer: 0, hits: 0, stone: 0, craneLoad: 0, craneSpeed: 0, clank: 0, wreckerLoad: 0, wreckerSpeed: 0, crash: 0, tool: 0, coarse: 1, shake: 0,
});
/** 各事件達到最大強度的流量(立方公尺/秒) */
const FULL = { cut: 1.2, land: 2, bed: 2, slide: 4, press: 0.5 } as const;
const cap = (v: number) => Math.min(1, Math.max(0, v));

/** 由模擬狀態與事件算出平滑的強度:上升快、消退慢。 */
export class FeelMeter {
  readonly now = quiet();
  /** 切土、落地與滑落聲的位置:最近一次事件的土量加權中心 */
  spots = { clank: { x: 0, y: 0, z: 0 }, crash: { x: 0, y: 0, z: 0 }, cut: { x: 0, y: 0, z: 0 }, land: { x: 0, y: 0, z: 0 }, slide: { x: 0, y: 0, z: 0 } };
  private lastTruckSpeed = 0; private lastStroke = -1;

  update(site: Site, happenings: readonly Happening[], active: VehicleName, dt: number): Feel {
    const f = this.now;
    f.hits = f.clank = f.crash = 0;
    if (dt <= 0) return f;
    const { excavator: e, truck: t, dozer: d, loader: l, roller: o, grader: g, tanker: w, breaker: b, crane: c, wrecker: r, p } = site, sp = p.excavator.speed;
    const sum = { cut: 0, land: 0, bed: 0, slide: 0, press: 0 };
    // 敲碎岩石的聲音與切土相同
    const cuts = (h: Happening) => h.kind === 'cut' || h.kind === 'smash';
    for (const h of happenings) if (h.kind === 'clank') { if (h.volume > f.clank) { f.clank = cap(h.volume); this.spots.clank = { x: h.x, y: h.y, z: h.z }; } } else if (h.kind === 'crash' || h.kind === 'thud') { const v = h.volume * (h.kind === 'thud' ? 0.6 : 1); if (v > f.crash) { f.crash = cap(v); this.spots.crash = { x: h.x, y: h.y, z: h.z }; } } else if (h.kind !== 'hit') sum[h.kind === 'smash' ? 'cut' : h.kind] += h.volume;
    for (const k of ['cut', 'land', 'slide'] as const) {
      if (sum[k] <= 0) continue;
      const at = { x: 0, y: 0, z: 0 };
      for (const h of happenings) if (h.kind === k || (k === 'cut' && cuts(h))) for (const a of ['x', 'y', 'z'] as const) at[a] += (h[a] * h.volume) / sum[k];
      this.spots[k] = at;
    }
    const ease = (key: keyof Feel, goal: number, up: number, down: number) => { f[key] += (goal - f[key]) * (1 - Math.exp(-dt / (goal > f[key] ? up : down))); };
    // 開根號讓小量也聽得見
    const rate = (k: keyof typeof FULL) => Math.sqrt(cap(sum[k] / dt / FULL[k]));

    if (sum.cut > 0) ease('coarse', happenings.reduce((v, h) => v + (cuts(h) ? (Math.min(2, h.mix) * h.volume) / sum.cut : 0), 0), 0.15, 0.15);
    ease('dig', rate('cut'), 0.05, 0.18);
    ease('land', rate('land'), 0.04, 0.25);
    ease('bed', rate('bed'), 0.04, 0.2);
    ease('slide', rate('slide'), 0.1, 0.4);
    ease('press', rate('press'), 0.08, 0.25);
    const moving = (m: typeof e, top: typeof sp) => Math.max(...(['swing', 'boom', 'stick', 'bucket'] as const).map((j) => Math.abs(m.vel[j]) / top[j]));
    const joints = Math.max(moving(e, sp), moving(b, p.breaker.speed)), winch = Math.max(...(['swing', 'boom', 'extend', 'rope'] as const).map((j) => Math.abs(c.vel[j]) / p.crane.speed[j]));
    ease('hydraulics', cap(Math.max(joints, 0.7 * winch)), 0.06, 0.12);
    f.tracks = Math.max(Math.abs(e.vel.drive), (Math.abs(e.vel.turn) * p.excavator.trackGauge) / 2);
    ease('load', cap(0.35 * f.hydraulics * (active === 'excavator' ? 1 : 0) + 0.75 * f.dig * (active === 'excavator' ? 1.4 - e.ease : 0) + (0.5 * f.tracks) / sp.drive), 0.15, 0.4);
    const speed = Math.abs(t.vel.drive), accel = (speed - this.lastTruckSpeed) / dt;
    this.lastTruckSpeed = speed;
    f.truckSpeed = speed;
    f.ram = Math.abs(t.vel.bed) / p.truck.speed.bed;
    ease('throttle', cap((accel > 0.2 ? 0.7 : 0) + (0.3 * speed) / p.truck.speed.drive + 0.5 * f.ram), 0.2, 0.4);
    f.hollow = 1 - cap(t.load / (p.truck.bed.capacity * 0.6));
    f.dozerSpeed = Math.max(Math.abs(d.vel.drive), Math.abs(d.vel.turn) * p.dozer.halfTrack);
    const push = d.vel.drive > 0.05 ? cap(1.15 * (1 - d.ease)) : 0;
    ease('dozerLoad', cap(0.35 * cap(f.dozerSpeed / p.dozer.speed.drive) + 0.8 * push), 0.2, 0.4);
    f.loaderSpeed = Math.abs(l.vel.drive);
    const crowd = active === 'loader' ? f.dig * (1.2 - l.ease) : 0;
    const arms = Math.max(Math.abs(l.vel.arm) / p.loader.speed.arm, Math.abs(l.vel.tilt) / p.loader.speed.tilt);
    ease('loaderThrottle', cap((0.4 * f.loaderSpeed) / p.loader.speed.drive + 0.3 * arms + 0.8 * crowd), 0.2, 0.4);
    ease('tool', cap(Math.max(arms, Math.abs(d.vel.lift) / p.dozer.speed.lift, Math.abs(g.vel.lift) / p.grader.speed.lift, Math.abs(g.vel.angle) / p.grader.speed.angle)), 0.06, 0.12);
    f.rollerSpeed = Math.abs(o.vel.drive);
    f.buzz = o.buzz * (0.45 + 0.55 * cap(f.rollerSpeed / p.roller.speed.shaking));
    ease('rollerThrottle', cap((0.35 * f.rollerSpeed) / p.roller.speed.drive + 0.4 * o.buzz + 0.25 * f.press), 0.2, 0.4);
    f.graderSpeed = Math.abs(g.vel.drive);
    const drag = g.vel.drive > 0.05 ? cap(1.2 * (1 - g.ease)) : 0;
    ease('graderThrottle', cap((0.4 * f.graderSpeed) / p.grader.speed.drive + 0.75 * drag), 0.2, 0.4);
    f.tankerSpeed = Math.abs(w.vel.drive); f.spray = w.flow;
    ease('tankerThrottle', cap((0.5 * f.tankerSpeed) / p.tanker.speed.drive + 0.3 * w.flow), 0.2, 0.4);
    f.breakerSpeed = Math.max(Math.abs(b.vel.drive), (Math.abs(b.vel.turn) * p.breaker.trackGauge) / 2);
    // 接續存檔或剛開始時不補敲
    const stroke = Math.floor(b.strokes); f.hits = this.lastStroke < 0 ? 0 : Math.min(2, Math.max(0, stroke - this.lastStroke)); this.lastStroke = stroke;
    f.hammer = b.power * (b.touching ? 1 : 0.22);
    f.stone = !b.touching ? 0 : active === 'breaker' && site.wall.top(b.spotX, b.spotZ, chiselTip(b, p.breaker).y + 0.35).y > site.terrain.hardAt(b.spotX, b.spotZ) ? 1 : site.terrain.groundAt(b.spotX, b.spotZ) / 3;
    ease('breakerLoad', cap(0.35 * (active === 'breaker' ? f.hydraulics : 0) + 0.45 * f.hammer + (0.5 * f.breakerSpeed) / p.breaker.speed.drive), 0.15, 0.4);
    f.craneSpeed = Math.abs(c.vel.drive);
    ease('craneLoad', cap(0.35 * winch + (c.held >= 0 ? 0.25 * cap(c.vel.rope / -p.crane.speed.rope) : 0) + (0.5 * f.craneSpeed) / p.crane.speed.drive), 0.2, 0.4);
    f.wreckerSpeed = Math.max(Math.abs(r.vel.drive), Math.abs(r.vel.turn) * p.wrecker.halfTrack);
    const reel = Math.max(Math.abs(r.vel.swing) / p.wrecker.speed.swing, Math.abs(r.vel.boom) / p.wrecker.speed.boom, Math.abs(r.vel.rope) / p.wrecker.speed.rope, r.pull > 0 ? 1 : 0);
    ease('wreckerLoad', cap(0.4 * reel + (0.5 * f.wreckerSpeed) / p.wrecker.speed.drive), 0.2, 0.4);
    // 只有自己駕駛的機具會震到鏡頭
    ease('shake', cap(active === 'dozer' ? 0.6 * push * f.dig + (0.25 * f.dozerSpeed) / p.dozer.speed.drive
      : active === 'loader' ? 0.7 * crowd + (0.3 * f.loaderSpeed) / p.loader.speed.drive + 0.2 * f.bed
      : active === 'roller' ? 0.32 * f.buzz + (0.15 * f.rollerSpeed) / p.roller.speed.drive
      : active === 'grader' ? 0.45 * drag * f.dig + (0.25 * f.graderSpeed) / p.grader.speed.drive
      : active === 'tanker' ? (0.35 * f.tankerSpeed) / p.tanker.speed.drive + 0.06 * w.flow
      : active === 'breaker' ? 0.5 * f.hammer * (0.55 + 0.45 * f.stone) + 0.35 * f.dig + (0.2 * f.breakerSpeed) / p.breaker.speed.drive
      : active === 'crane' ? (0.25 * f.craneSpeed) / p.crane.speed.drive + 0.5 * f.clank
      : active === 'wrecker' ? (0.2 * f.wreckerSpeed) / p.wrecker.speed.drive + 0.9 * f.crash
      : active === 'excavator'
      ? 0.7 * f.dig * (1.3 - e.ease) + 0.25 * f.bed + (0.2 * f.tracks) / sp.drive
      : (0.35 * speed) / p.truck.speed.drive + 0.3 * f.bed + 0.15 * f.ram), 0.05, 0.2);
    return f;
  }
}
