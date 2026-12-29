import type { Params } from '../config/params';
import { approach, brakingSpeed, clamp, type Contacts, type Pose, type Vec3 } from './chassis';
import type { DozerCommand } from './command';
import { crawl, safeSpeed, settle, tryAdvance } from './drive';
import type { Lip } from './excavator';
import type { Terrain } from './terrain';

type Cfg = Params['dozer'];
export interface DozerState extends Pose {
  /** 前方太陡或太崎嶇而停下 */ steep: boolean;
  /** 刀刃相對履帶底面的高度 */ lift: number;
  /** 刀刃沿用的坡度與側傾,變化較慢,推土才不會越推越波浪 */ grade: number; bank: number;
  /** 自動抬刀的高度:切太深時升起,避免一路往下栽 */ trim: number;
  trackL: number; trackR: number;
  /** 刀前土堆的估計體積,只供阻力與聲音;土本身在地形裡,不另外記帳 */ heap: number;
  /** 推土阻力造成的速度比例,0 為推不動 */ ease: number;
  vel: { drive: number; turn: number; lift: number };
}
export function createDozer(cfg: Cfg): DozerState {
  return { ...cfg.start, y: 0, pitch: 0, roll: 0, steep: false, lift: cfg.blade.initial, grade: 0, bank: 0, trim: 0, trackL: 0, trackR: 0, heap: 0, ease: 1, vel: { drive: 0, turn: 0, lift: 0 } };
}
/**
 * 刀刃實際高度(相對履帶底面)。車身已經上下傾時,小幅的升降會收回,
 * 否則刀低會越鑽越陡、刀略高會越爬越高。
 */
export function bladeHeight(s: DozerState, cfg: Cfg): number {
  const { hug, hugSlope, max } = cfg.blade, runaway = s.lift < 0 ? -s.pitch : s.lift < hug ? s.pitch : 0;
  return Math.min(max, s.lift * (1 - clamp(runaway / hugSlope, 0, 1)) + s.trim);
}
/** 刀刃左右端點 */
export function bladeEdge(s: DozerState, cfg: Cfg): Lip {
  const { reach, width } = cfg.blade, fx = Math.sin(s.heading), fz = Math.cos(s.heading);
  const at = (w: number): Vec3 => ({ x: s.x + fx * reach + fz * w, y: s.y + bladeHeight(s, cfg) + Math.tan(s.grade) * reach + Math.tan(s.bank) * w, z: s.z + fz * reach - fx * w });
  return { left: at(width / 2), right: at(-width / 2) };
}

/** 斗刃或刀刃能切過的硬土高度,更高的視為擋住 */
export const WALL = 0.7;
/** 前方的土會先被刀刃推平,預判路況時不算障礙;太高的硬土壁仍算。 */
export function clearedAhead(s: Pose, edgeY: number, reach: number, half: number, terrain: Terrain): Terrain {
  const fx = Math.sin(s.heading), fz = Math.cos(s.heading), { x: sx, z: sz } = s;
  return {
    diggable: (x, z) => terrain.diggable(x, z), rockAt: (x, z) => terrain.rockAt(x, z), hardAt: (x, z) => terrain.hardAt(x, z),
    heightAt: (x, z) => {
      const h = terrain.heightAt(x, z), dx = x - sx, dz = z - sz;
      return h > edgeY && terrain.hardAt(x, z) < edgeY + WALL && dx * fx + dz * fz > reach - 0.6 && Math.abs(dx * fz - dz * fx) < half ? edgeY : h;
    },
  };
}

export function stepDozer(s: DozerState, cmd: DozerCommand, p: Params, terrain: Terrain, dt: number, contacts: Contacts): void {
  const cfg = p.dozer, { speed, ramp, blade } = cfg;
  // 推土刀;放開時若接近履帶底面就停在齊平處,方便整平
  const want = clamp(cmd.blade, -1, 1);
  s.vel.lift = approach(s.vel.lift, want * speed.lift, speed.lift / 0.2, speed.lift / 0.12, dt);
  const room = s.vel.lift > 0 ? blade.max - s.lift : s.lift - blade.min;
  s.vel.lift = Math.sign(s.vel.lift) * Math.min(Math.abs(s.vel.lift), brakingSpeed(room, speed.lift / 0.12), Math.max(0, room) / dt);
  s.lift += s.vel.lift * dt;
  if (want === 0 && s.vel.lift === 0 && Math.abs(s.lift) < blade.snap) s.lift *= Math.exp(-dt / 0.1);

  s.vel.turn = approach(s.vel.turn, clamp(cmd.turn, -1, 1) * speed.turn * Math.max(0.4, s.ease), speed.turn / ramp.start, speed.turn / ramp.stop, dt);
  if (s.vel.turn !== 0 && !tryAdvance(s, p.world.size, cfg.edgeMargin, contacts, () => { s.heading += s.vel.turn * dt; })) s.vel.turn = 0;

  const gas = clamp(cmd.drive, -1, 1), brake = speed.drive / ramp.stop, target = gas * (gas > 0 ? speed.drive * s.ease : speed.reverse);
  const heading = Math.sign(s.vel.drive || target), e = bladeEdge(s, cfg);
  const ahead = heading > 0 ? clearedAhead(s, (e.left.y + e.right.y) / 2, blade.reach, blade.width / 2, terrain) : terrain;
  const cap = heading ? safeSpeed(s, s.vel.drive, cfg, p.world.size, ahead, contacts, heading, brake * 0.6, (d) => crawl(s, d)) : Infinity;
  s.vel.drive = approach(s.vel.drive, clamp(target, -cap, cap), speed.drive / ramp.start, brake, dt);
  if (s.vel.drive !== 0 && !tryAdvance(s, p.world.size, cfg.edgeMargin, contacts, () => crawl(s, s.vel.drive * dt))) s.vel.drive = 0;
  const skid = (s.vel.turn * cfg.halfTrack);
  s.trackL += (s.vel.drive - skid) * dt; s.trackR += (s.vel.drive + skid) * dt;
  settle(s, cfg, terrain, dt);
  // 刀舉高時跟著車身,放低時緩慢跟隨
  const k = 1 - Math.exp(-(s.lift > 0.3 ? cfg.settleRate : blade.hold) * dt);
  s.grade += (s.pitch - s.grade) * k; s.bank += (s.roll - s.bank) * k;
}
