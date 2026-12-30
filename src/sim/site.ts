import type { Params } from '../config/params';
import { chiselTip, createBreaker, groundDepth, stepBreaker, type BreakerState } from './breaker';
import { shapeOf, Yard, type Body, type Cargo } from './cargo';
import { bodyToWorld, support } from './chassis';
import { bodies, bodiesOf, booms, fleetContacts, VEHICLES, type Fleet, type VehicleName } from './collide';
import { idleBreakerCommand, idleCraneCommand, idleDozerCommand, idleGraderCommand, idleLoaderCommand, idleRollerCommand, idleTankerCommand, idleTruckCommand, idleWreckerCommand, type BreakerCommand, type CraneCommand, type DozerCommand, type ExcavatorCommand, type GraderCommand, type LoaderCommand, type RollerCommand, type TankerCommand, type TruckCommand, type WreckerCommand } from './command';
import { createCrane, plumb, stepCrane, type CraneState, type HookEvent } from './crane';
import { bladeEdge, createDozer, stepDozer, WALL, type DozerState } from './dozer';
import { bucketLip, bucketOpening, createExcavator, eachContact, stepExcavator, type ExcavatorState, type Lip } from './excavator';
import { createGrader, moldboardEdge, stepGrader, type GraderState } from './grader';
import { GRAVEL, SOIL, type Land } from './land';
import { createLoader, loaderLip, stepLoader, type LoaderState } from './loader';
import { findFlatSpot } from './recover';
import { EDITION, Wall, type Block, type WallState } from './rubble';
import { createRoller, drumContact, stepRoller, type RollerState } from './roller';
import { createTanker, stepTanker, type TankerState } from './tanker';
import { DeformableTerrain, type MapSample, type TileSave } from './terrain';
import { bedLevel, bedToWorld, createTruck, stepTruck, toBed, type TruckState } from './truck';
import { createWrecker, hang, stepWrecker, stop, type Ball, type WreckerState } from './wrecker';

export type { VehicleName } from './collide';

/** 空中的一小團土。 */
export interface Clod { id: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; volume: number; mix: number }

/** 這一步發生的事,供聲音與特效使用,不影響模擬。cut 切土、land 落地、bed 落進車斗、slide 坡面滑落、press 鬆土被壓實、hit 破碎錘敲一下、smash 敲碎一處、clank 吊物碰到地面或掛上、crash 水泥受撞或落地、thud 鋼球落地(這三種 volume 為力道 0–1) */
export interface Happening { kind: 'cut' | 'land' | 'bed' | 'slide' | 'press' | 'hit' | 'smash' | 'clank' | 'crash' | 'thud'; x: number; y: number; z: number; volume: number; /** 土質,見 land.ts */ mix: number }

/** 遊戲發佈後才加入的機具,舊存檔裡可能沒有 */
const LATER = ['roller', 'grader', 'tanker', 'breaker', 'crane', 'wrecker'] as const satisfies readonly VehicleName[];

/** 地形以外的工地狀態;地形分塊另存 */
export interface SiteState { map: MapSample; fleet: Fleet; clods: Clod[]; gone: number; dug: number; /** 地面乾燥的刻度;灑水車出現前的存檔沒有 */ dried?: number; /** 吊物;吊車出現前的存檔沒有 */ cargo?: Cargo[]; /** 測試牆與水泥塊;破壞球出現前的存檔沒有 */ wall?: WallState }
/** 欄位與型別都要和 like 相同,數字必須是有限值 */
function sameShape(v: unknown, like: object): boolean {
  if (!v || typeof v !== 'object') return false;
  return Object.entries(like).every(([k, want]) => {
    const got = (v as Record<string, unknown>)[k];
    return typeof want === 'object' ? sameShape(got, want) : typeof want === 'number' ? Number.isFinite(got) : typeof got === typeof want;
  });
}

/** 存檔裡的牆能不能用 */
function soundWall(w: WallState, half: number): boolean {
  const like: Block = { kind: 0, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 0, hx: 0, hy: 0, hz: 0, fixed: true, wear: 0, cuts: 0, asleep: false };
  return sameShape(w, { at: { x: 0, y: 0, z: 0, heading: 0 } }) && Array.isArray(w.blocks) && w.blocks.length <= 500 && Math.abs(w.at.x) < half && Math.abs(w.at.z) < half && Math.abs(w.at.y) < 100 && Math.abs(w.at.heading) < 100
    && w.blocks.every((b) => sameShape(b, like) && [0, 1, 2, 3].includes(b.kind)
    && Math.abs(b.x) < half && Math.abs(b.z) < half && Math.abs(b.y) < 100 && [b.hx, b.hy, b.hz].every((h) => h > 0.005 && h < 3) && b.wear >= 0 && b.wear < 1000 && b.cuts >= 0 && b.cuts <= 20
    && Math.abs(Math.hypot(b.qx, b.qy, b.qz, b.qw) - 1) < 0.01)
    // 拆掉只會變少,總體積不會超過完整的建物太多
    && w.blocks.reduce((v, b) => v + 8 * b.hx * b.hy * b.hz, 0) < 90;
}
/** 鋼球撞到機具就彈開;回傳撞上去的速度 */
function bounce(b: Ball, bodies: readonly Body[]): number {
  let hard = 0;
  for (const d of bodies) {
    const dx = b.x - d.x, dz = b.z - d.z, flat = Math.hypot(dx, dz);
    if (flat > d.radius + b.radius || b.y - b.radius > d.top || b.y + b.radius < d.base) continue;
    const side = flat - d.radius, up = b.y > d.top ? b.y - d.top : b.y < d.base ? b.y - d.base : 0, out = Math.hypot(Math.max(side, 0), up), l = flat || 1;
    if (out >= b.radius) continue;
    // 在外側時沿最近點推開;已經在裡面就往旁邊推
    const n = out > 1e-6 ? { x: (dx / l) * Math.max(side, 0) / out, y: up / out, z: (dz / l) * Math.max(side, 0) / out } : { x: flat ? dx / l : 1, y: 0, z: dz / l }, deep = out > 1e-6 ? b.radius - out : b.radius - side;
    hard = Math.max(hard, -(b.vx * n.x + b.vy * n.y + b.vz * n.z));
    const k = Math.min(deep, 0.1); b.x += n.x * k; b.y += n.y * k; b.z += n.z * k; stop(b, n, { x: 0, y: 0, z: 0 }, 0.2);
  }
  return hard;
}
/** 逐點走過一條橫線掃過的範圍,間距小於半格,快速移動也不會漏。v 為 0 在左端、1 在右端。 */
function strip(from: Lip, to: Lip, gap: number, visit: (x: number, y: number, z: number, v: number) => void): void {
  const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
  const across = Math.max(1, Math.ceil(dist(to.left, to.right) / gap));
  const steps = Math.max(1, Math.ceil(Math.max(dist(from.left, to.left), dist(from.right, to.right)) / gap));
  for (let i = 1; i <= steps; i++) for (let j = 0; j <= across; j++) {
    const u = i / steps, v = j / across;
    const at = (k: 'x' | 'y' | 'z') => (from.left[k] * (1 - v) + from.right[k] * v) * (1 - u) + (to.left[k] * (1 - v) + to.right[k] * v) * u;
    visit(at('x'), at('y'), at('z'), v);
  }
}
/** 把 volume 的土加進容器,土質依體積平均 */
function load(s: { load: number; mix: number }, volume: number, mix: number): void {
  if (volume <= 0) return;
  s.mix = (s.mix * s.load + mix * volume) / (s.load + volume);
  s.load += volume;
}

/** 整個工地:地形、十台機具、測試牆、空中的土、已離場的土。土量在這幾處之間搬移,總和不變。 */
export class Site {
  readonly terrain: DeformableTerrain;
  readonly excavator: ExcavatorState;
  readonly truck: TruckState;
  readonly dozer: DozerState;
  readonly loader: LoaderState;
  readonly roller: RollerState;
  readonly grader: GraderState;
  readonly tanker: TankerState;
  readonly breaker: BreakerState;
  readonly crane: CraneState;
  readonly wrecker: WreckerState;
  /** 測試牆與水泥塊 */ readonly wall: Wall;
  /** 水管與鋼梁 */ readonly yard: Yard;
  /** 最近一次掛鉤或放開的結果,由畫面取用 */ hooked: HookEvent | null = null;
  /** 場外卸土區中心與半邊長 */ readonly zone: { x: number; z: number; half: number };
  /** 在卸土區離場的土量 */ gone = 0;
  clods: Clod[] = [];
  /** 累計挖起的土量 */ dug = 0;
  private nextId = 0;
  private engaged = false;
  /** 挖土機的斗齒正刮著還沒敲碎的岩石 */ scraping = false;
  /** 這一步斗刃翻動的土量,滿斗後繼續推也算 */ private stirred = 0;
  private happenings: Happening[] = [];

  /** land 為開場地形,由卸土區位置產生;省略時為全平、單一土質 */
  constructor(readonly p: Params, cell = p.soil.cell, land?: (size: number, zone: Site['zone']) => Land) {
    this.excavator = createExcavator(p.excavator);
    this.truck = createTruck(p.truck);
    this.dozer = createDozer(p.dozer);
    this.loader = createLoader(p.loader);
    this.roller = createRoller(p.roller);
    this.grader = createGrader(p.grader);
    this.tanker = createTanker(p.tanker);
    this.breaker = createBreaker(p.breaker);
    this.crane = createCrane(p.crane);
    this.wrecker = createWrecker(p.wrecker);
    const half = p.zone.size / 2, away = p.world.size / 2 - p.zone.inset - half;
    this.zone = { x: -away, z: away, half };
    this.terrain = new DeformableTerrain(p.world.size, cell, p.soil, land?.(p.world.size, this.zone));
    this.yard = new Yard(p, this.terrain, (c, power) => this.note('clank', c.x, c.y, c.z, power, 0));
    this.wall = new Wall(p, this.terrain, {
      impact: (x, y, z, power) => this.note('crash', x, y, z, power, GRAVEL),
      crumbs: (at, v, volume, spread) => {
        const r = () => (this.wall.rand() - 0.5) * 2 * spread;
        this.clods.push({ id: this.nextId++, x: at.x, y: Math.max(at.y, this.terrain.heightAt(at.x, at.z) + 0.02), z: at.z, vx: v.x * 0.7 + r(), vy: v.y * 0.7 + Math.abs(r()), vz: v.z * 0.7 + r(), volume, mix: GRAVEL });
      },
    });
    // 只有真正的地圖才有牆;單純測試土壤的小場地沒有
    if (!land) return;
    this.wall.build(p.wall.x, p.wall.z, p.wall.heading);
    // 先站穩再垂下鋼球,開場時球才不會自己晃
    const w = this.wrecker, c = p.wrecker, fit = support(w.x, w.z, w.heading, c.halfLength, c.halfTrack, this.terrain); Object.assign(w, { y: fit.y, pitch: fit.pitch, roll: fit.roll }); hang(w, c);
  }

  /** 地形以外的完整複本 */
  save(): SiteState {
    const { excavator, truck, dozer, loader, roller, grader, tanker, breaker, crane, wrecker } = this;
    return { map: this.terrain.sample(), fleet: structuredClone({ excavator, truck, dozer, loader, roller, grader, tanker, breaker, crane, wrecker }), clods: this.clods.map((c) => ({ ...c })), gone: this.gone, dug: this.dug, dried: this.terrain.dried, cargo: this.yard.items.map((c) => ({ ...c })), wall: this.wall.save() };
  }
  /** 接續存檔。內容不符或損壞時不做任何改變並回傳 false。只能用在剛建立的工地。 */
  load(state: unknown, tiles: readonly unknown[]): boolean {
    const s = state as SiteState, ground = tiles as readonly TileSave[], half = this.p.world.size / 2, like: Omit<Clod, 'id'> = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, volume: 0, mix: 0 };
    const inside = (q: { x: number; z: number }) => Math.abs(q.x) < half && Math.abs(q.z) < half;
    if (!s || typeof s !== 'object' || !Number.isFinite(s.dried ?? 0) || (s.dried ?? 0) < 0 || (s.dried ?? 0) > 1e5 || !this.terrain.fits(s.map, ground, s.dried) || !Number.isFinite(s.gone) || !Number.isFinite(s.dug)) return false;
    // 後來加入的機具,之前的存檔沒有
    const known = VEHICLES.filter((v) => !(LATER as readonly VehicleName[]).includes(v) || (s.fleet && v in s.fleet));
    if (!known.every((v) => sameShape(s.fleet?.[v], this[v]) && inside(s.fleet[v]))) return false;
    if (!Array.isArray(s.clods) || !s.clods.every((c) => sameShape(c, like))) return false;
    // 吊物:件數與種類要和地圖上的相同
    const { items } = this.yard, held = s.fleet.crane?.held ?? -1;
    if (s.cargo !== undefined && !(Array.isArray(s.cargo) && s.cargo.length === items.length && s.cargo.every((c, i) => sameShape(c, items[i]) && c.kind === items[i].kind && inside(c)))) return false;
    if (!Number.isInteger(held) || held < -1 || held >= (s.cargo?.length ?? 0)) return false;
    if (s.wall !== undefined && !soundWall(s.wall, half)) return false;
    this.terrain.load(ground, s.dried);
    for (const v of known) {
      const { vel, ...rest } = structuredClone(s.fleet[v]);
      // 接續時機具都是停著的
      Object.assign(this[v], rest);
      for (const k of Object.keys(vel)) (this[v].vel as Record<string, number>)[k] = 0;
    }
    this.clods = s.clods.map((c) => ({ ...c, id: this.nextId++ }));
    this.gone = s.gone; this.dug = s.dug;
    Object.assign(this.roller, { shaking: false, buzz: 0 });
    Object.assign(this.tanker, { spraying: false, flow: 0, soak: 0 });
    Object.assign(this.breaker, { power: 0, crack: 0, touching: false });
    if (s.cargo) this.yard.load(s.cargo); else this.yard.reset();
    // 先前測試牆的存檔換成現在的建物
    if (s.wall?.edition === EDITION) this.wall.load(s.wall); else this.raise(known);
    for (const v of LATER) if (!known.includes(v)) this.arrive(v);
    return true;
  }

  /** 接續舊存檔時,後來加入的機具第一次出現:起點已被挖開或停著別台機具時,改放到附近的平地 */
  private arrive(name: (typeof LATER)[number]): void {
    const { p, terrain } = this, s = this[name], cfg = p[name], at = support(s.x, s.z, s.heading, cfg.halfLength, cfg.halfTrack, terrain);
    if (Math.abs(terrain.raised(s.x, s.z)) < 0.3 && at.slope < p.recover.maxSlope && at.rough < p.recover.maxRough && this.touching(name)().every((v) => v < -0.5)) return;
    this.recover(name);
  }

  /** 接續沒有建物的舊存檔:原定位置已被挖過或佔用時,在附近找一塊沒動過的平地;都沒有就不放 */
  private raise(known: readonly VehicleName[]): void {
    const { p, terrain } = this, { wall } = p, long = (wall.bays * wall.bay) / 2 + 0.6, wide = (wall.rows * wall.bay) / 2 + 0.6, limit = p.world.size / 2 - 10;
    const free = (x: number, z: number, heading: number) => {
      if (Math.max(Math.abs(x), Math.abs(z)) > limit || Math.max(Math.abs(x - this.zone.x), Math.abs(z - this.zone.z)) < this.zone.half + long + 3) return false;
      const c = Math.cos(heading), s = Math.sin(heading); let lo = Infinity, hi = -Infinity;
      for (let u = -long; u <= long + 0.01; u += long / 8) for (const w of [-wide, -wide / 2, 0, wide / 2, wide]) {
        const px = x + c * u + s * w, pz = z - s * u + c * w, h = terrain.heightAt(px, pz);
        if (Math.abs(terrain.raised(px, pz)) > 0.15 || !terrain.diggable(px, pz) || terrain.rockAt(px, pz) > h - 0.6) return false;
        lo = Math.min(lo, h); hi = Math.max(hi, h);
      }
      const apart = (q: { x: number; z: number }, r: number) => { const dx = q.x - x, dz = q.z - z; return Math.hypot(Math.max(0, Math.abs(dx * c - dz * s) - long), Math.max(0, Math.abs(dx * s + dz * c) - wide)) > r; };
      return hi - lo < 0.5 && known.every((v) => apart(this[v], 5.5)) && this.yard.items.every((c2) => apart(c2, 3.6)) && apart({ x: this.wrecker.ballX, z: this.wrecker.ballZ }, 0.3);
    };
    // 立起來後再確認沒有蓋在放低的吊臂或手臂上
    const place = (x: number, z: number, heading: number) => { if (!free(x, z, heading)) return false; this.wall.build(x, z, heading); return known.every((v) => this.touching(v)().slice(-2).every((d) => d < 0)); };
    if (place(wall.x, wall.z, wall.heading)) return;
    for (let r = 4; r < 90; r += 4) for (let i = 0, n = Math.ceil(r * 1.2); i < n; i++) for (const heading of [wall.heading, 0, Math.PI / 2]) {
      const a = (i / n) * Math.PI * 2, x = wall.x + Math.sin(a) * r, z = wall.z + Math.cos(a) * r;
      if (place(x, z, heading)) return;
    }
    this.wall.clear();
  }

  /** 與其他機具、還立著的牆互相侵入的深度 */
  private touching = (name: VehicleName) => () => {
    const { at } = this.wall, me = this[name], near = this.wall.pieces.length > 0 && Math.hypot(me.x - at.x, me.z - at.z) < 28;
    return [...fleetContacts(name, this, this.p), near ? this.wall.depth(bodiesOf(name, this, this.p)) : -9, near ? this.wall.depth(booms(name, this, this.p)) : -9];
  };

  step(cmd: ExcavatorCommand, dt: number, truckCmd: TruckCommand = idleTruckCommand(), dozerCmd: DozerCommand = idleDozerCommand(), loaderCmd: LoaderCommand = idleLoaderCommand(), rollerCmd: RollerCommand = idleRollerCommand(), graderCmd: GraderCommand = idleGraderCommand(), tankerCmd: TankerCommand = idleTankerCommand(), breakerCmd: BreakerCommand = idleBreakerCommand(), craneCmd: CraneCommand = idleCraneCommand(), wreckerCmd: WreckerCommand = idleWreckerCommand()): void {
    this.engaged = false;
    this.stirred = 0;
    stepExcavator(this.excavator, cmd, this.p, this.terrain, dt, (a, b, cutting) => this.sweep(a, b, cutting), this.touching('excavator'));
    stepTruck(this.truck, truckCmd, this.p, this.terrain, dt, this.touching('truck'));
    if (this.stirred > 0) {
      const { left: a, right: b } = bucketLip(this.excavator, this.p.excavator), x = (a.x + b.x) / 2, z = (a.z + b.z) / 2;
      this.note('cut', x, this.terrain.heightAt(x, z), z, this.stirred, this.terrain.mixAt(x, z));
    }
    this.doze(dozerCmd, dt);
    this.scoop(loaderCmd, dt);
    this.compact(rollerCmd, dt);
    this.shape(graderCmd, dt);
    this.terrain.dried += dt / (this.p.tanker.spray.dry * 60);
    stepTanker(this.tanker, tankerCmd, this.p, this.terrain, dt, this.touching('tanker'));
    this.pound(breakerCmd, dt);
    this.lift(craneCmd, dt);
    this.wreck(wreckerCmd, dt);
    this.crush();
    this.updateResistance(dt);
    this.pour(dt);
    this.tip(dt);
    this.unload(dt);
    this.fall(dt);
    if (this.zone.half > 0) this.gone += this.terrain.absorb(this.zone.x, this.zone.z, this.zone.half, this.p.zone.sinkRate * dt);
    const slid = this.terrain.relax();
    if (slid.volume > 0.002) this.note('slide', slid.x, this.terrain.heightAt(slid.x, slid.z), slid.z, slid.volume, this.terrain.mixAt(slid.x, slid.z));
  }

  /** 沒有人取用時只留最近的,不會一直累積 */
  private note(kind: Happening['kind'], x: number, y: number, z: number, volume: number, mix: number) {
    if (this.happenings.length >= 400) this.happenings.shift();
    this.happenings.push({ kind, x, y, z, volume, mix });
  }
  /** 取出自上次以來發生的事 */
  takeHappenings(): Happening[] { return this.happenings.splice(0); }

  totalVolume(): number {
    return this.terrain.totalVolume() + this.excavator.load + this.truck.load + this.loader.load + this.gone + this.clods.reduce((v, c) => v + c.volume, 0) + this.wall.volume();
  }

  private sweep(from: Lip[], to: Lip[], cutting: boolean): void {
    if (cutting) {
      this.engaged = true;
      // 翻動的土量 = 斗寬 × 切深 × 斗刃移動距離;滿斗後推著土走也適用
      const a = from[0], b = to[0], mid = (l: Lip, k: 'x' | 'y' | 'z') => (l.left[k] + l.right[k]) / 2;
      const x = mid(b, 'x'), y = mid(b, 'y'), z = mid(b, 'z'), travel = Math.hypot(x - mid(a, 'x'), y - mid(a, 'y'), z - mid(a, 'z'));
      // 斗刃所在的格子多半上一步已挖過,要量前方還沒挖的土
      const dx = x - mid(a, 'x'), dz = z - mid(a, 'z'), flat = Math.hypot(dx, dz), ahead = flat > 1e-6 ? 0.35 / flat : 0;
      const depth = Math.min(0.8, Math.max(0, this.terrain.topAt(x + dx * ahead, z + dz * ahead) - y));
      this.stirred += this.p.excavator.bucketWidth * depth * travel;
    }
    // 斗背只在切土時擠開土;撥土只用斗刃
    for (let i = 0; i < (cutting ? to.length : 1); i++) this.sweepLine(from[i], to[i], cutting);
  }

  /** 車身下沉等原因讓鏟斗壓進硬土時,把壓到的硬土就地壓碎,鏟斗不會留在硬土裡。 */
  private crush(): void {
    const limit = this.p.dig.backTolerance;
    eachContact(this.excavator, this.p.excavator, (x, y, z) => {
      if (this.terrain.hardAt(x, z) - y > limit) this.terrain.cut(x, z, y + limit, 0);
    });
  }

  /** 處理一條橫線掃過的格子:切土裝進鏟斗,裝不下的留在原地變鬆;非切土則撥開鬆土。 */
  private sweepLine(from: Lip, to: Lip, cutting: boolean): void {
    const t = this.terrain, d = this.p.dig.pushAhead;
    const mx = to.left.x + to.right.x - from.left.x - from.right.x, mz = to.left.z + to.right.z - from.left.z - from.right.z;
    const travel = Math.hypot(mx, mz);
    if (!cutting && travel < 1e-4) return;
    const s = this.excavator, { capacity, pushDepth } = this.p.dig;
    strip(from, to, t.cell / 2, (x, y, z) => {
      if (cutting) {
        const got = t.cut(x, z, y, capacity - s.load);
        load(s, got, t.takenMix);
        this.dug += got;
        return;
      }
      const got = t.scrape(x, z, y, pushDepth);
      if (got > 0) t.deposit(x + (mx / travel) * d, z + (mz / travel) * d, got, this.p.soil.spread, t.takenMix);
    });
  }

  /**
   * 推土:刀刃前進時把高於刀刃的土移到前方,堆成斜坡;土堆高過刀面就從兩側漏出。
   * 土一直留在地形裡,所以經過低處會自動填平。後退時只把薄薄的鬆土拖平。
   */
  private doze(cmd: DozerCommand, dt: number): void {
    const s = this.dozer, t = this.terrain, { blade } = this.p.dozer, from = bladeEdge(s, this.p.dozer);
    stepDozer(s, cmd, this.p, t, dt, this.touching('dozer'));
    const to = bladeEdge(s, this.p.dozer), fx = Math.sin(s.heading), fz = Math.cos(s.heading), back = s.vel.drive < 0;
    const mid = (k: 'x' | 'y' | 'z') => (to.left[k] + to.right[k]) / 2, travel = Math.abs(s.vel.drive * dt);
    if (s.vel.drive !== 0 || s.vel.turn !== 0) {
      const BINS = 14, bins = Array.from({ length: BINS }, () => ({ load: 0, mix: SOIL }));
      strip(from, to, t.cell / 2, (x, y, z, v) => {
        const got = back ? t.scrape(x, z, y, 0.25) : t.cut(x, z, y);
        load(bins[Math.min(BINS - 1, Math.floor(v * BINS))], got, t.takenMix);
      });
      bins.forEach((b, i) => {
        if (b.load <= 0) return;
        const v = (i + 0.5) / BINS, x0 = to.left.x * (1 - v) + to.right.x * v, z0 = to.left.z * (1 - v) + to.right.z * v, y = to.left.y * (1 - v) + to.right.y * v;
        if (back) { t.deposit(x0 - fx * 0.4, z0 - fz * 0.4, b.load, 0.3, b.mix); return; }
        // 補在離理想斜坡最低的位置
        let best = Infinity, d = 0.4;
        for (let r = 0.4; r < 2.8; r += 0.25) {
          const level = t.topAt(x0 + fx * r, z0 + fz * r) + r * blade.heapSlope;
          if (level < best) { best = level; d = r; }
        }
        if (best < y + blade.height) t.deposit(x0 + fx * d, z0 + fz * d, b.load, 0.3, b.mix);
        else {
          const side = v < 0.5 ? 1 : -1, end = v < 0.5 ? to.left : to.right;
          t.deposit(end.x + fz * side * 0.55 + fx * 0.2, end.z - fx * side * 0.55 + fz * 0.2, b.load, 0.45, b.mix);
        }
      });
    }
    // 阻力:切入深度與刀前土堆
    let depth = 0, heap = 0, deep = 0, stone = 0;
    for (let i = 0; i < 5; i++) {
      const v = (i + 0.5) / 5, x = to.left.x * (1 - v) + to.right.x * v, z = to.left.z * (1 - v) + to.right.z * v, y = to.left.y * (1 - v) + to.right.y * v;
      const hard = t.hardAt(x + fx * 0.35, z + fz * 0.35);
      deep += Math.max(0, hard - y) / 5; stone = Math.max(stone, t.rockAt(x + fx * 0.35, z + fz * 0.35) - y, t.rockAt(x, z) - y);
      depth += (Math.max(0, hard - y) * t.resistanceAt(x + fx * 0.35, z + fz * 0.35)) / 5;
      for (let r = 0.3; r < 2.4; r += 0.4) heap += Math.max(0, t.topAt(x + fx * r, z + fz * r) - Math.max(y, t.hardAt(x + fx * r, z + fz * r))) * 0.4 * (blade.width / 5);
    }
    s.heap = heap;
    // 自動控深:切太深就慢慢抬刀,變淺再放回
    if (s.vel.drive > 0.05) s.trim = Math.min(blade.max, stone > 0 ? s.trim + Math.min(stone * 12, 1.2) * dt : Math.max(0, s.trim + (deep - blade.maxCut) * (deep > blade.maxCut ? 6 : 1.5) * dt));
    else s.trim *= Math.exp(-dt / 0.3);
    const wall = Math.min(1, Math.max(0, (WALL + 0.2 - deep) / 0.3));
    const goal = wall * Math.max(blade.minSpeed, 1 / (1 + depth * blade.resistance + (heap / blade.capacity) * blade.loadResistance));
    s.ease += (goal - s.ease) * (1 - Math.exp(-dt / 0.1));
    const stirred = back ? 0 : (blade.width * Math.min(0.5, depth) + heap * 0.12) * travel;
    if (stirred > 1e-5) this.note('cut', mid('x') + fx * 0.6, t.heightAt(mid('x') + fx * 0.6, mid('z') + fz * 0.6), mid('z') + fz * 0.6, stirred, t.mixAt(mid('x') + fx * 0.4, mid('z') + fz * 0.4));
  }

  /** 裝載機:斗刃掃過高於它的土就裝進鏟斗。裝滿或斗口朝下時推不進土堆。 */
  private scoop(cmd: LoaderCommand, dt: number): void {
    const s = this.loader, t = this.terrain, cfg = this.p.loader, { capacity, width } = cfg.bucket, from = loaderLip(s, cfg);
    stepLoader(s, cmd, this.p, t, dt, this.touching('loader'));
    const to = loaderLip(s, cfg), open = s.tilt > cfg.limits.scoop, before = s.load;
    const forward = (to.left.x + to.right.x - from.left.x - from.right.x) * Math.sin(s.heading) + (to.left.z + to.right.z - from.left.z - from.right.z) * Math.cos(s.heading);
    const lifting = s.vel.arm > 0 || s.vel.tilt > 0;
    if (open && s.vel.drive >= 0 && (forward > 1e-5 || lifting)) strip(from, to, t.cell / 2, (x, y, z) => {
      const got = t.cut(x, z, y, capacity - s.load);
      load(s, got, t.takenMix);
      this.dug += got;
    });
    let depth = 0, block = 0;
    const fx = Math.sin(s.heading) * 0.35, fz = Math.cos(s.heading) * 0.35, room = open && s.load < capacity * 0.98;
    for (const v of [0.1, 0.5, 0.9]) {
      const x = to.left.x * (1 - v) + to.right.x * v + fx, z = to.left.z * (1 - v) + to.right.z * v + fz, y = to.left.y * (1 - v) + to.right.y * v;
      const hard = Math.max(0, t.hardAt(x, z) - y), top = Math.max(0, t.topAt(x, z) - y);
      depth += (hard * t.resistanceAt(x, z) * 2 + Math.min(1.5, top - hard)) / 3;
      block = Math.max(block, room ? hard - 0.35 : top - 0.3, t.rockAt(x, z) - y);
    }
    const goal = Math.min(1, Math.max(0, 1 - block / 0.25)) * Math.max(cfg.minSpeed, 1 / (1 + (depth + (depth > 0.02 ? s.load / capacity : 0)) * cfg.resistance));
    s.ease += (goal - s.ease) * (1 - Math.exp(-dt / 0.08));
    const x = (to.left.x + to.right.x) / 2, z = (to.left.z + to.right.z) / 2;
    const stirred = Math.max(s.load - before, forward > 0 && depth > 0.02 ? width * Math.min(0.4, depth) * (forward / 2) * 0.5 : 0);
    if (stirred > 1e-5) this.note('cut', x, t.heightAt(x, z), z, stirred, t.mixAt(x, z));
  }

  /** 壓路機:鋼輪滾過的鬆土逐次壓實、整平。只在前進或後退時有作用,原地振動不會挖洞。 */
  private compact(cmd: RollerCommand, dt: number): void {
    const s = this.roller, t = this.terrain, cfg = this.p.roller, { still, shaking, patch } = cfg, before = s.travel;
    stepRoller(s, cmd, this.p, t, dt, this.touching('roller'));
    const travel = s.travel - before, d = Math.abs(travel);
    if (d === 0) return;
    const at = drumContact(s, cfg), k = (a: number, b: number) => a + (b - a) * s.buzz, ahead = Math.sign(travel) * patch * 0.25;
    // 壓到的範圍略偏行進方向,鋼輪後方就是壓好的地面
    const spot = { ...at, x: at.x + Math.sin(at.heading) * ahead, z: at.z + Math.cos(at.heading) * ahead }, share = (rate: number) => 1 - Math.exp((-d / patch) * rate);
    const got = t.press(spot, cfg.drum.width, patch, cfg.reach, share(k(still.level, shaking.level)), share(k(still.rate, shaking.rate)), k(still.depth, shaking.depth), k(still.shave, shaking.shave) * d);
    if (!got) return;
    s.firm += (1 - Math.min(1, got.loose / 0.2) - s.firm) * (1 - Math.exp(-d / 0.4));
    if (got.volume > 1e-5) this.note('press', at.x, t.heightAt(at.x, at.z), at.z, got.volume, got.mix);
  }

  /**
   * 平地機:刮刀把高於刀刃的土沿刀面的法線方向推出去。刀斜放時,土一路往後端移動,最後在車側留下一道土埂;
   * 經過低處會自動填平。後退時只把薄薄的鬆土拖平。
   */
  private shape(cmd: GraderCommand, dt: number): void {
    const s = this.grader, t = this.terrain, cfg = this.p.grader, { blade } = cfg, from = moldboardEdge(s, cfg);
    stepGrader(s, cmd, this.p, t, dt, this.touching('grader'));
    const to = moldboardEdge(s, cfg), back = s.vel.drive < 0, a = s.heading + s.angle, fx = Math.sin(a), fz = Math.cos(a);
    const at = (v: number) => ({ x: to.left.x * (1 - v) + to.right.x * v, y: to.left.y * (1 - v) + to.right.y * v, z: to.left.z * (1 - v) + to.right.z * v });
    if (s.vel.drive !== 0) {
      const BINS = 14, bins = Array.from({ length: BINS }, () => ({ load: 0, mix: SOIL }));
      strip(from, to, t.cell / 2, (x, y, z, v) => {
        const got = back ? t.scrape(x, z, y, 0.25) : t.cut(x, z, y);
        load(bins[Math.min(BINS - 1, Math.floor(v * BINS))], got, t.takenMix);
      });
      bins.forEach((b, i) => {
        if (b.load <= 0) return;
        const v = (i + 0.5) / BINS, q = at(v);
        if (back) { t.deposit(q.x - fx * 0.4, q.z - fz * 0.4, b.load, 0.3, b.mix); return; }
        let best = Infinity, d = 0.35;
        for (let r = 0.35; r < 1.3; r += 0.2) {
          const level = t.topAt(q.x + fx * r, q.z + fz * r) + r * blade.heapSlope;
          if (level < best) { best = level; d = r; }
        }
        if (best < q.y + blade.height) { t.deposit(q.x + fx * d, q.z + fz * d, b.load, 0.3, b.mix); return; }
        // 刀前滿了,從後端排出去;刀擺正時從較近的一端
        const left = Math.abs(s.angle) > 0.09 ? s.angle > 0 : v < 0.5, end = left ? to.left : to.right, side = left ? 1 : -1;
        t.deposit(end.x + Math.cos(s.heading) * side * blade.spill + fx * 0.2, end.z - Math.sin(s.heading) * side * blade.spill + fz * 0.2, b.load, 0.4, b.mix);
      });
    }
    let depth = 0, heap = 0, deep = 0, stone = 0;
    for (let i = 0; i < 5; i++) {
      const { x, y, z } = at((i + 0.5) / 5), hard = Math.max(0, t.hardAt(x + fx * 0.35, z + fz * 0.35) - y);
      stone = Math.max(stone, t.rockAt(x + fx * 0.35, z + fz * 0.35) - y, t.rockAt(x, z) - y);
      deep += hard / 5; depth += (hard * t.resistanceAt(x + fx * 0.35, z + fz * 0.35)) / 5;
      for (let r = 0.25; r < 1.2; r += 0.3) heap += Math.max(0, t.topAt(x + fx * r, z + fz * r) - Math.max(y, t.hardAt(x + fx * r, z + fz * r))) * 0.3 * (blade.width / 5);
    }
    // 只看刀附近的土,刀舉高時不算
    s.heap = s.lift < 0.25 ? heap : 0;
    if (s.vel.drive > 0.05) s.trim = Math.min(blade.max, stone > 0 ? s.trim + Math.min(stone * 12, 1.2) * dt : Math.max(0, s.trim + (deep - blade.maxCut) * (deep > blade.maxCut ? 6 : 1.5) * dt));
    else s.trim *= Math.exp(-dt / 0.3);
    const wall = Math.min(1, Math.max(0, (WALL + 0.2 - deep) / 0.3));
    const goal = wall * Math.max(blade.minSpeed, 1 / (1 + depth * blade.resistance + (s.heap / blade.capacity) * blade.loadResistance));
    s.ease += (goal - s.ease) * (1 - Math.exp(-dt / 0.1));
    const travel = Math.abs(s.vel.drive * dt), stirred = back || s.lift > 0.25 ? 0 : (blade.width * Math.min(0.5, depth) + s.heap * 0.2) * travel;
    if (stirred > 1e-5) { const c = at(0.5), x = c.x + fx * 0.4, z = c.z + fz * 0.4; this.note('cut', x, t.heightAt(x, z), z, stirred, t.mixAt(x, z)); }
  }

  /** 破碎錘:鋼釺頂著的地方敲夠了就碎開,就地變成鬆的碎塊,再由別的機具挖走。 */
  private pound(cmd: BreakerCommand, dt: number): void {
    const { hammer } = this.p.breaker, t = this.terrain;
    const tip = chiselTip(this.breaker, this.p.breaker), list = this.wall.around(tip.x, tip.z, 1.5);
    stepBreaker(this.breaker, cmd, this.p, t, dt, this.touching('breaker'), (at, broke, concrete) => {
      if (concrete) {
        this.note('hit', at.x, at.y, at.z, 0, GRAVEL);
        const v = broke ? this.wall.crack(at, hammer.radius) : 0; if (v > 0) this.note('smash', at.x, at.y, at.z, v, GRAVEL);
        return;
      }
      this.note('hit', at.x, t.heightAt(at.x, at.z), at.z, 0, t.groundAt(at.x, at.z));
      if (!broke) return;
      const got = t.shatter(at.x, at.z, hammer.radius, hammer.depth);
      if (got.volume > 0) this.note('smash', at.x, t.heightAt(at.x, at.z), at.z, got.volume, got.mix);
    }, list.length ? (x, z, limit) => this.wall.top(x, z, limit, list).y : undefined);
  }

  /** 鋼球當成會推開吊物的圓球 */
  private swinging() { const { ballX: x, ballY: y, ballZ: z } = this.wrecker, { radius } = this.p.wrecker.ball; return { x, z, radius, base: y - radius, top: y + radius, ball: true }; }
  /** 吊車與吊物。吊物不影響土,也擋不住機具 */
  private lift(cmd: CraneCommand, dt: number): void {
    const s = this.crane, posts = this.wall.posts(), ball = this.swinging(), near = [...bodies(this, this.p), ball, ...posts];
    stepCrane(s, cmd, this.p, this.terrain, dt, this.touching('crane'), this.yard, near, (what) => {
      this.hooked = what;
      if (what === 'grab') { const c = this.yard.items[s.held]; this.note('clank', c.x, c.y + shapeOf(c, this.p).radius, c.z, 0.25, 0); }
    });
    const c = this.yard.items[s.held], at = c && { x: c.x, z: c.z };
    this.yard.step(dt, [...bodies(this, this.p), ball, ...posts], s.held);
    // 吊著的物件被別的機具推開時,吊鉤跟著移動
    if (c) { s.hookX += c.x - at.x; s.hookZ += c.z - at.z; }
  }

  /** 破壞球、測試牆與掉下來的水泥塊 */
  private wreck(cmd: WreckerCommand, dt: number): void {
    const s = this.wrecker, all = bodies(this, this.p);
    stepWrecker(s, cmd, this.p, this.terrain, dt, this.touching('wrecker'), (b, h) => {
      this.wall.ram(b, h);
      const hard = bounce(b, all);
      if (hard > 1.5) this.note('clank', b.x, b.y, b.z, Math.min(1, hard / 6), 0);
    }, (speed) => this.note('thud', s.ballX, s.ballY, s.ballZ, Math.min(1, speed / 7), this.terrain.mixAt(s.ballX, s.ballZ)));
    // 破碎錘的錘身不推水泥塊:鋼釺一靠近塊就會滾開,永遠頂不住
    // 破碎錘的錘身只推開鋼釺從旁邊撞進去的那一塊;頂在上面的不推,否則塊會滾開、永遠頂不住
    const list = VEHICLES.map((v) => bodiesOf(v, this, this.p)), arm = list[VEHICLES.indexOf('breaker')], tip = chiselTip(this.breaker, this.p.breaker), over = this.wall.top(tip.x, tip.z, Infinity);
    this.wall.step(dt, list.flatMap((l) => (l === arm ? l.filter((b) => !b.ball) : l)), arm.filter((b) => b.ball), over.y > tip.y + 0.35 ? over.piece : null);
  }

  /** 裝載機倒土:斗口越朝下,留得住的土越少。 */
  private tip(dt: number): void {
    const s = this.loader, cfg = this.p.loader, { capacity, spillStart, spillEnd, pourMax, pourTime } = cfg.bucket, tilt = s.tilt + s.pitch;
    const keep = capacity * Math.min(1, Math.max(0, (tilt - spillEnd) / (spillStart - spillEnd)));
    if (s.load <= keep || tilt > spillStart) return;
    let out = Math.min(s.load - keep, pourMax * dt, ((s.load - keep) * dt) / pourTime + 0.003);
    if (s.load - out < 1e-6) out = s.load;
    s.load -= out;
    const lip = loaderLip(s, cfg), n = 5;
    for (let i = 0; i < n; i++) {
      const v = (i + 0.5) / n, x = lip.left.x * (1 - v) + lip.right.x * v, z = lip.left.z * (1 - v) + lip.right.z * v;
      this.drop(x, Math.max(lip.left.y * (1 - v) + lip.right.y * v, this.terrain.heightAt(x, z)), z, out / n, s.mix, true);
    }
  }

  /** 依斗刃前方的切入深度降低手臂速度,永遠保留最低速度。 */
  private updateResistance(dt: number): void {
    const { dig, excavator: cfg } = this.p, s = this.excavator, t = this.terrain;
    let ease = 1;
    this.scraping = false;
    if (this.engaged) {
      eachContact(s, cfg, (x, y, z) => { this.scraping ||= t.rockAt(x, z) > y - 0.05; });
      const lip = bucketLip(s, cfg), o = bucketOpening(s, cfg), h = Math.hypot(o.x, o.z) || 1;
      let depth = 0;
      for (const v of [0.15, 0.5, 0.85]) {
        const y = lip.left.y * (1 - v) + lip.right.y * v;
        const x = lip.left.x * (1 - v) + lip.right.x * v + (o.x / h) * 0.3, z = lip.left.z * (1 - v) + lip.right.z * v + (o.z / h) * 0.3;
        const hard = t.hardAt(x, z);
        depth += (Math.max(0, hard - y) * t.resistanceAt(x, z) + dig.looseResistance * Math.max(0, t.topAt(x, z) - Math.max(hard, y))) / 3;
      }
      const full = s.load >= dig.capacity * 0.99 ? dig.fullResistance : 1;
      ease = Math.max(dig.minSpeed, 1 / (1 + depth * dig.resistance * full));
    }
    s.ease += (ease - s.ease) * (1 - Math.exp(-dt / 0.08));
  }

  /** 開口越往下傾,斗內能留住的土越少;多的從斗刃流出。 */
  private pour(dt: number): void {
    const { dig, excavator: cfg } = this.p, s = this.excavator;
    if (s.load <= 0) return;
    const tilt = Math.acos(Math.min(1, Math.max(-1, bucketOpening(s, cfg).y)));
    const keep = dig.capacity * Math.min(1, Math.max(0, (dig.spillEnd - tilt) / (dig.spillEnd - dig.spillStart)));
    if (s.load <= keep || tilt < dig.spillStart) return;
    const lip = bucketLip(s, cfg);
    const x = (lip.left.x + lip.right.x) / 2, y = (lip.left.y + lip.right.y) / 2, z = (lip.left.z + lip.right.z) / 2;
    // 斗刃還埋在土裡時,土被地面擋住流不出來
    if (y < this.terrain.topAt(x, z) - 0.02) return;
    let out = Math.min(s.load - keep, dig.pourMax * dt, ((s.load - keep) * dt) / dig.pourTime + 0.002);
    if (s.load - out < 1e-6) out = s.load;
    s.load -= out;
    const n = 3;
    for (let i = 0; i < n; i++) {
      const v = (i + 0.5) / n;
      this.drop(lip.left.x * (1 - v) + lip.right.x * v, y, lip.left.z * (1 - v) + lip.right.z * v, out / n, s.mix, true);
    }
  }

  /** 放出一團土;assist 時若在車斗上方附近,給一點水平速度讓它落進車斗。 */
  private drop(x: number, y: number, z: number, volume: number, mix: number, assist = false): void {
    const clod: Clod = { id: this.nextId++, x, y, z, vx: 0, vy: 0, vz: 0, volume, mix };
    if (assist) {
      const t = this.truck, cfg = this.p.truck, { width, length, assist: near } = cfg.bed;
      const b = toBed(t, cfg, clod), w = Math.min(width / 2 - 0.25, Math.max(0.25 - width / 2, b.w)), r = Math.min(length - 0.3, Math.max(0.3, b.r));
      const h = b.y - bedLevel(t, cfg);
      if (h > 0.2 && Math.hypot(b.w - w, b.r - r) < near) {
        const goal = bedToWorld(t, cfg, w, b.y, r), fallTime = Math.sqrt((2 * h) / this.p.soil.gravity);
        clod.vx = (goal.x - x) / fallTime; clod.vz = (goal.z - z) / fallTime;
      }
    }
    this.clods.push(clod);
  }

  /** 車斗升起後土從車尾流出。車尾被土堆埋住時改落在更後方。 */
  private unload(dt: number): void {
    const s = this.truck, cfg = this.p.truck, bed = cfg.bed;
    const keep = bed.capacity * Math.min(1, Math.max(0, (bed.spillEnd - s.bed) / (bed.spillEnd - bed.spillStart)));
    if (s.load <= keep || s.bed < bed.spillStart) return;
    let out = Math.min(s.load - keep, bed.pourMax * dt, ((s.load - keep) * dt) / bed.pourTime + 0.004);
    if (s.load - out < 1e-6) out = s.load;
    s.load -= out;
    const n = 5;
    for (let i = 0; i < n; i++) {
      const w = ((i + 0.5) / n - 0.5) * bed.width;
      let q = bedToWorld(s, cfg, w, 0.15, -0.2);
      for (let back = 0.4; back <= 2 && this.terrain.heightAt(q.x, q.z) > q.y - 0.1; back += 0.4)
        q = bodyToWorld(s, w, bed.hinge.y, bed.hinge.r - 0.2 - back);
      this.drop(q.x, Math.max(q.y, this.terrain.heightAt(q.x, q.z)), q.z, out / n, s.mix);
    }
  }

  private fall(dt: number): void {
    if (!this.clods.length) return;
    const t = this.truck, cfg = this.p.truck, { width, length, capacity } = cfg.bed;
    this.clods = this.clods.filter((c) => {
      c.vy -= this.p.soil.gravity * dt;
      c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
      if (Math.abs(c.x - t.x) < 6 && Math.abs(c.z - t.z) < 6) {
        const b = toBed(t, cfg, c);
        if (Math.abs(b.w) < width / 2 && b.r > 0 && b.r < length && b.y > -0.25 && b.y < bedLevel(t, cfg) + 0.05) {
          const take = Math.min(c.volume, Math.max(0, capacity - t.load));
          load(t, take, c.mix);
          if (take > 0) this.note('bed', c.x, c.y, c.z, take, c.mix);
          c.volume -= take;
          if (c.volume <= 0) return false;
          // 車斗滿了,從最近的一側溢出
          const side = b.w < 0 ? -1 : 1, q = bedToWorld(t, cfg, side * (cfg.halfWidth + cfg.bed.spillOut), cfg.bed.wall, b.r);
          Object.assign(c, { x: q.x, y: q.y, z: q.z, vx: 0, vy: 0, vz: 0 });
          return true;
        }
      }
      if (c.y > this.terrain.heightAt(c.x, c.z)) return true;
      this.terrain.deposit(c.x, c.z, c.volume, this.p.soil.spread, c.mix);
      this.note('land', c.x, this.terrain.heightAt(c.x, c.z), c.z, c.volume, c.mix);
      return false;
    });
  }

  /** 把受困的機具移到最近、能開往大片地面的平地。保留載土,不改變地形。找不到位置時回傳 false。 */
  recover(name: VehicleName): boolean {
    const { p, terrain } = this, s = this[name], before = structuredClone(s);
    const f = {
      truck: { halfLength: p.truck.front, halfWidth: p.truck.halfWidth, edgeMargin: p.truck.edgeMargin, maxSlope: p.truck.maxSlope },
      excavator: { halfLength: p.excavator.trackHalfLength + 0.4, halfWidth: p.excavator.trackGauge / 2 + 0.3, edgeMargin: p.world.edgeMargin, maxSlope: p.excavator.maxSlope },
      breaker: { halfLength: p.breaker.trackHalfLength + 0.4, halfWidth: p.breaker.trackGauge / 2 + 0.3, edgeMargin: p.world.edgeMargin, maxSlope: p.breaker.maxSlope },
      dozer: { halfLength: p.dozer.blade.reach + 0.3, halfWidth: p.dozer.blade.width / 2, edgeMargin: p.dozer.edgeMargin, maxSlope: p.dozer.maxSlope },
      loader: { halfLength: 2.8, halfWidth: p.loader.bucket.width / 2, edgeMargin: p.loader.edgeMargin, maxSlope: p.loader.maxSlope },
      grader: { halfLength: 3.2, halfWidth: p.grader.blade.width / 2, edgeMargin: p.grader.edgeMargin, maxSlope: p.grader.maxSlope },
      wrecker: { halfLength: p.wrecker.halfLength + 0.4, halfWidth: p.wrecker.halfTrack + 0.5, edgeMargin: p.wrecker.edgeMargin, maxSlope: p.wrecker.maxSlope },
      crane: { halfLength: p.crane.front, halfWidth: p.crane.halfWidth, edgeMargin: p.crane.edgeMargin, maxSlope: p.crane.maxSlope },
      tanker: { halfLength: p.tanker.front, halfWidth: p.tanker.halfWidth, edgeMargin: p.tanker.edgeMargin, maxSlope: p.tanker.maxSlope },
      roller: { halfLength: 2.5, halfWidth: p.roller.drum.width / 2 + 0.1, edgeMargin: p.roller.edgeMargin, maxSlope: p.roller.maxSlope },
    }[name];
    if (name === 'truck') { this.truck.bed = 0; this.truck.steer = 0; }
    else if (name === 'dozer') Object.assign(this.dozer, { lift: p.dozer.blade.initial, heap: 0, ease: 1, grade: 0, bank: 0, trim: 0 });
    else if (name === 'loader') Object.assign(this.loader, p.recover.carry, { steer: 0, ease: 1 });
    else if (name === 'roller') Object.assign(this.roller, { steer: 0, shaking: false, buzz: 0 });
    else if (name === 'tanker') Object.assign(this.tanker, { steer: 0, spraying: false, flow: 0, soak: 0 });
    else if (name === 'grader') Object.assign(this.grader, { steer: 0, lift: p.grader.blade.initial, grade: 0, bank: 0, float: 0, trim: 0, heap: 0, ease: 1 });
    else if (name === 'breaker') Object.assign(this.breaker, p.breaker.initial, { swing: 0, power: 0, crack: 0, touching: false });
    else if (name === 'crane') Object.assign(this.crane, p.crane.initial, { swing: 0, steer: 0, held: -1, slack: false });
    else if (name === 'wrecker') Object.assign(this.wrecker, p.wrecker.initial, { swing: 0 });
    else Object.assign(this.excavator, p.recover.arm, { swing: 0, ease: 1 });
    const place = (x: number, z: number) => {
      const fit = support(x, z, s.heading, f.halfLength, f.halfWidth, terrain);
      Object.assign(s, { x, z, y: fit.y, pitch: fit.pitch, roll: fit.roll });
    };
    const spot = findFlatSpot(terrain, p, s.x, s.z, s.heading, f, (x, z) => {
      place(x, z);
      if (!this.touching(name)().every((v) => v < -0.5)) return false;
      // 也不壓在水管或鋼梁上;原地是否為平地則照舊判斷,才會維持至少移開的距離
      if ((x !== before.x || z !== before.z) && this.yard.within(s, s.heading, f.halfLength + 0.5, f.halfWidth + 0.5)) return false;
      if (this.wall.within(s, s.heading, f.halfLength + 0.5, f.halfWidth + 0.5)) return false;
      // 球垂下來的位置也不能在牆裡
      if (name === 'wrecker') { hang(this.wrecker, p.wrecker); if (this.wall.depth([this.swinging()]) > -0.3) return false; }
      // 手臂轉向前方後,鏟斗不能插在坑壁裡
      let free = true;
      if (name === 'excavator') eachContact(this.excavator, p.excavator, (cx, cy, cz) => { free &&= cy > terrain.heightAt(cx, cz) + 0.2; });
      if (name === 'breaker') free = groundDepth(this.breaker, p.breaker, terrain) < -0.2;
      if (name === 'loader') { const l = loaderLip(this.loader, p.loader); for (const q of [l.left, l.right]) free &&= q.y > terrain.heightAt(q.x, q.z) + 0.2; }
      return free;
    });
    if (!spot) { Object.assign(s, before); return false; }
    place(spot.x, spot.z);
    if (name === 'crane') plumb(this.crane, p.crane);
    if (name === 'wrecker') hang(this.wrecker, p.wrecker);
    for (const k of Object.keys(s.vel)) (s.vel as Record<string, number>)[k] = 0;
    return true;
  }
}
