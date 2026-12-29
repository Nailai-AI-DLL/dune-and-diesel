import type { Params } from '../config/params';
import { bodyToWorld, clamp, type Contacts, type Pose } from './chassis';
import type { RollerCommand } from './command';
import { driveWheels, type WheelState } from './drive';
import type { Terrain } from './terrain';

type Cfg = Params['roller'];
export interface RollerState extends WheelState {
  /** 振動開關 */ shaking: boolean;
  /** 振動強度 0–1,開關後逐漸變化 */ buzz: number;
  /** 鋼輪下的地面有多實,0–1 */ firm: number;
}
export function createRoller(cfg: Cfg): RollerState {
  return { ...cfg.start, y: 0, pitch: 0, roll: 0, steep: false, steer: 0, travel: 0, shaking: false, buzz: 0, firm: 1, vel: { drive: 0 } };
}
/** 前段車架:以折點為原點、朝鋼輪的方向 */
export function rollerFront(s: Pose & { steer: number }, cfg: Cfg): Pose {
  return { ...s, ...bodyToWorld(s, 0, 0, cfg.hitch), heading: s.heading + s.steer };
}
/** 鋼輪與地面接觸的位置、方向,與車身所在的坡度 */
export function drumContact(s: Pose & { steer: number }, cfg: Cfg) {
  const reach = cfg.rearAxle + cfg.wheelbase - cfg.hitch;
  const along = Math.tan(s.pitch), across = Math.tan(s.roll), c = Math.cos(s.heading), n = Math.sin(s.heading);
  return { slopeX: along * n + across * c, slopeZ: along * c - across * n, ...bodyToWorld(s, Math.sin(s.steer) * reach, 0, cfg.hitch + Math.cos(s.steer) * reach), heading: s.heading + s.steer };
}

/** 鋼輪壓得過的鬆土:預判路況時,薄於 crush 的鬆土不算起伏,太高的土堆仍會擋住 */
export const crushed = (terrain: Terrain, crush: number): Terrain => ({
  hardAt: (x, z) => terrain.hardAt(x, z), diggable: (x, z) => terrain.diggable(x, z), rockAt: (x, z) => terrain.rockAt(x, z),
  heightAt: (x, z) => { const h = terrain.heightAt(x, z); return h - Math.min(crush, Math.max(0, h - terrain.hardAt(x, z))); },
});

export function stepRoller(s: RollerState, cmd: RollerCommand, p: Params, terrain: Terrain, dt: number, contacts: Contacts): void {
  const cfg = p.roller, { speed, ramp } = cfg;
  if (cmd.shake > 0.5) s.shaking = true; else if (cmd.shake < -0.5) s.shaking = false;
  s.buzz = clamp(s.buzz + (s.shaking ? dt : -dt) / cfg.spin, 0, 1);
  // 前進與後退同速;振動時的上限可高於或低於最高速度,加減速的快慢不變
  const top = speed.drive + (speed.shaking - speed.drive) * s.buzz, k = top / speed.drive;
  driveWheels(s, cmd, { ...cfg, speed: { drive: top, reverse: top }, ramp: { start: ramp.start * k, brake: ramp.brake * k, coast: ramp.coast * k } }, p, terrain, dt, contacts, top, crushed(terrain, cfg.crush));
}
