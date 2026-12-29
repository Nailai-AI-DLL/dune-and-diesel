import type { Params } from '../config/params';
import type { Fleet, VehicleName } from '../sim/collide';

/** 一格履帶或輪胎壓痕。dir 為行進方向(弧度,0 朝 +Z) */
export interface Stamp { x: number; z: number; dir: number; width: number; tyre: boolean }
interface Contact { r: number; w: number; width: number; tyre: boolean }

/** 每格壓痕的長度(公尺),與履帶板間距相近 */
export const PITCH = 0.2;
/** 一次移動超過此距離視為被拉回平地,不畫連線 */
const JUMP = 2;

/** 機具行走時在地上留下的壓痕。只決定位置,不影響模擬。 */
export class TrackLayer {
  private last = new Map<string, { x: number; z: number }>();
  private contacts: Record<VehicleName, Contact[]>;

  constructor(p: Params) {
    const pair = (r: number, w: number, width: number, tyre: boolean) => [-w, w].map((side) => ({ r, w: side, width, tyre }));
    this.contacts = {
      excavator: pair(0, p.excavator.trackGauge / 2, 0.6, false),
      dozer: pair(0, p.dozer.halfTrack, p.dozer.shoe, false),
      truck: [...pair(p.truck.rearAxle + p.truck.wheelbase, p.truck.halfTrack, 0.34, true), ...pair(p.truck.rearAxle - 0.58, p.truck.halfTrack, 0.56, true)],
      loader: [...pair(p.loader.rearAxle + p.loader.wheelbase, p.loader.halfTrack, 0.6, true), ...pair(p.loader.rearAxle, p.loader.halfTrack, 0.6, true)],
    };
  }

  /** 傳回自上次以來新增的壓痕 */
  update(fleet: Fleet): Stamp[] {
    const out: Stamp[] = [];
    for (const name of Object.keys(this.contacts) as VehicleName[]) {
      const { x: X, z: Z, heading } = fleet[name], s = Math.sin(heading), c = Math.cos(heading);
      this.contacts[name].forEach(({ r, w, width, tyre }, i) => {
        const x = X + s * r + c * w, z = Z + c * r - s * w, key = `${name}${i}`, from = this.last.get(key);
        const dx = x - (from?.x ?? x), dz = z - (from?.z ?? z), far = Math.hypot(dx, dz);
        if (!from || far > JUMP) { this.last.set(key, { x, z }); return; }
        const steps = Math.floor(far / PITCH);
        if (!steps) return;
        // 履帶壓痕永遠順著車身;輪胎順著實際滾動的方向
        const dir = tyre ? Math.atan2(dx, dz) : heading;
        for (let k = 1; k <= steps; k++) {
          const t = ((k - 0.5) * PITCH) / far;
          out.push({ x: from.x + dx * t, z: from.z + dz * t, dir, width, tyre });
        }
        const t = (steps * PITCH) / far;
        this.last.set(key, { x: from.x + dx * t, z: from.z + dz * t });
      });
    }
    return out;
  }
}
