import type { Params } from '../config/params';
import { approach, bodyToWorld, brakingSpeed, clamp, type Contacts, type Vec3 } from './chassis';
import type { LoaderCommand } from './command';
import { driveWheels, worse, type WheelState } from './drive';
import { clearedAhead } from './dozer';
import type { Lip } from './excavator';
import type { Terrain } from './terrain';

type Cfg = Params['loader'];
export interface LoaderState extends WheelState {
  /** 舉臂角度;鏟斗相對水平的角度,+ 為捲起。連桿會讓鏟斗在舉臂時保持角度 */ arm: number; tilt: number;
  /** 斗內鬆土體積與土質 */ load: number; mix: number; ease: number;
  vel: { drive: number; arm: number; tilt: number };
}
export function createLoader(cfg: Cfg): LoaderState {
  return { ...cfg.start, y: 0, pitch: 0, roll: 0, steep: false, steer: 0, travel: 0, ...cfg.initial, load: 0, mix: 1, ease: 1, vel: { drive: 0, arm: 0, tilt: 0 } };
}
/** 鏟斗轉軸在車身座標的位置 */
export const bucketPin = (s: Pick<LoaderState, 'arm'>, cfg: Cfg) => ({ r: cfg.armPivot.r + Math.cos(s.arm) * cfg.armLength, y: cfg.armPivot.y + Math.sin(s.arm) * cfg.armLength });
/** 鏟斗座標(u 向斗刃、v 向上)轉成世界座標 */
export function onBucket(s: LoaderState, cfg: Cfg, w: number, u: number, v: number): Vec3 {
  const pin = bucketPin(s, cfg), c = Math.cos(s.tilt), n = Math.sin(s.tilt);
  return bodyToWorld(s, w, pin.y + u * n + v * c, pin.r + u * c - v * n);
}
export const loaderLip = (s: LoaderState, cfg: Cfg): Lip => {
  const { width, lip } = cfg.bucket;
  return { left: onBucket(s, cfg, width / 2, lip.u, lip.v), right: onBucket(s, cfg, -width / 2, lip.u, lip.v) };
};
/** 避開其他機具用的三顆圓球 */
export const loaderSpheres = (s: LoaderState, cfg: Cfg) => [-1, 0, 1].map((k) => onBucket(s, cfg, k * (cfg.bucket.width / 2 - cfg.bucket.radius), 0.5, 0.12));

export function stepLoader(s: LoaderState, cmd: LoaderCommand, p: Params, terrain: Terrain, dt: number, contacts: Contacts): void {
  const cfg = p.loader, { speed, limits } = cfg;
  /** 斗刃壓進硬土的深度 */
  const buried = () => { const l = loaderLip(s, cfg); return Math.max(...[l.left, l.right].map((q) => terrain.hardAt(q.x, q.z) - q.y)); };
  // 空斗或斗口朝下時,放下手臂會自動放平,倒完土後可以直接再鏟
  const level = cmd.arm < 0 && cmd.tilt === 0 && (s.load < cfg.bucket.capacity * 0.05 || s.tilt < 0) ? clamp(-s.tilt / 0.12, -1, 1) : cmd.tilt;
  for (const [joint, input] of [['arm', cmd.arm], ['tilt', level]] as const) {
    const max = speed[joint], decel = max / 0.15, lim = limits[joint];
    let v = approach(s.vel[joint], clamp(input, -1, 1) * max, max / 0.25, decel, dt);
    const room = v > 0 ? lim.max - s[joint] : s[joint] - lim.min;
    v = Math.sign(v) * Math.min(Math.abs(v), brakingSpeed(room, decel), Math.max(0, room) / dt);
    s.vel[joint] = v;
    if (v === 0) continue;
    const before = s[joint], base = contacts(), deep = Math.max(cfg.bite, buried());
    s[joint] += v * dt;
    if (worse(contacts(), base) || (v < 0 && buried() > deep + 1e-6)) { s[joint] = before; s.vel[joint] = 0; }
  }
  const lip = loaderLip(s, cfg), y = (lip.left.y + lip.right.y) / 2, reach = Math.cos(s.heading) * ((lip.left.z + lip.right.z) / 2 - s.z) + Math.sin(s.heading) * ((lip.left.x + lip.right.x) / 2 - s.x);
  // 斗還有空間且朝前時,前方的土會被鏟起
  const scooping = s.tilt > limits.scoop && s.load < cfg.bucket.capacity * 0.98;
  const ahead = scooping && (s.vel.drive > 0 || cmd.drive > 0) ? clearedAhead(s, y, reach, cfg.bucket.width / 2, terrain) : terrain;
  // 插進土裡時由土把車拖慢,比煞車更快
  const limit = speed.drive * s.ease;
  if (s.vel.drive > limit) s.vel.drive = limit + (s.vel.drive - limit) * Math.exp(-dt / 0.15);
  driveWheels(s, cmd, cfg, p, terrain, dt, contacts, cmd.drive > 0 ? speed.drive * s.ease : Infinity, ahead);
}
