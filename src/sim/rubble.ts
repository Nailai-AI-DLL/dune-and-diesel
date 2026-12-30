import type { Params } from '../config/params';
import type { Body } from './cargo';
import { clamp, type Vec3 } from './chassis';
import type { Terrain } from './terrain';
import type { Ball } from './wrecker';

export const PANEL = 0, BEAM = 1, COLUMN = 2, SLAB = 3;
/** 現在這棟建物的版本;存檔裡沒有的是先前的測試牆 */
export const EDITION = 2;
/** 一塊水泥構件:中心、方向(四元數)、半邊長(hx 長軸、hy 向上、hz 厚度) */
export interface Block {
  kind: number; x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number; hx: number; hy: number; hz: number;
  /** 還在建物上 */ fixed: boolean; /** 損傷 0–1,滿了就壞 */ wear: number; /** 斷過幾次 */ cuts: number;
  /** 已經停住;存檔也要記,接續時才不會整堆重新滑動 */ asleep: boolean;
}
/** 建物中心;y 為地面高度,heading 為正面的反方向 */
export interface Footing { x: number; y: number; z: number; heading: number }
export interface WallState { at: Footing; blocks: Block[]; edition?: number }
/** impact 為水泥受撞、斷裂或落地,power 為力道 0–1;crumbs 為碎掉的體積與噴出的速度 */
export interface WallEvents { impact(x: number, y: number, z: number, power: number): void; crumbs(at: Vec3, speed: Vec3, volume: number, spread: number): void }

/** 執行中的構件;存檔只留 Block 的部分 */
interface Piece extends Block {
  vx: number; vy: number; vz: number; wx: number; wy: number; wz: number;
  /** 安靜了幾秒 */ calm: number; /** 上次受外力後幾秒 */ alone: number; /** 幾秒後鬆脫;負值為沒有要鬆脫 */ wait: number;
  /** 這一步的旋轉矩陣(欄為構件的三軸) */ m: number[]; reach: number; /** 停下時底下的地面高度 */ bed: number; /** 碰著鋼球:這一步、上一步 */ ball: boolean; onBall: boolean;
  /** 上一步的位置與方向,供畫面取中間值 */ was: number[]; /** 還立著的構件哪一端已經沒有鄰居:1 為起端、2 為末端 */ open: number;
  mass: number; ix: number; iy: number; iz: number;
  /** 立著時接著哪些構件,cost 為傳過去要付出的支撐成本 */ ties: { o: Piece; cost: number }[]; /** 緊鄰的構件,撞擊時一起受震 */ beside: Piece[]; /** 兩端各接著誰 */ tips: [Piece[], Piece[]];
}
interface Contact { a: Piece; b: Piece | null; ax: number; ay: number; az: number; bx: number; by: number; bz: number; nx: number; ny: number; nz: number; deep: number; jn: number; jx: number; jy: number; jz: number; mass: number; bounce: number; /** 對方也會被推動。建立時就決定,途中被叫醒也不改,否則力道會算錯 */ two: boolean }

const SAVED = ['kind', 'x', 'y', 'z', 'qx', 'qy', 'qz', 'qw', 'hx', 'hy', 'hz', 'fixed', 'wear', 'cuts', 'asleep'] as const;
/** 掉落的構件每步細分幾次、每次反覆修正幾輪 */
const FINE = 2, ROUNDS = 8;
/** 互相接觸時容許的重疊,避免剛鬆脫就被鄰居彈開 */
const SKIN = 0.025;
/** 支撐能往旁邊傳多遠:往上傳不計,每往旁邊一塊算 1,樓板搭在樑上算 0.4 */
const HOLD = 1.5, LEAN = 0.4;
/** 沒有外力這麼久就一定停住 */
const TIRED = 10;
/** 地上最多留幾塊,超過時最小的碎成碎石 */
export const MOST = 140;

const volume = (b: Block) => 8 * b.hx * b.hy * b.hz;
function axes(b: Block, m: number[]) {
  const { qx: x, qy: y, qz: z, qw: w } = b;
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + z * w); m[2] = 2 * (x * z - y * w);
  m[3] = 2 * (x * y - z * w); m[4] = 1 - 2 * (x * x + z * z); m[5] = 2 * (y * z + x * w);
  m[6] = 2 * (x * z + y * w); m[7] = 2 * (y * z - x * w); m[8] = 1 - 2 * (x * x + y * y);
}
/** 構件表面用來偵測接觸的點:八個角、各稜與各面的中點。少了面的中點,斷面相同的兩塊會頭對頭插進彼此 */
const SPOTS: [number, number, number][] = [];
for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (Math.abs(x) + Math.abs(y) + Math.abs(z) >= 1) SPOTS.push([x, y, z]);

export interface Part { kind: number; /** 沿正面、向上、向後的中心位置 */ u: number; v: number; w: number; hx: number; hy: number; hz: number; /** 長軸改為前後向 */ turn: boolean }
/** 開場的構件:兩層的柱、樑、樓板與部分外牆。已經殘破,正面右上角塌了,樓板有破洞 */
export function plan(p: Params['wall']): Part[] {
  const out: Part[] = [], U = (p.bays * p.bay) / 2, W = (p.rows * p.bay) / 2, c = p.column / 2, clear = p.bay - p.column, low = p.storey - p.beam.high, open = p.bay - p.beam.deep;
  const last = p.bays - 1, add = (kind: number, u: number, v: number, w: number, hx: number, hy: number, hz: number, turn = false) => out.push({ kind, u, v, w, hx, hy, hz, turn });
  for (let s = 0; s < p.storeys; s++) {
    const y = s * p.storey, roof = s === p.storeys - 1;
    for (let j = 0; j <= p.rows; j++) for (let i = 0; i <= p.bays; i++) for (let k = 0; k < 2; k++) {
      // 正面右上角的柱頭已經斷掉
      if (roof && i === p.bays && j === 0 && k === 1) continue;
      const foot = s === 0 && k === 0 ? p.footing : 0, tall = p.storey / 2;
      add(COLUMN, i * p.bay - U, y + (k + 0.5) * tall - foot / 2, j * p.bay - W, c, (tall + foot) / 2, c);
    }
    const beam = (at: number, line: number, k: number, turn: boolean) => { const a = at + (k + 0.5) * (clear / 2), v = y + low + p.beam.high / 2; add(BEAM, turn ? line : a, v, turn ? a : line, clear / 4, p.beam.high / 2, p.beam.deep / 2, turn); };
    const panel = (at: number, line: number, k: number, h: number, turn: boolean) => { const foot = s === 0 && h === 0 ? p.footing : 0, a = at + (k + 0.5) * (clear / 2), v = y + (h + 0.5) * (low / 2) - foot / 2; add(PANEL, turn ? line : a, v, turn ? a : line, clear / 4, (low / 2 + foot) / 2, p.panel / 2, turn); };
    for (let j = 0; j <= p.rows; j++) for (let i = 0; i < p.bays; i++) for (let k = 0; k < 2; k++) {
      const left = i * p.bay - U + c, line = j * p.bay - W;
      if (!(roof && j === 0 && i === last && k === 1)) beam(left, line, k, false);
      for (let h = 0; h < 2; h++) {
        // 正面:中間樓下是破掉的開口,右上角塌了一塊
        if (j === 0 && !((s === 0 && i === 1 && h === 1) || (roof && i === last && (h === 1 || k === 1)) || (roof && i === 0 && h === 1 && k === 1))) panel(left, line, k, h, false);
        // 背面:樓下只剩矮牆,樓上剩一跨
        if (j === p.rows && ((s === 0 && i !== 1 && h === 0) || (roof && i === 0 && (h === 0 || k === 0)))) panel(left, line, k, h, false);
      }
    }
    for (let i = 0; i <= p.bays; i++) for (let j = 0; j < p.rows; j++) for (let k = 0; k < 2; k++) {
      const near = j * p.bay - W + c, line = i * p.bay - U;
      if (!(roof && i === p.bays && j === 0 && k === 0)) beam(near, line, k, true);
      for (let h = 0; h < 2; h++) {
        // 左側:樓下完整,樓上留窗洞;右側:只剩靠後的一片
        if (i === 0 && (s === 0 ? j === 0 || h === 0 : j === 0 && h === 0)) panel(near, line, k, h, true);
        if (i === p.bays && s === 0 && j === 1 && (h === 0 || k === 1)) panel(near, line, k, h, true);
      }
    }
    for (let j = 0; j < p.rows; j++) for (let i = 0; i < p.bays; i++) for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      // 屋頂:塌掉的一角與中間的破洞;二樓樓板:靠後的破洞
      if (roof ? (j === 0 && i === last && !(a === 0 && b === 1)) || (j === 1 && i === 1 && a === 1) : j === 1 && i === 1 && b === 0) continue;
      add(SLAB, i * p.bay - U + p.beam.deep / 2 + (a + 0.5) * (open / 2), y + p.storey - p.slab / 2, j * p.bay - W + p.beam.deep / 2 + (b + 0.5) * (open / 2), open / 4, p.slab / 2, open / 4);
    }
  }
  return out;
}

/** 殘破的建物與掉下來的水泥塊 */
export class Wall {
  pieces: Piece[] = [];
  at: Footing;
  /** 構件有增減時加一,畫面據此更新 */ version = 0;
  /** 有構件還在動 */ private busy = false; private seen = -1; private count = 0;
  /** 機具上一步的位置,判斷有沒有在移動 */ private parked: { x: number; z: number; base: number; top: number }[] = [];
  /** 每塊固定構件原本的編號,供吊物碰撞使用固定數量的項目 */ private slots: (Piece | null)[] = [];

  constructor(private p: Params, private terrain: Terrain & { changes: number }, private events: WallEvents) { this.at = { x: p.wall.x, y: 0, z: p.wall.z, heading: p.wall.heading }; }

  rand() { const v = Math.sin(++this.count * 127.1 + 3.7) * 43758.5453; return v - Math.floor(v); }

  /** 以 (x, z) 為中心立起建物 */
  build(x: number, z: number, heading: number) {
    const { wall } = this.p, fx = Math.cos(heading), fz = Math.sin(heading), U = (wall.bays * wall.bay) / 2, W = (wall.rows * wall.bay) / 2;
    let y = Infinity; for (let u = -U; u <= U + 0.01; u += 0.4) for (let w = -W; w <= W + 0.01; w += 0.4) y = Math.min(y, this.terrain.heightAt(x + fx * u + fz * w, z - fz * u + fx * w));
    this.at = { x, y, z, heading };
    this.load({ at: this.at, blocks: plan(wall).map((b): Block => { const yaw = heading - (b.turn ? Math.PI / 2 : 0); return { kind: b.kind, x: x + fx * b.u + fz * b.w, y: y + b.v, z: z - fz * b.u + fx * b.w, qx: 0, qy: Math.sin(yaw / 2), qz: 0, qw: Math.cos(yaw / 2), hx: b.hx, hy: b.hy, hz: b.hz, fixed: true, wear: 0, cuts: 0, asleep: false }; }) });
  }
  clear() { this.version++; this.pieces = []; this.slots = []; this.busy = false; }
  save(): WallState { return { edition: EDITION, at: { ...this.at }, blocks: this.pieces.map((b) => Object.fromEntries(SAVED.map((k) => [k, b[k]])) as unknown as Block) }; }
  load(s: WallState) {
    this.at = { ...s.at }; this.pieces = s.blocks.map((b) => this.piece(b)); this.parked = [];
    this.slots = this.pieces.map((b) => (b.fixed ? b : null)); this.busy = true; this.seen = this.terrain.changes;
    this.tie();
    // 存檔當下正要鬆脫的,接回來繼續掉
    this.settle();
  }
  /** 全部水泥的體積(立方公尺) */
  volume() { return this.pieces.reduce((v, b) => v + volume(b), 0); }
  get moving() { return this.pieces.some((b) => !b.fixed && !b.asleep) || this.pieces.some((b) => b.wait >= 0); }

  private piece(b: Block): Piece {
    const q: Piece = { ...(Object.fromEntries(SAVED.map((k) => [k, b[k]])) as unknown as Block), vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, calm: 0, alone: 0, wait: -1, m: new Array(9).fill(0), reach: 0, bed: 0, ball: false, onBall: false, was: [b.x, b.y, b.z, b.qx, b.qy, b.qz, b.qw], open: 0, mass: 0, ix: 0, iy: 0, iz: 0, ties: [], beside: [], tips: [[], []] };
    this.shape(q); return q;
  }
  private shape(q: Piece) {
    axes(q, q.m); q.reach = Math.hypot(q.hx, q.hy, q.hz); q.mass = volume(q) * this.p.wall.density;
    q.ix = 3 / (q.mass * (q.hy ** 2 + q.hz ** 2)); q.iy = 3 / (q.mass * (q.hx ** 2 + q.hz ** 2)); q.iz = 3 / (q.mass * (q.hx ** 2 + q.hy ** 2));
    q.bed = this.terrain.heightAt(q.x, q.z);
  }

  // ── 支撐 ──
  /** 記下立著的構件彼此怎麼接。它們不會移動,只在立起或讀檔時算一次 */
  private tie() {
    const up = this.pieces.filter((b) => b.fixed), c = Math.cos(this.at.heading), k = Math.sin(this.at.heading);
    const box = up.map((b) => { const dx = b.x - this.at.x, dz = b.z - this.at.z, flat = Math.abs(b.m[0] * c - b.m[2] * k) > 0.7; return { at: [dx * c - dz * k, b.y, dx * k + dz * c], half: flat ? [b.hx, b.hy, b.hz] : [b.hz, b.hy, b.hx] }; });
    up.forEach((a, i) => {
      a.ties = []; a.beside = []; a.tips = [[], []];
      up.forEach((b, j) => {
        if (i === j) return;
        const A = box[i], B = box[j], gap = [0, 1, 2].map((t) => Math.abs(B.at[t] - A.at[t]) - A.half[t] - B.half[t]);
        if (gap.every((g) => g < 0.05)) a.beside.push(b);
        const meet = gap.findIndex((g) => Math.abs(g) < 0.04); if (meet < 0 || !gap.every((g, t) => t === meet || g < -0.08)) return;
        if (meet !== 1) a.ties.push({ o: b, cost: a.kind === SLAB || b.kind === SLAB ? LEAN : 1 }); else if (B.at[1] > A.at[1]) a.ties.push({ o: b, cost: 0 });
      });
      if (a.kind !== BEAM && a.kind !== COLUMN) return;
      const wide = a.hx >= a.hy;
      for (const side of [0, 1]) { const far = side * 2 - 1, q = this.out(a, wide ? far * (a.hx + 0.1) : 0, wide ? 0 : far * (a.hy + 0.1), 0); a.tips[side] = up.filter((o) => o !== a && this.inside(o, q)); }
    });
  }
  /** 埋進地裡、還有土撐著的構件 */
  private footed(b: Piece) { const foot = b.y - b.hy; return foot < this.at.y - 0.1 && this.terrain.heightAt(b.x, b.z) > foot + 0.12; }
  /** 找出失去支撐的構件,稍微錯開時間鬆脫 */
  private settle() {
    const up = this.pieces.filter((b) => b.fixed), cost = new Map<Piece, number>(), next: Piece[] = [], feet: Piece[] = [];
    for (const b of up) if (this.footed(b)) { cost.set(b, 0); next.push(b); if (b.kind === COLUMN) feet.push(b); }
    // 柱子剩太少,整棟站不住:剩下的柱子陸續倒下,薄牆也撐不住上面的樑
    const weak = feet.length <= this.p.wall.brace;
    while (next.length) {
      const a = next.shift()!, base = cost.get(a)!;
      for (const { o, cost: more } of a.ties) if (o.fixed && !(weak && a.kind === PANEL && o.kind !== PANEL) && base + more <= HOLD && base + more < (cost.get(o) ?? Infinity)) { cost.set(o, base + more); next.push(o); }
    }
    for (const b of up) if ((!cost.has(b) || b.wear >= 1) && b.wait < 0) b.wait = 0.03 + 0.3 * this.rand();
    if (weak) for (const b of feet) if (b.wait < 0) b.wait = 0.2 + 1.2 * this.rand();
    this.ends();
  }
  /** 柱與樑的哪一端斷開了 */
  private ends() {
    for (const b of this.pieces) {
      if (!b.fixed) continue;
      b.open = 0; if (b.kind !== BEAM && b.kind !== COLUMN) continue;
      b.tips.forEach((list, side) => { if ((side || b.kind === BEAM || b.y - b.hy - 0.1 > this.at.y - 0.1) && !list.some((o) => o.fixed)) b.open |= side + 1; });
    }
    this.version++;
  }
  private release(b: Piece) {
    if (!b.fixed) return;
    this.version++; b.fixed = false; b.wait = -1; b.wear = 0; this.wake(b); b.alone = 0; this.stir(b);
    const i = this.slots.indexOf(b); if (i >= 0) this.slots[i] = null;
    this.busy = true;
  }
  private wake(b: Piece) { if (!b.fixed) { b.asleep = false; b.calm = 0; this.busy = true; } }
  /** 靠在 b 旁邊的也要醒來,才不會懸空 */
  private stir(b: Piece) { for (const o of this.pieces) if (o !== b && !o.fixed && o.asleep && Math.hypot(o.x - b.x, o.y - b.y, o.z - b.z) < o.reach + b.reach + 0.1) { this.wake(o); o.alone = 0; } }

  /** 量效能用:底層柱子同時斷掉 */
  topple() { for (const b of this.pieces) if (b.fixed && b.kind === COLUMN && this.footed(b)) b.wear = 1; this.busy = true; this.settle(); }

  // ── 破壞 ──
  private remove(b: Piece) {
    this.version++; this.stir(b); this.pieces.splice(this.pieces.indexOf(b), 1);
    const i = this.slots.indexOf(b); if (i >= 0) this.slots[i] = null;
  }
  /** 整塊碎成碎石,體積不變 */
  private crumble(b: Piece, vx = b.vx, vy = b.vy, vz = b.vz) {
    const v = volume(b), n = clamp(Math.ceil(v / 0.012), 1, 12);
    for (let i = 0; i < n; i++) {
      const r = () => this.rand() * 2 - 1, q = this.out(b, r() * b.hx, r() * b.hy, r() * b.hz);
      this.events.crumbs(q, { x: vx, y: vy, z: vz }, v / n, 1.2);
    }
    this.remove(b);
  }
  private out(b: Piece, x: number, y: number, z: number): Vec3 { const { m } = b; return { x: b.x + m[0] * x + m[3] * y + m[6] * z, y: b.y + m[1] * x + m[4] * y + m[7] * z, z: b.z + m[2] * x + m[5] * y + m[8] * z }; }
  /** 沿第 axis 軸切成兩塊;at 為切口位置(-1–1) */
  private cut(b: Piece, axis: 0 | 1 | 2, at: number): [Piece, Piece] {
    const key = (['hx', 'hy', 'hz'] as const)[axis], h = b[key], parts = [[(at - 1) / 2, (1 + at) / 2], [(at + 1) / 2, (1 - at) / 2]].map(([mid, share]) => {
      const o = [0, 0, 0]; o[axis] = mid * h;
      const c = this.out(b, o[0], o[1], o[2]), q = this.piece({ ...b, ...c, [key]: h * share, fixed: false, asleep: false, wear: 0, cuts: b.cuts + 1 }), dx = c.x - b.x, dy = c.y - b.y, dz = c.z - b.z;
      Object.assign(q, { vx: b.vx + b.wy * dz - b.wz * dy, vy: b.vy + b.wz * dx - b.wx * dz, vz: b.vz + b.wx * dy - b.wy * dx, wx: b.wx, wy: b.wy, wz: b.wz });
      this.pieces.push(q); return q;
    }) as [Piece, Piece];
    this.remove(b); this.busy = true;
    return parts;
  }
  /** 削掉一小截變成碎石 */
  private chip(b: Piece, share: number, end: number) {
    const axis = (b.hx >= b.hy ? 0 : 1) as 0 | 1, [a, c] = this.cut(b, axis, end > 0 ? 1 - 2 * share : 2 * share - 1);
    this.crumble(end > 0 ? c : a);
    return end > 0 ? a : c;
  }
  /** 牆上的構件被球以 speed 撞在 q。回傳是否撞壞 */
  private hit(b: Piece, q: Vec3, ball: Ball, speed: number): boolean {
    const { strength } = this.p.wall, tough = [strength.panel, strength.beam, strength.column, strength.slab], force = Math.max(0, speed - 0.5), harm = (force / tough[b.kind]) ** 2;
    if (harm < 0.02) return false;
    b.wear += harm;
    // 旁邊的也會被震鬆
    for (const o of b.beside) {
      if (!o.fixed) continue;
      o.wear += (0.3 * (force / tough[o.kind]) ** 2 * ball.mass) / 3200; if (o.wear >= 1 && o.wait < 0) o.wait = 0.02 + 0.08 * this.rand(); }
    if (b.wear < 1) return false;
    this.release(b);
    const go = { vx: ball.vx * 0.55, vy: ball.vy * 0.55, vz: ball.vz * 0.55 };
    if (b.kind === PANEL || b.kind === SLAB) {
      // 薄板裂成四塊,被撞的那一角粉碎
      const { m } = b, side = b.kind === SLAB ? 2 : 1, n = side * 3, u = clamp(((q.x - b.x) * m[0] + (q.y - b.y) * m[1] + (q.z - b.z) * m[2]) / b.hx, -0.5, 0.5), v = clamp(((q.x - b.x) * m[n] + (q.y - b.y) * m[n + 1] + (q.z - b.z) * m[n + 2]) / (side === 2 ? b.hz : b.hy), -0.5, 0.5);
      for (const half of this.cut(b, 0, u * 0.6)) for (const part of this.cut(half, side, clamp(v * 0.6 + 0.24 * (this.rand() - 0.5), -0.6, 0.6))) {
        Object.assign(part, { vx: go.vx * (0.5 + 0.5 * this.rand()), vy: go.vy, vz: go.vz * (0.5 + 0.5 * this.rand()) });
        const far = Math.hypot(part.x - q.x, part.y - q.y, part.z - q.z);
        if (volume(part) < this.p.wall.small || far < 0.42 || (harm > 3 && far < 0.7)) this.crumble(part);
      }
    } else {
      Object.assign(b, go);
      const along = b.kind === BEAM ? (q.x - b.x) * b.m[0] + (q.y - b.y) * b.m[1] + (q.z - b.z) * b.m[2] : q.y - b.y;
      this.chip(b, 0.2, along);
    }
    this.settle();
    return true;
  }

  // ── 球 ──
  /** 球與構件互撞一個小步 */
  ram(ball: Ball, h: number): void {
    for (const b of [...this.pieces]) {
      if (Math.abs(b.x - ball.x) > b.reach + ball.radius || Math.abs(b.z - ball.z) > b.reach + ball.radius || Math.hypot(b.x - ball.x, b.y - ball.y, b.z - ball.z) > b.reach + ball.radius || !this.pieces.includes(b)) continue;
      const { m } = b, dx = ball.x - b.x, dy = ball.y - b.y, dz = ball.z - b.z, l = [dx * m[0] + dy * m[1] + dz * m[2], dx * m[3] + dy * m[4] + dz * m[5], dx * m[6] + dy * m[7] + dz * m[8]], e = [b.hx, b.hy, b.hz];
      const c = l.map((v, i) => clamp(v, -e[i], e[i])); let d = Math.hypot(l[0] - c[0], l[1] - c[1], l[2] - c[2]);
      if (d > ball.radius) continue;
      let n = [0, 0, 0], deep: number;
      if (d > 1e-6) { n = l.map((v, i) => (v - c[i]) / d); deep = ball.radius - d; }
      else { const gaps = e.map((v, i) => v - Math.abs(l[i])), i = gaps.indexOf(Math.min(...gaps)); n[i] = Math.sign(l[i]) || 1; deep = gaps[i] + ball.radius; d = 0; }
      const N = { x: m[0] * n[0] + m[3] * n[1] + m[6] * n[2], y: m[1] * n[0] + m[4] * n[1] + m[7] * n[2], z: m[2] * n[0] + m[5] * n[1] + m[8] * n[2] }, q = this.out(b, c[0], c[1], c[2]), rx = q.x - b.x, ry = q.y - b.y, rz = q.z - b.z;
      const speed = -((ball.vx - b.vx - (b.wy * rz - b.wz * ry)) * N.x + (ball.vy - b.vy - (b.wz * rx - b.wx * rz)) * N.y + (ball.vz - b.vz - (b.wx * ry - b.wy * rx)) * N.z);
      if (b.fixed) {
        if (speed > 0.8) this.events.impact(q.x, q.y, q.z, Math.min(1, speed / 6));
        if (speed > 0 && this.hit(b, q, ball, speed)) {
          // 撞穿:依動量損失一部分速度,球繼續往前
          const keep = ball.mass / (ball.mass + 0.7 * b.mass) - 0.06; ball.vx *= keep; ball.vy *= keep; ball.vz *= keep;
          continue;
        }
        ball.x += N.x * deep; ball.y += N.y * deep; ball.z += N.z * deep;
        if (speed > 0) { const j = speed * 1.2; ball.vx += N.x * j; ball.vy += N.y * j; ball.vz += N.z * j; }
        continue;
      }
      b.ball = true;
      if (speed > 0.05) { this.wake(b); b.alone = 0; this.stir(b); }
      if (speed > 0) {
        const k = this.give(b, rx, ry, rz, N.x, N.y, N.z), j = (1.15 * speed) / (1 / ball.mass + k);
        ball.vx += (N.x * j) / ball.mass; ball.vy += (N.y * j) / ball.mass; ball.vz += (N.z * j) / ball.mass;
        this.push(b, rx, ry, rz, -N.x * j, -N.y * j, -N.z * j);
        if (speed > 1.2) this.events.impact(q.x, q.y, q.z, Math.min(1, speed / 7));
        if (speed > 3 && b.cuts < 3 && volume(b) > 2 * this.p.wall.small) { this.snap(b); continue; }
      }
      const share = b.mass / (b.mass + ball.mass), out = Math.min(deep, 3 * h);
      ball.x += N.x * out * share; ball.y += N.y * out * share; ball.z += N.z * out * share;
      b.x -= N.x * out * (1 - share); b.y -= N.y * out * (1 - share); b.z -= N.z * out * (1 - share);
    }
  }
  /** 斷成兩截,斷口掉一些碎石 */
  private snap(b: Piece) {
    const axis = (b.hx >= b.hy && b.hx >= b.hz ? 0 : b.hy >= b.hz ? 1 : 2) as 0 | 1 | 2, [, c] = this.cut(b, axis, 0.3 * (this.rand() - 0.5) - 0.1), [d] = this.cut(c, axis, -0.75);
    this.crumble(d);
    for (const q of [...this.pieces]) if (!q.fixed && volume(q) < this.p.wall.small) this.crumble(q);
  }

  // ── 剛體 ──
  /** 在 r 處沿 n 推 1 的衝量會讓該點動多快 */
  private give(b: Piece, rx: number, ry: number, rz: number, nx: number, ny: number, nz: number): number {
    const { m } = b, cx = ry * nz - rz * ny, cy = rz * nx - rx * nz, cz = rx * ny - ry * nx, a = cx * m[0] + cy * m[1] + cz * m[2], c = cx * m[3] + cy * m[4] + cz * m[5], d = cx * m[6] + cy * m[7] + cz * m[8];
    return 1 / b.mass + a * a * b.ix + c * c * b.iy + d * d * b.iz;
  }
  private push(b: Piece, rx: number, ry: number, rz: number, jx: number, jy: number, jz: number) {
    const { m } = b, cx = ry * jz - rz * jy, cy = rz * jx - rx * jz, cz = rx * jy - ry * jx, a = (cx * m[0] + cy * m[1] + cz * m[2]) * b.ix, c = (cx * m[3] + cy * m[4] + cz * m[5]) * b.iy, d = (cx * m[6] + cy * m[7] + cz * m[8]) * b.iz;
    b.vx += jx / b.mass; b.vy += jy / b.mass; b.vz += jz / b.mass;
    b.wx += m[0] * a + m[3] * c + m[6] * d; b.wy += m[1] * a + m[4] * c + m[7] * d; b.wz += m[2] * a + m[5] * c + m[8] * d;
  }
  private still = (b: Piece | null) => !b || b.fixed || b.asleep;

  private touching(list: Contact[], a: Piece, b: Piece | null, x: number, y: number, z: number, nx: number, ny: number, nz: number, deep: number) {
    const c: Contact = { a, b, ax: x - a.x, ay: y - a.y, az: z - a.z, bx: b ? x - b.x : 0, by: b ? y - b.y : 0, bz: b ? z - b.z : 0, nx, ny, nz, deep, jn: 0, jx: 0, jy: 0, jz: 0, mass: 0, bounce: 0, two: !this.still(b) };
    const speed = this.closing(c);
    c.mass = 1 / (this.give(a, c.ax, c.ay, c.az, nx, ny, nz) + (!c.two ? 0 : this.give(b!, c.bx, c.by, c.bz, nx, ny, nz)));
    c.bounce = speed < -1.5 ? -0.08 * speed : 0;
    list.push(c);
    return -speed;
  }
  /** 接觸點沿法線的相對速度,負值為正在靠近 */
  private closing({ a, b, ax, ay, az, bx, by, bz, nx, ny, nz, two }: Contact): number {
    let vx = a.vx + a.wy * az - a.wz * ay, vy = a.vy + a.wz * ax - a.wx * az, vz = a.vz + a.wx * ay - a.wy * ax;
    if (b && two) { vx -= b.vx + b.wy * bz - b.wz * by; vy -= b.vy + b.wz * bx - b.wx * bz; vz -= b.vz + b.wx * by - b.wy * bx; }
    return vx * nx + vy * ny + vz * nz;
  }

  /** 走一步。bodies 為全部機具的外形 */
  step(dt: number, bodies: readonly Body[], hammer: readonly Body[] = [], beside: Piece | null = null): void {
    for (const b of this.pieces) { const w = b.was; w[0] = b.x; w[1] = b.y; w[2] = b.z; w[3] = b.qx; w[4] = b.qy; w[5] = b.qz; w[6] = b.qw; }
    const { changes } = this.terrain;
    if (changes !== this.seen) { this.seen = changes; this.dug(); }
    this.shove(bodies, dt, hammer, beside);
    // 靠在鋼球上的,球一離開就要醒來往下掉
    for (const b of this.pieces) { if (b.onBall && !b.ball) { this.wake(b); b.alone = 0; this.stir(b); } b.onBall = b.ball; b.ball = false; }
    if (!this.busy) return;
    let loose = false;
    for (const b of [...this.pieces]) if (b.wait >= 0) { if ((b.wait -= dt) < 0) { const { x, y, z } = b; this.release(b); this.events.impact(x, y, z, 0.25); loose = true; } }
    if (loose) this.settle();
    const active = this.pieces.filter((b) => !b.fixed && !b.asleep), h = dt / FINE, hard = new Map<Piece, number>();
    const near = active.map((a) => this.pieces.filter((b) => { const r = a.reach + b.reach + 0.6; return b !== a && Math.abs(b.x - a.x) < r && Math.abs(b.z - a.z) < r && Math.abs(b.y - a.y) < r; })), blows = new Map<Piece, number>();
    for (let i = 0; i < FINE && active.length; i++) this.advance(active, near, h, hard, blows);
    // 掉下來的砸在還立著的構件上,夠重就一起垮
    if (blows.size) { const { strength, fall } = this.p.wall, tough = [strength.panel, strength.beam, strength.column, strength.slab]; for (const [b, power] of blows) if (b.fixed) { b.wear += (fall * power) / tough[b.kind] ** 2; if (b.wear >= 1 && b.wait < 0) b.wait = 0.02 + 0.1 * this.rand(); } }
    for (const b of active) {
      b.alone += dt;
      const e = b.vx ** 2 + b.vy ** 2 + b.vz ** 2 + (b.wx ** 2 + b.wy ** 2 + b.wz ** 2) * b.reach ** 2 * 0.3;
      b.calm = e < 0.03 ? b.calm + dt : 0;
      // 自己滑走時,靠在上面睡著的也要跟著醒;沿用較短的計時,整堆仍會在時限內停住
      if (e > 0.05) for (const o of this.pieces) if (!o.fixed && o.asleep && o.y > b.y - 0.1 && Math.hypot(o.x - b.x, o.y - b.y, o.z - b.z) < o.reach + b.reach) { this.wake(o); o.alone = Math.min(o.alone, b.alone); }
      if (b.calm > 0.5 || (b.alone > TIRED && e < 1)) { b.asleep = true; b.vx = b.vy = b.vz = b.wx = b.wy = b.wz = 0; b.bed = this.terrain.heightAt(b.x, b.z); }
    }
    for (const [b, speed] of hard) {
      if (!this.pieces.includes(b)) continue;
      this.events.impact(b.x, b.y - b.hy * 0.5, b.z, Math.min(1, (speed / 8) * Math.min(1, volume(b) / 0.3)));
      if (speed > this.p.wall.snap && b.cuts < 1 && volume(b) > 3 * this.p.wall.small) this.snap(b);
    }
    // 整塊卡進還立著的牆裡,推不出來就碎掉
    for (const b of active) if (this.pieces.includes(b) && this.pieces.some((o) => o.fixed && this.inside(o, b))) this.crumble(b);
    // 太多塊時,最小的先碎掉
    const lying = this.pieces.filter((b) => !b.fixed);
    if (lying.length > MOST) for (const b of lying.sort((a, c) => volume(a) - volume(c)).slice(0, lying.length - MOST)) this.crumble(b);
    this.busy = this.pieces.some((b) => (!b.fixed && !b.asleep) || b.wait >= 0);
  }

  /** b 的中心在 o 裡面 */
  private inside(o: Piece, b: Vec3): boolean {
    const { m } = o, x = b.x - o.x, y = b.y - o.y, z = b.z - o.z;
    return Math.abs(x) < o.reach && Math.abs(z) < o.reach && Math.abs(x * m[0] + y * m[1] + z * m[2]) < o.hx && Math.abs(x * m[3] + y * m[4] + z * m[5]) < o.hy && Math.abs(x * m[6] + y * m[7] + z * m[8]) < o.hz;
  }

  private advance(active: Piece[], near: Piece[][], h: number, hard: Map<Piece, number>, blows: Map<Piece, number>) {
    const list: Contact[] = [], g = this.p.soil.gravity, air = Math.exp(-0.15 * h), spin = Math.exp(-0.5 * h), felt = (b: Piece, v: number) => { if (v > 1.2 && v > (hard.get(b) ?? 0)) hard.set(b, v); };
    for (const b of active) { b.vy -= g * h; b.vx *= air; b.vy *= air; b.vz *= air; b.wx *= spin; b.wy *= spin; b.wz *= spin; }
    for (const [n, a] of active.entries()) {
      // 地面;已經深埋的點不往上頂
      const ground = this.terrain.heightAt(a.x, a.z);
      if (a.y - a.reach < ground + 1.5) for (const [i, j, k] of SPOTS) {
        if (!i || !j || !k) continue;
        const q = this.out(a, i * a.hx, j * a.hy, k * a.hz), H = this.terrain.heightAt(q.x, q.z), over = H - q.y;
        if (over <= 0) continue;
        const sx = clamp((this.terrain.heightAt(q.x - 0.3, q.z) - this.terrain.heightAt(q.x + 0.3, q.z)) / 0.6, -1.5, 1.5), sz = clamp((this.terrain.heightAt(q.x, q.z - 0.3) - this.terrain.heightAt(q.x, q.z + 0.3)) / 0.6, -1.5, 1.5), l = Math.hypot(sx, 1, sz);
        felt(a, this.touching(list, a, null, q.x, q.y, q.z, sx / l, 1 / l, sz / l, over / l));
      }
      for (const b of near[n]) {
        if (Math.abs(b.x - a.x) > a.reach + b.reach || Math.abs(b.z - a.z) > a.reach + b.reach || Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > a.reach + b.reach) continue;
        this.probe(list, a, b, 1, felt, blows);
        // 對方也在動時由對方自己檢查另一個方向
        if (this.still(b)) this.probe(list, a, b, -1, felt, blows);
      }
    }
    for (let i = 0; i < ROUNDS; i++) for (const c of list) this.solve(c);
    for (const b of active) {
      const v = Math.hypot(b.vx, b.vy, b.vz), w = Math.hypot(b.wx, b.wy, b.wz);
      if (v > 16) { const k = 16 / v; b.vx *= k; b.vy *= k; b.vz *= k; }
      if (w > 9) { const k = 9 / w; b.wx *= k; b.wy *= k; b.wz *= k; }
      b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h;
      const { qx: x, qy: y, qz: z, qw: s } = b, k = h / 2;
      b.qx += k * (b.wx * s + b.wy * z - b.wz * y); b.qy += k * (b.wy * s + b.wz * x - b.wx * z); b.qz += k * (b.wz * s + b.wx * y - b.wy * x); b.qw += k * (-b.wx * x - b.wy * y - b.wz * z);
      const l = Math.hypot(b.qx, b.qy, b.qz, b.qw); b.qx /= l; b.qy /= l; b.qz /= l; b.qw /= l;
      axes(b, b.m);
    }
    // 重疊的部分慢慢推開,不產生速度
    const moved = new Map<Piece, Vec3>(), at = (b: Piece | null) => (b && moved.get(b)) || { x: 0, y: 0, z: 0 };
    for (const c of list) {
      const A = at(c.a), B = at(c.b), left = c.deep - 0.01 - ((A.x - B.x) * c.nx + (A.y - B.y) * c.ny + (A.z - B.z) * c.nz);
      if (left <= 0) continue;
      const far = Math.min(left * 0.25, 1.5 * h), share = !c.two ? 1 : c.b!.mass / (c.a.mass + c.b!.mass);
      moved.set(c.a, { x: A.x + c.nx * far * share, y: A.y + c.ny * far * share, z: A.z + c.nz * far * share });
      if (share < 1) moved.set(c.b!, { x: B.x - c.nx * far * (1 - share), y: B.y - c.ny * far * (1 - share), z: B.z - c.nz * far * (1 - share) });
    }
    const limit = this.p.world.size / 2 - 3;
    for (const [b, d] of moved) { b.x += d.x; b.y += d.y; b.z += d.z; }
    for (const b of active) {
      if (Math.abs(b.x) > limit) { b.x = clamp(b.x, -limit, limit); b.vx = 0; } if (Math.abs(b.z) > limit) { b.z = clamp(b.z, -limit, limit); b.vz = 0; }
      // 保險:中心不會掉到地面下
      const floor = this.terrain.heightAt(b.x, b.z) - 0.1; if (b.y < floor && b.bed < floor + 0.5) { b.y = floor; b.vy = Math.max(0, b.vy); }
    }
  }
  /** side 為 1 時檢查 a 的點有沒有進到 b,-1 時反過來 */
  private probe(list: Contact[], a: Piece, b: Piece, side: 1 | -1, felt: (b: Piece, v: number) => void, blows: Map<Piece, number>) {
    const [p, o] = side > 0 ? [a, b] : [b, a], { m } = o, e = [o.hx - SKIN, o.hy - SKIN, o.hz - SKIN], n = p.m, X = p.x - o.x, Y = p.y - o.y, Z = p.z - o.z;
    // 沿對方任一軸完全分開的,不必逐點檢查
    for (let t = 0; t < 9; t += 3) { const x = m[t], y = m[t + 1], z = m[t + 2]; if (Math.abs(X * x + Y * y + Z * z) >= e[t / 3] + p.hx * Math.abs(n[0] * x + n[1] * y + n[2] * z) + p.hy * Math.abs(n[3] * x + n[4] * y + n[5] * z) + p.hz * Math.abs(n[6] * x + n[7] * y + n[8] * z)) return; }
    for (const [i, j, k] of SPOTS) {
      const q = this.out(p, i * p.hx, j * p.hy, k * p.hz), dx = q.x - o.x, dy = q.y - o.y, dz = q.z - o.z;
      const l = [dx * m[0] + dy * m[1] + dz * m[2], dx * m[3] + dy * m[4] + dz * m[5], dx * m[6] + dy * m[7] + dz * m[8]];
      let best = Infinity, axis = 0;
      for (let t = 0; t < 3; t++) { const gap = e[t] - Math.abs(l[t]); if (gap < best) { best = gap; axis = t; } }
      if (best <= 0) continue;
      const s = (Math.sign(l[axis]) || 1) * side, c = axis * 3, v = this.touching(list, a, b, q.x, q.y, q.z, m[c] * s, m[c + 1] * s, m[c + 2] * s, best);
      felt(a, v);
      if (b.fixed && v > 1.5) blows.set(b, Math.max(blows.get(b) ?? 0, ((v - 1.5) ** 2 * a.mass) / 3200));
      if (v > 0.6 && b.asleep) { this.wake(b); }
    }
  }
  private solve(c: Contact) {
    const { a, b, nx, ny, nz, two } = c;
    let j = c.mass * (c.bounce - this.closing(c));
    const was = c.jn; c.jn = Math.max(0, was + j); j = c.jn - was;
    this.push(a, c.ax, c.ay, c.az, nx * j, ny * j, nz * j); if (two) this.push(b!, c.bx, c.by, c.bz, -nx * j, -ny * j, -nz * j);
    // 摩擦
    let vx = a.vx + a.wy * c.az - a.wz * c.ay, vy = a.vy + a.wz * c.ax - a.wx * c.az, vz = a.vz + a.wx * c.ay - a.wy * c.ax;
    if (two) { vx -= b!.vx + b!.wy * c.bz - b!.wz * c.by; vy -= b!.vy + b!.wz * c.bx - b!.wx * c.bz; vz -= b!.vz + b!.wx * c.by - b!.wy * c.bx; }
    const n = vx * nx + vy * ny + vz * nz; vx -= n * nx; vy -= n * ny; vz -= n * nz;
    let jx = c.jx - vx * c.mass * 0.6, jy = c.jy - vy * c.mass * 0.6, jz = c.jz - vz * c.mass * 0.6;
    const size = Math.hypot(jx, jy, jz), most = 0.7 * c.jn; if (size > most) { const k = size > 0 ? most / size : 0; jx *= k; jy *= k; jz *= k; }
    const ex = jx - c.jx, ey = jy - c.jy, ez = jz - c.jz; c.jx = jx; c.jy = jy; c.jz = jz;
    this.push(a, c.ax, c.ay, c.az, ex, ey, ez); if (two) this.push(b!, c.bx, c.by, c.bz, -ex, -ey, -ez);
  }

  // ── 地形與機具 ──
  /** 地面變了:地基被挖空的會垮,底下被挖低的會往下掉 */
  private dug() {
    let base = false;
    for (const b of this.pieces) {
      if (b.fixed) { if (b.y - b.hy < this.at.y - 0.1 && this.terrain.heightAt(b.x, b.z) <= b.y - b.hy + 0.12) base = true; }
      else if (b.asleep && this.terrain.heightAt(b.x, b.z) < b.bed - 0.08) { this.wake(b); b.alone = 0; this.stir(b); }
    }
    if (base) { this.settle(); this.busy = true; }
  }
  /** 移動中的機具把地上的水泥塊推開,機具本身不受阻 */
  private shove(bodies: readonly Body[], dt: number, hammer: readonly Body[], beside: Piece | null) {
    [...bodies, ...hammer].forEach((b, i) => {
      const w = this.parked[i], far = w ? Math.abs(b.x - w.x) + Math.abs(b.z - w.z) + Math.abs(b.base - w.base) + Math.abs(b.top - w.top) : 0;
      // 鋼釺插在塊裡時,停著也要繼續推到完全離開
      if (w && far < 1e-3 && i < bodies.length) return;
      this.parked[i] = { x: b.x, z: b.z, base: b.base, top: b.top };
      if (!w || Math.hypot(b.x - this.at.x, b.z - this.at.z) > 90) return;
      for (const c of this.pieces) {
        if (c.fixed || (i >= bodies.length && c !== beside) || Math.hypot(c.x - b.x, c.z - b.z) > c.reach + b.radius) continue;
        const { m } = c, y = clamp(c.y, b.base, b.top), dx = b.x - c.x, dy = y - c.y, dz = b.z - c.z;
        const q = this.out(c, clamp(dx * m[0] + dy * m[1] + dz * m[2], -c.hx, c.hx), clamp(dx * m[3] + dy * m[4] + dz * m[5], -c.hy, c.hy), clamp(dx * m[6] + dy * m[7] + dz * m[8], -c.hz, c.hz));
        const nx = q.x - b.x, nz = q.z - b.z, d = Math.hypot(nx, nz), over = b.radius - d;
        // 太低的可以開過去,太高的碰不到
        if (over <= 0 || c.y + Math.abs(m[1]) * c.hx + Math.abs(m[4]) * c.hy + Math.abs(m[7]) * c.hz < b.base + 0.12 || q.y > b.top + 0.3) continue;
        const ex = d > 1e-3 ? nx / d : c.x - b.x, ez = d > 1e-3 ? nz / d : c.z - b.z, l = Math.hypot(ex, ez) || 1, want = Math.min(over / dt, 2), now = (c.vx * ex + c.vz * ez) / l;
        this.wake(c); c.alone = 0; this.stir(c);
        if (now < want) { c.vx += (ex / l) * (want - now); c.vz += (ez / l) * (want - now); }
      }
    });
  }
  /** 直立圓柱或圓球侵入還立著的牆多深;沒碰到為負值 */
  depth(list: readonly Body[]): number {
    let worst = -9;
    for (const d of list) {
      if (Math.hypot(d.x - this.at.x, d.z - this.at.z) > 9 + d.radius) continue;
      for (const b of this.pieces) {
        if (!b.fixed || b.y + b.hy < d.base + 0.12 || b.y - b.hy > d.top - 0.05) continue;
        const dx = d.x - b.x, dz = d.z - b.z, u = Math.abs(dx * b.m[0] + dz * b.m[2]) - b.hx, w = Math.abs(dx * b.m[6] + dz * b.m[8]) - b.hz;
        const side = Math.hypot(Math.max(u, 0), Math.max(w, 0)) + Math.min(Math.max(u, w), 0);
        const up = d.ball ? Math.max(0, Math.abs((d.base + d.top) / 2 - b.y) - b.hy) : 0;
        worst = Math.max(worst, d.radius - Math.hypot(Math.max(side, 0), up) - Math.min(side, 0));
      }
    }
    return worst;
  }
  /** 牆當成圓柱,供吊物碰撞;項目數固定 */
  posts(): Body[] { return this.slots.map((b) => (b ? { x: b.x, z: b.z, radius: b.hx, base: b.y - b.hy, top: b.y + b.hy, ball: true, wall: true } : { x: 0, z: 0, radius: 0, base: -99, top: -99, ball: true, wall: true })); }
  /** 長方形範圍裡有沒有牆或水泥塊 */
  within(at: { x: number; z: number }, heading: number, long: number, wide: number): boolean {
    const fx = Math.sin(heading), fz = Math.cos(heading);
    return this.pieces.some((b) => { const dx = b.x - at.x, dz = b.z - at.z, r = Math.min(b.reach, Math.hypot(b.hx, b.hz) + 0.2); return Math.abs(dx * fx + dz * fz) < long + r && Math.abs(dx * fz - dz * fx) < wide + r; });
  }
  /** (x, z) 附近的構件,供同一步裡反覆查頂面 */
  around(x: number, z: number, far: number): Piece[] { return this.pieces.filter((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < (b.reach + far) ** 2); }
  /** (x, z) 處最高的構件頂面,只看不高於 limit 的 */
  top(x: number, z: number, limit: number, list: readonly Piece[] = this.pieces): { y: number; piece: Piece | null } {
    let y = -Infinity, piece: Piece | null = null;
    for (const b of list) {
      const dx = x - b.x, dz = z - b.z; if (dx * dx + dz * dz > b.reach * b.reach || b.y + b.reach < y) continue;
      // 由上往下的直線穿過方塊的最高點
      const { m } = b; let lo = -Infinity, hi = Infinity;
      for (const [i, h] of [b.hx, b.hy, b.hz].entries()) {
        const o = dx * m[i * 3] + dz * m[i * 3 + 2], v = m[i * 3 + 1];
        if (Math.abs(v) < 1e-6) { if (Math.abs(o) > h) hi = -Infinity; continue; }
        const s = (-h - o) / v, t = (h - o) / v; lo = Math.max(lo, Math.min(s, t)); hi = Math.min(hi, Math.max(s, t));
      }
      if (lo <= hi && b.y + hi <= limit && b.y + hi > y) { y = b.y + hi; piece = b; }
    }
    return { y, piece };
  }
  /** 破碎錘在 at 敲碎一塊:整塊變成碎石,旁邊的小塊也跟著碎。回傳碎掉的體積 */
  crack(at: Vec3, radius: number): number {
    const hit = this.top(at.x, at.z, at.y + 0.35).piece; if (!hit) return 0;
    const near = this.pieces.filter((b) => b === hit || (!b.fixed && volume(b) < 0.2 && Math.hypot(b.x - at.x, b.y - at.y, b.z - at.z) < radius)), v = near.reduce((n, b) => n + volume(b), 0);
    for (const b of near) this.crumble(b, 0, 0, 0);
    this.busy = true; if (hit.fixed) this.settle();
    return v;
  }
  /** 射線打到的位置與距離 */
  ray(from: Vec3, dir: Vec3): { x: number; y: number; z: number; far: number; fixed: boolean } | null {
    let best = Infinity, fixed = false;
    for (const b of this.pieces) {
      const { m } = b, e = [b.hx, b.hy, b.hz], d = [from.x - b.x, from.y - b.y, from.z - b.z]; let lo = 0, hi = best;
      for (let i = 0; i < 3 && lo <= hi; i++) {
        const o = d[0] * m[i * 3] + d[1] * m[i * 3 + 1] + d[2] * m[i * 3 + 2], v = dir.x * m[i * 3] + dir.y * m[i * 3 + 1] + dir.z * m[i * 3 + 2];
        if (Math.abs(v) < 1e-9) { if (Math.abs(o) > e[i]) lo = Infinity; continue; }
        const s = (-e[i] - o) / v, t = (e[i] - o) / v; lo = Math.max(lo, Math.min(s, t)); hi = Math.min(hi, Math.max(s, t));
      }
      if (lo <= hi && lo < best) { best = lo; fixed = b.fixed; }
    }
    return best < Infinity ? { x: from.x + dir.x * best, y: from.y + dir.y * best, z: from.z + dir.z * best, far: best, fixed } : null;
  }
}
