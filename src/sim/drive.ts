import type { Params } from '../config/params';
import { approach, brakingSpeed, clamp, support, type Contacts, type Pose } from './chassis';
import type { Terrain } from './terrain';

/** 輪式車輛共用的行駛設定 */
export interface WheelCfg {
  wheelbase: number; rearAxle: number; halfLength: number; halfTrack: number;
  speed: { drive: number; reverse: number }; ramp: { start: number; brake: number; coast: number };
  maxSteer: number; steerRate: number; steerFade: number; maxSlope: number; maxRough: number; settleRate: number; edgeMargin: number;
  /** 中折轉向的折點位置;省略為前輪轉向 */ hitch?: number;
}
export interface WheelState extends Pose { /** 前方太陡或太崎嶇而停下 */ steep: boolean; steer: number; travel: number; vel: { drive: number } }
interface PathCfg { halfLength: number; halfTrack: number; maxSlope: number; maxRough: number; edgeMargin: number; speed: { drive: number } }

export const worse = (now: number[], before: number[]) => now.some((v, i) => v > Math.max(0, before[i]) + 1e-6);
const outside = (s: { x: number; z: number }, size: number, margin: number) => Math.max(Math.abs(s.x), Math.abs(s.z)) - (size / 2 - margin);

/** 後輪不側滑:後軸沿車身方向前進,車頭依轉角偏轉。 */
function roll(s: WheelState, cfg: WheelCfg, d: number): void {
  const rx = s.x + Math.sin(s.heading) * cfg.rearAxle, rz = s.z + Math.cos(s.heading) * cfg.rearAxle;
  const bx = rx + Math.sin(s.heading) * d, bz = rz + Math.cos(s.heading) * d;
  const back = cfg.hitch === undefined ? 0 : cfg.hitch - cfg.rearAxle;
  s.heading += cfg.hitch === undefined ? (d * Math.tan(s.steer)) / cfg.wheelbase : (d * Math.sin(s.steer)) / (back * Math.cos(s.steer) + cfg.wheelbase - back);
  s.x = bx - Math.sin(s.heading) * cfg.rearAxle;
  s.z = bz - Math.cos(s.heading) * cfg.rearAxle;
}
/** 履帶直行 */
export const crawl = (s: Pose, d: number) => { s.x += Math.sin(s.heading) * d; s.z += Math.cos(s.heading) * d; };

/** 沿目前路線往前看,遇到太陡、太崎嶇、邊界或其他機具時,回傳仍能柔和停下的速度。 */
export function safeSpeed(
  s: Pose & { steep: boolean }, v: number, cfg: PathCfg, size: number, terrain: Terrain, contacts: Contacts, dir: number, decel: number, advance: (d: number) => void,
): number {
  const saved = { x: s.x, z: s.z, heading: s.heading };
  const difficulty = () => {
    const f = support(s.x, s.z, s.heading, cfg.halfLength, cfg.halfTrack, terrain);
    return Math.max(f.slope / cfg.maxSlope, f.rough / cfg.maxRough);
  };
  const here = difficulty(), base = contacts(), out = Math.max(0, outside(s, size, cfg.edgeMargin));
  const reach = v ** 2 / (2 * decel) + 0.6, gap = 0.3;
  let cap = Infinity;
  s.steep = false;
  for (let d = gap; d <= reach + gap; d += gap) {
    advance(dir * gap);
    const hard = difficulty();
    const steep = hard > 1 && hard > here + 0.005;
    if (worse(contacts(), base) || outside(s, size, cfg.edgeMargin) > out || steep) {
      s.steep = steep;
      cap = Math.min(cap, brakingSpeed(d - gap, decel));
      break;
    }
    // 接近爬坡上限時先放慢
    if (hard > here) cap = Math.min(cap, Math.hypot(Math.max(0.15, clamp((1 - hard) / 0.2, 0, 1)) * cfg.speed.drive, brakingSpeed(d - gap, decel)));
  }
  Object.assign(s, saved);
  return cap;
}

/** 前進一步;會撞到東西或出界時留在原地並回傳 false。 */
export function tryAdvance(s: Pose, size: number, margin: number, contacts: Contacts, advance: () => void): boolean {
  const { x, z, heading } = s, base = contacts();
  advance();
  if (!worse(contacts(), base) && outside(s, size, margin) <= Math.max(0, outside({ x, z }, size, margin))) return true;
  Object.assign(s, { x, z, heading });
  return false;
}

/** 車身貼合地形 */
export function settle(s: Pose, cfg: { halfLength: number; halfTrack: number; settleRate: number }, terrain: Terrain, dt: number): void {
  const fit = support(s.x, s.z, s.heading, cfg.halfLength, cfg.halfTrack, terrain), k = 1 - Math.exp(-cfg.settleRate * dt);
  s.y += (fit.y - s.y) * k;
  s.pitch += (clamp(fit.pitch, -0.6, 0.6) - s.pitch) * k;
  s.roll += (clamp(fit.roll, -0.6, 0.6) - s.roll) * k;
}

/**
 * 輪式行駛一步。top 為目前的速度上限(公尺/秒),ahead 為預判路況用的地形
 * (裝載機會先鏟掉前方的土,不能當成障礙)。
 */
export function driveWheels(
  s: WheelState, cmd: { drive: number; steer: number; brake?: boolean }, cfg: WheelCfg, p: Params, terrain: Terrain, dt: number,
  contacts: Contacts, top = Infinity, ahead = terrain,
): void {
  const { speed, ramp } = cfg, gas = clamp(cmd.drive, -1, 1);
  const target = gas * Math.min(top, gas < 0 ? speed.reverse : speed.drive);
  const brake = speed.drive / ramp.brake, heading = Math.sign(s.vel.drive || target);
  // 以較保守的減速度規劃,實際煞車更強,才不會衝過頭
  const cap = heading ? safeSpeed(s, s.vel.drive, cfg, p.world.size, ahead, contacts, heading, brake * 0.6, (d) => roll(s, cfg, d)) : Infinity;
  const limited = Math.abs(s.vel.drive) > cap;
  s.vel.drive = approach(s.vel.drive, clamp(target, -cap, cap), speed.drive / ramp.start,
    gas === 0 && !limited && !cmd.brake ? speed.drive / ramp.coast : brake, dt);
  // 越快可轉角度越小
  const maxSteer = cfg.maxSteer / (1 + (s.vel.drive / cfg.steerFade) ** 2);
  const steer = s.steer, base = cfg.hitch === undefined ? null : contacts();
  s.steer += clamp(clamp(cmd.steer, -1, 1) * maxSteer - s.steer, -cfg.steerRate * dt, cfg.steerRate * dt);
  // 中折轉向時整個前段會擺動,碰到東西就停住
  if (base && s.steer !== steer && worse(contacts(), base)) s.steer = steer;
  if (s.vel.drive !== 0) {
    const d = s.vel.drive * dt;
    if (tryAdvance(s, p.world.size, cfg.edgeMargin, contacts, () => roll(s, cfg, d))) s.travel += d;
    else s.vel.drive = 0;
  }
  settle(s, cfg, terrain, dt);
}
