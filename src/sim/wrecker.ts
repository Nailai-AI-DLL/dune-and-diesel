import type { Params } from '../config/params';
import { approach, bodyToWorld, brakingSpeed, clamp, rotateBody, type Contacts, type Pose, type Vec3 } from './chassis';
import type { WreckerCommand } from './command';
import { crawl, safeSpeed, settle, tryAdvance, worse } from './drive';
import type { Terrain } from './terrain';

type Cfg = Params['wrecker'];
export interface WreckerState extends Pose {
  steep: boolean; trackL: number; trackR: number;
  /** 上車身相對底盤的角度 */ swing: number; /** 吊臂仰角 */ boom: number; /** 臂端到球心的鋼索長度 */ rope: number;
  ballX: number; ballY: number; ballZ: number;
  /** 拉索目前收到多長;0 為鬆開 */ pull: number;
  vel: { drive: number; turn: number; swing: number; boom: number; rope: number; x: number; y: number; z: number };
}
/** 鋼球:位置與速度。碰撞時由對方直接修改 */
export interface Ball { x: number; y: number; z: number; vx: number; vy: number; vz: number; radius: number; mass: number }

/** 鋼球每步再細分幾次,甩得快也不會穿過薄板 */
const FINE = 4;

/** 上車身座標(w 向左、y 向上、r 向前)轉成世界座標 */
export const wreckerToWorld = (s: WreckerState, w: number, y: number, r: number): Vec3 => {
  const c = Math.cos(s.swing), n = Math.sin(s.swing);
  return bodyToWorld(s, w * c + r * n, y, r * c - w * n);
};
/** 沿吊臂 along 公尺處 */
export const onBoom = (s: WreckerState, cfg: Cfg, along: number) => wreckerToWorld(s, 0, cfg.boomPivot.y + Math.sin(s.boom) * along, cfg.boomPivot.r + Math.cos(s.boom) * along);
export const wreckerTip = (s: WreckerState, cfg: Cfg) => onBoom(s, cfg, cfg.boomLength);
/** 拉索從上車身前方拉出的位置 */
export const pullPoint = (s: WreckerState, cfg: Cfg) => wreckerToWorld(s, 0, cfg.lead.y, cfg.lead.r);
/** 把球放回臂端正下方 */
export function hang(s: WreckerState, cfg: Cfg) { const t = wreckerTip(s, cfg); s.ballX = t.x; s.ballY = t.y - s.rope; s.ballZ = t.z; s.pull = 0; Object.assign(s.vel, { x: 0, y: 0, z: 0 }); }

export function createWrecker(cfg: Cfg): WreckerState {
  const s: WreckerState = { ...cfg.start, y: 0, pitch: 0, roll: 0, steep: false, trackL: 0, trackR: 0, swing: 0, ...cfg.initial, ballX: 0, ballY: 0, ballZ: 0, pull: 0, vel: { drive: 0, turn: 0, swing: 0, boom: 0, rope: 0, x: 0, y: 0, z: 0 } };
  hang(s, cfg);
  return s;
}

/**
 * 履帶行走、迴轉、起伏、捲揚與拉索,再讓鋼球擺動。球不會自動消晃,只有很小的空氣阻力。
 * contacts 為車身與吊臂碰到東西的深度;meet 讓球與牆、機具互相碰撞;thud 為球落地的速度。
 */
export function stepWrecker(s: WreckerState, cmd: WreckerCommand, p: Params, terrain: Terrain, dt: number, contacts: Contacts, meet: (b: Ball, h: number) => void, thud: (speed: number) => void): void {
  const cfg = p.wrecker, { speed, ramp, limits } = cfg, before = wreckerTip(s, cfg);
  s.vel.turn = approach(s.vel.turn, clamp(cmd.turn, -1, 1) * speed.turn, speed.turn / ramp.start, speed.turn / ramp.stop, dt);
  if (s.vel.turn !== 0 && !tryAdvance(s, p.world.size, cfg.edgeMargin, contacts, () => { s.heading += s.vel.turn * dt; })) s.vel.turn = 0;
  const brake = speed.drive / ramp.stop, target = clamp(cmd.drive, -1, 1) * speed.drive, dir = Math.sign(s.vel.drive || target);
  const cap = dir ? safeSpeed(s, s.vel.drive, cfg, p.world.size, terrain, contacts, dir, brake * 0.6, (d) => crawl(s, d)) : Infinity;
  s.vel.drive = approach(s.vel.drive, clamp(target, -cap, cap), speed.drive / ramp.start, brake, dt);
  if (s.vel.drive !== 0 && !tryAdvance(s, p.world.size, cfg.edgeMargin, contacts, () => crawl(s, s.vel.drive * dt))) s.vel.drive = 0;
  const skid = s.vel.turn * cfg.halfTrack;
  s.trackL += (s.vel.drive - skid) * dt; s.trackR += (s.vel.drive + skid) * dt;
  settle(s, cfg, terrain, dt);

  s.vel.swing = approach(s.vel.swing, clamp(cmd.swing, -1, 1) * speed.swing, speed.swing / ramp.slew, speed.swing / ramp.slew, dt);
  if (s.vel.swing) { const was = s.swing, base = contacts(); s.swing += s.vel.swing * dt; if (worse(contacts(), base)) { s.swing = was; s.vel.swing = 0; } }
  const slack = s.rope - Math.hypot(s.ballX - before.x, s.ballY - before.y, s.ballZ - before.z);
  for (const [joint, input] of [['boom', cmd.boom], ['rope', -cmd.hoist]] as const) {
    const max = speed[joint], time = joint === 'rope' ? ramp.winch : ramp.slew, lim = limits[joint];
    // 球已經放在地上時不再往外放索
    if (joint === 'rope' && input > 0 && slack > 0.15) { s.vel.rope = 0; continue; }
    let v = approach(s.vel[joint], clamp(input, -1, 1) * max, max / time, max / time, dt);
    const room = v > 0 ? lim.max - s[joint] : s[joint] - lim.min;
    v = Math.sign(v) * Math.min(Math.abs(v), brakingSpeed(room, max / time), Math.max(0, room) / dt);
    s.vel[joint] = v;
    if (!v) continue;
    const was = s[joint], base = joint === 'boom' ? contacts() : null;
    s[joint] += v * dt;
    if (base && worse(contacts(), base)) { s[joint] = was; s.vel[joint] = 0; }
  }

  // 臂端本身的移動分攤到每個小步,迴轉才會平順地把球帶起來
  const tip = wreckerTip(s, cfg), lead = pullPoint(s, cfg), h = dt / FINE, { radius } = cfg.ball;
  const vt = { x: (tip.x - before.x) / dt, y: (tip.y - before.y) / dt, z: (tip.z - before.z) / dt };
  const b: Ball = { x: s.ballX, y: s.ballY, z: s.ballZ, vx: s.vel.x, vy: s.vel.y, vz: s.vel.z, radius, mass: cfg.ball.mass };
  // 吊臂所在的斜面;球要留在吊臂前下方,不會盪進吊臂裡
  const a = s.swing, below = rotateBody(s, Math.sin(a) * Math.sin(s.boom), -Math.cos(s.boom), Math.cos(a) * Math.sin(s.boom)), room = radius + cfg.boomGap;
  const drag = Math.exp(-cfg.ball.damp * h);
  let hardest = 0;
  for (let i = 1; i <= FINE; i++) {
    const k = i / FINE, T = { x: before.x + vt.x * dt * k, y: before.y + vt.y * dt * k, z: before.z + vt.z * dt * k };
    b.vy -= p.soil.gravity * h;
    b.vx *= drag; b.vy *= drag; b.vz *= drag;
    if (cmd.pull > 0.1) {
      const d = Math.hypot(b.x - lead.x, b.y - lead.y, b.z - lead.z), off = (b.x - T.x) * below.x + (b.y - T.y) * below.y + (b.z - T.z) * below.z;
      // 已經靠到吊臂就不再收
      if (!s.pull) s.pull = d; else if (off > room + 0.05 && d > cfg.lead.min) s.pull = Math.max(cfg.lead.min, Math.min(s.pull, d + 0.2) - speed.pull * Math.min(1, cmd.pull) * h);
    } else s.pull = 0;
    b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h;
    for (let n = 0; n < 3; n++) {
      // 吊臂
      const off = (b.x - T.x) * below.x + (b.y - T.y) * below.y + (b.z - T.z) * below.z;
      if (off < room) { shift(b, below, room - off); stop(b, below, vt, 0.1); }
      if (s.pull) reel(b, lead, s.pull, vt, 0);
      reel(b, T, s.rope, vt, s.vel.rope);
    }
    meet(b, h);
    const floor = terrain.heightAt(b.x, b.z) + radius;
    if (b.y < floor) {
      hardest = Math.max(hardest, -b.vy); b.y = floor; b.vy = Math.max(b.vy, -0.1 * b.vy);
      const rub = Math.exp(-3 * h); b.vx *= rub; b.vz *= rub;
    }
  }
  if (hardest > 1.2) thud(hardest);
  // 幾乎不動時停住,存檔才不會一直以為有變化
  if (Math.hypot(b.vx, b.vy, b.vz) < 0.004 && Math.hypot(b.x - tip.x, b.z - tip.z) < 0.004 && !s.vel.swing && !s.vel.drive) { b.vx = b.vy = b.vz = 0; b.x = tip.x; b.z = tip.z; }
  s.ballX = b.x; s.ballY = b.y; s.ballZ = b.z; s.vel.x = b.vx; s.vel.y = b.vy; s.vel.z = b.vz;
}

const shift = (b: Ball, n: Vec3, d: number) => { b.x += n.x * d; b.y += n.y * d; b.z += n.z * d; };
/** 去掉往 -n 方向的速度(相對於 v),保留 bounce 的彈回 */
export function stop(b: Ball, n: Vec3, v: Vec3, bounce: number) {
  const into = (b.vx - v.x) * n.x + (b.vy - v.y) * n.y + (b.vz - v.z) * n.z;
  if (into < 0) { b.vx -= n.x * into * (1 + bounce); b.vy -= n.y * into * (1 + bounce); b.vz -= n.z * into * (1 + bounce); }
}
/** 繩索:離 o 不超過 long;繩長每秒放出 pay */
function reel(b: Ball, o: Vec3, long: number, v: Vec3, pay: number) {
  const x = o.x - b.x, y = o.y - b.y, z = o.z - b.z, d = Math.hypot(x, y, z);
  if (d <= long) return;
  const n = { x: x / d, y: y / d, z: z / d };
  shift(b, n, d - long); stop(b, n, { x: v.x - n.x * pay, y: v.y - n.y * pay, z: v.z - n.z * pay }, 0);
}
