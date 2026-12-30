import type { Params } from '../config/params';
import type { Pose, Vec3 } from './chassis';
import type { Body } from './cargo';
import { craneToWorld, type CraneState } from './crane';
import type { DozerState } from './dozer';
import { hammerCenters, type BreakerState } from './breaker';
import { bucketCenter, type ExcavatorState } from './excavator';
import type { GraderState } from './grader';
import type { TankerState } from './tanker';
import { rollerFront, type RollerState } from './roller';
import { loaderSpheres, type LoaderState } from './loader';
import { footprintPenetration, truckPenetration, type TruckState } from './truck';
import { onBoom, type WreckerState } from './wrecker';

export interface Fleet { excavator: ExcavatorState; truck: TruckState; dozer: DozerState; loader: LoaderState; roller: RollerState; grader: GraderState; tanker: TankerState; breaker: BreakerState; crane: CraneState; wrecker: WreckerState }
export type VehicleName = keyof Fleet;
export const VEHICLES: readonly VehicleName[] = ['excavator', 'truck', 'dozer', 'loader', 'roller', 'grader', 'tanker', 'breaker', 'crane', 'wrecker'];

/** 上車身會迴轉、裝有手臂的機具 */
export const hasArm = (v: VehicleName): v is 'excavator' | 'breaker' | 'crane' | 'wrecker' => v === 'excavator' || v === 'breaker' || v === 'crane' || v === 'wrecker';

interface Disc { x: number; z: number; radius: number; top: number }
interface Ball { at: Vec3; radius: number }
const FAR = -9;

const spread = (s: Pose, cfg: { discs: readonly { r: number; w: number; radius: number }[]; bodyHeight: number }): Disc[] => {
  const fx = Math.sin(s.heading), fz = Math.cos(s.heading);
  return cfg.discs.map(({ r, w, radius }) => ({ x: s.x + fx * r + fz * w, z: s.z + fz * r - fx * w, radius, top: s.y + cfg.bodyHeight }));
};
/** 吊車的配重會隨上車身轉出底盤 */
const tail = (s: CraneState, p: Params): Disc => { const { r, radius, top } = p.crane.tail, a = s.heading + s.swing; return { x: s.x + Math.sin(a) * r, z: s.z + Math.cos(a) * r, radius, top: s.y + top }; };
/** 車身以直立圓柱表示;卡車另用方框 */
const discs = (name: Exclude<VehicleName, 'truck'>, f: Fleet, p: Params): Disc[] =>
  name === 'crane' ? [...spread(f.crane, p.crane), tail(f.crane, p)] : hasArm(name) ? [{ x: f[name].x, z: f[name].z, radius: p[name].clearRadius, top: f[name].y + p[name].bodyHeight }]
    : name === 'roller' ? [...spread(f.roller, p.roller), ...spread(rollerFront(f.roller, p.roller), p.roller.front)] : spread(f[name], p[name]);
/** 可動的鏟斗以圓球表示 */
const balls = (name: VehicleName, f: Fleet, p: Params): Ball[] =>
  name === 'excavator' ? [{ at: bucketCenter(f.excavator, p.excavator), radius: p.excavator.bucketRadius }]
    : name === 'breaker' ? hammerCenters(f.breaker, p.breaker).map((at) => ({ at, radius: p.breaker.bucketRadius }))
    : name === 'loader' ? loaderSpheres(f.loader, p.loader).map((at) => ({ at, radius: p.loader.bucket.radius })) : [];

const discDisc = (a: Disc[], b: Disc[]) => Math.max(...a.flatMap((i) => b.map((j) => i.radius + j.radius - Math.hypot(i.x - j.x, i.z - j.z))));
const ballDisc = (a: Ball[], b: Disc[]) => Math.max(FAR, ...a.flatMap((i) => b.map((j) => {
  const side = Math.hypot(i.at.x - j.x, i.at.z - j.z) - j.radius, up = i.at.y - j.top;
  return i.radius - (Math.hypot(Math.max(side, 0), Math.max(up, 0)) + Math.min(Math.max(side, up), 0));
})));
const ballBall = (a: Ball[], b: Ball[]) => Math.max(FAR, ...a.flatMap((i) => b.map((j) => i.radius + j.radius - Math.hypot(i.at.x - j.at.x, i.at.y - j.at.y, i.at.z - j.at.z))));

/** 全部機具的外形,用來推開與擋住吊物;卡車與灑水車同底盤 */
export const bodies = (f: Fleet, p: Params): Body[] => VEHICLES.flatMap((v) => bodiesOf(v, f, p));
/** 一台機具的外形。破壞球的鋼球不算在內,它會自己讓開 */
export const bodiesOf = (v: VehicleName, f: Fleet, p: Params): Body[] => [
  ...(v === 'truck' ? spread(f.truck, { discs: p.tanker.discs, bodyHeight: p.truck.cabHeight }) : discs(v, f, p)).map((d, i): Body => ({ ...d, base: f[v].y + (v === 'crane' && i === p.crane.discs.length ? p.crane.tail.base : 0), ball: false })),
  ...balls(v, f, p).map(({ at, radius }): Body => ({ x: at.x, z: at.z, radius, base: at.y - radius, top: at.y + radius, ball: true })),
];
/** 高處的長臂,只用來判斷會不會碰到牆 */
export function booms(v: VehicleName, f: Fleet, p: Params): Body[] {
  const ball = ({ x, y, z }: Vec3, radius: number): Body => ({ x, z, radius, base: y - radius, top: y + radius, ball: true }), out: Body[] = [];
  if (v === 'wrecker') for (let a = 1; a < p.wrecker.boomLength; a += 0.9) out.push(ball(onBoom(f.wrecker, p.wrecker, a), 0.5));
  if (v === 'crane') for (let a = 1; a < f.crane.extend; a += 0.8) out.push(ball(craneToWorld(f.crane, 0, p.crane.boomPivot.y + Math.sin(f.crane.boom) * a, p.crane.boomPivot.r + Math.cos(f.crane.boom) * a), 0.4));
  return out;
}

/** name 與其他每台機具互相侵入的深度(正值為重疊),項目數固定。 */
export function fleetContacts(name: VehicleName, f: Fleet, p: Params): number[] {
  const out: number[] = [], me = f[name];
  for (const other of VEHICLES) {
    if (other === name) continue;
    const you = f[other];
    if (Math.hypot(me.x - you.x, me.z - you.z) > 20) { out.push(FAR, FAR, FAR); continue; }
    if (name === 'truck' || other === 'truck') {
      const v = (name === 'truck' ? other : name) as Exclude<VehicleName, 'truck'>;
      out.push(
        Math.max(...discs(v, f, p).map((d) => footprintPenetration(f.truck, p.truck, d.x, d.z, d.radius))),
        Math.max(FAR, ...balls(v, f, p).map((b) => truckPenetration(f.truck, p.truck, b.at, b.radius))), FAR);
      continue;
    }
    const a = discs(name, f, p), b = discs(other, f, p), ba = balls(name, f, p), bb = balls(other, f, p);
    out.push(discDisc(a, b), Math.max(ballDisc(ba, b), ballDisc(bb, a)), ballBall(ba, bb));
  }
  return out;
}
