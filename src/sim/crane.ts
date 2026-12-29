import type { Params } from '../config/params';
import { HOOK, rise, shapeOf, type Body, type Yard } from './cargo';
import { approach, bodyToWorld, brakingSpeed, clamp, type Contacts, type Vec3 } from './chassis';
import type { CraneCommand } from './command';
import { driveWheels, worse, type WheelState } from './drive';
import type { DeformableTerrain } from './terrain';

type Cfg = Params['crane'];
type Joint = 'boom' | 'extend' | 'rope';
export interface CraneState extends WheelState {
  /** 上車身相對底盤的角度 */ swing: number; /** 吊臂仰角 */ boom: number; /** 吊臂長度 */ extend: number; /** 臂端到吊鉤的鋼索長度 */ rope: number;
  hookX: number; hookY: number; hookZ: number;
  /** 吊著第幾件,-1 為空鉤 */ held: number; /** 這次掛上的吊索長度 */ sling: number;
  /** 吊物目前放在東西上,吊索是鬆的 */ slack: boolean;
  vel: { drive: number; swing: number; boom: number; extend: number; rope: number; spin: number; x: number; y: number; z: number };
}
/** 掛鉤或放開的結果,供畫面說明 */
export type HookEvent = 'grab' | 'drop' | 'far' | 'buried' | 'machine';

/** 上車身座標(w 向左、y 向上、r 向前)轉成世界座標 */
export const craneToWorld = (s: CraneState, w: number, y: number, r: number): Vec3 => {
  const c = Math.cos(s.swing), n = Math.sin(s.swing);
  return bodyToWorld(s, w * c + r * n, y, r * c - w * n);
};
export const boomTip = (s: CraneState, cfg: Cfg) => craneToWorld(s, 0, cfg.boomPivot.y + Math.sin(s.boom) * s.extend, cfg.boomPivot.r + Math.cos(s.boom) * s.extend);
export const hookAt = (s: CraneState): Vec3 => ({ x: s.hookX, y: s.hookY, z: s.hookZ });
/** 把吊鉤放回臂端正下方 */
export function plumb(s: CraneState, cfg: Cfg) { const t = boomTip(s, cfg); s.hookX = t.x; s.hookY = t.y - s.rope; s.hookZ = t.z; Object.assign(s.vel, { x: 0, y: 0, z: 0 }); }

export function createCrane(cfg: Cfg): CraneState {
  const s: CraneState = { ...cfg.start, y: 0, pitch: 0, roll: 0, steep: false, steer: 0, travel: 0, ...cfg.initial, swing: 0, hookX: 0, hookY: 0, hookZ: 0, held: -1, sling: cfg.hook.sling, slack: false, vel: { drive: 0, swing: 0, boom: 0, extend: 0, rope: 0, spin: 0, x: 0, y: 0, z: 0 } };
  plumb(s, cfg);
  return s;
}

/** 開車、迴轉、起伏、伸縮、捲揚,再讓吊鉤與吊物跟著擺動 */
export function stepCrane(s: CraneState, cmd: CraneCommand, p: Params, terrain: DeformableTerrain, dt: number, contacts: Contacts, yard: Yard, bodies: readonly Body[], told: (what: HookEvent) => void): void {
  const cfg = p.crane, { speed, ramp, limits } = cfg, before = boomTip(s, cfg), facing = s.heading + s.swing;
  driveWheels(s, cmd, cfg, p, terrain, dt, contacts, s.held < 0 ? Infinity : speed.carry);

  s.vel.swing = approach(s.vel.swing, clamp(cmd.swing, -1, 1) * speed.swing, speed.swing / ramp.slow, speed.swing / ramp.slow, dt);
  if (s.vel.swing) { const was = s.swing, base = contacts(); s.swing += s.vel.swing * dt; if (worse(contacts(), base)) { s.swing = was; s.vel.swing = 0; } }

  const grounded = s.hookY - terrain.heightAt(s.hookX, s.hookZ) < HOOK.radius + 0.02;
  const inputs: [Joint, number][] = [['boom', cmd.boom], ['extend', cmd.extend], ['rope', -cmd.hoist]];
  for (const [joint, input] of inputs) {
    const max = speed[joint], decel = max / (joint === 'rope' ? ramp.stop : ramp.slow), lim = limits[joint];
    let v = approach(s.vel[joint], clamp(input, -1, 1) * max, max / (joint === 'rope' ? ramp.start : ramp.slow), decel, dt);
    const room = v > 0 ? lim.max - s[joint] : s[joint] - lim.min;
    v = Math.sign(v) * Math.min(Math.abs(v), brakingSpeed(room, decel), Math.max(0, room) / dt);
    const was = s[joint], rope = s.rope, high = boomTip(s, cfg).y;
    s[joint] += v * dt; s.vel[joint] = v;
    if (!v || joint === 'rope') continue;
    const tip = boomTip(s, cfg);
    // 臂端不壓進地面
    if (v < 0 && joint === 'boom' && tip.y < terrain.heightAt(tip.x, tip.z) + 1) { s[joint] = was; s.vel[joint] = 0; continue; }
    // 隱形輔助:伸縮吊臂時自動收放鋼索,吊鉤維持原來的高度
    if (joint === 'extend') s.rope = clamp(rope + tip.y - high, limits.rope.min, limits.rope.max);
  }

  if (cmd.hook > 0.5) toggle(s, cfg, yard, bodies, told);

  // 吊鉤:受重力下墜,再拉回鋼索長度以內。阻尼相對於臂端,晃動會自己停下來
  const tip = boomTip(s, cfg), old = hookAt(s), v = s.vel, sway = 1 - Math.exp(-cfg.hook.damp * dt);
  v.x += ((tip.x - before.x) / dt - v.x) * sway; v.z += ((tip.z - before.z) / dt - v.z) * sway; v.y -= p.soil.gravity * dt;
  const q = { x: old.x + v.x * dt, y: old.y + v.y * dt, z: old.z + v.z * dt };
  const pull = () => { const d = Math.hypot(q.x - tip.x, q.y - tip.y, q.z - tip.z); if (d > s.rope) for (const k of ['x', 'y', 'z'] as const) q[k] = tip[k] + ((q[k] - tip[k]) * s.rope) / d; };
  pull();
  // 被擋住一陣子後放行時,也不會一步跳過去
  const jump = Math.hypot(q.x - old.x, q.z - old.z), reach = 12 * dt;
  if (jump > reach && jump < 3) { q.x = old.x + ((q.x - old.x) * reach) / jump; q.z = old.z + ((q.z - old.z) * reach) / jump; }
  const free = q.y;
  if (s.held >= 0) {
    const c = yard.items[s.held], a = shapeOf(c, p), hang = s.sling + rise(a);
    const got = yard.carry(s.held, q, { x: q.x - old.x, z: q.z - old.z }, hang, turning(s, cmd, p, yard, facing, a.half, dt), dt, bodies);
    if (got.blocked) { q.x = old.x; q.z = old.z; }
    s.slack = got.slack;
    q.y = Math.max(q.y, c.y + rise(a) + 0.35);
  } else {
    const c = { ...old, heading: 0, slope: 0 }, now = yard.fit(-1, HOOK, c, old.x, old.z, 0, bodies);
    let f = yard.fit(-1, HOOK, c, q.x, q.z, 0, bodies);
    if (f.bump > now.bump + 1e-6) { q.x = old.x; q.z = old.z; f = now; }
    q.y = Math.max(q.y, f.y); s.slack = false; v.spin = 0;
  }
  // 被擋住而來不及跟上時,鋼索把吊鉤往上拉
  const flat = Math.hypot(q.x - tip.x, q.z - tip.z), most = tip.y - Math.sqrt(Math.max(0, s.rope ** 2 - flat ** 2));
  if (flat < s.rope && q.y < most) q.y = Math.min(most, q.y + 4 * dt);
  // 吊鉤或吊物已經放在東西上,鋼索不再往外放
  const span = Math.hypot(q.x - tip.x, q.y - tip.y, q.z - tip.z);
  if (s.rope > span + 0.12 && (cmd.hoist < 0 || grounded || s.slack)) { s.rope = Math.max(limits.rope.min, span + 0.12, s.rope - 3 * dt); s.vel.rope = Math.min(0, s.vel.rope); }
  // 被底下的東西頂起、或被往上拉回來的那一段不算速度,否則會彈起來
  v.x = clamp((q.x - old.x) / dt, -9, 9); v.y = clamp((q.y - old.y) / dt, -9, q.y > free ? 0 : 9); v.z = clamp((q.z - old.z) / dt, -9, 9);
  // 幾乎不動時停住,鏡頭與存檔才不會一直以為有變化
  if (Math.hypot(v.x, v.z) < 0.004 && Math.hypot(q.x - tip.x, q.z - tip.z) < 0.004 && !s.vel.drive && !s.vel.swing) { v.x = v.z = 0; q.x = tip.x; q.z = tip.z; }
  s.hookX = q.x; s.hookY = q.y; s.hookZ = q.z;
}

/** 吊物這一步要轉多少:跟著車身轉、玩家指定、對齊旁邊的物件,並避開吊臂 */
function turning(s: CraneState, cmd: CraneCommand, p: Params, yard: Yard, facing: number, half: number, dt: number): number {
  const cfg = p.crane, c = yard.items[s.held], now = s.heading + s.swing;
  s.vel.spin = approach(s.vel.spin, clamp(cmd.spin, -1, 1) * cfg.speed.spin, cfg.speed.spin / 0.3, cfg.speed.spin / 0.3, dt);
  let turn = now - facing + s.vel.spin * dt;
  if (!cmd.spin && Math.abs(s.vel.swing) < 0.05) turn += clamp(yard.align(s.held), -0.35 * dt, 0.35 * dt);
  // 吊臂很陡時,物件太靠近吊臂的方向會撞上去,改轉成橫的
  const room = (s.rope + s.sling) / Math.tan(s.boom) - 0.5, rel = Math.atan2(Math.sin(c.heading + turn - now), Math.cos(c.heading + turn - now));
  if (room < half && Math.abs(Math.cos(rel)) * half > Math.max(0, room)) {
    const min = Math.acos(clamp(room / half, 0, 1)), goal = Math.abs(rel) < Math.PI / 2 ? Math.sign(rel || 1) * min : Math.sign(rel) * (Math.PI - min);
    turn += clamp(goal - rel, -1.2 * dt, 1.2 * dt);
  }
  return turn;
}

function toggle(s: CraneState, cfg: Cfg, yard: Yard, bodies: readonly Body[], told: (what: HookEvent) => void): void {
  if (s.held >= 0) {
    const c = yard.items[s.held];
    if (yard.overMachine(c, bodies)) { told('machine'); return; }
    Object.assign(c, { vx: s.vel.x, vy: s.slack ? 0 : Math.min(0, s.vel.y), vz: s.vel.z });
    s.held = -1; s.slack = false; told('drop');
    return;
  }
  const { index, why } = yard.near(hookAt(s));
  if (index < 0) { told(why || 'far'); return; }
  const c = yard.items[index];
  s.held = index; s.sling = Math.max(cfg.hook.sling, s.hookY - c.y - rise(shapeOf(c, yard.params)));
  told('grab');
}
