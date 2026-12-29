import { seeded } from './textures';

/** 工地四周的配置(公尺,離場地中心;場地半寬以外依序往外) */
export const EDGE = { barrier: 1.6, fence: 7, kerb: 13, road: 24, /** 路寬的一半 */ halfRoad: 11, /** 人行道 */ walk: 5, /** 街廓邊長含路 */ block: 112, blocks: 7 };

/** 窗格尺寸(公尺):開窗牆面、帷幕、水平長窗各自的開間,以及樓高。牆面材質與立體構件共用,才會對齊 */
export const GRID = { bay: [3.3, 1.7, 6], storey: 3.5 } as const;

/** 0 開窗牆面、1 玻璃帷幕、2 水平長窗、3 沒有窗的混凝土 */
export type Facade = 0 | 1 | 2 | 3;
export interface Block { x: number; y: number; z: number; w: number; h: number; d: number; style: Facade; round: boolean; tone: number; seed: number }
export interface Plan { parts: Block[]; /** 塔吊位置、塔高與吊臂方向 */ cranes: { x: number; z: number; h: number; dir: number }[] }

/** 第 k 條街道中心離場地中心多遠;0 為正中央往外延伸的那條 */
export const street = (half: number, k: number) => (k === 0 ? 0 : Math.sign(k) * (half + EDGE.road + (Math.abs(k) - 1) * EDGE.block));

/** 外側人行道上的行道樹與路燈;避開所有路口。dir 朝向車道 */
export function verge(half: number) {
  const out = half + EDGE.road + EDGE.halfRoad + 2.2, spots: { x: number; z: number; dir: number; lamp: boolean }[] = [];
  for (let side = 0; side < 4; side++) for (let t = -out + 6, i = 0; t < out - 4; t += 9, i++) {
    if ([0, -1, 1].some((k) => Math.abs(t - street(half, k)) < EDGE.halfRoad + 3)) continue;
    const c = [1, 0, -1, 0][side], s = [0, 1, 0, -1][side];
    spots.push({ x: c * out - s * t, z: s * out + c * t, dir: Math.atan2(-c, -s), lamp: i % 3 === 2 });
  }
  return spots;
}

/**
 * 固定的城市配置:近處中低樓層,往兩個市中心越來越高。
 * 太陽那一側(+X、-Z)的近處刻意壓低,影子才不會蓋到工地。
 */
export function cityPlan(half: number): Plan {
  const random = seeded(20), parts: Block[] = [], cranes: Plan['cranes'] = [], pick = <T>(a: readonly T[]) => a[Math.floor(random() * a.length)];
  const range = (a: number, b: number) => a + (b - a) * random();
  const add = (x: number, z: number, y: number, w: number, d: number, h: number, style: Facade, round = false, tone = random()) => parts.push({ x, y, z, w, h, d, style, round, tone, seed: random() * 100 });
  /** 離兩個市中心多近,0–1 */
  const core = (x: number, z: number) => Math.max(Math.exp(-(((x - 300) / 260) ** 2) - ((z - 640) / 240) ** 2), 0.62 * Math.exp(-(((x + 640) / 230) ** 2) - ((z + 180) / 260) ** 2));

  const roof = (x: number, z: number, y: number, w: number, d: number) => {
    add(x, z, y, w * 0.98, d * 0.98, 0.9, 3);
    for (let i = 0; i < 2; i++) add(x + range(-0.25, 0.25) * w, z + range(-0.25, 0.25) * d, y, range(3, w * 0.35 + 1), range(3, d * 0.35 + 1), range(2, 4.5), 3);
  };
  const building = (x: number, z: number, w: number, d: number, c: number) => {
    const r = Math.hypot(x, z), tall = c > 0.12 && random() < 0.35 + c * 0.6;
    if (!tall) {
      const h = range(3, r < 240 ? 9 : 13 + c * 20) * 3.5, style = pick([0, 0, 2, 1] as const);
      add(x, z, 0, w, d, h, style);
      if (random() < 0.4) add(x, z, h, w * range(0.5, 0.75), d * range(0.5, 0.8), range(1, 3) * 3.5, style);
      else roof(x, z, h, w, d);
      return;
    }
    const h = range(60, 95) + c * range(60, 190), slim = Math.min(w, d) * range(0.62, 0.85), style = pick([1, 1, 2, 0] as const), round = random() < 0.22, tone = random();
    add(x, z, 0, w, d, range(2, 4) * 4, pick([1, 2] as const));
    // 往上分段內縮
    const levels = random() < 0.5 ? 1 : 3;
    for (let k = 0, y = 0; k < levels; k++) { const part = (h / levels) * (1.25 - k * 0.25), s = slim * (1 - k * 0.16); add(x, z, y, s, s * (round ? 1 : range(0.85, 1)), part, style, round, tone); y += part; if (k === levels - 1) { add(x, z, y, s * 0.55, s * 0.55, range(4, 9), 3, round); if (random() < 0.4) add(x, z, y, 0.8, 0.8, range(18, 40), 3); } }
  };
  /** 蓋到一半的大樓:樓板、柱子與電梯井 */
  const frame = (x: number, z: number, w: number, d: number, floors: number) => {
    for (let f = 0; f <= floors; f++) {
      const y = f * 3.8;
      add(x, z, y, w, d, 0.4, 3, false, 0.55);
      if (f < floors) for (const cx of [-0.46, -0.16, 0.16, 0.46]) for (const cz of [-0.46, 0, 0.46]) add(x + cx * w, z + cz * d, y, 0.8, 0.8, 3.8, 3, false, 0.5);
    }
    add(x, z, 0, 7, 8, floors * 3.8 + 6, 3, false, 0.45);
    cranes.push({ x: x + w / 2 + 3, z: z + d / 2 + 3, h: floors * 3.8 + 22, dir: random() * 6 });
  };

  const n = EDGE.blocks, inset = EDGE.halfRoad + EDGE.walk;
  for (let i = -n; i < n; i++) for (let k = -n; k < n; k++) {
    const x0 = street(half, i) + inset, x1 = street(half, i + 1) - inset, z0 = street(half, k) + inset, z1 = street(half, k + 1) - inset;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, ring = Math.max(i < 0 ? -i - 1 : i, k < 0 ? -k - 1 : k);
    if (ring === 0) continue;
    // 最近一圈退後一點,鏡頭拉到最遠也不會進到樓裡
    const back = ring === 1 ? 9 : 2, bx0 = x0 + back, bz0 = z0 + back, W = x1 - back - bx0, D = z1 - back - bz0;
    if ((i === 1 && k === 0) || (i === -2 && k === 1) || (i === 0 && k === 1)) { frame(cx + (i === 0 ? 4 : 0), cz, Math.min(W, 34), Math.min(D, 28), i === 0 ? 7 : 11); continue; }
    if (random() < 0.05) continue;
    const c = core(cx, cz), cols = W > 60 ? (c > 0.5 ? 2 : pick([2, 3])) : pick([1, 2]), rows = D > 60 ? (c > 0.5 ? 2 : pick([2, 3])) : pick([1, 2]);
    for (let a = 0; a < cols; a++) for (let b = 0; b < rows; b++) {
      const cw = W / cols, cd = D / rows;
      building(bx0 + (a + 0.5) * cw, bz0 + (b + 0.5) * cd, cw * range(0.68, 0.88), cd * range(0.68, 0.88), c);
    }
  }
  // 天際線的主角:逐段內縮的超高層
  let y = 0;
  const tx = (street(half, 3) + street(half, 4)) / 2, tz = (street(half, 6) + street(half, 7)) / 2;
  for (let i = parts.length - 1; i >= 0; i--) if (Math.abs(parts[i].x - tx) < 50 && Math.abs(parts[i].z - tz) < 50) parts.splice(i, 1);
  for (const [w, h] of [[46, 70], [39, 80], [32, 80], [24, 70], [15, 55], [7, 40], [1.8, 45]]) { add(tx, tz, y, w, w, h, w > 10 ? 1 : 3, true, 0.35); y += h; }
  return { parts, cranes };
}
