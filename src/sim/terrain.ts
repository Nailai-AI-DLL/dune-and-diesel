import type { Params } from '../config/params';
import { GRAVEL, SAND, SOIL, type Land } from './land';

/** 機具需要的地面查詢。 */
export interface Terrain {
  /** 地表高度(格子間內插),給履帶與鏡頭用 */
  heightAt(x: number, z: number): number;
  /** 該點所在格子的硬土頂面;鏟斗只會被硬土擋住 */
  hardAt(x: number, z: number): number;
  /** 斗齒能否切入此處 */
  diggable(x: number, z: number): boolean;
}
/** 挖不動的平地,供單獨測試機具。 */
export const flatTerrain: Terrain = { heightAt: () => 0, hardAt: () => 0, diggable: () => false };

/** 開場地形的抽樣;地圖改版後舊存檔對不上 */
export interface MapSample { n: number; land: Float32Array }
/** 一塊 8 m 見方的地形,只記錄與開場不同的格子 */
export interface TileSave { key: number; at: Uint32Array; hard: Float32Array; loose: Float32Array; mix: Float32Array }

export interface DirtyRect { x0: number; x1: number; z0: number; z1: number }

/**
 * 可變形地形。每格存硬土頂面 hard 與其上鬆土厚度 loose,地表為兩者相加。
 * 所有體積以鬆土計:硬土體積乘以膨脹係數。
 */
export class DeformableTerrain implements Terrain {
  readonly n: number;
  readonly cell: number;
  readonly half: number;
  readonly hard: Float64Array;
  readonly loose: Float64Array;
  /** 鬆土的土質(0 沙、1 土、2 碎石),依體積平均 */ readonly mix: Float32Array;
  /** 原始地面高度,以及鬆沙底、碎石頂的高度 */
  readonly origin: Float32Array; private readonly sandFloor: Float32Array; private readonly gravelTop: Float32Array;
  /** 最近一次 cut 或 scrape 取走的土質 */ takenMix = SOIL;
  private readonly area: number;
  /** 變動次數,用來判斷需不需要存檔 */ changes = 0;
  /** 自上次存檔以來變動過的地塊 */ readonly unsaved = new Set<number>();
  private queue: number[] = [];
  private queued: Uint8Array;
  /** 變動範圍以 8 m 方塊分開記錄,相距很遠的變動不會合成一大塊 */
  private dirty = new Map<number, DirtyRect>();
  private readonly tile: number;
  /** 八個鄰格:位移、索引差、距離 */
  private readonly near: { dx: number; dz: number; di: number; dist: number }[] = [];

  constructor(size: number, cell: number, private soil: Params['soil'], land?: Land) {
    this.tile = Math.max(1, Math.round(8 / cell));
    this.n = Math.round(size / cell);
    this.cell = size / this.n;
    this.half = size / 2;
    this.area = this.cell ** 2;
    this.hard = new Float64Array(this.n ** 2);
    this.loose = new Float64Array(this.n ** 2);
    this.queued = new Uint8Array(this.n ** 2);
    this.mix = new Float32Array(this.n ** 2).fill(SOIL);
    this.origin = new Float32Array(this.n ** 2);
    // 沒有指定地形時是全平、單一土質
    this.sandFloor = new Float32Array(this.n ** 2).fill(Infinity);
    this.gravelTop = new Float32Array(this.n ** 2).fill(-Infinity);
    if (land) for (let i = 0; i < this.hard.length; i++) {
      const cx = i % this.n, x = (cx + 0.5) * this.cell - this.half, z = ((i - cx) / this.n + 0.5) * this.cell - this.half, h = land.height(x, z);
      this.hard[i] = h; this.origin[i] = h;
      this.sandFloor[i] = h - land.sand(x, z); this.gravelTop[i] = h - land.gravel(x, z);
    }
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++)
      if (dx || dz) this.near.push({ dx, dz, di: dz * this.n + dx, dist: Math.hypot(dx, dz) * this.cell });
  }

  private col(v: number) { return Math.min(this.n - 1, Math.max(0, Math.floor((v + this.half) / this.cell))); }
  private index(x: number, z: number) { return this.col(z) * this.n + this.col(x); }
  top(i: number) { return this.hard[i] + this.loose[i]; }
  hardAt(x: number, z: number) { return this.hard[this.index(x, z)]; }
  topAt(x: number, z: number) { return this.top(this.index(x, z)); }
  diggable(x: number, z: number) {
    const edge = this.half - this.soil.border;
    return Math.abs(x) < edge && Math.abs(z) < edge;
  }
  /** 第 i 格在高度 y 的原生土質 */
  kind(i: number, y: number) { return y <= this.gravelTop[i] ? GRAVEL : y > this.sandFloor[i] ? SAND : SOIL; }
  /** 該處表面的土質 */
  mixAt(x: number, z: number) { const i = this.index(x, z); return this.loose[i] > 0.01 ? this.mix[i] : this.kind(i, this.hard[i] - 1e-4); }
  /** 該處裸露或鬆土下方的土質對應的挖掘阻力倍率 */
  resistanceAt(x: number, z: number) {
    const i = this.index(x, z), k = this.kind(i, this.hard[i] - 1e-4);
    return k === SAND ? this.soil.sandResistance : k === GRAVEL ? this.soil.gravelResistance : 1;
  }
  /** 把厚 depth、土質 mix 的土混進第 i 格(加入前呼叫) */
  private blend(i: number, depth: number, mix: number) {
    const old = this.loose[i], all = old + depth;
    if (all > 0) this.mix[i] = (this.mix[i] * old + mix * depth) / all;
  }

  heightAt(x: number, z: number): number {
    const max = this.n - 1.001;
    const u = Math.min(max, Math.max(0, (x + this.half) / this.cell - 0.5));
    const v = Math.min(max, Math.max(0, (z + this.half) / this.cell - 0.5));
    const iu = Math.floor(u), iv = Math.floor(v), fu = u - iu, fv = v - iv, i = iv * this.n + iu;
    return (this.top(i) * (1 - fu) + this.top(i + 1) * fu) * (1 - fv)
      + (this.top(i + this.n) * (1 - fu) + this.top(i + this.n + 1) * fu) * fv;
  }

  /**
   * 挖鬆 (x,z) 所在格子高於 y 的土,取走最多 room 體積,回傳取走量。
   * 取不完的留在原格變成鬆土,不搬動,因此不會憑空堆高。先取鬆土,再取硬土。
   */
  cut(x: number, z: number, y: number, room = Infinity): number {
    if (!this.diggable(x, z)) return 0;
    const i = this.index(x, z), hard = this.hard[i];
    const floor = Math.max(y, -this.soil.bedrock);
    if (floor >= this.top(i) || (room <= 0 && floor >= hard)) return 0;
    const above = floor >= hard ? this.top(i) - floor : this.loose[i] + (hard - floor) * this.soil.swell;
    const under = floor >= hard ? floor - hard : 0;
    const taken = Math.min(above * this.area, Math.max(0, room));
    if (floor < hard) this.blend(i, (hard - floor) * this.soil.swell, this.kind(i, (hard + floor) / 2));
    this.takenMix = this.mix[i];
    this.hard[i] = Math.min(hard, floor);
    this.loose[i] = under + Math.max(0, above - taken / this.area);
    this.touch(i);
    return taken;
  }

  /** 取走高於 y 的鬆土;厚度超過 limit 時視為埋在土堆裡,不取。 */
  scrape(x: number, z: number, y: number, limit: number): number {
    if (!this.diggable(x, z)) return 0;
    const i = this.index(x, z), floor = Math.max(y, this.hard[i]), depth = this.top(i) - floor;
    if (depth <= 0 || depth > limit) return 0;
    this.takenMix = this.mix[i];
    this.loose[i] = floor - this.hard[i];
    this.touch(i);
    return depth * this.area;
  }

  /** 在半徑內以中央較高的分布堆上鬆土;超出地圖的部分收回邊界內。 */
  deposit(x: number, z: number, volume: number, radius: number, mix = SOIL): void {
    if (volume <= 0) return;
    const edge = this.half - this.soil.border;
    x = Math.min(edge, Math.max(-edge, x)); z = Math.min(edge, Math.max(-edge, z));
    const x0 = this.col(x - radius), x1 = this.col(x + radius), z0 = this.col(z - radius), z1 = this.col(z + radius);
    const picks: number[] = [], weights: number[] = [];
    let sum = 0;
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      const d = Math.hypot((cx + 0.5) * this.cell - this.half - x, (cz + 0.5) * this.cell - this.half - z);
      const w = 1 - d / (radius + this.cell);
      if (w > 0) { picks.push(cz * this.n + cx); weights.push(w); sum += w; }
    }
    picks.forEach((i, k) => { this.blend(i, (volume * weights[k]) / sum / this.area, mix); this.loose[i] += (volume * weights[k]) / sum / this.area; this.touch(i); });
  }

  private enqueue(i: number) { if (!this.queued[i]) { this.queued[i] = 1; this.queue.push(i); } }

  /** 標記格子變動:重畫,並讓自己與鄰格重新檢查坡度。 */
  private touch(i: number) {
    const x = i % this.n, z = (i - x) / this.n, key = Math.floor(z / this.tile) * 65536 + Math.floor(x / this.tile), d = this.dirty.get(key);
    if (!d) this.dirty.set(key, { x0: x, x1: x, z0: z, z1: z });
    else { d.x0 = Math.min(d.x0, x); d.x1 = Math.max(d.x1, x); d.z0 = Math.min(d.z0, z); d.z1 = Math.max(d.z1, z); }
    this.changes++;
    this.unsaved.add(Math.floor(z / this.tile) * this.across + Math.floor(x / this.tile));
    this.around(i);
  }
  /** 自己與鄰格都要重新檢查坡度 */
  private around(i: number) {
    const x = i % this.n, z = (i - x) / this.n;
    this.enqueue(i);
    for (const { dx, dz, di } of this.near)
      if (x + dx >= 0 && x + dx < this.n && z + dz >= 0 && z + dz < this.n) this.enqueue(i + di);
  }

  /** 取出自上次以來變動的範圍,供畫面更新。 */
  takeDirty(): DirtyRect[] { const d = [...this.dirty.values()]; this.dirty.clear(); return d; }
  get activeCells() { return this.queue.length; }

  /** 坡度設定改變後,重新檢查所有格子 */
  wake() { for (let i = 0; i < this.hard.length; i++) this.enqueue(i); }

  /** 崩落一步:每格往超出坡度最多的鄰格移動一點。超過單步上限的格子留到下一步。回傳滑落總量與滑最多的位置。 */
  relax(): { volume: number; x: number; z: number } {
    let slid = 0, most = 0, where = 0;
    const { looseSlope, hardSlope, slideSpeed, slideRate, slideMax, steepRate, crumbleMax, swell, settle, maxCellsPerStep } = this.soil;
    const tanLoose = Math.tan(looseSlope), walls = [Math.tan(this.soil.sandSlope), Math.tan(hardSlope), Math.tan(this.soil.gravelSlope)];
    const batch = this.queue.splice(0, maxCellsPerStep);
    for (const i of batch) this.queued[i] = 0;
    for (const i of batch) {
      const x = i % this.n, z = (i - x) / this.n;
      const top = this.top(i), hard = this.hard[i], native = this.kind(i, hard - 1e-4), tanHard = walls[native];
      let flow = settle, to = -1, crumble = settle;
      for (const { dx, dz, di, dist } of this.near) {
        if (x + dx < 0 || x + dx >= this.n || z + dz < 0 || z + dz >= this.n) continue;
        const other = this.top(i + di);
        const over = top - other - tanLoose * dist;
        if (over > flow) { flow = over; to = i + di; }
        crumble = Math.max(crumble, hard - other - tanHard * dist);
      }
      let moved = false;
      if (to >= 0 && this.loose[i] > 0) {
        const amount = Math.min(this.loose[i], slideSpeed * Math.min(Math.max(slideMax, flow * steepRate), Math.max(flow * slideRate, settle / 2)));
        this.loose[i] -= amount;
        this.blend(to, amount, this.mix[i]);
        this.loose[to] += amount;
        slid += amount;
        if (amount > most) { most = amount; where = i; }
        this.touch(to);
        moved = true;
      }
      if (crumble > settle) {
        const drop = slideSpeed * Math.min(crumbleMax, Math.max(crumble * slideRate, settle / 2));
        this.hard[i] -= drop;
        this.blend(i, drop * swell, native);
        this.loose[i] += drop * swell;
        moved = true;
      }
      if (moved) this.touch(i);
    }
    const at = (v: number) => (v + 0.5) * this.cell - this.half, col = where % this.n;
    return { volume: slid * this.area, x: at(col), z: at((where - col) / this.n) };
  }

  /** 範圍內的鬆土緩緩沉降消失,每格最多 depth,回傳消失的體積。 */
  absorb(x: number, z: number, half: number, depth: number): number {
    let gone = 0;
    for (let cz = this.col(z - half); cz <= this.col(z + half - 1e-6); cz++)
      for (let cx = this.col(x - half), i = cz * this.n + cx; cx <= this.col(x + half - 1e-6); cx++, i++) {
        if (this.loose[i] <= 0) continue;
        const d = Math.min(this.loose[i], depth);
        this.loose[i] -= d;
        gone += d;
        this.touch(i);
      }
    return gone * this.area;
  }

  /** 每邊有幾塊 */
  private get across() { return Math.ceil(this.n / this.tile); }
  sample(): MapSample { return { n: this.n, land: Float32Array.from({ length: Math.ceil(this.origin.length / 211) }, (_, i) => this.origin[i * 211]) }; }
  private saveTile(key: number): TileSave {
    // 遊玩中每幾秒執行一次,用單純的迴圈避免畫面停頓
    const { n, tile, hard, loose, mix, origin } = this, x0 = (key % this.across) * tile, z0 = Math.floor(key / this.across) * tile, all = new Uint32Array(tile * tile); let count = 0;
    for (let z = z0; z < Math.min(n, z0 + tile); z++) for (let i = z * n + x0, end = z * n + Math.min(n, x0 + tile); i < end; i++)
      if (loose[i] !== 0 || Math.fround(hard[i]) !== origin[i]) all[count++] = i;
    const out: TileSave = { key, at: all.slice(0, count), hard: new Float32Array(count), loose: new Float32Array(count), mix: new Float32Array(count) };
    for (let k = 0; k < count; k++) { const i = all[k]; out.hard[k] = hard[i]; out.loose[k] = loose[i]; out.mix[k] = mix[i]; }
    return out;
  }
  /** 下次存檔時整張地圖重寫 */
  resave() { for (let k = 0; k < this.across ** 2; k++) this.unsaved.add(k); }
  /** 取出自上次以來有變動的地塊,供存檔 */
  takeUnsaved(): TileSave[] { const out = [...this.unsaved].map((k) => this.saveTile(k)); this.unsaved.clear(); return out; }

  /** 檢查存檔是否屬於這張地圖且內容完整 */
  fits(map: MapSample, tiles: readonly TileSave[]): boolean {
    const mine = this.sample(), cells = this.hard.length;
    const good = (a: unknown, count: number, low: number, high: number) => a instanceof Float32Array && a.length === count && a.every((v) => v >= low && v <= high);
    // 抽樣容許 1 公釐誤差:瀏覽器更新後,數學函式的末位可能略有不同
    if (!map || map.n !== this.n || !good(map.land, mine.land.length, -100, 100) || map.land.some((v, i) => Math.abs(v - mine.land[i]) > 1e-3)) return false;
    return tiles.every((t) => !!t && t.at instanceof Uint32Array && t.at.every((i) => i < cells)
      && good(t.hard, t.at.length, -this.soil.bedrock - 0.01, 100) && good(t.loose, t.at.length, 0, 100) && good(t.mix, t.at.length, SAND, GRAVEL));
  }
  /** 套用到剛建立、還沒動過的地形。重新檢查這些格子的坡度,存檔時還在崩落的會繼續 */
  load(tiles: readonly TileSave[]): void {
    for (const t of tiles) t.at.forEach((i, k) => { this.hard[i] = t.hard[k]; this.loose[i] = t.loose[k]; this.mix[i] = t.mix[k]; });
    for (const t of tiles) for (const i of t.at) this.around(i);
  }

  /** 岩盤以上的總土量(鬆土體積)。 */
  totalVolume(): number {
    let sum = 0;
    for (let i = 0; i < this.hard.length; i++) sum += (this.hard[i] + this.soil.bedrock) * this.soil.swell + this.loose[i];
    return sum * this.area;
  }
}
