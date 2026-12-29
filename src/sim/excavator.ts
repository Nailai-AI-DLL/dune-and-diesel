import type { Params } from '../config/params';
import { approach, brakingSpeed, clamp, rotateBody, support, type Contacts, type Pose, type Vec3 } from './chassis';
import type { ExcavatorCommand } from './command';
import type { Terrain } from './terrain';

/** 鏟斗移動後的回呼,陣列首項為斗刃,其餘為斗背;cutting 為真時切土,否則推開鬆土。 */
export type SweepLip = (from: Lip[], to: Lip[], cutting: boolean) => void;
/** 斗刃左右端點 */
export interface Lip { left: Vec3; right: Vec3 }

/** 座標:Y 向上;heading 0 面向 +Z,角度增加為左轉。 */
export interface ExcavatorState extends Pose {
  /** 上車身相對履帶的角度 */ swing: number;
  boom: number; stick: number; bucket: number;
  /** 左右履帶累計行走距離,供畫面使用 */ trackL: number; trackR: number;
  /** 斗內鬆土體積與土質 */ load: number; mix: number;
  /** 目前挖掘阻力造成的速度比例,1 為無阻力 */ ease: number;
  vel: { swing: number; boom: number; stick: number; bucket: number; drive: number; turn: number };
}
export interface PlanePoint { r: number; y: number }
type Cfg = Params['excavator'];
type Joint = 'boom' | 'stick' | 'bucket';

export function createExcavator(cfg: Cfg, x = 0, z = 0, heading = 0): ExcavatorState {
  return {
    x, y: 0, z, heading, pitch: 0, roll: 0, swing: 0, ...cfg.initial, trackL: 0, trackR: 0, load: 0, mix: 1, ease: 1,
    vel: { swing: 0, boom: 0, stick: 0, bucket: 0, drive: 0, turn: 0 },
  };
}
export const cloneExcavator = (s: ExcavatorState): ExcavatorState => ({ ...s, vel: { ...s.vel } });

/** 鏟斗外形取樣點:u 沿斗尖方向,v 朝斗背。首點為斗尖。 */
export const bucketProfile = [
  { u: 1.45, v: 0 }, { u: 1.15, v: 0.5 }, { u: 0.75, v: 0.72 }, { u: 0.3, v: 0.62 }, { u: 0, v: 0.3 },
] as const;

/** 包住整個鏟斗的圓,用於避開自己車身。 */
const bucketCircle = { u: 0.7, v: 0.3, radius: 0.81 };

const along = (p: PlanePoint, angle: number, u: number, v = 0): PlanePoint => ({
  r: p.r + Math.cos(angle) * u - Math.sin(angle) * v,
  y: p.y + Math.sin(angle) * u + Math.cos(angle) * v,
});

/** 手臂在上車身平面內的位置與絕對角度。 */
export function armPose(s: Pick<ExcavatorState, Joint>, cfg: Cfg) {
  const boomAngle = s.boom;
  const stickAngle = boomAngle - s.stick;
  const bucketAngle = stickAngle - s.bucket;
  const stickPivot = along(cfg.boomPivot, boomAngle, cfg.boomLength);
  const bucketPivot = along(stickPivot, stickAngle, cfg.stickLength);
  const tip = along(bucketPivot, bucketAngle, cfg.bucketLength);
  return { boomAngle, stickAngle, bucketAngle, stickPivot, bucketPivot, tip };
}

/** 上車身座標(w 向左、y 向上、r 向前)的方向轉成世界方向。 */
function rotate(s: ExcavatorState, w: number, y: number, r: number): Vec3 {
  const cs = Math.cos(s.swing), ss = Math.sin(s.swing);
  const x1 = w * cs + r * ss, z1 = r * cs - w * ss;
  return rotateBody(s, x1, y, z1);
}
export function toWorld(s: ExcavatorState, w: number, y: number, r: number): Vec3 {
  const d = rotate(s, w, y, r);
  return { x: s.x + d.x, y: s.y + d.y, z: s.z + d.z };
}

export function bucketLip(s: ExcavatorState, cfg: Cfg): Lip {
  const { tip } = armPose(s, cfg), w = cfg.bucketWidth / 2;
  return { left: toWorld(s, w, tip.y, tip.r), right: toWorld(s, -w, tip.y, tip.r) };
}
/** 斗刃與斗背各橫線。切土時斗背也會把土擠開,否則伸遠下斗時會被自己的斗背頂住。 */
function bucketLines(s: ExcavatorState, cfg: Cfg): Lip[] {
  const { bucketPivot, bucketAngle } = armPose(s, cfg);
  return bucketProfile.map(({ u, v }, i) => {
    const at = along(bucketPivot, bucketAngle, u, v), w = cfg.bucketWidth / 2 * (i ? 0.9 : 1);
    return { left: toWorld(s, w, at.y, at.r), right: toWorld(s, -w, at.y, at.r) };
  });
}
/** 鏟斗開口朝向的世界方向;朝上時裝得最滿。 */
export function bucketOpening(s: ExcavatorState, cfg: Cfg): Vec3 {
  const a = armPose(s, cfg).bucketAngle;
  return rotate(s, 0, -Math.cos(a), Math.sin(a));
}

/** 逐一取出鏟斗用來偵測硬土的點。 */
export function eachContact(s: ExcavatorState, cfg: Cfg, visit: (x: number, y: number, z: number) => void): void {
  const { bucketPivot, bucketAngle } = armPose(s, cfg);
  const W = rotate(s, 1, 0, 0), Y = rotate(s, 0, 1, 0), R = rotate(s, 0, 0, 1);
  for (const { u, v } of bucketProfile) {
    const at = along(bucketPivot, bucketAngle, u, v);
    // 取樣略窄於斗寬,避免剛挖出的溝壁擋住自己
    for (let side = -1; side <= 1; side++) {
      const w = side * 0.32 * cfg.bucketWidth;
      visit(s.x + Y.x * at.y + R.x * at.r + W.x * w, s.y + Y.y * at.y + R.y * at.r + W.y * w, s.z + Y.z * at.y + R.z * at.r + W.z * w);
    }
  }
}
/** 鏟斗陷入硬土的最大深度。 */
function groundPenetration(s: ExcavatorState, p: Params, terrain: Terrain): number {
  let worst = -Infinity;
  eachContact(s, p.excavator, (x, y, z) => { worst = Math.max(worst, terrain.hardAt(x, z) - y); });
  return worst - p.dig.backTolerance;
}
/** 鏟斗低於岩石面的深度。 */
function rockPenetration(s: ExcavatorState, p: Params, terrain: Terrain): number {
  let worst = -Infinity;
  eachContact(s, p.excavator, (x, y, z) => { worst = Math.max(worst, terrain.rockAt(x, z) - y); });
  return worst;
}
/** 鏟斗侵入自己車身的深度。 */
function bodyPenetration(s: ExcavatorState, cfg: Cfg): number {
  const { bucketPivot, bucketAngle } = armPose(s, cfg);
  // 用單一圓對圓角方框:逐點檢查會讓凹形鏟斗跨住直角,每個方向都被擋而卡死
  const c = along(bucketPivot, bucketAngle, bucketCircle.u, bucketCircle.v);
  const dr = c.r - cfg.bodyRadius, dy = Math.max(c.y - cfg.bodyHeight, -c.y);
  const distance = Math.hypot(Math.max(dr, 0), Math.max(dy, 0)) + Math.min(Math.max(dr, dy), 0);
  return bucketCircle.radius - distance;
}
/** 包住鏟斗的圓球中心,用於避開其他機具 */
export function bucketCenter(s: ExcavatorState, cfg: Cfg): Vec3 {
  const { bucketPivot, bucketAngle } = armPose(s, cfg);
  const c = along(bucketPivot, bucketAngle, bucketCircle.u, bucketCircle.v);
  return toWorld(s, 0, c.y, c.r);
}
/** 鏟斗低於履帶底部且貼著車身 */
function wedged(s: ExcavatorState, cfg: Cfg): boolean {
  const { bucketPivot, bucketAngle } = armPose(s, cfg);
  return along(bucketPivot, bucketAngle, bucketCircle.u, bucketCircle.v).y < 0 && bodyPenetration(s, cfg) > -0.15;
}
export const penetration = (s: ExcavatorState, p: Params, terrain: Terrain): number =>
  Math.max(groundPenetration(s, p, terrain), bodyPenetration(s, p.excavator));

export function stepExcavator(
  s: ExcavatorState, cmd: ExcavatorCommand, p: Params, terrain: Terrain, dt: number, sweep?: SweepLip, contacts: Contacts = () => [],
): void {
  stepCarrier(s, cmd, p.excavator, p, terrain, dt, (set, stop, rockSlack = 0.15) => tryMove(s, p, terrain, set, stop, contacts, sweep, rockSlack));
  if (sweep) skimRock(s, p, terrain, dt);
}

/** 嘗試一個動作,被擋住時停在接觸點並呼叫 stop;rockSlack 為可略微壓入岩石的深度 */
export type Move = (set: (f: number) => void, stop: () => void, rockSlack?: number) => void;
/** 履帶底盤與手臂的一步,挖土機與破碎錘共用;前端裝什麼、碰到什麼會停由 move 決定。 */
export function stepCarrier(s: ExcavatorState, cmd: ExcavatorCommand, cfg: Cfg, p: Params, terrain: Terrain, dt: number, move: Move): void {
  const { speed, ramp, limits } = cfg;

  // 履帶轉向與行走
  const driveDecel = speed.drive / ramp.driveStop;
  s.vel.drive = approach(s.vel.drive, clamp(cmd.drive, -1, 1) * speed.drive, speed.drive / ramp.driveStart, driveDecel, dt);
  s.vel.turn = approach(s.vel.turn, clamp(cmd.turn, -1, 1) * speed.turn, speed.turn / ramp.driveStart, speed.turn / ramp.driveStop, dt);
  if (s.vel.turn !== 0) {
    const h0 = s.heading, d = s.vel.turn * dt;
    move((f) => { s.heading = h0 + d * f; }, () => { s.vel.turn = 0; });
  }
  const edge = p.world.size / 2 - p.world.edgeMargin;
  const dirX = Math.sin(s.heading), dirZ = Math.cos(s.heading);
  for (const [pos, dir] of [[s.x, dirX], [s.z, dirZ]] as const) {
    const out = s.vel.drive * dir;
    if (out === 0) continue;
    const allowed = brakingSpeed(edge - pos * Math.sign(out), driveDecel);
    if (Math.abs(out) > allowed) s.vel.drive *= allowed / Math.abs(out);
  }
  if (s.vel.drive !== 0) {
    // 前方更陡時柔和停下;往較平緩的方向永遠可走
    const ahead = 0.4 * Math.sign(s.vel.drive);
    const here = support(s.x, s.z, s.heading, cfg.trackHalfLength, cfg.trackGauge / 2, terrain).slope;
    const next = support(s.x + dirX * ahead, s.z + dirZ * ahead, s.heading, cfg.trackHalfLength, cfg.trackGauge / 2, terrain).slope;
    if (next > here) {
      const cap = speed.drive * clamp((cfg.maxSlope - next) / cfg.slopeEase, 0, 1);
      if (Math.abs(s.vel.drive) > cap) s.vel.drive = approach(s.vel.drive, Math.sign(s.vel.drive) * cap, 0, driveDecel, dt);
    }
    const x0 = s.x, z0 = s.z, d = s.vel.drive * dt;
    move((f) => { s.x = clamp(x0 + dirX * d * f, -edge, edge); s.z = clamp(z0 + dirZ * d * f, -edge, edge); },
      () => { s.vel.drive = 0; });
  }
  const skid = s.vel.turn * cfg.trackGauge / 2;
  s.trackL += (s.vel.drive - skid) * dt;
  s.trackR += (s.vel.drive + skid) * dt;

  // 車身貼合地形
  const fit = support(s.x, s.z, s.heading, cfg.trackHalfLength, cfg.trackGauge / 2, terrain), k = 1 - Math.exp(-cfg.settleRate * dt);
  s.y += (fit.y - s.y) * k;
  s.pitch += (clamp(fit.pitch, -cfg.maxSlope, cfg.maxSlope) - s.pitch) * k;
  s.roll += (clamp(fit.roll, -cfg.maxSlope, cfg.maxSlope) - s.roll) * k;

  // 迴轉
  s.vel.swing = approach(s.vel.swing, clamp(cmd.swing, -1, 1) * speed.swing, speed.swing / ramp.start, speed.swing / ramp.stop, dt);
  if (s.vel.swing !== 0) {
    const a0 = s.swing, d = s.vel.swing * dt;
    move((f) => { s.swing = a0 + d * f; }, () => { s.vel.swing = 0; });
  }

  // 手臂;小臂伸出會讓內折角變小。阻力只降低目標速度,由減速斜率平順過渡
  const targets: [Joint, number][] = [['boom', cmd.boom], ['stick', -cmd.stick], ['bucket', cmd.bucket]];
  for (const [joint, input] of targets) {
    const max = speed[joint], decel = max / ramp.stop, lim = limits[joint];
    let v = approach(s.vel[joint], clamp(input, -1, 1) * max * s.ease, max / ramp.start, decel, dt);
    const room = v > 0 ? lim.max - s[joint] : s[joint] - lim.min;
    v = Math.sign(v) * Math.min(Math.abs(v), brakingSpeed(room, decel), Math.max(0, room) / dt);
    s.vel[joint] = v;
    if (v === 0) continue;
    const a0 = s[joint], d = v * dt;
    // 大臂往下直接被岩盤擋住;其他動作可略微壓入,再由下面的微抬修正
    move((f) => { s[joint] = a0 + d * f; }, () => { s.vel[joint] = 0; }, joint === 'boom' ? 0 : undefined);
  }
}

/** 隱形輔助:鏟斗碰到岩盤時大臂自動微抬,讓鏟斗貼著岩盤滑過,而不是卡住。 */
function skimRock(s: ExcavatorState, p: Params, terrain: Terrain, dt: number): void {
  const cfg = p.excavator, start = s.boom;
  if (rockPenetration(s, p, terrain) <= 0) return;
  const body0 = Math.max(0, bodyPenetration(s, cfg)) + 1e-6;
  const max = Math.min(cfg.limits.boom.max - start, cfg.speed.boom * dt);
  let lo = 0, hi = 1;
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2;
    s.boom = start + max * mid;
    if (rockPenetration(s, p, terrain) > 0) lo = mid; else hi = mid;
  }
  s.boom = start + max * hi;
  if (bodyPenetration(s, cfg) > body0) s.boom = start;
}

/**
 * 做一個動作;會讓鏟斗陷得更深時停在接觸點,離開的方向永遠可動。
 * 斗齒朝開口方向推進時算切土,不受硬土阻擋。
 */
function tryMove(
  s: ExcavatorState, p: Params, terrain: Terrain,
  set: (f: number) => void, stop: () => void, contacts: Contacts, sweep?: SweepLip, rockSlack = 0,
): void {
  const cfg = p.excavator;
  const from = bucketLines(s, cfg), a = armPose(s, cfg).bucketAngle;
  // 鏟斗夾在自己車身與坑壁之間時,坑壁不擋,否則兩邊都動不了;壓到的硬土由工地壓碎
  const ground0 = wedged(s, cfg) ? Infinity : Math.max(0, groundPenetration(s, p, terrain)) + 1e-6;
  const body0 = Math.max(0, bodyPenetration(s, cfg)) + 1e-6;
  const rock0 = Math.max(rockSlack, rockPenetration(s, p, terrain)) + 1e-6;
  const near0 = contacts().map((v) => Math.max(0, v) + 1e-6);
  set(1);
  let to = bucketLines(s, cfg);
  const mx = (to[0].left.x + to[0].right.x - from[0].left.x - from[0].right.x) / 2;
  const my = (to[0].left.y + to[0].right.y - from[0].left.y - from[0].right.y) / 2;
  const mz = (to[0].left.z + to[0].right.z - from[0].left.z - from[0].right.z) / 2;
  // 切削方向:斗齒指向與開口方向的中間
  const c = rotate(s, 0, (Math.sin(a) - Math.cos(a)) * Math.SQRT1_2, (Math.cos(a) + Math.sin(a)) * Math.SQRT1_2);
  const cutting = !!sweep && mx * c.x + my * c.y + mz * c.z > 0.2 * Math.hypot(mx, my, mz)
    && to.every((l) => [l.left, l.right].every((q) => terrain.diggable(q.x, q.z)));
  const blocked = () => (!cutting && groundPenetration(s, p, terrain) > ground0) || bodyPenetration(s, cfg) > body0
    // 岩盤只擋往更深的動作,切土照常
    || (cutting && rockPenetration(s, p, terrain) > rock0)
    || contacts().some((v, i) => v > near0[i]);
  if (blocked()) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 10; i++) { const mid = (lo + hi) / 2; set(mid); if (blocked()) hi = mid; else lo = mid; }
    set(lo);
    stop();
    if (lo === 0) return;
    to = bucketLines(s, cfg);
  }
  sweep?.(from, to, cutting);
}
