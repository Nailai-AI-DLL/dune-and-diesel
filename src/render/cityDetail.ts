import { EDGE, GRID, street, verge, type Plan } from './cityPlan';
import { SUN } from './daylight';
import { seeded } from './textures';

/** 一種構件會放在很多位置;box 為單位方塊,靠縮放做出女兒牆、窗台、遮陽板、欄杆等 */
export const KINDS = ['box', 'balcony', 'ac', 'shop', 'sign', 'awning', 'tank', 'cooler', 'dish', 'tree', 'planter', 'cafe', 'bench', 'signal', 'shelter', 'parked'] as const;
export type Kind = (typeof KINDS)[number];
/** 細小、遠看不明顯的構件;中畫質時省略 */
export const FINE: readonly Kind[] = ['ac', 'dish', 'cafe', 'bench', 'planter'];
export interface Item { kind: Kind; x: number; y: number; z: number; /** 正面(+Z)朝向 */ dir: number; sx: number; sy: number; sz: number; tint: number; /** 招牌與店面用哪一格圖 */ cell: number; fine: boolean }
/** 投在牆上的影子:由 o 出發,沿 a(置中)與 b 張開的平行四邊形 */
export interface Shade { o: number[]; a: number[]; b: number[]; /** 投影的構件在中畫質會省略,影子要跟著省略 */ fine: boolean }
/** 沿工地外圈走動的行人:與場地中心的距離、起點(0–1)、速度(負為反向) */
export interface Walker { r: number; at: number; speed: number; tint: number; scale: number }
/** 落在地上的橢圓影子:中心、朝向、半寬與半長 */
export interface Pool { x: number; z: number; dir: number; rx: number; rz: number; fine: boolean }
export interface Details { items: Item[]; shades: Shade[]; pools: Pool[]; walkers: Walker[] }

const CLOTH = [0xa8452f, 0x2f6b5e, 0x33527a, 0xc98f2e, 0x7a3550, 0xe5dcc6];
/** 每種招牌配哪一種櫥窗:0 咖啡座、1 貨架、2 展示台、3 鏡台與機器 */
const WINDOW = [0, 1, 2, 1, 1, 3, 2, 3];
const PAINT = [0xf2f0ea, 0xe9e6df, 0xf2f0ea, 0xb9bcbd, 0x3a3d40, 0x8d2f28, 0x2f4a66, 0xc9b48c, 0x6d7072];

/** 最近一圈的立體構件與街道物件。只取玩家從工地裡看得到的牆面,位置固定,不影響模擬。 */
export function cityDetails(plan: Plan, half: number): Details {
  const random = seeded(41), items: Item[] = [], shades: Shade[] = [], walkers: Walker[] = [], pick = <T>(a: readonly T[]) => a[Math.floor(random() * a.length)];
  const first = half + EDGE.road, reach = first + EDGE.block + EDGE.halfRoad;
  const put = (kind: Kind, x: number, y: number, z: number, dir: number, more: Partial<Item> = {}) => { items.push({ kind, x, y, z, dir, sx: 1, sy: 1, sz: 1, tint: 0xffffff, cell: 0, fine: FINE.includes(kind), ...more }); };

  const near = plan.parts.filter((b) => !b.round && Math.max(Math.abs(b.x), Math.abs(b.z)) < reach), solid = near.filter((b) => b.style !== 3);
  for (const b of solid) {
    const ground = b.y === 0, top = b.y + b.h, trim = pick([0xe9e1cf, 0xcbbfa6, 0xb9ab92]);
    // 牆面正中央有一整排陽台,或每隔一間一個
    const rhythm = b.style === 0 && random() < 0.6 ? 2 + Math.floor(random() * 2) : 0, phase = Math.floor(random() * 3), glassy = random() < 0.4 ? 0x9fb4b8 : 0x6e6a62;
    for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const wide = nx ? b.d : b.w, cx = b.x + (nx * b.w) / 2, cz = b.z + (nz * b.d) / 2, tx = nx ? 0 : 1, tz = nx ? 1 : 0, dir = Math.atan2(nx, nz);
      // 背對工地的牆面看不到
      if (nx * cx + nz * cz > 0) continue;
      const fx = cx + nx * 5, fz = cz + nz * 5;
      if (solid.some((o) => o !== b && o.y <= b.y && o.y + o.h > top - 4 && Math.abs(fx - o.x) < o.w / 2 && Math.abs(fz - o.z) < o.d / 2)) continue;
      const at = (u: number, out: number) => [cx + tx * u + nx * out, cz + tz * u + nz * out] as const;
      const lit = nx * SUN.x + nz * SUN.z, slide = -(tx * SUN.x + tz * SUN.z) / lit, drop = -SUN.y / lit;
      /** 凸出 depth 公尺、底面高 y 的構件投在牆上的影子;不超出牆面底部與左右轉角 */
      const shade = (u: number, y: number, width: number, depth: number, fine = false) => {
        if (lit < 0.1) return;
        const d = Math.min(depth, (y - b.y - 0.1) / -drop);
        if (d <= 0) return;
        // 橫跨整面牆的構件,影子直直往下;其他的隨陽光斜移,超出轉角的部分切掉
        const span = width >= wide, move = span ? 0 : slide * d, end = wide / 2 - 0.02;
        const lo = Math.max(u - width / 2, -end, -end - move), hi = Math.min(u + width / 2, end, end - move), [x, z] = at((lo + hi) / 2, 0.16);
        if (hi - lo > 0.1) shades.push({ o: [x, y, z], a: [tx * (hi - lo), 0, tz * (hi - lo)], b: [tx * move, drop * d, tz * move], fine });
      };
      const bar = (u: number, y: number, out: number, w: number, h: number, d: number, tint: number, fine = false) => { const [x, z] = at(u, out); put('box', x, y, z, dir, { sx: w, sy: h, sz: d, tint, fine }); };

      // 樓頂不滿一層的部分不放構件,才不會高過屋頂
      const floors = Math.floor(b.h / GRID.storey + 1e-6);
      if (b.style === 0) {
        const n = Math.floor((wide / 2 - 1.7) / GRID.bay[0]);
        for (let f = 0; f < floors; f++) for (let k = -n; k <= n; k++) {
          const u = k * GRID.bay[0], y = b.y + f * GRID.storey;
          if (ground && f === 0) continue;
          if (rhythm && f > 0 && (k + n + phase) % rhythm === 0) {
            const [x, z] = at(u, 0); put('balcony', x, y, z, dir, { tint: glassy });
            shade(u, y - 0.14, 2.9, 1.3);
            continue;
          }
          bar(u, y + 0.93, 0.09, 1.95, 0.1, 0.18, trim, true);
          if (random() < 0.2) { const side = u + (random() < 0.5 ? -0.55 : 0.55), [x, z] = at(side, 0); put('ac', x, y + 0.22, z, dir); shade(side, y + 0.22, 0.85, 0.42, true); }
        }
      } else if (b.style === 1) {
        // 帷幕的直向分隔,每兩片玻璃一道
        const n = Math.floor((wide / 2 - 0.2) / (GRID.bay[1] * 2));
        for (let k = -n; k <= n; k++) bar(k * GRID.bay[1] * 2 + GRID.bay[1] / 2 > wide / 2 ? k * GRID.bay[1] * 2 - GRID.bay[1] / 2 : k * GRID.bay[1] * 2 + GRID.bay[1] / 2, b.y, 0.14, 0.09, b.h, 0.28, 0x6f7674);
      } else for (let f = 0; f < floors; f++) {
        const y = b.y + f * GRID.storey + 0.87 * GRID.storey;
        bar(0, y, 0.38, wide + 0.3, 0.12, 0.76, trim);
        shade(0, y, wide, 0.76);
      }

      if (ground) {
        // 臨街店面:玻璃櫥窗、招牌,部分有遮陽棚
        // 店面後的實牆,蓋住原本的一樓窗戶
        if (b.style !== 1) bar(0, 0, 0.03, wide, 3.46, 0.06, trim);
        const unit = 6.6, n = Math.max(1, Math.floor((wide - 1) / unit)), shops = b.style !== 1;
        for (let i = 0; i < n; i++) {
          const u = (i - (n - 1) / 2) * unit, [x, z] = at(u, 0);
          if (!shops && i !== Math.floor(n / 2)) continue;
          const trade = Math.floor(random() * 8);
          put('shop', x, 0, z, dir, { cell: WINDOW[trade] });
          if (!shops) { bar(u, 3.05, 1.3, 7, 0.22, 2.6, 0x8b908c); for (const s of [-3.2, 3.2]) bar(u + s, 0, 2.4, 0.16, 3.05, 0.16, 0x6f7674); shade(u, 3.05, 7, 2.6); continue; }
          put('sign', x, 2.85, z, dir, { cell: trade });
          if (random() < 0.55) { put('awning', x, 2.75, z, dir, { tint: pick(CLOTH) }); shade(u, 2.6, 5.6, 1.5); }
        }
      }
    }
    // 屋頂:女兒牆與設備
    for (const s of [-1, 1]) {
      put('box', b.x, top, b.z + s * (b.d / 2 - 0.13), 0, { sx: b.w, sy: 1.05, sz: 0.26, tint: trim });
      put('box', b.x + s * (b.w / 2 - 0.13), top, b.z, 0, { sx: 0.26, sy: 1.05, sz: b.d - 0.52, tint: trim });
    }
    const spot = () => [b.x + (random() - 0.5) * (b.w - 5), b.z + (random() - 0.5) * (b.d - 5)] as const, covered = (x: number, z: number) => near.some((o) => o !== b && o.y + o.h > top + 1.2 && o.y <= top + 1 && Math.abs(x - o.x) < o.w / 2 + 1.6 && Math.abs(z - o.z) < o.d / 2 + 1.6);
    const placed: (readonly [number, number])[] = [];
    for (let i = 0; i < 9; i++) {
      const [x, z] = spot();
      if (covered(x, z) || placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < 4)) continue;
      placed.push([x, z]);
      const kind = pick(['tank', 'cooler', 'cooler', 'dish'] as const);
      put(kind, x, top + 0.5, z, kind === 'dish' ? 0.9 + random() * 0.3 : pick([0, Math.PI / 2]), { sx: 0.9 + random() * 0.3 });
    }
  }

  // 蓋到一半的大樓:樓板邊的護欄,部分樓層掛防護網
  for (const b of near.filter((o) => o.style === 3 && o.h === 0.4 && o.y > 0)) for (const s of [-1, 1]) {
    for (const h of [0.55, 1.1]) {
      put('box', b.x, b.y + 0.4 + h, b.z + s * (b.d / 2 - 0.1), 0, { sx: b.w, sy: 0.05, sz: 0.05, tint: 0xd9a22b, fine: true });
      put('box', b.x + s * (b.w / 2 - 0.1), b.y + 0.4 + h, b.z, 0, { sx: 0.05, sy: 0.05, sz: b.d, tint: 0xd9a22b, fine: true });
    }
    if (random() < 0.28) put('box', b.x + (random() - 0.5) * b.w * 0.4, b.y - 3.3, b.z + s * (b.d / 2 + 0.06), 0, { sx: b.w * 0.55, sy: 3.4, sz: 0.04, tint: pick([0x4d7a5c, 0x3f6d86]) });
    if (random() < 0.28) put('box', b.x + s * (b.w / 2 + 0.06), b.y - 3.3, b.z + (random() - 0.5) * b.d * 0.4, 0, { sx: 0.04, sy: 3.4, sz: b.d * 0.55, tint: pick([0x4d7a5c, 0x3f6d86]) });
  }

  // ---- 街道:四邊相同做法,t 為沿路位置,out 為離場地中心 ----
  const R = EDGE.halfRoad, trees = verge(half), limit = first + R;
  const crossing = (t: number, gap: number) => [0, -1, 1].some((k) => Math.abs(t - street(half, k)) < R + gap);
  for (let side = 0; side < 4; side++) {
    const c = [1, 0, -1, 0][side], s = [0, 1, 0, -1][side], toRoad = Math.atan2(-c, -s), along = Math.atan2(-s, c);
    const place = (kind: Kind, t: number, out: number, dir: number, more: Partial<Item> = {}) => put(kind, c * out - s * t, 0, s * out + c * t, dir, more);
    // 人行道內側:行道樹之間的長椅;靠建築一側的花台、圓冠樹與咖啡座
    for (let t = -limit + 10.5, i = 0; t < limit - 6; t += 9, i++) {
      if (crossing(t, 5)) continue;
      if (i % 3 === 0) place('bench', t, limit + 2.1, toRoad);
      place('planter', t, limit + 7.4, along, { sx: 0.9 + random() * 0.3 });
      if (i % 2) place('tree', t + 4, limit + 9.6, random() * 6, { sx: 0.8 + random() * 0.45 });
      else if (random() < 0.7) place('cafe', t, limit + 10.4, random() * 6, { tint: pick(CLOTH) });
    }
    // 公車亭放在兩棵行道樹之間,靠路緣,不擋行人
    const stop = trees.filter((v) => Math.abs(c * v.x + s * v.z - (limit + 2.2)) < 0.1).map((v) => c * v.z - s * v.x).sort((a, b) => a - b).find((t, i, all) => t > 20 && all[i + 1] - t < 9.5);
    if (stop !== undefined) place('shelter', stop + 4.5, limit + 2.3, toRoad);
    // 路口號誌,燈臂伸向車道
    for (const k of [-1, 0, 1]) for (const e of [-1, 1]) { const t = street(half, k) + e * (R + 1.2); if (Math.abs(t) < limit) place('signal', t, limit + 1.2, toRoad); }
    // 往外的三條街,兩側停滿車
    for (const k of [-1, 0, 1]) for (const e of [-1, 1]) for (let out = limit + 9; out < limit + 78; out += 6.2) {
      if (random() < 0.3) continue;
      place('parked', street(half, k) + e * 9.75, out + random() * 0.5, Math.atan2(c, s) + (e > 0 ? 0 : Math.PI), { tint: pick(PAINT) });
    }
  }
  // 樹冠、傘、花台與停著的車在地上的影子,依高度沿陽光方向移開
  const pools: Pool[] = [], fall = (x: number, z: number, h: number, rx: number, rz: number, dir: number, fine = false) => pools.push({ x: x - (h * SUN.x) / SUN.y, z: z - (h * SUN.z) / SUN.y, dir, rx, rz, fine }), sunward = Math.atan2(SUN.x, SUN.z);
  for (const i of items) {
    if (i.kind === 'tree') fall(i.x, i.z, 3.9 * i.sx, 1.7 * i.sx, 2.2 * i.sx, sunward);
    else if (i.kind === 'cafe') fall(i.x, i.z, 2.3, 1.5, 1.6, sunward, true);
    else if (i.kind === 'planter') fall(i.x, i.z, 0.45, 0.8, 2.3, i.dir, true);
    else if (i.kind === 'parked') fall(i.x, i.z, 0.45, 1.15, 2.4, i.dir);
    else if (i.kind === 'shelter') fall(i.x, i.z, 2.5, 2.4, 0.95, i.dir);
  }
  // 樹幹的細長影子把樹冠的影子接回樹根,才不會像路上多了一團黑
  const trunk = (x: number, z: number, h: number, r: number) => fall(x, z, h / 2, r, (h / 2) * Math.hypot(SUN.x, SUN.z) / SUN.y * 1.25, sunward);
  for (const v of trees) if (!v.lamp) { fall(v.x, v.z, 6.6, 1.9, 2.4, sunward); trunk(v.x, v.z, 6.6, 0.32); }
  for (const i of items) if (i.kind === 'tree') trunk(i.x, i.z, 3.2 * i.sx, 0.28);
  for (let i = 0; i < 72; i++) walkers.push({ r: limit + 3.5 + random() * 2.6, at: random(), speed: (random() < 0.5 ? -1 : 1) * (1.1 + random() * 0.5), tint: pick([0xf1eee6, 0xe4dfd3, 0x22242a, 0x3c4a5e, 0x8a5a44, 0x55614d, 0xb98f4a]), scale: 0.92 + random() * 0.16 });
  return { items, shades, pools, walkers };
}
