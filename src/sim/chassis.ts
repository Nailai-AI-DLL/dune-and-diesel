import type { Terrain } from './terrain';

export interface Vec3 { x: number; y: number; z: number }
/** 機具底盤的位置與姿態。pitch 為車頭抬高、roll 為左側抬高。 */
export interface Pose { x: number; y: number; z: number; heading: number; pitch: number; roll: number }

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 加速與減速各有斜率;反向時先減到零。 */
export function approach(v: number, target: number, accel: number, decel: number, dt: number): number {
  const slowing = v !== 0 && (Math.sign(target) !== Math.sign(v) || Math.abs(target) < Math.abs(v));
  if (slowing) {
    const goal = Math.sign(target) === Math.sign(v) ? target : 0;
    return v > goal ? Math.max(goal, v - decel * dt) : Math.min(goal, v + decel * dt);
  }
  return v < target ? Math.min(target, v + accel * dt) : Math.max(target, v - accel * dt);
}
/** 離終點 distance 時仍能平順煞停的最高速度。 */
export const brakingSpeed = (distance: number, decel: number) => Math.sqrt(2 * decel * Math.max(0, distance));

/** 底盤座標(w 向左、y 向上、r 向前)的方向轉成世界方向。 */
export function rotateBody(s: Pose, w: number, y: number, r: number): Vec3 {
  const cr = Math.cos(s.roll), sr = Math.sin(s.roll);
  const x2 = w * cr - y * sr, y2 = w * sr + y * cr;
  const cp = Math.cos(s.pitch), sp = Math.sin(s.pitch);
  const y3 = y2 * cp + r * sp, z3 = r * cp - y2 * sp;
  const ch = Math.cos(s.heading), sh = Math.sin(s.heading);
  return { x: x2 * ch + z3 * sh, y: y3, z: z3 * ch - x2 * sh };
}
export function bodyToWorld(s: Pose, w: number, y: number, r: number): Vec3 {
  const d = rotateBody(s, w, y, r);
  return { x: s.x + d.x, y: s.y + d.y, z: s.z + d.z };
}
/** 世界座標轉回底盤座標 */
export function worldToBody(s: Pose, q: Vec3): { w: number; y: number; r: number } {
  const W = rotateBody(s, 1, 0, 0), Y = rotateBody(s, 0, 1, 0), R = rotateBody(s, 0, 0, 1);
  const dx = q.x - s.x, dy = q.y - s.y, dz = q.z - s.z;
  const dot = (a: Vec3) => a.x * dx + a.y * dy + a.z * dz;
  return { w: dot(W), y: dot(Y), r: dot(R) };
}

export interface Support { y: number; pitch: number; roll: number; slope: number; /** 地面偏離貼合平面的最大值 */ rough: number }

/** 兩側輪跡下方的地面以最小平方法貼合出高度與兩軸坡度。 */
export function support(x: number, z: number, heading: number, halfLength: number, halfWidth: number, terrain: Terrain): Support {
  const fx = Math.sin(heading), fz = Math.cos(heading), hs: number[] = [];
  let sum = 0, along = 0, across = 0, a2 = 0, c2 = 0;
  for (let i = -3; i <= 3; i++) for (const side of [-1, 1]) {
    const r = (i / 3) * halfLength, w = side * halfWidth;
    const h = terrain.heightAt(x + fx * r + fz * w, z + fz * r - fx * w);
    hs.push(h); sum += h; along += h * r; across += h * w; a2 += r * r; c2 += w * w;
  }
  const y = sum / hs.length, kr = along / a2, kw = across / c2;
  let rough = 0, n = 0;
  for (let i = -3; i <= 3; i++) for (const side of [-1, 1])
    rough = Math.max(rough, Math.abs(hs[n++] - y - kr * (i / 3) * halfLength - kw * side * halfWidth));
  return { y, pitch: Math.atan(kr), roll: Math.atan(kw), slope: Math.atan(Math.hypot(kr, kw)), rough };
}

/** 與其他機具的各項侵入深度;每次呼叫都依當下狀態計算。 */
export type Contacts = () => number[];
