import type { Params } from '../config/params';
import { clamp } from './chassis';
import type { Terrain } from './terrain';

/** 場上可吊的物件。kind 0 水管、1 鋼梁;x,y,z 為中心,heading 為長軸方向,slope 為長軸前端每公尺抬高多少。 */
export interface Cargo { kind: number; x: number; y: number; z: number; heading: number; slope: number; vx: number; vy: number; vz: number }
/** half 半長、radius 圓角半徑、flat 平頂的半寬、tall 平頂離中心的高度(不含 radius)、grip 側向坡度超過多少會滾下去 */
export interface Shape { half: number; radius: number; flat: number; tall: number; grip: number }
/** 會推開或擋住吊物的機具部位;ball 為鏟斗之類可動的部分 */
export interface Body { x: number; z: number; radius: number; base: number; top: number; ball: boolean; /** 還立著的牆 */ wall?: boolean }
/** 某個位置的支撐情形:最低能放多低、那時的斜度,以及被擋住多深 */
interface Fit { y: number; slope: number; bump: number; s: number[]; h: number[]; /** 架在另一支平行的水管上,放不穩 */ round: boolean }

/** 高出這麼多以內可以直接滑上去,再高就算擋住 */
const STEP = 0.3;
/** 長軸上量地面高度的位置 */
const ALONG = [-1, -0.5, 0, 0.5, 1];
const EASE = 1e-6;
export const HOOK: Shape = { half: 0, radius: 0.28, flat: 0, tall: 0, grip: 9 };
export const shapeOf = (c: Pick<Cargo, 'kind'>, p: Params): Shape => (c.kind === 1 ? p.cargo.beam : p.cargo.pipe);
/** 中心到頂面的高度 */
export const rise = (s: Shape) => s.radius + s.tall;

/** 兩條水平線段最接近處,各在自己長軸上的位置 */
function nearest(ax: number, az: number, ah: number, al: number, bx: number, bz: number, bh: number, bl: number): [number, number] {
  const ux = Math.sin(ah), uz = Math.cos(ah), vx = Math.sin(bh), vz = Math.cos(bh), dx = ax - bx, dz = az - bz;
  const b = ux * vx + uz * vz, d = ux * dx + uz * dz, e = vx * dx + vz * dz, den = 1 - b * b;
  const s = den > 1e-6 ? clamp((b * e - d) / den, -al, al) : clamp(-d, -al, al), t = clamp(b * s + e, -bl, bl);
  return [clamp(b * t - d, -al, al), t];
}

/** 場上全部的吊物:落下、疊放、滾落,被機具推開,以及被吊鉤帶著走。只移動吊物,不影響機具與土。 */
export class Yard {
  items: Cargo[] = [];
  /** 上一步的地形變動次數;沒有變動、也沒有東西在動時不必計算 */ private seen = -1;
  private busy = true;
  /** 上一步吊著的編號 */ private lifted = -1;
  /** 沒有外力之後過了幾秒,與吊著的那件上一步的位置 */ private quiet = 0; private spot = { x: 0, y: 0, z: 0 };
  /** 各機具部位上次算作移動時的位置 */ private parked: { x: number; z: number; base: number; top: number }[] = [];
  constructor(readonly params: Params, private terrain: Terrain & { changes: number }, private clank: (at: Cargo, power: number) => void) { this.reset(); }

  private get p() { return this.params; }

  /** 開場的堆放位置 */
  reset() {
    const { pipe, beam } = this.p.cargo; this.items = [];
    for (const [kind, spots] of [[0, pipe.start], [1, beam.start]] as const) for (const [x, z, heading] of spots) {
      const c: Cargo = { kind, x, y: 99, z, heading, slope: 0, vx: 0, vy: 0, vz: 0 }, fit = this.fit(-1, shapeOf(c, this.p), c, c.x, c.z, c.heading);
      c.y = fit.y; c.slope = fit.slope; this.items.push(c);
    }
    this.busy = true; this.quiet = 0;
  }
  load(items: Cargo[]) { this.items = items.map((c) => ({ ...c })); this.busy = true; this.seen = -1; this.quiet = 0; }

  /** 各取樣點的地面要求的高度;已經埋在土裡的部分不往上頂 */
  private floor(a: Shape, c: { x: number; y: number; z: number; heading: number; slope: number }, x: number, z: number, heading: number) {
    const at = (px: number, pz: number, h: number, s: number) => this.terrain.heightAt(px + Math.sin(h) * s, pz + Math.cos(h) * s) + rise(a);
    return ALONG.map((k) => { const s = k * a.half, deep = at(c.x, c.z, c.heading, s) - (c.y + s * c.slope); return at(x, z, heading, s) - (deep > EASE ? deep : 0); });
  }

  /** 把 c 移到 (x, z, heading) 時的支撐情形。self 為自己的編號,skip 為不計的編號 */
  fit(self: number, a: Shape, c: { x: number; y: number; z: number; heading: number; slope: number }, x: number, z: number, heading: number, bodies: readonly Body[] = [], skip = -1): Fit {
    const s: number[] = [], h: number[] = [], top: number[] = [], fx = Math.sin(heading), fz = Math.cos(heading), line = (at: number) => c.y + at * c.slope;
    let bump = 0;
    const rest = (at: number, need: number) => { const over = need - line(at); if (over > STEP) bump = Math.max(bump, over); s.push(at); h.push(over > STEP ? line(at) : need); };
    this.floor(a, c, x, z, heading).forEach((need, i) => rest(ALONG[i] * a.half, need));
    this.items.forEach((o, i) => {
      if (i === self || i === skip) return;
      const b = shapeOf(o, this.p);
      if (Math.hypot(o.x - x, o.z - z) > a.half + b.half + 1.5) return;
      const ox = Math.sin(o.heading), oz = Math.cos(o.heading), same = Math.abs(fx * ox + fz * oz), wide = b.flat + a.flat * same, reach = a.radius + b.radius;
      // 同一對只由低的撐高的;互相撐會一直往上爬。吊鉤(-1)沒有這個問題
      const under1 = self >= 0 && !this.above(self, i);
      const spots = [nearest(x, z, heading, a.half, o.x, o.z, o.heading, b.half)[0], -a.half, a.half];
      // 兩件斜度不同時,最靠近的地方不在交叉點正上方,前後也要看
      if (Math.abs(c.slope - o.slope * (fx * ox + fz * oz)) > 0.03) for (const e of [-1.6, -1.1, -0.7, -0.35, 0.35, 0.7, 1.1, 1.6]) if (Math.abs(spots[0] + e) < a.half) spots.push(spots[0] + e);
      // 對方兩端落在自己長軸上的位置
      for (const e of [-1, 1]) { const at = (o.x + ox * e * b.half - x) * fx + (o.z + oz * e * b.half - z) * fz; if (Math.abs(at) < a.half) spots.push(at); }
      for (const at of spots) {
        const px = x + fx * at, pz = z + fz * at, t = clamp((px - o.x) * ox + (pz - o.z) * oz, -b.half, b.half), gap = Math.max(0, Math.hypot(px - o.x - ox * t, pz - o.z - oz * t) - wide);
        if (gap >= reach) continue;
        const tall = a.tall + b.tall + Math.sqrt(reach * reach - gap * gap), under = o.y + t * o.slope, dy = line(at) - under;
        if (tall - Math.abs(dy) > STEP) bump = Math.max(bump, tall - Math.abs(dy)); else if (dy > 0 && !under1) { if (!a.flat && !b.flat && same > 0.9) top.push(s.length); s.push(at); h.push(under + tall); }
      }
    });
    for (const b of bodies) {
      const at = clamp((b.x - x) * fx + (b.z - z) * fz, -a.half, a.half);
      if (Math.hypot(b.x - x - fx * at, b.z - z - fz * at) < b.radius + a.radius + a.flat && line(at) + rise(a) > b.base) rest(at, b.top + rise(a));
    }
    // 重心兩側各取一個支撐點,連線在重心處最高的那一對就是平衡位置
    let y = -Infinity, lo = -Infinity, hi = Infinity;
    for (let i = 0; i < s.length; i++) for (let j = 0; j < s.length; j++) if (s[i] <= 0 && s[j] >= 0) y = Math.max(y, s[j] - s[i] < 1e-9 ? Math.max(h[i], h[j]) : (h[i] * s[j] - h[j] * s[i]) / (s[j] - s[i]));
    for (let i = 0; i < s.length; i++) if (s[i] > 1e-9) lo = Math.max(lo, (h[i] - y) / s[i]); else if (s[i] < -1e-9) hi = Math.min(hi, (h[i] - y) / s[i]);
    const slope = clamp(clamp(0, Math.min(lo, hi), Math.max(lo, hi)), -0.9, 0.9);
    return { y, slope, bump, s, h, round: top.some((i) => h[i] - s[i] * slope > y - 0.01) };
  }
  /** 兩件最靠近處,i 是不是在 j 上面。兩個方向問到的答案一定相反 */
  private above(i: number, j: number): boolean {
    if (i > j) return !this.above(j, i);
    const c = this.items[i], o = this.items[j], [s, t] = nearest(c.x, c.z, c.heading, shapeOf(c, this.p).half, o.x, o.z, o.heading, shapeOf(o, this.p).half);
    return c.y + s * c.slope > o.y + t * o.slope;
  }
  /** 直接壓在第 i 件上面的物件 */
  onTop(i: number): number[] {
    const c = this.items[i], a = shapeOf(c, this.p);
    return this.items.flatMap((o, j) => {
      if (j === i || !this.above(j, i)) return [];
      const b = shapeOf(o, this.p), [s, t] = nearest(c.x, c.z, c.heading, a.half, o.x, o.z, o.heading, b.half), same = Math.abs(Math.cos(c.heading - o.heading)), reach = a.radius + b.radius;
      const gap = Math.max(0, Math.hypot(c.x + Math.sin(c.heading) * s - o.x - Math.sin(o.heading) * t, c.z + Math.cos(c.heading) * s - o.z - Math.cos(o.heading) * t) - b.flat - a.flat * same);
      return gap < reach * 0.95 && o.y + t * o.slope - c.y - s * c.slope < a.tall + b.tall + reach + 0.1 ? [j] : [];
    });
  }
  /** 第 i 件上面整疊的物件 */
  pile(i: number): Set<number> {
    const all = new Set<number>(), add = (k: number) => { for (const j of this.onTop(k)) if (j !== i && !all.has(j)) { all.add(j); add(j); } };
    add(i); return all;
  }
  /** 維持目前斜度時,最低能放到多低 */
  private touch = (f: Fit, slope: number) => { let y = -Infinity; for (let i = 0; i < f.s.length; i++) y = Math.max(y, f.h[i] - f.s[i] * slope); return y; };

  /** 沒被吊著的物件各走一步。held 為吊著的編號 */
  step(dt: number, bodies: readonly Body[], held: number): void {
    const before = this.items.map(({ x, z, heading }) => ({ x, z, heading })), { pushed, stirred } = this.push(bodies, dt), { changes } = this.terrain;
    if (!pushed && !stirred && !this.busy && changes === this.seen && held < 0 && this.lifted < 0) return;
    // 好幾件卡在窄坑裡時會一直微微互推;沒有外力 20 秒後就讓它們停住，靠著停好的機具不算外力
    const h = this.items[held], far = !!h && Math.hypot(h.x - this.spot.x, h.y - this.spot.y, h.z - this.spot.z) > 0.2;
    if (far) this.spot = { x: h.x, y: h.y, z: h.z };
    if (stirred || changes !== this.seen || held !== this.lifted || far) this.quiet = 0; else this.quiet += dt;
    if (this.quiet > 20) { this.busy = false; return; }
    this.lifted = held;
    this.seen = changes; this.busy = this.separate(held) || pushed;
    if (this.busy) this.items.forEach((c, i) => this.climb(c, before[i]));
    this.items.forEach((c, i) => {
      if (i === held) return;
      const a = shapeOf(c, this.p), was = { ...c }, limit = this.p.world.size / 2 - 4;
      c.x = clamp(c.x + c.vx * dt, -limit, limit); c.z = clamp(c.z + c.vz * dt, -limit, limit);
      let f = this.fit(i, a, was, c.x, c.z, c.heading);
      if (f.bump && (c.vx || c.vz)) { c.x = was.x; c.z = was.z; c.vx = c.vz = 0; f = this.fit(i, a, was, c.x, c.z, c.heading); }
      const down = c.y - this.touch(f, c.slope) < 0.02;
      // 被土蓋過一部分的不會再滾動或滑動
      const covered = [-0.5, 0, 0.5].some((k) => this.terrain.heightAt(c.x + Math.sin(c.heading) * k * a.half, c.z + Math.cos(c.heading) * k * a.half) > c.y + k * a.half * c.slope - a.tall - a.radius * 0.3);
      if (down) {
        // 側向太陡就滾下去;太斜就沿長軸滑下去
        c.vx = c.vz = 0;
        const e = 0.015, grip = f.round ? 0.02 : a.grip, wx = Math.cos(c.heading), wz = -Math.sin(c.heading), high = (d: number) => this.fit(i, a, was, c.x + wx * d, c.z + wz * d, c.heading).y, tilt = (high(e) - high(-e)) / (2 * e);
        const roll = !covered && Math.abs(tilt) > grip ? -Math.sign(tilt) * Math.min(1.5, Math.abs(tilt)) * dt : 0, slip = !covered && Math.abs(f.slope) > 0.7 ? -Math.sign(f.slope) * dt : 0;
        if (roll || slip) {
          const x = clamp(c.x + wx * roll + Math.sin(c.heading) * slip, -limit, limit), z = clamp(c.z + wz * roll + Math.cos(c.heading) * slip, -limit, limit), g = this.fit(i, a, was, x, z, c.heading);
          if (!g.bump) { c.x = x; c.z = z; f = g; }
        }
        const turn = f.slope - c.slope; c.slope = Math.abs(turn) < 1e-5 ? f.slope : c.slope + clamp(turn, -1.2 * dt, 1.2 * dt);
      }
      const low = this.touch(f, c.slope);
      c.vy -= this.p.soil.gravity * dt;
      const y = c.y + c.vy * dt;
      if (y <= low) {
        if (c.vy < -0.8) this.clank(c, Math.min(1, -c.vy / 7));
        // 被推到別的物件上時慢慢爬上去;地面則要立刻跟上,否則會被當成埋著
        const soil = Math.max(...ALONG.map((_, k) => f.h[k] - f.s[k] * c.slope));
        c.y = Math.min(low, Math.max(was.y + 3 * dt, soil)); c.vy = 0;
      } else c.y = y;
      if (Math.abs(c.x - was.x) + Math.abs(c.y - was.y) + Math.abs(c.z - was.z) + Math.abs(c.slope - was.slope) > 1e-7) this.busy = true;
      else Object.assign(c, was, { vx: 0, vy: 0, vz: 0 });
    });
  }

  /** 被推到別處時,跟著地面抬高,不會鑽進坡裡;遇到推不上去的陡壁就留在原地 */
  private climb(c: Cargo, was: { x: number; z: number; heading: number }) {
    if (c.x === was.x && c.z === was.z && c.heading === was.heading) return;
    const a = shapeOf(c, this.p), needs = this.floor(a, { ...c, ...was }, c.x, c.z, c.heading), over = Math.max(...needs.map((need, i) => need - c.y - ALONG[i] * a.half * c.slope));
    if (over > STEP) Object.assign(c, was); else if (over > 0) c.y += over;
  }

  /** 機具碰到吊物就把它推開,機具本身不受阻;牆推回的力道要大過機具,吊物才不會被推穿。pushed 為有沒有推到，stirred 為附近有沒有機具在移動 */
  private push(bodies: readonly Body[], dt: number): { pushed: boolean; stirred: boolean } {
    let pushed = false, stirred = false;
    const moving = bodies.map((b, i) => {
      const w = this.parked[i]; if (w && Math.abs(b.x - w.x) + Math.abs(b.z - w.z) + Math.abs(b.base - w.base) + Math.abs(b.top - w.top) < 1e-3) return false;
      // 開走或被拉走也算，夾住的吊物要重新鬆開
      stirred ||= this.items.some((c) => [b, w ?? b].some((at) => Math.hypot(at.x - c.x, at.z - c.z) < shapeOf(c, this.p).half + b.radius + 1));
      this.parked[i] = { x: b.x, z: b.z, base: b.base, top: b.top }; return true;
    }), asleep = this.quiet > 20;
    const limit = this.p.world.size / 2 - 4;
    for (const c of this.items) {
      const a = shapeOf(c, this.p);
      for (const [i, b] of bodies.entries()) {
        if (asleep && !moving[i]) continue;
        if (Math.hypot(b.x - c.x, b.z - c.z) > a.half + b.radius + 1) continue;
        const fx = Math.sin(c.heading), fz = Math.cos(c.heading), s = clamp((b.x - c.x) * fx + (b.z - c.z) * fz, -a.half, a.half), y = c.y + s * c.slope;
        // 埋到與地面齊平的可以開過去;高過機具的碰不到
        if (y + rise(a) < b.base + 0.15 || y - rise(a) > b.top - 0.05) continue;
        let nx = c.x + fx * s - b.x, nz = c.z + fz * s - b.z, d = Math.hypot(nx, nz);
        const over = b.radius + a.radius + a.flat - d;
        if (over <= 1e-4) continue;
        if (d < 1e-3) { nx = fz; nz = -fx; d = 1; }
        nx /= d; nz /= d;
        const arm = s * (nx * fz - nz * fx), inertia = (a.half * a.half) / 3, k = Math.min(over, (b.wall ? 40 : b.ball ? 3 : 10) * dt) / (1 + (arm * arm) / inertia);
        c.x = clamp(c.x + nx * k, -limit, limit); c.z = clamp(c.z + nz * k, -limit, limit); c.heading += (k * arm) / inertia; pushed = true;
      }
    }
    return { pushed, stirred };
  }

  /** 被推到互相重疊的物件往兩旁分開 */
  private separate(held: number): boolean {
    let any = false;
    for (let i = 0; i < this.items.length; i++) for (let j = i + 1; j < this.items.length; j++) {
      const m = this.items[i], n = this.items[j], a = shapeOf(m, this.p), b = shapeOf(n, this.p);
      if (i === held || j === held || Math.hypot(m.x - n.x, m.z - n.z) > a.half + b.half + 1) continue;
      const [s, t] = nearest(m.x, m.z, m.heading, a.half, n.x, n.z, n.heading, b.half), same = Math.abs(Math.cos(m.heading - n.heading));
      const dx = m.x + Math.sin(m.heading) * s - n.x - Math.sin(n.heading) * t, dz = m.z + Math.cos(m.heading) * s - n.z - Math.cos(n.heading) * t, d = Math.hypot(dx, dz), wide = b.flat + a.flat * same, reach = a.radius + b.radius;
      const dy = Math.abs(m.y + s * m.slope - n.y - t * n.slope), gap = Math.max(0, d - wide), hs = a.tall + b.tall;
      if (gap >= reach || hs + Math.sqrt(reach * reach - gap * gap) - dy <= STEP) continue;
      const apart = wide + Math.sqrt(Math.max(0, reach * reach - Math.max(0, dy - hs) ** 2)) + 1e-3 - d, k = clamp(apart / 2, 0, 0.1);
      const nx = d > 1e-3 ? dx / d : Math.cos(m.heading), nz = d > 1e-3 ? dz / d : -Math.sin(m.heading);
      const limit = this.p.world.size / 2 - 4;
      m.x = clamp(m.x + nx * k, -limit, limit); m.z = clamp(m.z + nz * k, -limit, limit); n.x = clamp(n.x - nx * k, -limit, limit); n.z = clamp(n.z - nz * k, -limit, limit); any = true;
    }
    return any;
  }

  /** 吊鉤掛得到的物件;why 為掛不到的原因 */
  near(hook: { x: number; y: number; z: number }): { index: number; why: '' | 'far' | 'buried' } {
    const { grab } = this.p.crane.hook;
    let index = -1, best = Infinity, buried = false;
    this.items.forEach((c, i) => {
      const flat = Math.hypot(c.x - hook.x, c.z - hook.z), up = hook.y - c.y - rise(shapeOf(c, this.p));
      if (flat > grab.flat) return;
      const soil = this.terrain.heightAt(c.x, c.z);
      if (soil > c.y + rise(shapeOf(c, this.p)) + 0.25) { buried ||= hook.y - soil < grab.up; return; }
      if (up < -0.6 || up > grab.up) return;
      const far = flat + Math.abs(up) * 0.5; if (far < best) { best = far; index = i; }
    });
    return { index, why: index >= 0 ? '' : buried ? 'buried' : 'far' };
  }
  /** 這塊長方形範圍裡有沒有露出地面的吊物 */
  within(at: { x: number; z: number }, heading: number, long: number, wide: number): boolean {
    const fx = Math.sin(heading), fz = Math.cos(heading);
    return this.items.some((c) => {
      const a = shapeOf(c, this.p); if (this.terrain.heightAt(c.x, c.z) > c.y + rise(a)) return false;
      for (let k = -1; k <= 1; k += 0.1) { const dx = c.x + Math.sin(c.heading) * k * a.half - at.x, dz = c.z + Math.cos(c.heading) * k * a.half - at.z; if (Math.abs(dx * fx + dz * fz) < long + a.radius && Math.abs(dx * fz - dz * fx) < wide + a.radius) return true; }
      return false;
    });
  }
  /** 正下方有沒有機具 */
  overMachine(c: Cargo, bodies: readonly Body[]): boolean {
    const a = shapeOf(c, this.p), fx = Math.sin(c.heading), fz = Math.cos(c.heading);
    return bodies.some((b) => { const s = clamp((b.x - c.x) * fx + (b.z - c.z) * fz, -a.half, a.half); return !b.ball && Math.hypot(b.x - c.x - fx * s, b.z - c.z - fz * s) < b.radius + a.radius + a.flat; });
  }
  /** 附近平行物件的方向與 heading 的差;沒有就傳回 0。放下時會慢慢轉正對齊 */
  align(self: number): number {
    const c = this.items[self]; let best = 1.8, turn = 0;
    this.items.forEach((o, i) => {
      if (i === self || c.y - o.y > 2.6 || c.y - o.y < -0.3) return;
      const side = Math.abs((c.x - o.x) * Math.cos(o.heading) - (c.z - o.z) * Math.sin(o.heading)), off = Math.atan(Math.tan(o.heading - c.heading));
      if (side < best && Math.abs(off) < 0.6 && Math.hypot(c.x - o.x, c.z - o.z) < 4) { best = side; turn = off; }
    });
    return turn;
  }

  /**
   * 吊鉤帶著物件走一步。hook 為新的吊鉤位置,hang 為繃緊時物件中心在吊鉤下方多遠,turn 為這一步要轉的角度。
   * 回傳是否被擋住、是否放在東西上(吊索鬆了)。
   */
  carry(i: number, hook: { x: number; y: number; z: number }, moved: { x: number; z: number }, hang: number, turn: number, dt: number, bodies: readonly Body[]): { blocked: boolean; slack: boolean } {
    const c = this.items[i], a = shapeOf(c, this.p), was = { ...c }, limit = this.p.world.size / 2 - 4, want = hook.y - hang, before = this.fit(i, a, c, c.x, c.z, c.heading, bodies), slack = want < c.y - 1e-3;
    const dx = hook.x - c.x, dz = hook.z - c.z, d = Math.hypot(dx, dz);
    let mx = 0, mz = 0, blocked = false;
    if (!slack) { const k = 1 - Math.exp(-3 * dt); mx = moved.x + (dx - moved.x) * k; mz = moved.z + (dz - moved.z) * k; }
    else if (d > 1) { const k = Math.min(d - 1, Math.hypot(moved.x, moved.z) + 2 * dt) / d; mx = dx * k; mz = dz * k; }
    const free = (x: number, z: number, h: number) => { const f = this.fit(i, a, c, x, z, h, bodies); return f.bump > before.bump + 1e-6 || Math.max(Math.abs(x), Math.abs(z)) > limit ? null : f; };
    let f = before;
    const go = free(c.x + mx, c.z + mz, c.heading);
    if (go) { c.x += mx; c.z += mz; f = go; } else blocked = true;
    if (turn && !slack) { const g = free(c.x, c.z, c.heading + turn); if (g) { c.heading += turn; f = g; } }
    const down = want < this.touch(f, c.slope) + 0.01, aim = (down ? f.slope : 0) - c.slope;
    c.slope += clamp(aim, -1.2 * dt, 1.2 * dt);
    const low = this.touch(f, c.slope);
    if (want <= low && was.y > low + 1e-4 && was.vy < -0.25) this.clank(c, Math.min(0.5, -was.vy / 5));
    c.y = Math.max(want, low, c.y - 6 * dt); c.vy = (c.y - was.y) / dt; c.vx = c.vz = 0;
    return { blocked, slack: c.y > want + 0.02 };
  }
}
