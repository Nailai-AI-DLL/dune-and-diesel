import type { Params } from '../config/params';
import { clamp, worldToBody, type Vec3 } from '../sim/chassis';
import { VEHICLES, type Fleet } from '../sim/collide';
import { idleCommand, type DozerCommand, type ExcavatorCommand, type GraderCommand, type LoaderCommand, type RollerCommand, type TankerCommand, type TruckCommand } from '../sim/command';
import { armPose, bucketLip, toWorld, type ExcavatorState } from '../sim/excavator';
import type { DeformableTerrain } from '../sim/terrain';
import { bedToWorld } from '../sim/truck';
import { dozerCommand, graderCommand, loaderCommand, rollerCommand, tankerCommand, truckCommand } from './mapping';

/** 滑鼠簡易模式:滑鼠指位置、左鍵工作、右鍵或空白鍵倒土、WASD 開車。只產生一般操作指令,不改變機具能力。 */
export interface Aim extends Vec3 { /** 指著卡車車斗 */ truck: boolean }
export interface Buttons { work: boolean; dump: boolean }
export interface World extends Fleet { p: Params; terrain: DeformableTerrain }

/** 從鏡頭往游標方向找到第一個碰到的地面或卡車;指到卡車時對準車斗中央。 */
export function findAim(w: World, from: Vec3, dir: Vec3, far = 160): Aim | null {
  const { terrain, truck, p } = w, cfg = p.truck, at = (d: number) => ({ x: from.x + dir.x * d, y: from.y + dir.y * d, z: from.z + dir.z * d });
  const half = p.world.size / 2, under = (d: number) => { const q = at(d); return q.y <= terrain.heightAt(q.x, q.z); };
  for (let d = 0.5, step = 0.25; d < far; d += step) {
    const q = at(d);
    if (Math.hypot(q.x - truck.x, q.z - truck.z) < 6) {
      const b = worldToBody(truck, q);
      if (Math.abs(b.w) < cfg.halfWidth && b.r > cfg.rear && b.r < cfg.front && b.y > 0.3 && b.y < cfg.bed.hinge.y + cfg.bed.wall) {
        const r = clamp(b.r - cfg.bed.hinge.r, 1, cfg.bed.length - 1);
        return { ...bedToWorld({ ...truck, bed: 0 }, cfg, 0, cfg.bed.wall, r), truck: true };
      }
    }
    if (under(d)) {
      let lo = d - step, hi = d;
      for (let i = 0; i < 8; i++) { const m = (lo + hi) / 2; if (under(m)) hi = m; else lo = m; }
      const hit = at(hi);
      return Math.max(Math.abs(hit.x), Math.abs(hit.z)) < half ? { ...hit, truck: false } : null;
    }
    step = d > 30 ? 0.5 : 0.25;
  }
  return null;
}

type Cfg = Params['excavator'];
/** 讓鏟斗轉軸到達上車身平面內 (r, y) 的大臂與小臂角度;搆不到時取最接近的。 */
export function reach(cfg: Cfg, r: number, y: number) {
  const a = cfg.boomLength, b = cfg.stickLength, dr = r - cfg.boomPivot.r, dy = y - cfg.boomPivot.y, d = Math.hypot(dr, dy);
  const { boom, stick } = cfg.limits;
  const fold = clamp(Math.acos(clamp((d * d - a * a - b * b) / (2 * a * b), -1, 1)), stick.min, stick.max);
  return { stick: fold, boom: clamp(Math.atan2(dy, dr) + Math.atan2(b * Math.sin(fold), a + b * Math.cos(fold)), boom.min, boom.max) };
}

export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** 比例控制:離目標越近越慢 */
export const toward = (now: number, goal: number, gain = 6) => { const e = (goal - now) * gain; return Math.abs(e) < 0.01 ? 0 : clamp(e, -1, 1); };
/** 鏟斗絕對角度:準備切土、開口朝上載土、倒土 */
const READY = -1.15, CARRY = -Math.PI, DUMP = -0.35;
/** 空斗待命:手臂抬高、鏟斗微收,看得出還沒要挖 */
const REST = -1.9, REST_R = 5.4, REST_Y = 3.4;
/** 下斗處離車身的最小距離,太近沒有收臂的空間,只挖得到半斗 */
const NEAR = 6.2;
/** 車斗離挖土機多遠以內倒得進去 */
const TRUCK_FAR = 9.4;

/**
 * 挖土機:移動游標只轉車身,手臂保持抬高;點一下左鍵才伸到點擊處自動挖一斗,點一下右鍵倒在游標處。
 * 載著土時鏟斗會高高跟著游標,方便對準卡車。
 */
export class MouseArm {
  phase: 'follow' | 'reach' | 'lower' | 'pull' | 'lift' | 'dump' = 'follow';
  /** 瞄準的位置,已限制在搆得到的範圍;挖土與倒土途中鎖定在按下時的位置 */ spot: Aim | null = null;
  private time = 0;
  private surface = 0;
  /** 已到位開始倒,倒完前不再收斗 */ private pouring = false;
  /** 倒土時載土最後一次變少的時間與載土量,用來判斷倒不出來 */ private flow = { at: 0, load: 0 };
  /** 開挖前從車身往外每 0.25 m 的地面高度,收臂時沿著它走,斜坡才不會挖空 */ private profile: number[] = [];
  /** 倒土途中點了左鍵:倒完再挖 */ private queued: Aim | null = null;
  /** 想動卻動不了的秒數;超過就依序試著往不同方向脫開 */ private jam = 0;
  private escape = 0;
  private failed = false;

  get digging() { return this.phase !== 'follow' && this.phase !== 'dump'; }
  reset() { this.go('follow'); this.spot = null; this.queued = null; this.jam = this.escape = 0; this.failed = false; }
  /** 倒土失敗時回傳一次 true,讓畫面顯示提示 */
  takeFailure() { const f = this.failed; this.failed = false; return f; }
  private go(p: MouseArm['phase']) { this.phase = p; this.time = 0; this.pouring = false; }

  /** 點一下就自動挖一斗。鏟斗已滿時不動作並回傳 'full';那裡停著機具時回傳 'blocked';是還沒敲碎的岩石時回傳 'rock'。 */
  dig(w: World, aim: Aim | null): 'full' | 'blocked' | 'rock' | void {
    if (!aim || aim.truck) return;
    // 已經下斗就挖完這一斗,連點不會重來
    if (this.phase === 'lower' || this.phase === 'pull' || this.phase === 'lift') return;
    if (this.phase === 'dump') { this.queued = aim; return; }
    if (w.excavator.load >= w.p.dig.capacity * 0.95) return 'full';
    const q = worldToBody(w.excavator, aim);
    if (Math.hypot(q.w, q.r) < 1.5) return; // 點在自己車上
    const spot = this.within(w, aim, NEAR);
    if ([w.dozer, w.loader, w.roller, w.grader, w.tanker, w.breaker, w.truck].some((o) => Math.hypot(o.x - spot.x, o.z - spot.z) < 2.5)) return 'blocked';
    // 岩石上只有薄薄一層土時挖不到東西
    if (w.terrain.topAt(spot.x, spot.z) - w.terrain.rockAt(spot.x, spot.z) < 0.5) return 'rock';
    this.spot = spot; this.surface = this.spot.y;
    const t = worldToBody(w.excavator, this.spot), d = Math.hypot(t.w, t.r);
    this.profile = Array.from({ length: Math.ceil(d * 4) + 5 }, (_, i) => { const at = toWorld({ ...w.excavator, swing: 0 }, t.w * i / 4 / d, 0, t.r * i / 4 / d); return w.terrain.heightAt(at.x, at.z); });
    this.go('reach');
  }
  /** 點一下就移到游標處倒光。卡車搆不到時不動作並回傳 'far'。 */
  dump(w: World, aim: Aim | null): 'far' | void {
    if (!aim || w.excavator.load < 0.01) return;
    const spot = this.within(w, aim, 4.2);
    if (aim.truck && !spot.truck) return 'far';
    this.spot = spot; this.queued = null;
    this.go('dump');
  }

  command(w: World, aim: Aim | null, keys: ReadonlySet<string>, dt: number): ExcavatorCommand {
    const s = w.excavator, cfg = w.p.excavator, cmd = idleCommand(), pose = armPose(s, cfg);
    const axis = (pos: string, neg: string) => (keys.has(pos) ? 1 : 0) - (keys.has(neg) ? 1 : 0);
    cmd.drive = axis('KeyW', 'KeyS'); cmd.turn = axis('KeyA', 'KeyD');
    this.time += dt;
    // 開車就取消自動動作,已挖到的土保留
    if ((cmd.drive || cmd.turn) && this.phase !== 'follow') { this.go('follow'); this.queued = null; }

    const lip = bucketLip(s, cfg), tipY = (lip.left.y + lip.right.y) / 2;
    const curl = (goal: number) => toward(s.bucket, clamp(pose.stickAngle - goal, cfg.limits.bucket.min, cfg.limits.bucket.max));

    if (this.phase === 'pull') {
      // 收臂切土,太深就抬一點
      const at = Math.hypot((lip.left.x + lip.right.x) / 2 - s.x, (lip.left.z + lip.right.z) / 2 - s.z) * 4;
      const ground = this.profile[Math.min(this.profile.length - 1, Math.round(at))] ?? this.surface;
      cmd.stick = -1; cmd.bucket = 0.25; cmd.boom = tipY < ground - 0.5 ? 1 : tipY > ground - 0.1 ? -1 : 0;
      if (s.load >= w.p.dig.capacity * 0.95 || this.time > 6 || pose.bucketPivot.r < 3.4) this.go('lift');
      return cmd;
    }
    if (this.phase === 'lift') {
      const low = pose.bucketPivot.y < this.liftGoal(s, cfg);
      cmd.bucket = curl(CARRY);
      cmd.boom = low ? (this.time > 0.6 ? 1 : 0.3) : 0;
      if ((!low && Math.abs(cmd.bucket) < 0.5) || this.time > 4) this.go('follow');
      return cmd;
    }
    if (aim && this.phase === 'follow') this.spot = this.within(w, aim, s.load < w.p.dig.capacity * 0.6 ? NEAR : 4.2);
    const spot = this.spot;
    if (!spot) return cmd;
    const local = worldToBody(s, spot), r = Math.hypot(local.w, local.r), off = wrap(Math.atan2(local.w, local.r) - s.swing);
    if (this.phase === 'lower') {
      // 斗尖對準瞄準點往下切
      cmd.swing = toward(s.swing, s.swing + off);
      const g = reach(cfg, r - Math.cos(READY) * cfg.bucketLength, local.y - 0.35 - Math.sin(READY) * cfg.bucketLength);
      cmd.boom = toward(s.boom, g.boom); cmd.stick = -toward(s.stick, g.stick); cmd.bucket = curl(READY);
      if (tipY < this.surface - 0.25 || this.time > 5) this.go('pull');
      return cmd;
    }

    const full = s.load > 0.03, resting = this.phase === 'follow' && !full, digging = this.phase === 'reach';
    let y = local.y + (spot.truck ? 2.1 : digging ? 1.9 : 2.4);
    let pivotR = resting ? REST_R : r - (digging ? 0.5 : 0.35);
    if (resting) y = REST_Y;
    pivotR = clamp(pivotR, 3.2, cfg.boomLength + cfg.stickLength - 0.3);
    // 越近要抬越高:小臂往內收太多時,鏟斗翻到底仍倒不乾淨
    if (this.phase === 'dump') y = Math.max(y, this.pourHeight(s, cfg, pivotR));
    // 迴轉途中先抬過山丘與其他機具
    const need = this.clearance(w, s, off, resting ? REST_R : r, resting ? 0.5 : 0.15), high = pose.bucketPivot.y;
    // 不是要下斗時,到位後也維持這個高度,否則會壓在旁邊的機具上
    y = Math.max(y, !digging || Math.abs(off) > 0.1 || Math.abs(pose.bucketPivot.r - pivotR) > 0.4 ? need : -99);
    if (Math.abs(off) > 0.15) y = Math.max(y, Math.min(high, need + 1.5));
    // 搆不到的高度不等,否則會一直停在原地
    const g = reach(cfg, pivotR, y), low = Math.min(y, armPose({ ...g, bucket: 0 }, cfg).bucketPivot.y) - high;
    cmd.boom = toward(s.boom, g.boom); cmd.stick = -toward(s.stick, g.stick);
    // 小臂還沒伸到位前,大臂先降會讓鏟斗中途掃到地面
    if (low > 0.1 && cmd.boom < 0) cmd.boom = 0;
    if (r > 1.5) cmd.swing = toward(s.swing, s.swing + off, 4) * (Math.abs(off) > 0.1 ? clamp((0.6 - low) / 0.4, 0, 1) : 1);
    const there = Math.abs(off) < 0.08 && Math.abs(s.boom - g.boom) < 0.08 && Math.abs(s.stick - g.stick) < 0.12;
    cmd.bucket = curl(this.phase === 'dump' && (there || this.pouring) ? DUMP : full ? CARRY : resting ? REST : READY);
    this.pouring = this.phase === 'dump' && (there || this.pouring);
    if (digging && (there || this.time > 8)) this.go(there ? 'lower' : 'follow');
    // 鏟斗還在翻時不算倒不出來,坡地上要翻比較久才開始流
    if (!this.pouring || Math.abs(s.vel.bucket) > 0.05 || s.load < this.flow.load - 1e-4) this.flow = { at: this.time, load: s.load };
    if (this.phase === 'dump' && (s.load < 0.005 || this.time > 12 || this.time - this.flow.at > 1.5)) {
      const next = this.queued;
      this.failed = s.load > 0.05;
      this.queued = null; this.go('follow');
      if (next) this.dig(w, next);
    }
    return this.unjam(s, cmd, off, dt);
  }
  private liftGoal(s: ExcavatorState, cfg: Cfg) { return worldToBody(s, { x: s.x, y: this.surface, z: s.z }).y + cfg.bucketLength + 0.9; }

  /** 鏟斗貼住機具、每個關節都動不了時,一邊抬臂一邊輪流試反轉、收臂、伸臂、正轉 */
  private unjam(s: ExcavatorState, cmd: ExcavatorCommand, off: number, dt: number): ExcavatorCommand {
    const v = s.vel, still = Math.abs(v.swing) + Math.abs(v.boom) + Math.abs(v.stick) + Math.abs(v.bucket) < 0.03;
    const wants = Math.max(Math.abs(cmd.swing), Math.abs(cmd.boom), Math.abs(cmd.stick)) > 0.3;
    if (this.escape > 0) {
      const turn = Math.sign(off) || 1, k = Math.floor((3.2 - this.escape) / 0.8);
      this.escape -= dt;
      return { ...cmd, boom: 1, bucket: 0, swing: k === 0 ? -turn : k === 3 ? turn : 0, stick: k === 1 ? -1 : k === 2 ? 1 : 0 };
    }
    this.jam = still && wants ? this.jam + dt : 0;
    if (this.jam > 0.6) { this.jam = 0; this.escape = 3.2; }
    return cmd;
  }

  /** 在這個距離倒得乾淨所需的轉軸高度(車身座標);車身傾斜時多留一點 */
  private pourHeight(s: ExcavatorState, cfg: Cfg, r: number) {
    const stick = Math.min(-0.5, -1.36 + Math.min(0.5, Math.hypot(s.pitch, s.roll)));
    const boom = Math.min(cfg.limits.boom.max, Math.acos(clamp((r - cfg.boomPivot.r - cfg.stickLength * Math.cos(stick)) / cfg.boomLength, -1, 1)));
    return cfg.boomPivot.y + cfg.boomLength * Math.sin(boom) + cfg.stickLength * Math.sin(stick);
  }

  /** 把瞄準點收進手臂搆得到的範圍。白圈在斗裡不到六成時顯示下斗處,否則顯示倒土處 */
  private within(w: World, aim: Aim, min: number): Aim {
    if (aim.truck) return this.bedWithin(w, aim) ?? this.within(w, { ...aim, truck: false }, min);
    const s = w.excavator, cfg = w.p.excavator, q = worldToBody(s, aim), d = Math.hypot(q.w, q.r), max = cfg.boomLength + cfg.stickLength + 0.2;
    const k = clamp(d, min, max) / Math.max(d, 1e-3);
    if (Math.abs(k - 1) < 1e-6 || d < 1.5) return aim;
    const at = toWorld({ ...s, swing: 0 }, q.w * k, 0, q.r * k);
    return { x: at.x, z: at.z, y: w.terrain.heightAt(at.x, at.z), truck: false };
  }

  /** 車斗上搆得到的位置:指的地方太遠時,沿車斗找最近的一點 */
  private bedWithin(w: World, aim: Aim): Aim | null {
    const s = w.excavator, bed = w.p.truck.bed, far = (q: Vec3) => Math.hypot(q.x - s.x, q.z - s.z);
    if (far(aim) <= TRUCK_FAR) return aim;
    let best: Aim | null = null;
    for (let r = 1; r <= bed.length - 1; r += 0.25) {
      const q = bedToWorld({ ...w.truck, bed: 0 }, w.p.truck, 0, bed.wall, r);
      if (far(q) <= TRUCK_FAR && (!best || Math.hypot(q.x - aim.x, q.z - aim.z) < Math.hypot(best.x - aim.x, best.z - aim.z))) best = { ...q, truck: true };
    }
    return best;
  }

  /** 從目前方向轉到目標方向,轉軸途中至少要多高(車身座標) */
  private clearance(w: World, s: ExcavatorState, off: number, r: number, spare: number): number {
    const cfg = w.p.excavator, now = armPose(s, cfg).bucketPivot.r, n = Math.max(2, Math.ceil(Math.abs(off) / 0.12), Math.ceil(Math.abs(r - now) / 0.5));
    let y = -99;
    for (let i = 0; i <= n; i++) {
      const u = i / n, a = s.swing + off * u, d = now + (r - now) * u + 0.3;
      const q = toWorld({ ...s, swing: a }, 0, 0, d), local = (h: number) => worldToBody(s, { ...q, y: h }).y;
      for (const side of [-0.7, 0, 0.7]) { const e = toWorld({ ...s, swing: a }, side, 0, d); y = Math.max(y, local(w.terrain.heightAt(e.x, e.z)) + 1.5 + spare); }
      for (const v of VEHICLES) {
        if (v === 'excavator') continue;
        const o = w[v];
        if (Math.hypot(o.x - q.x, o.z - q.z) < 4.6) y = Math.max(y, local(o.y + 3.2) + 1.2 + spare);
      }
    }
    return y;
  }
}

/** 卡車與裝載機:點一下右鍵就倒到空為止,再點一下停止 */
export class DumpLatch {
  private on = false;
  press(load: number) { this.on = !this.on && load > 0.01; }
  reset() { this.on = false; }
  active(load: number) { if (load < 0.01) this.on = false; return this.on; }
}

/** 卡車:按住空白鍵升斗倒土,放開自動放下。 */
export function simpleTruck(keys: ReadonlySet<string>, b: Buttons): TruckCommand {
  return { ...truckCommand(keys, null, 0), bed: b.dump ? 1 : -1 };
}
/** 推土機:按住左鍵放刀推土,放開升起。 */
export function simpleDozer(w: World, keys: ReadonlySet<string>, b: Buttons): DozerCommand {
  return { ...dozerCommand(keys, null, 0), blade: toward(w.dozer.lift, b.work ? -0.12 : 0.55, 8) };
}
/** 裝載機:按住左鍵放低鏟土,滿了自動捲起;放開後抬起搬運;載土靠近卡車時自動舉高,空白鍵倒土。 */
export function simpleLoader(w: World, keys: ReadonlySet<string>, b: Buttons): LoaderCommand {
  const s = w.loader, cfg = w.p.loader, { limits } = cfg, cmd = loaderCommand(keys, null, 0);
  const q = worldToBody(s, w.truck), near = Math.hypot(q.w, q.r) < 9.5 && q.r > 0;
  const digging = b.work && !b.dump && s.load < cfg.bucket.capacity * 0.95;
  // 鏟斗倒空前維持高度,免得壓到車斗
  const arm = digging ? -0.71 : near && (s.load > 0.05 || s.arm > 0.2) ? limits.arm.max : w.p.recover.carry.arm;
  cmd.arm = b.dump && !near ? 0 : toward(s.arm, arm);
  cmd.tilt = b.dump ? -1 : toward(s.tilt, digging ? 0 : limits.tilt.max);
  return cmd;
}
/** 壓路機:按住左鍵振動,放開停止。 */
export function simpleRoller(keys: ReadonlySet<string>, b: Buttons): RollerCommand {
  return { ...rollerCommand(keys, null, 0), shake: b.work ? 1 : -1 };
}
/** 灑水車:按住左鍵灑水,放開停止。 */
export function simpleTanker(keys: ReadonlySet<string>, b: Buttons): TankerCommand {
  return { ...tankerCommand(keys, null, 0), spray: b.work ? 1 : -1 };
}
/** 平地機:按住左鍵放刀,自動貼齊地面;放開升起。side 為土要往哪一側排,1 為左。 */
export function simpleGrader(w: World, keys: ReadonlySet<string>, b: Buttons, side: number): GraderCommand {
  const s = w.grader, { blade } = w.p.grader;
  return { ...graderCommand(keys, null, 0), blade: toward(s.lift, b.work ? 0 : blade.initial, 8), angle: toward(s.angle, side * blade.initialAngle, 8) };
}
