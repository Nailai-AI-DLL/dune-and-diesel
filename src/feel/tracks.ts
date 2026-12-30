import type { Params } from '../config/params';
import type { Fleet, VehicleName } from '../sim/collide';
import { moldboardHeight } from '../sim/grader';
import { drumContact } from '../sim/roller';

/** 一格履帶、輪胎或鋼輪壓痕。dir 為行進方向(弧度,0 朝 +Z) */
export interface Stamp { x: number; z: number; dir: number; width: number; tyre: boolean; /** 鋼輪或刮刀抹平的痕跡 */ smooth?: boolean }
interface Contact { r: number; w: number; width: number; tyre: boolean }

/** 每格壓痕的長度(公尺),與履帶板間距相近 */
export const PITCH = 0.2;
/** 一次移動超過此距離視為被拉回平地,不畫連線 */
const JUMP = 2;

/** 機具行走時在地上留下的壓痕。只決定位置,不影響模擬。 */
export class TrackLayer {
  private last = new Map<string, { x: number; z: number }>();
  private contacts: Record<VehicleName, Contact[]>;

  constructor(private p: Params) {
    const pair = (r: number, w: number, width: number, tyre: boolean) => [-w, w].map((side) => ({ r, w: side, width, tyre }));
    this.contacts = {
      excavator: pair(0, p.excavator.trackGauge / 2, 0.6, false),
      breaker: pair(0, p.breaker.trackGauge / 2, 0.6, false),
      wrecker: pair(0, p.wrecker.halfTrack, p.wrecker.shoe, false),
      dozer: pair(0, p.dozer.halfTrack, p.dozer.shoe, false),
      truck: [...pair(p.truck.rearAxle + p.truck.wheelbase, p.truck.halfTrack, 0.34, true), ...pair(p.truck.rearAxle - 0.58, p.truck.halfTrack, 0.56, true)],
      tanker: [...pair(p.tanker.rearAxle + p.tanker.wheelbase, p.tanker.halfTrack, 0.34, true), ...pair(p.tanker.rearAxle - 0.58, p.tanker.halfTrack, 0.56, true)],
      crane: [...pair(p.crane.rearAxle + p.crane.wheelbase, p.crane.halfTrack, 0.5, true), ...pair(p.crane.rearAxle, p.crane.halfTrack, 0.5, true)],
      // 壓路機的輪胎不留胎紋,壓平的地面才不會又被壓花
      roller: [],
      // 後輪走在刮平的地面上,前輪的痕跡會被刀刮掉
      grader: [...pair(p.grader.rearAxle + p.grader.wheelbase, p.grader.halfTrack, 0.4, true), ...pair(p.grader.rearAxle, p.grader.halfTrack, 0.4, true)],
      loader: [...pair(p.loader.rearAxle + p.loader.wheelbase, p.loader.halfTrack, 0.6, true), ...pair(p.loader.rearAxle, p.loader.halfTrack, 0.6, true)],
    };
  }

  /** 傳回自上次以來新增的壓痕 */
  update(fleet: Fleet): Stamp[] {
    const out: Stamp[] = [];
    const drum = drumContact(fleet.roller, this.p.roller);
    this.follow(out, 'drum', drum.x, drum.z, drum.heading, this.p.roller.drum.width, false, true);
    // 刀貼地前進時留下刮平的痕跡;升刀後斷開
    const g = fleet.grader, { blade } = this.p.grader;
    if (moldboardHeight(g, this.p.grader) < 0.06 && g.vel.drive > 0) this.follow(out, 'blade', g.x + Math.sin(g.heading) * blade.reach, g.z + Math.cos(g.heading) * blade.reach, g.heading, blade.width * Math.cos(g.angle), false, true);
    else this.last.delete('blade');
    for (const name of Object.keys(this.contacts) as VehicleName[]) {
      const { x: X, z: Z, heading } = fleet[name], s = Math.sin(heading), c = Math.cos(heading);
      this.contacts[name].forEach(({ r, w, width, tyre }, i) => {
        this.follow(out, `${name}${i}`, X + s * r + c * w, Z + c * r - s * w, heading, width, tyre);
      });
    }
    return out;
  }
  /** 接觸點移到 (x,z),沿途每隔一格留下壓痕 */
  private follow(out: Stamp[], key: string, x: number, z: number, heading: number, width: number, tyre: boolean, smooth = false) {
    const from = this.last.get(key), dx = x - (from?.x ?? x), dz = z - (from?.z ?? z), far = Math.hypot(dx, dz);
    if (!from || far > JUMP) { this.last.set(key, { x, z }); return; }
    const steps = Math.floor(far / PITCH);
    if (!steps) return;
    // 履帶與鋼輪的壓痕永遠順著車身;輪胎順著實際滾動的方向
    const dir = tyre ? Math.atan2(dx, dz) : heading;
    for (let k = 1; k <= steps; k++) {
      const t = ((k - 0.5) * PITCH) / far;
      out.push({ x: from.x + dx * t, z: from.z + dz * t, dir, width, tyre, ...(smooth && { smooth }) });
    }
    const t = (steps * PITCH) / far;
    this.last.set(key, { x: from.x + dx * t, z: from.z + dz * t });
  }
}
