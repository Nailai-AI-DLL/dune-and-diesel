import { rise, shapeOf, type Yard } from '../sim/cargo';
import { clamp, worldToBody, type Vec3 } from '../sim/chassis';
import { bodies } from '../sim/collide';
import { idleCraneCommand, type CraneCommand } from '../sim/command';
import { boomTip } from '../sim/crane';
import { findAim, toward, wrap, type Aim, type World } from './simple';

/** 吊鉤離迴轉中心的最近與最遠距離 */
const NEAR = 4.4, FAR = 15;
/** 移動時吊鉤或吊物下緣離途中最高處多遠 */
const OVER = 1;
/** 對準到這個距離、晃動小於這個速度才往下放 */
const CLOSE = 0.22, CALM = 0.3;
/** 消除晃動的力道 */
const STEADY = 1;
export interface CraneWorld extends World { yard: Yard }
/** 游標指的地方;item 為指到的吊物,-1 為地面 */
export interface CraneAim extends Aim { item: number }

/** 從鏡頭往游標方向找吊物;都沒指到就是地面。held 為吊著的那件,略過不算 */
export function findCargo(w: CraneWorld, from: Vec3, dir: Vec3): CraneAim | null {
  const ground = findAim(w, from, dir), far = ground ? Math.hypot(ground.x - from.x, ground.y - from.y, ground.z - from.z) + 1 : 160;
  let best: CraneAim | null = null, near = far;
  w.yard.items.forEach((c, item) => {
    if (item === w.crane.held) return;
    // 射線與長軸最接近的地方;判定範圍比實際大一些,遠處也點得到
    const a = shapeOf(c, w.p), k = Math.hypot(1, c.slope), u = { x: Math.sin(c.heading) / k, y: c.slope / k, z: Math.cos(c.heading) / k }, d = { x: from.x - c.x, y: from.y - c.y, z: from.z - c.z };
    const b = dir.x * u.x + dir.y * u.y + dir.z * u.z, p = dir.x * d.x + dir.y * d.y + dir.z * d.z, q = u.x * d.x + u.y * d.y + u.z * d.z, den = 1 - b * b;
    const s = clamp(den > 1e-6 ? (q - b * p) / den : 0, -a.half, a.half), t = b * s - p;
    if (t <= 0 || t >= near) return;
    const gap = Math.hypot(from.x + dir.x * t - c.x - u.x * s, from.y + dir.y * t - c.y - u.y * s, from.z + dir.z * t - c.z - u.z * s);
    if (gap > rise(a) + 0.12 + t * 0.006) return;
    // 要疊上去時以指到的那一側為準,才放得進兩支水管中間
    const side = w.crane.held < 0 ? 0 : clamp((from.x + dir.x * t - c.x) * u.z - (from.z + dir.z * t - c.z) * u.x, -a.radius - a.flat, a.radius + a.flat);
    near = t; best = { x: c.x + u.z * side, y: c.y + rise(a), z: c.z - u.x * side, truck: false, item };
  });
  // 上面還壓著別件時,改吊最上面那件
  if (best && w.crane.held < 0) {
    const pile = [...w.yard.pile((best as CraneAim).item)].filter((i) => !w.yard.onTop(i).length);
    if (pile.length) { const item = pile[0], c = w.yard.items[item]; best = { x: c.x, y: c.y + rise(shapeOf(c, w.p)), z: c.z, truck: false, item }; }
  }
  return best ?? (ground && { ...ground, item: -1 });
}

/**
 * 吊車的滑鼠簡易模式:吊鉤停在安全高度跟著游標;點吊物就下去掛上再抬起,吊著時點地面或別的吊物就放下鬆鉤。
 * 只產生一般操作指令,不改變機具能力。
 */
export class CraneHand {
  phase: 'follow' | 'grab' | 'place' | 'rise' = 'follow';
  /** 目前瞄準的位置,已限制在搆得到的範圍 */ spot: CraneAim | null = null;
  /** 右鍵要求再轉的角度 */ private turn = 0;
  /** 一直對不準、這次動作已花的秒數 */ private time = 0; private spent = 0; private last = 0; private failed = false;
  get busy() { return this.phase === 'grab' || this.phase === 'place'; }
  reset() { this.phase = 'follow'; this.spot = null; this.turn = this.time = this.spent = 0; this.failed = false; }
  /** 一直對不準而放棄,取用一次 */
  takeFailure() { const f = this.failed; this.failed = false; return f; }

  /** 點左鍵。傳回做不到的原因 */
  press(w: CraneWorld, aim: CraneAim | null): 'far' | 'reach' | null {
    if (!aim || this.phase === 'grab' || this.phase === 'place') return null;
    if (w.crane.held < 0 && aim.item < 0) return 'far';
    if (!this.inside(w, aim)) return 'reach';
    this.spot = aim; this.phase = w.crane.held < 0 ? 'grab' : 'place'; this.time = this.spent = 0;
    return null;
  }
  /** 點右鍵:把吊著的物件轉 45 度 */
  spin(w: CraneWorld) { if (w.crane.held >= 0) this.turn += Math.PI / 4; }

  command(w: CraneWorld, aim: CraneAim | null, keys: ReadonlySet<string>, dt: number): CraneCommand {
    const s = w.crane, cfg = w.p.crane, cmd = idleCraneCommand(), axis = (pos: string, neg: string) => (keys.has(pos) ? 1 : 0) - (keys.has(neg) ? 1 : 0);
    cmd.drive = axis('KeyW', 'KeyS'); cmd.steer = axis('KeyA', 'KeyD'); cmd.brake = !cmd.drive;
    const item = s.held >= 0 ? w.yard.items[s.held] : null, moved = item ? item.heading - this.last : 0;
    if (item) {
      this.last = item.heading;
      if (Math.abs(this.turn) > 0.01) { cmd.spin = toward(0, this.turn, 3); this.turn -= clamp(moved, -0.05, 0.05); } else this.turn = 0;
    } else this.turn = 0;
    // 開車時放棄下放,收回到安全高度
    if (cmd.drive || cmd.steer) { this.phase = 'follow'; this.spot = null; cmd.hoist = toward(s.hookY, this.safe(w, s.hookX, s.hookZ), 1.5); return cmd; }
    if (this.phase === 'follow' && aim) this.spot = this.within(w, aim);
    const spot = this.spot;
    if (!spot) return cmd;
    // 吊物可能被別台推開,掛鉤途中跟著它
    if (this.phase === 'grab' && spot.item >= 0) { const c = w.yard.items[spot.item]; spot.x = c.x; spot.z = c.z; spot.y = c.y + rise(shapeOf(c, w.p)); }

    const q = worldToBody(s, spot), R = Math.hypot(q.w, q.r), off = wrap(Math.atan2(q.w, q.r) - s.swing), miss = Math.hypot(s.hookX - spot.x, s.hookZ - spot.z), calm = Math.hypot(s.vel.x, s.vel.z) < CALM;
    const safe = this.safe(w, spot.x, spot.z), top = safe - s.y + (item ? 0 : 1);
    // 臂端高過吊鉤至少 3 公尺;需要的長度與仰角由此決定
    const dr = R - cfg.boomPivot.r, high = Math.max(top + 3, 8) - cfg.boomPivot.y, long = clamp(Math.hypot(dr, high), cfg.limits.extend.min, cfg.limits.extend.max);
    const angle = clamp(Math.max(Math.atan2(high, dr), Math.acos(clamp(dr / long, -1, 1))), cfg.limits.boom.min, Math.min(cfg.limits.boom.max, Math.acos(clamp(dr / long, -1, 1))));
    const low = safe - s.hookY, down = this.busy && miss < 1.2;
    let want = safe;
    if (down) {
      // 對準且不晃了才往下放;放下途中偏掉就停住等它回來
      if ((miss < CLOSE && calm) || s.slack) want = s.hookY - 1; else want = Math.min(safe, s.hookY);
      this.time = miss < CLOSE && calm ? 0 : this.time + dt;
      const touch = item ? s.slack : s.hookY < spot.y + cfg.hook.grab.up - 0.6 || Math.abs(s.vel.rope) < 0.02 && s.hookY < spot.y + cfg.hook.grab.up;
      if (touch) { if (!this.time || s.slack) { cmd.hook = 1; this.phase = 'rise'; this.time = 0; } want = s.hookY; }
      // 一直對不準:被東西擋住了
      if (this.time > 12) { this.failed = true; this.phase = 'rise'; this.time = 0; }
    }
    if (this.busy && (this.spent += dt) > 40) { this.failed = true; this.phase = 'rise'; this.time = 0; }
    if (this.phase === 'rise' && !cmd.hook) {
      want = safe; if (low < 0.4 || (this.time += dt) > 12) this.phase = 'follow';
      cmd.hoist = toward(s.hookY, want, 1.5); return cmd;
    }
    cmd.hoist = toward(s.hookY, want, 1.5);
    // 還沒升到安全高度前先不轉
    const free = down ? 1 : clamp((OVER - low) / 0.5, 0, 1);
    // 臂端往吊鉤偏的方向跟一點,晃動很快就停
    const tip = boomTip(s, cfg), h = s.heading + s.swing, ex = s.hookX - tip.x, ez = s.hookZ - tip.z, side = ex * Math.cos(h) - ez * Math.sin(h), out = ex * Math.sin(h) + ez * Math.cos(h);
    cmd.swing = clamp(toward(s.swing, s.swing + off, 1.6) + (STEADY * side) / Math.max(R, 3) / cfg.speed.swing, -1, 1) * free; cmd.extend = clamp(toward(s.extend, long, 0.9) + (STEADY * out) / cfg.speed.extend, -1, 1) * free; cmd.boom = toward(s.boom, angle, 4) * free;
    return cmd;
  }

  private inside(w: CraneWorld, at: Vec3) { const q = worldToBody(w.crane, at), d = Math.hypot(q.w, q.r); return d > NEAR - 0.6 && d < FAR + 0.4; }
  /** 收進吊臂搆得到的範圍 */
  private within(w: CraneWorld, aim: CraneAim): CraneAim | null {
    const s = w.crane, dx = aim.x - s.x, dz = aim.z - s.z, d = Math.hypot(dx, dz);
    if (d < 1.5) return this.spot;
    const k = clamp(d, NEAR, FAR) / d;
    return k === 1 ? aim : { x: s.x + dx * k, z: s.z + dz * k, y: w.terrain.heightAt(s.x + dx * k, s.z + dz * k), truck: false, item: -1 };
  }
  /** 轉到 (x, z) 的途中,吊鉤要多高才不會碰到山丘、機具與其他吊物 */
  private safe(w: CraneWorld, x: number, z: number): number {
    const s = w.crane, c = s.held >= 0 ? w.yard.items[s.held] : null, a = c && shapeOf(c, w.p), wide = a ? a.half + 0.4 : 0.6, hang = a ? s.sling + 2 * rise(a) : 0.3;
    const from = Math.atan2(s.hookX - s.x, s.hookZ - s.z), r0 = Math.hypot(s.hookX - s.x, s.hookZ - s.z), off = wrap(Math.atan2(x - s.x, z - s.z) - from), r1 = Math.hypot(x - s.x, z - s.z), n = Math.max(3, Math.ceil((Math.abs(off) * Math.max(r0, r1) + Math.abs(r1 - r0)) / 1.2));
    // 壓在吊物上、會一起升起來的不算障礙
    const all = bodies(w, w.p), riding = s.held >= 0 ? w.yard.pile(s.held) : null; let y = -99;
    for (let i = 0; i <= n; i++) {
      const u = i / n, h = from + off * u, r = r0 + (r1 - r0) * u, px = s.x + Math.sin(h) * r, pz = s.z + Math.cos(h) * r;
      for (const [ox, oz] of [[0, 0], [wide, 0], [-wide, 0], [0, wide], [0, -wide]]) y = Math.max(y, w.terrain.heightAt(px + ox, pz + oz));
      for (const b of all) if (Math.hypot(b.x - px, b.z - pz) < b.radius + wide) y = Math.max(y, b.top);
      w.yard.items.forEach((o, k) => { if (k !== s.held && !riding?.has(k) && Math.hypot(o.x - px, o.z - pz) < wide + w.p.cargo.beam.half) y = Math.max(y, o.y + rise(shapeOf(o, w.p))); });
    }
    return y + hang + OVER;
  }
}
