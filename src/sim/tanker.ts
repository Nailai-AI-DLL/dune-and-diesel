import type { Params } from '../config/params';
import { bodyToWorld, clamp, type Contacts } from './chassis';
import type { TankerCommand } from './command';
import { driveWheels, type WheelState } from './drive';
import type { DeformableTerrain } from './terrain';

type Cfg = Params['tanker'];
export interface TankerState extends WheelState {
  /** 灑水開關 */ spraying: boolean;
  /** 水壓 0–1,開關後逐漸變化 */ flow: number;
  /** 車後剛灑過的地面有多濕,0–1 */ soak: number;
}
export function createTanker(cfg: Cfg): TankerState {
  return { ...cfg.start, y: 0, pitch: 0, roll: 0, steep: false, steer: 0, travel: 0, spraying: false, flow: 0, soak: 0, vel: { drive: 0 } };
}
/** 水落地範圍的中心;水壓不足時落得較近 */
export const sprayCenter = (s: TankerState, cfg: Cfg) => bodyToWorld(s, 0, 0, cfg.spray.r - cfg.spray.reach * (0.4 + 0.6 * s.flow));

export function stepTanker(s: TankerState, cmd: TankerCommand, p: Params, terrain: DeformableTerrain, dt: number, contacts: Contacts): void {
  const cfg = p.tanker, { spray } = cfg;
  if (cmd.spray > 0.5) s.spraying = true; else if (cmd.spray < -0.5) s.spraying = false;
  s.flow = clamp(s.flow + (s.spraying ? dt : -dt) / spray.spin, 0, 1);
  driveWheels(s, cmd, cfg, p, terrain, dt, contacts);
  if (s.flow <= 0.05) { s.soak = 0; return; }
  const at = sprayCenter(s, cfg), nozzle = bodyToWorld(s, 0, spray.y, spray.r).y;
  s.soak = terrain.moisten(at.x, at.z, s.heading, spray.width * (0.4 + 0.6 * s.flow), spray.length, nozzle, 1 - Math.exp(-spray.rate * s.flow * dt));
}
