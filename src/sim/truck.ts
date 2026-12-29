import type { Params } from '../config/params';
import { approach, bodyToWorld, brakingSpeed, clamp, worldToBody, type Contacts, type Vec3 } from './chassis';
import type { TruckCommand } from './command';
import { driveWheels, worse, type WheelState } from './drive';
import type { Terrain } from './terrain';

type Cfg = Params['truck'];
export interface TruckState extends WheelState {
  /** 前輪轉角,+ 為左 */ steer: number;
  /** 車斗升起角度 */ bed: number;
  /** 累計行走距離,供車輪轉動 */ travel: number;
  /** 車斗內鬆土體積與土質 */ load: number; mix: number;
  vel: { drive: number; bed: number };
}
export function createTruck(cfg: Cfg): TruckState {
  return { ...cfg.start, y: 0, pitch: 0, roll: 0, steep: false, steer: 0, bed: 0, travel: 0, load: 0, mix: 1, vel: { drive: 0, bed: 0 } };
}

/** 世界座標轉成車斗座標:原點在後方轉軸,r 沿斗底向前,y 垂直斗底。 */
export function toBed(s: TruckState, cfg: Cfg, q: Vec3) {
  const b = worldToBody(s, q), r = b.r - cfg.bed.hinge.r, y = b.y - cfg.bed.hinge.y;
  const c = Math.cos(s.bed), n = Math.sin(s.bed);
  return { w: b.w, r: r * c + y * n, y: y * c - r * n };
}
export function bedToWorld(s: TruckState, cfg: Cfg, w: number, y: number, r: number): Vec3 {
  const c = Math.cos(s.bed), n = Math.sin(s.bed);
  return bodyToWorld(s, w, cfg.bed.hinge.y + r * n + y * c, cfg.bed.hinge.r + r * c - y * n);
}
/** 斗內土面離斗底的平均高度 */
export const bedLevel = (s: TruckState, cfg: Cfg) => s.load / (cfg.bed.width * cfg.bed.length);

const boxDistance = (p: { w: number; y: number; r: number }, half: number, y0: number, y1: number, r0: number, r1: number) => {
  const dw = Math.abs(p.w) - half, dy = Math.max(y0 - p.y, p.y - y1), dr = Math.max(r0 - p.r, p.r - r1);
  return Math.hypot(Math.max(dw, 0), Math.max(dy, 0), Math.max(dr, 0)) + Math.min(Math.max(dw, dy, dr), 0);
};
/** 圓球(鏟斗)侵入車體的深度。車斗只算到斗壁下緣,鏟斗可略微伸入。 */
export function truckPenetration(s: TruckState, cfg: Cfg, center: Vec3, radius: number): number {
  const b = worldToBody(s, center), half = cfg.halfWidth;
  return radius - Math.min(
    boxDistance(b, half, 0.4, cfg.bed.hinge.y - 0.05, cfg.rear, cfg.front),
    boxDistance(b, half, 0.4, cfg.cabHeight, cfg.cabRear, cfg.front),
    boxDistance(toBed(s, cfg, center), half, 0, cfg.bed.wall * 0.8, 0, cfg.bed.length + 0.2),
  );
}
/** 平面上圓形(挖土機車身)侵入卡車外框的深度 */
export function footprintPenetration(s: TruckState, cfg: Cfg, x: number, z: number, radius: number): number {
  const fx = Math.sin(s.heading), fz = Math.cos(s.heading), dx = x - s.x, dz = z - s.z;
  return radius - boxDistance({ w: dx * fz - dz * fx, y: 0, r: dx * fx + dz * fz }, cfg.halfWidth, -9, 9, cfg.rear, cfg.front);
}

export function stepTruck(s: TruckState, cmd: TruckCommand, p: Params, terrain: Terrain, dt: number, contacts: Contacts): void {
  const cfg = p.truck, { speed } = cfg;

  // 車斗
  s.vel.bed = approach(s.vel.bed, clamp(cmd.bed, -1, 1) * speed.bed, speed.bed / 0.4, speed.bed / 0.25, dt);
  const room = s.vel.bed > 0 ? cfg.bed.maxAngle - s.bed : s.bed;
  s.vel.bed = Math.sign(s.vel.bed) * Math.min(Math.abs(s.vel.bed), brakingSpeed(room, speed.bed / 0.25), Math.max(0, room) / dt);
  if (s.vel.bed !== 0) {
    const bed0 = s.bed, base = contacts();
    s.bed += s.vel.bed * dt;
    if (worse(contacts(), base)) { s.bed = bed0; s.vel.bed = 0; }
  }

  driveWheels(s, cmd, cfg, p, terrain, dt, contacts, s.bed > 0.09 ? speed.bedUp : Infinity);
}
