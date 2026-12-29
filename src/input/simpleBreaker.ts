import { clamp, worldToBody, type Vec3 } from '../sim/chassis';
import { chiselTip } from '../sim/breaker';
import { VEHICLES } from '../sim/collide';
import { idleBreakerCommand, type BreakerCommand } from '../sim/command';
import { armPose, toWorld } from '../sim/excavator';
import { reach, toward, wrap, type Aim, type World } from './simple';

/** 釺尖離車身的最近與最遠距離 */
const NEAR = 4.4, FAR = 7.6;
/** 移動時與敲擊前,釺尖離地多高 */
const HOVER = 1, READY = 0.3;

/**
 * 破碎錘的滑鼠簡易模式:鋼釺保持垂直、懸在游標上方;按住左鍵往下頂住地面敲擊,放開抬起。
 * 按住時移動游標,會抬起、移過去再敲。只產生一般操作指令,不改變機具能力。
 */
export class HammerArm {
  /** 目前瞄準的位置,已限制在搆得到的範圍 */ spot: Aim | null = null;
  /** 使用者指的位置;spot 可能為了敲開旁邊的高處而移開一點 */ private base: Aim | null = null;
  /** 錘身被旁邊的高處架住、釺尖碰不到地,已持續幾次 */ private stuck = 0;
  /** 正在往下敲 */ private down = false;
  /** 正從坑裡直直抬起 */ private rising = false;
  get striking() { return this.down; }
  reset() { this.spot = this.base = null; this.stuck = 0; this.down = this.rising = false; }

  command(w: World, aim: Aim | null, work: boolean, keys: ReadonlySet<string>): BreakerCommand {
    const s = w.breaker, cfg = w.p.breaker, cmd = idleBreakerCommand(), axis = (pos: string, neg: string) => (keys.has(pos) ? 1 : 0) - (keys.has(neg) ? 1 : 0);
    cmd.drive = axis('KeyW', 'KeyS'); cmd.turn = axis('KeyA', 'KeyD');
    const goal = aim && this.within(w, aim);
    // 敲擊中的小幅移動不理會,手抖才不會一直重來
    const far = goal && this.base && Math.hypot(goal.x - this.base.x, goal.z - this.base.z) > w.p.breaker.hammer.radius * 0.6;
    if (goal && (!work || !this.base || far || (!this.down && this.spot === this.base))) { this.spot = this.base = goal; this.down = false; }
    const pose = armPose(s, cfg), spot = this.spot;
    if (!spot || cmd.drive || cmd.turn) { this.down = false; if (!spot) return cmd; }
    const local = worldToBody(s, spot), r = Math.hypot(local.w, local.r), off = wrap(Math.atan2(local.w, local.r) - s.swing), tip = chiselTip(s, cfg);
    const miss = Math.hypot(tip.x - spot.x, tip.z - spot.z), moving = cmd.drive !== 0 || cmd.turn !== 0;
    if (work && !moving && miss < 0.3) this.down = true;
    if (!work) this.down = false;
    const height = (at: Vec3) => worldToBody(s, at).y, ground = height({ ...spot, y: w.terrain.topAt(spot.x, spot.z) }), firm = height({ ...spot, y: Math.min(w.terrain.hardAt(spot.x, spot.z), w.terrain.hardAt(tip.x, tip.z)) });
    let y = this.down ? firm - 0.1 : Math.max(ground + (work && miss < 1.2 ? READY : HOVER), this.clearance(w, off, r));
    // 還沒轉到位前不往下降
    const low = y - pose.tip.y;
    if (!this.down && Math.abs(off) > 0.12) y = Math.max(y, Math.min(pose.tip.y, y + 1));
    const g = reach(cfg, r, y + cfg.bucketLength);
    cmd.boom = toward(s.boom, g.boom); cmd.stick = -toward(s.stick, g.stick);
    cmd.bucket = toward(s.bucket, clamp(pose.stickAngle + Math.PI / 2, cfg.limits.bucket.min, cfg.limits.bucket.max));
    cmd.swing = toward(s.swing, s.swing + off, 4) * (Math.abs(off) > 0.1 ? clamp((0.8 - low) / 0.4, 0, 1) : 1);
    // 釺尖還在坑裡或低於途中的坡面時,先直直抬起再移過去,否則會頂著坑壁不動
    if (this.down || miss < 0.5) this.rising = false;
    else {
      const safe = this.clearance(w, off, r);
      this.rising = pose.tip.y < safe + (this.rising ? 0.1 : -0.35);
      if (this.rising) { cmd.boom = 1; cmd.stick = cmd.bucket = cmd.swing = 0; }
      // 小臂還沒到位前,大臂不先放低,途中才不會忽高忽低
      else if (cmd.boom < 0 && low > -0.1) cmd.boom = 0;
    }
    if (this.down) {
      // 釺尖可能落在瞄準點旁邊較低的地方:還沒碰到地面就繼續往下
      if (!s.touching) cmd.boom = Math.min(cmd.boom, -0.3);
      cmd.hit = tip.y - w.terrain.hardAt(tip.x, tip.z) < cfg.hammer.follow ? 1 : 0; if (s.touching) cmd.swing = cmd.stick = cmd.bucket = 0;
    }
    this.free(w, tip);
    return cmd;
  }

  /** 錘身被旁邊的高處架住時,改去敲那塊高處,不會懸著空敲 */
  private free(w: World, tip: Vec3) {
    const s = w.breaker;
    this.stuck = this.down && !s.touching && Math.abs(s.vel.boom) < 0.01 ? this.stuck + 1 : 0;
    if (this.stuck < 30) return;
    let best: Vec3 | null = null;
    for (let k = 0; k < 24; k++) {
      const a = (k * Math.PI) / 6, d = k < 12 ? 0.4 : 0.7, x = tip.x + Math.sin(a) * d, z = tip.z + Math.cos(a) * d, y = w.terrain.hardAt(x, z);
      if (!best || y > best.y) best = { x, y, z };
    }
    this.spot = this.within(w, { ...best!, truck: false }); this.down = false; this.stuck = 0;
  }

  /** 收進手臂搆得到的範圍 */
  private within(w: World, aim: Aim): Aim | null {
    const s = w.breaker, q = worldToBody(s, aim), d = Math.hypot(q.w, q.r);
    if (d < 1.5) return this.spot;
    const k = clamp(d, NEAR, FAR) / d, at = k === 1 ? aim : toWorld({ ...s, swing: 0 }, q.w * k, 0, q.r * k);
    return { x: at.x, z: at.z, y: w.terrain.heightAt(at.x, at.z), truck: false };
  }
  /** 轉過去的途中,釺尖要抬多高才不會碰到山丘與其他機具(車身座標) */
  private clearance(w: World, off: number, r: number): number {
    const s = w.breaker, now = armPose(s, w.p.breaker).tip.r, n = Math.max(2, Math.ceil(Math.abs(off) / 0.12));
    let y = -99;
    for (let i = 0; i <= n; i++) {
      const u = i / n, q = toWorld({ ...s, swing: s.swing + off * u }, 0, 0, now + (r - now) * u), local = (h: number) => worldToBody(s, { ...q, y: h }).y;
      if (i < n && (Math.abs(off) > 0.08 || Math.abs(r - now) > 0.4)) y = Math.max(y, local(w.terrain.heightAt(q.x, q.z)) + 0.6);
      for (const v of VEHICLES) if (v !== 'breaker' && Math.hypot(w[v].x - q.x, w[v].z - q.z) < 4.2) y = Math.max(y, local(w[v].y + 3.2) + 0.7);
    }
    return y;
  }
}
