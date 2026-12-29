import type { Params } from '../config/params';
import { approach, bodyToWorld, brakingSpeed, clamp, support, type Contacts, type Vec3 } from './chassis';
import type { GraderCommand } from './command';
import { driveWheels, type WheelState } from './drive';
import type { Lip } from './excavator';
import { crushed } from './roller';
import type { Terrain } from './terrain';

type Cfg = Params['grader'];
export interface GraderState extends Omit<WheelState, 'vel'> {
  /** 刮刀相對地面的高度 */ lift: number;
  /** 刮刀的斜角;正值時左端在後,土往左排 */ angle: number;
  /** 刀刃沿用的坡度與側傾,變化較慢 */ grade: number; bank: number;
  /** 刀刃的基準面比車身高多少:車輪過小起伏時,刀刃幾乎不跟著上下 */ float: number;
  /** 自動抬刀的高度:切太深時升起 */ trim: number;
  /** 刀前土量的估計,只供阻力、聲音與儀表 */ heap: number;
  /** 阻力造成的速度比例 */ ease: number;
  vel: { drive: number; lift: number; angle: number };
}
export function createGrader(cfg: Cfg): GraderState {
  return { ...cfg.start, y: 0, pitch: 0, roll: 0, steep: false, steer: 0, travel: 0, lift: cfg.blade.initial, angle: cfg.blade.initialAngle, grade: 0, bank: 0, float: 0, trim: 0, heap: 0, ease: 1, vel: { drive: 0, lift: 0, angle: 0 } };
}
/** 刀刃實際高度(相對車輪底面) */
export const moldboardHeight = (s: GraderState, cfg: Cfg) => Math.min(cfg.blade.max, s.lift + s.trim + s.float);
/** 刀刃左右端點 */
export function moldboardEdge(s: GraderState, cfg: Cfg): Lip {
  const { reach, width } = cfg.blade, flat = { ...s, pitch: 0, roll: 0 };
  const at = (u: number): Vec3 => { const w = Math.cos(s.angle) * u, r = reach - Math.sin(s.angle) * u; return bodyToWorld(flat, w, moldboardHeight(s, cfg) + Math.tan(s.grade) * r + Math.tan(s.bank) * w, r); };
  return { left: at(width / 2), right: at(-width / 2) };
}
/** 車輪之間的土堆頂到車架底多深;正值為頂到。以所在位置的地面算,預判前方時車身高度還沒更新 */
function belly(s: { x: number; z: number; heading: number }, cfg: Cfg, terrain: Terrain): number {
  const f = support(s.x, s.z, s.heading, cfg.halfLength, cfg.halfTrack, terrain), fx = Math.sin(s.heading), fz = Math.cos(s.heading);
  let deep = -Infinity;
  for (const r of cfg.belly.at) deep = Math.max(deep, terrain.heightAt(s.x + fx * r, s.z + fz * r) - f.y - Math.tan(f.pitch) * r - cfg.belly.clear);
  return deep;
}

export function stepGrader(s: GraderState, cmd: GraderCommand, p: Params, terrain: Terrain, dt: number, contacts: Contacts): void {
  const cfg = p.grader, { speed, blade, ramp } = cfg;
  const move = (key: 'lift' | 'angle', want: number, rate: number, min: number, max: number) => {
    s.vel[key] = approach(s.vel[key], clamp(want, -1, 1) * rate, rate / 0.2, rate / 0.12, dt);
    const room = s.vel[key] > 0 ? max - s[key] : s[key] - min;
    s.vel[key] = Math.sign(s.vel[key]) * Math.min(Math.abs(s.vel[key]), brakingSpeed(room, rate / 0.12), Math.max(0, room) / dt);
    s[key] += s.vel[key] * dt;
  };
  move('lift', cmd.blade, speed.lift, blade.min, blade.max);
  move('angle', cmd.angle, speed.angle, -blade.maxAngle, blade.maxAngle);
  // 放開時接近地面就自動齊平
  if (cmd.blade === 0 && s.vel.lift === 0 && Math.abs(s.lift) < blade.snap) s.lift *= Math.exp(-dt / 0.1);

  // 刀放低時減到整平的速度,再依阻力變慢
  const low = clamp((0.2 - s.lift) / 0.15, 0, 1), top = (speed.drive + (Math.min(speed.grading, speed.drive) - speed.drive) * low), k = top / speed.drive, y = s.y + s.float, before = s.travel;
  driveWheels(s, cmd, { ...cfg, speed: { drive: top, reverse: top }, ramp: { start: ramp.start * k, brake: ramp.brake * k, coast: ramp.coast * k } }, p, terrain, dt,
    () => [...contacts(), belly(s, cfg, terrain)], cmd.drive > 0 ? top * s.ease : top, crushed(terrain, cfg.crush));
  // 被車底的土堆擋住時,和太陡一樣要說明
  if (cmd.drive !== 0 && Math.abs(s.vel.drive) < 0.05) for (const d of [0.02, 0.05, 0.1, 0.2, 0.3, 0.6, 0.9]) s.steep ||= belly({ x: s.x + Math.sin(s.heading) * d * Math.sign(cmd.drive), z: s.z + Math.cos(s.heading) * d * Math.sign(cmd.drive), heading: s.heading }, cfg, terrain) > 0;

  // 刀舉高時跟著車身,放低時基準面緩慢跟隨
  const hold = 1 - Math.exp(-(s.lift > 0.2 ? cfg.settleRate : blade.hold) * dt), limit = blade.float;
  s.float = clamp((y + Math.tan(s.grade) * (s.travel - before) - s.y) * (1 - hold), -limit, limit);
  s.grade += (s.pitch - s.grade) * hold; 
  // 側傾不大時刀面保持水平,否則一側輪子壓上土埂,就會越刮越斜;更陡時只差這個角度。橫著開在斜坡上會逐漸刮成平台
  s.bank += (s.roll - clamp(s.roll, -blade.level, blade.level) - s.bank) * hold;
}
