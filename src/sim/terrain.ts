import type { Params } from '../config/params';
import { GRAVEL, ROCK, SAND, SOIL, type Land } from './land';

/** 機具需要的地面查詢。 */
export interface Terrain {
  /** 地表高度(格子間內插),給履帶與鏡頭用 */
  heightAt(x: number, z: number): number;
  /** 該點所在格子的硬土頂面;鏟斗只會被硬土擋住 */
  hardAt(x: number, z: number): number;
  /** 斗齒能否切入此處 */
  diggable(x: number, z: number): boolean;
  /** 該點所在格子的岩石頂面;只有破碎錘敲得碎 */
  rockAt(x: number, z: number): number;
}
/** 挖不動的平地,供單獨測試機具。 */
export const flatTerrain: Terrain = { heightAt: () => 0, hardAt: () => 0, diggable: () => false, rockAt: () => -Infinity };

/** 開場地形的抽樣;地圖改版後舊存檔對不上 */
export interface MapSample { n: number; land: Float32Array }
/** 一塊 8 m 見方的地形,只記錄與開場不同的格子 */
export interface TileSave { key: number; at: Uint32Array; hard: Float32Array; loose: Float32Array; mix: Float32Array; /** 壓實層厚度與土質;壓路機出現前的存檔沒有 */ packed?: Float32Array; packedMix?: Float32Array; /** 灑水留下的濕度刻度(見 DeformableTerrain.wet);沒有濕過的地塊不記 */ rock?: Float32Array; wet?: Float32Array }

/** 濕的表層有多厚(公尺) */
const DAMP = 0.07;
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
  /** 硬土最上層由壓路機壓實的厚度,與該層的土質 */ readonly packed: Float32Array; readonly packedMix: Float32Array;
  /** 濕度刻度:減去 dried 為此刻的濕度 0–1。變乾只需推進 dried,不必逐格更新 */ readonly wet: Float32Array;
  /** 至今累計乾了多少,1 為從全濕到全乾 */ dried = 0;
  /** 濕度刻度到過的最高值 */ private peak = 0;
  /** 還沒敲碎的岩石頂面。預設為岩盤深度,有露頭的地方較高 */ readonly rock: Float32Array; private readonly firstRock: Float32Array;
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
    this.packed = new Float32Array(this.n ** 2);
    this.packedMix = new Float32Array(this.n ** 2).fill(SOIL);
    this.wet = new Float32Array(this.n ** 2);
    // 沒有指定地形時是全平、單一土質
    this.sandFloor = new Float32Array(this.n ** 2).fill(Infinity);
    this.gravelTop = new Float32Array(this.n ** 2).fill(-Infinity);
    this.rock = new Float32Array(this.n ** 2).fill(-soil.bedrock);
    if (land) for (let i = 0; i < this.hard.length; i++) {
      const cx = i % this.n, x = (cx + 0.5) * this.cell - this.half, z = ((i - cx) / this.n + 0.5) * this.cell - this.half, h = land.height(x, z);
      this.hard[i] = h; this.origin[i] = h;
      this.sandFloor[i] = h - land.sand(x, z); this.gravelTop[i] = h - land.gravel(x, z);
      const deep = land.rock?.(x, z) ?? Infinity;
      if (deep < Infinity) { this.rock[i] = Math.max(-soil.bedrock, h - deep); if (this.rock[i] > h) this.rock[i] = h; }
    }
    this.firstRock = this.rock.slice();
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++)
      if (dx || dz) this.near.push({ dx, dz, di: dz * this.n + dx, dist: Math.hypot(dx, dz) * this.cell });
  }

  private col(v: number) { return Math.min(this.n - 1, Math.max(0, Math.floor((v + this.half) / this.cell))); }
  private index(x: number, z: number) { return this.col(z) * this.n + this.col(x); }
  top(i: number) { return this.hard[i] + this.loose[i]; }
  hardAt(x: number, z: number) { return this.hard[this.index(x, z)]; }
  rockAt(x: number, z: number) { return this.rock[this.index(x, z)]; }
  topAt(x: number, z: number) { return this.top(this.index(x, z)); }
  /** 比開場地面高多少;被挖低時為負 */
  raised(x: number, z: number) { const i = this.index(x, z); return this.top(i) - this.origin[i]; }
  diggable(x: number, z: number) {
    const edge = this.half - this.soil.border;
    return Math.abs(x) < edge && Math.abs(z) < edge;
  }
  /** 第 i 格在高度 y 的土質;壓實層為填進來的土(敲碎的岩石壓實後算碎石),其下為原生土 */
  kind(i: number, y: number) { return this.packed[i] > 0 && y > this.hard[i] - this.packed[i] ? Math.min(GRAVEL, Math.round(this.packedMix[i])) : this.native(i, y); }
  private native(i: number, y: number) { return y <= this.rock[i] ? ROCK : y <= this.gravelTop[i] ? GRAVEL : y > this.sandFloor[i] ? SAND : SOIL; }
  /** 該處表面的土質 */
  mixAt(x: number, z: number) { const i = this.index(x, z); return this.loose[i] > 0.01 ? this.mix[i] : this.kind(i, this.hard[i] - 1e-4); }
  /** 該處鬆土下方那一面的土質 */
  groundAt(x: number, z: number) { const i = this.index(x, z); return this.kind(i, this.hard[i] - 1e-4); }
  /** 該處地面的濕度 0–1。只影響外觀與揚塵,不影響挖掘與行駛 */
  /** 可能還有濕的地方 */
  get damp() { return this.peak > this.dried; }
  wetAt(x: number, z: number) { return Math.max(0, this.wet[this.index(x, z)] - this.dried); }
  /** 翻動或蓋上厚 depth 的土,濕的表層被挖走、蓋住或混進乾土 */
  private bury(i: number, depth: number) {
    const w = this.wet[i] - this.dried;
    if (w > 0) this.wet[i] = this.dried + w * Math.exp(-Math.abs(depth) / DAMP);
  }
  /**
   * 灑水:淋濕 (x,z) 為中心、沿 heading 長 length、寬 width 的範圍,rate 為這一步淋濕的比例。越靠近邊緣淋得越少。
   * 高於 top 的格子(噴嘴後方的高牆)淋不到。回傳範圍內的平均濕度。
   */
  moisten(x: number, z: number, heading: number, width: number, length: number, top: number, rate: number): number {
    const fx = Math.sin(heading), fz = Math.cos(heading), far = Math.hypot(width, length) / 2;
    let sum = 0, all = 0;
    for (let cz = this.col(z - far); cz <= this.col(z + far); cz++) for (let cx = this.col(x - far); cx <= this.col(x + far); cx++) {
      const dx = (cx + 0.5) * this.cell - this.half - x, dz = (cz + 0.5) * this.cell - this.half - z, u = Math.abs(dx * fz - dz * fx) / (width / 2), v = Math.abs(dx * fx + dz * fz) / (length / 2);
      if (u >= 1 || v >= 1) continue;
      const i = cz * this.n + cx, edge = Math.min(1, (1 - u) * 3) * Math.min(1, (1 - v) * 3);
      if (this.top(i) > top) continue;
      const w = Math.max(0, this.wet[i] - this.dried), now = w + (1 - w) * Math.min(1, rate * edge);
      sum += now * edge; all += edge;
      if (now - w < 1e-4) continue;
      this.wet[i] = this.dried + now; if (this.wet[i] > this.peak) this.peak = this.wet[i];
      this.mark(i);
    }
    return all > 0 ? sum / all : 0;
  }
  /** 該處裸露或鬆土下方的土質對應的挖掘阻力倍率 */
  resistanceAt(x: number, z: number) {
    const i = this.index(x, z), k = this.kind(i, this.hard[i] - 1e-4);
    return k === SAND ? this.soil.sandResistance : k >= GRAVEL ? this.soil.gravelResistance : 1;
  }
  /** 把第 i 格高於 floor 的硬土挖鬆,混進該格鬆土的土質(鬆土厚度由呼叫端更新)。y 為判斷原生土質的高度,省略時取中間 */
  private loosen(i: number, floor: number, y?: number) {
    const { swell } = this.soil, hard = this.hard[i], pack = Math.min(this.packed[i], hard - floor);
    let kept = 0;
    if (pack > 0) {
      this.blend(i, pack * swell, this.packedMix[i]);
      this.packed[i] = this.packed[i] - pack < 1e-4 ? 0 : this.packed[i] - pack;
      kept = pack * swell; this.loose[i] += kept;
    }
    const rest = hard - pack - floor;
    if (rest > 0) this.blend(i, rest * swell, this.native(i, y ?? (hard - pack + floor) / 2));
    this.loose[i] -= kept;
    this.hard[i] = floor;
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
    const floor = Math.max(y, this.rock[i]);
    if (floor >= this.top(i) || (room <= 0 && floor >= hard)) return 0;
    const above = floor >= hard ? this.top(i) - floor : this.loose[i] + (hard - floor) * this.soil.swell;
    const under = floor >= hard ? floor - hard : 0;
    const taken = Math.min(above * this.area, Math.max(0, room));
    if (floor < hard) this.loosen(i, floor);
    this.takenMix = this.mix[i];
    this.bury(i, Math.max(hard - floor, taken / this.area));
    this.loose[i] = under + Math.max(0, above - taken / this.area);
    this.touch(i);
    return taken;
  }

  /**
   * 敲碎 (x,z) 周圍的硬土與岩石,就地變成鬆的碎塊,不搬動也不增減土量。中央最深,邊緣參差。
   * 不低於 soil.deepest。回傳敲碎的體積(鬆土計)與平均土質。
   */
  shatter(x: number, z: number, radius: number, depth: number): { volume: number; mix: number } {
    const { swell, deepest } = this.soil;
    let volume = 0, kind = 0;
    for (let cz = this.col(z - radius); cz <= this.col(z + radius); cz++) for (let cx = this.col(x - radius); cx <= this.col(x + radius); cx++) {
      const px = (cx + 0.5) * this.cell - this.half, pz = (cz + 0.5) * this.cell - this.half, i = cz * this.n + cx, rough = Math.sin(i * 12.9898) * 43758.5453, jag = rough - Math.floor(rough);
      const d = Math.hypot(px - x, pz - z) / (radius * (0.82 + 0.36 * jag));
      if (d >= 1 || !this.diggable(px, pz)) continue;
      const hard = this.hard[i], floor = Math.max(-deepest, hard - depth * Math.sqrt(1 - d ** 4) * (0.8 + 0.4 * jag)), stone = Math.min(hard, this.rock[i]);
      if (hard - floor < 1e-3) continue;
      const before = this.loose[i];
      if (hard > stone) { const to = Math.max(floor, stone); this.loosen(i, to); this.loose[i] += (hard - to) * swell; kind += this.mix[i] * (hard - to); }
      if (floor < stone) { this.blend(i, (stone - floor) * swell, ROCK); this.loose[i] += (stone - floor) * swell; this.hard[i] = floor; kind += ROCK * (stone - floor); }
      if (floor < this.rock[i]) this.rock[i] = floor;
      // 位置存成單精度,硬土面要與岩石面對齊,才不會留下極薄的一層
      volume += this.loose[i] - before;
      this.bury(i, hard - floor); this.touch(i);
    }
    return { volume: volume * this.area, mix: volume > 0 ? (kind * swell) / volume : SOIL };
  }

  /** 取走高於 y 的鬆土;厚度超過 limit 時視為埋在土堆裡,不取。 */
  scrape(x: number, z: number, y: number, limit: number): number {
    if (!this.diggable(x, z)) return 0;
    const i = this.index(x, z), floor = Math.max(y, this.hard[i]), depth = this.top(i) - floor;
    if (depth <= 0 || depth > limit) return 0;
    this.takenMix = this.mix[i];
    this.loose[i] = floor - this.hard[i];
    this.bury(i, depth);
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
    picks.forEach((i, k) => { this.blend(i, (volume * weights[k]) / sum / this.area, mix); this.loose[i] += (volume * weights[k]) / sum / this.area; this.bury(i, (volume * weights[k]) / sum / this.area); this.touch(i); });
  }

  private enqueue(i: number) { if (!this.queued[i]) { this.queued[i] = 1; this.queue.push(i); } }

  /** 標記格子變動:重畫,並讓自己與鄰格重新檢查坡度。 */
  private touch(i: number) { this.mark(i); this.around(i); }
  /** 重畫並列入存檔 */
  private mark(i: number) {
    const x = i % this.n, z = (i - x) / this.n, key = Math.floor(z / this.tile) * 65536 + Math.floor(x / this.tile), d = this.dirty.get(key);
    if (!d) this.dirty.set(key, { x0: x, x1: x, z0: z, z1: z });
    else { d.x0 = Math.min(d.x0, x); d.x1 = Math.max(d.x1, x); d.z0 = Math.min(d.z0, z); d.z1 = Math.max(d.z1, z); }
    this.changes++;
    this.unsaved.add(Math.floor(z / this.tile) * this.across + Math.floor(x / this.tile));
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
        this.bury(i, amount); this.bury(to, amount);
        slid += amount;
        if (amount > most) { most = amount; where = i; }
        this.touch(to);
        moved = true;
      }
      // 岩石不會自己崩落,立得住直壁
      const drop = crumble > settle ? Math.min(hard - this.rock[i], slideSpeed * Math.min(crumbleMax, Math.max(crumble * slideRate, settle / 2))) : 0;
      if (drop > 0) {
        this.loosen(i, hard - drop, hard - this.packed[i] - 1e-4);
        this.loose[i] += drop * swell;
        this.bury(i, drop);
        moved = true;
      }
      if (moved) this.touch(i);
    }
    const at = (v: number) => (v + 0.5) * this.cell - this.half, col = where % this.n;
    return { volume: slid * this.area, x: at(col), z: at((where - col) / this.n) };
  }

  /**
   * 鋼輪壓過一塊長方形地面:把高處的鬆土推到低處,再把鬆土壓成硬土。鬆土變硬時體積縮小,總土量不變。
   * at 為中心、方向、鋼輪底的高度與要壓成的坡度(每公尺升高多少),與鋼輪差超過 reach 的格子(坑邊、高牆)壓不到。
   * level、pack 為這一步整平與壓實的比例,depth 為壓得到的鬆土厚度,shave 為這一步可壓碎的硬土凸起。
   * 回傳壓實的體積、平均土質與鬆土厚度;沒有碰到地面時回傳 null。
   */
  press(at: { x: number; y: number; z: number; heading: number; slopeX: number; slopeZ: number }, width: number, length: number, reach: number, level: number, pack: number, depth: number, shave: number): { volume: number; mix: number; loose: number } | null {
    const { swell } = this.soil, fx = Math.sin(at.heading), fz = Math.cos(at.heading), far = Math.hypot(width, length) / 2;
    const cells: { i: number; over: number }[] = [];
    let mean = 0;
    for (let cz = this.col(at.z - far); cz <= this.col(at.z + far); cz++) for (let cx = this.col(at.x - far); cx <= this.col(at.x + far); cx++) {
      const x = (cx + 0.5) * this.cell - this.half, z = (cz + 0.5) * this.cell - this.half, r = (x - at.x) * fx + (z - at.z) * fz, w = (x - at.x) * fz - (z - at.z) * fx;
      if (Math.abs(r) > length / 2 || Math.abs(w) > width / 2 || !this.diggable(x, z)) continue;
      // over 為比鋼輪底高多少
      const i = cz * this.n + cx, over = this.top(i) - at.y - (x - at.x) * at.slopeX - (z - at.z) * at.slopeZ;
      if (Math.abs(over) > reach) continue;
      cells.push({ i, over }); mean += over;
    }
    const n = cells.length;
    if (n < 4) return null;
    mean /= n;
    // 高於平均面的土補到低處;補不完就少取一些
    const give = cells.map((c) => {
      const over = (c.over - mean) * level, soft = Math.min(Math.max(0, over), this.loose[c.i]);
      return { over, soft, /* 岩盤削不動 */ firm: over > soft ? Math.max(0, Math.min(over - soft, shave, this.hard[c.i] - this.rock[c.i])) : 0 };
    });
    const have = give.reduce((v, g) => v + g.soft + g.firm * swell, 0), room = give.reduce((v, g) => v + Math.max(0, -g.over), 0), part = have > 0 ? Math.min(1, room / have) : 0;
    let moved = 0, kind = 0;
    if (part > 0) give.forEach(({ soft, firm }, k) => {
      const i = cells[k].i, all = (soft + firm * swell) * part;
      if (all < 1e-7) return;
      if (firm > 0) { const cut = firm * part; this.loosen(i, this.hard[i] - cut); this.loose[i] += cut * swell; }
      this.loose[i] = Math.max(0, this.loose[i] - all);
      moved += all; kind += this.mix[i] * all;
      this.touch(i);
    });
    if (moved > 0) give.forEach(({ over }, k) => {
      if (over >= 0) return;
      const i = cells[k].i, add = (-over / room) * moved;
      this.blend(i, add, kind / moved); this.loose[i] += add;
      this.touch(i);
    });
    let volume = 0, mix = 0, loose = 0;
    for (const { i } of cells) {
      const was = this.loose[i];
      if (was > 0) {
        let d = Math.min(was, depth) * pack;
        if (d > 0 && was - d < 0.004) d = was;
        const gain = d / swell, all = this.packed[i] + gain;
        if (gain > 0) {
          this.packedMix[i] = (this.packedMix[i] * this.packed[i] + this.mix[i] * gain) / all;
          this.packed[i] = all; this.hard[i] += gain; this.loose[i] = was - d;
          volume += d; mix += this.mix[i] * d;
          this.touch(i);
        }
      }
      loose += this.loose[i];
    }
    return { volume: volume * this.area, mix: volume > 0 ? mix / volume : SOIL, loose: loose / n };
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
    const { n, tile, hard, loose, mix, origin, packed, packedMix, wet, dried } = this, x0 = (key % this.across) * tile, z0 = Math.floor(key / this.across) * tile, all = new Uint32Array(tile * tile); let count = 0;
    for (let z = z0; z < Math.min(n, z0 + tile); z++) for (let i = z * n + x0, end = z * n + Math.min(n, x0 + tile); i < end; i++)
      if (loose[i] !== 0 || packed[i] !== 0 || wet[i] > dried || Math.fround(hard[i]) !== origin[i]) all[count++] = i;
    const out: TileSave = { key, at: all.slice(0, count), hard: new Float32Array(count), loose: new Float32Array(count), mix: new Float32Array(count) };
    // 沒有壓實過的地塊不多存,每筆才夠小
    let firm = false; for (let k = 0; k < count && !firm; k++) firm = packed[all[k]] > 0;
    if (firm) { out.packed = new Float32Array(count); out.packedMix = new Float32Array(count); }
    let damp = false; for (let k = 0; k < count && !damp; k++) damp = wet[all[k]] > dried;
    let stone = false; for (let k = 0; k < count && !stone; k++) stone = this.rock[all[k]] !== this.firstRock[all[k]];
    if (stone) out.rock = Float32Array.from({ length: count }, (_, k) => this.rock[all[k]]);
    if (damp) out.wet = Float32Array.from({ length: count }, (_, k) => wet[all[k]]);
    for (let k = 0; k < count; k++) { const i = all[k]; out.hard[k] = hard[i]; out.loose[k] = loose[i]; out.mix[k] = mix[i]; if (firm) { out.packed![k] = packed[i]; out.packedMix![k] = packedMix[i]; } }
    return out;
  }
  /** 下次存檔時整張地圖重寫 */
  resave() { for (let k = 0; k < this.across ** 2; k++) this.unsaved.add(k); }
  /** 取出自上次以來有變動的地塊,供存檔 */
  takeUnsaved(): TileSave[] { const out = [...this.unsaved].map((k) => this.saveTile(k)); this.unsaved.clear(); return out; }

  /** 全部變動過的地塊,供匯出 */
  changedTiles(): TileSave[] { return Array.from({ length: this.across ** 2 }, (_, k) => this.saveTile(k)).filter((t) => t.at.length > 0); }

  /** 檢查存檔是否屬於這張地圖且內容完整。dried 為存檔當時的乾燥刻度 */
  fits(map: MapSample, tiles: readonly TileSave[], dried = 0): boolean {
    const mine = this.sample(), cells = this.hard.length;
    const good = (a: unknown, count: number, low: number, high: number) => a instanceof Float32Array && a.length === count && a.every((v) => v >= low && v <= high);
    // 抽樣容許 1 公釐誤差:瀏覽器更新後,數學函式的末位可能略有不同
    if (!map || map.n !== this.n || !good(map.land, mine.land.length, -100, 100) || map.land.some((v, i) => Math.abs(v - mine.land[i]) > 1e-3)) return false;
    return tiles.every((t) => !!t && t.at instanceof Uint32Array && t.at.every((i) => i < cells)
      && good(t.hard, t.at.length, -Math.max(this.soil.bedrock, this.soil.deepest) - 0.01, 100) && good(t.loose, t.at.length, 0, 100) && good(t.mix, t.at.length, SAND, ROCK)
      && (t.packed === undefined ? t.packedMix === undefined : good(t.packed, t.at.length, 0, 200) && good(t.packedMix, t.at.length, SAND, ROCK))
      && (t.rock === undefined || good(t.rock, t.at.length, -Math.max(this.soil.bedrock, this.soil.deepest) - 0.01, 100))
      && (t.wet === undefined || good(t.wet, t.at.length, 0, dried + 1.01)));
  }
  /** 套用到剛建立、還沒動過的地形。重新檢查這些格子的坡度,存檔時還在崩落的會繼續 */
  load(tiles: readonly TileSave[], dried = 0): void {
    this.dried = dried;
    for (const t of tiles) t.at.forEach((i, k) => { this.hard[i] = t.hard[k]; this.loose[i] = t.loose[k]; this.mix[i] = t.mix[k]; if (t.packed) { this.packed[i] = t.packed[k]; this.packedMix[i] = t.packedMix![k]; } if (t.wet) { this.wet[i] = t.wet[k]; if (t.wet[k] > this.peak) this.peak = t.wet[k]; }
      // 岩石露頭出現前就挖過的地方,岩石頂面跟著降到挖過的高度;填回並壓實的部分也不是岩石
      this.rock[i] = Math.min(t.rock ? t.rock[k] : this.rock[i], t.hard[k] - (t.rock ? 0 : t.packed?.[k] ?? 0)); });
    for (const t of tiles) for (const i of t.at) this.around(i);
  }

  /** 岩盤以上的總土量(鬆土體積)。 */
  totalVolume(): number {
    let sum = 0;
    for (let i = 0; i < this.hard.length; i++) sum += (this.hard[i] + this.soil.bedrock) * this.soil.swell + this.loose[i];
    return sum * this.area;
  }
}
