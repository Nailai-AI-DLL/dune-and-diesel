import { describe, expect, it } from 'vitest';
import { params } from '../src/config/params';
import { PITCH, TrackLayer } from '../src/feel/tracks';
import { cityPlan, EDGE, street, verge } from '../src/render/cityPlan';
import { cityDetails, KINDS } from '../src/render/cityDetail';
import { SUN } from '../src/render/daylight';
import { desertLand } from '../src/sim/land';
import { Site } from '../src/sim/site';

const half = params.world.size / 2;

describe('都市佈景', () => {
  it('每次開啟都是同一座城市', () => { expect(cityPlan(half)).toEqual(cityPlan(half)); });

  it('鏡頭拉到最遠也不會進到樓裡', () => {
    // 機具最靠近地圖邊緣時,鏡頭最多退到這裡
    const camera = half - Math.min(params.truck.edgeMargin, params.dozer.edgeMargin, params.loader.edgeMargin) + params.camera.maxDistance;
    for (const b of cityPlan(half).parts) expect(Math.max(Math.abs(b.x) - b.w / 2, Math.abs(b.z) - b.d / 2)).toBeGreaterThan(camera);
  });

  it('大樓不會壓在街道上', () => {
    for (const b of cityPlan(half).parts) for (const [at, size, other] of [[b.x, b.w, b.z], [b.z, b.d, b.x]]) for (let k = -EDGE.blocks; k <= EDGE.blocks; k++) {
      if (k === 0 && Math.abs(other) < half) continue;
      expect(Math.abs(at - street(half, k)) - size / 2).toBeGreaterThan(EDGE.halfRoad);
    }
  });
});

/** 離最近街道中心多遠 */
const clear = (x: number, z: number) => Math.min(...[[x, z], [z, x]].flatMap(([at, other]) => Array.from({ length: 2 * EDGE.blocks + 1 }, (_, i) => i - EDGE.blocks).filter((k) => k !== 0 || Math.abs(other) > half).map((k) => Math.abs(at - street(half, k)))));

describe('街道淨空', () => {
  it('行道樹、路燈與塔吊都不在車道上', () => {
    for (const s of verge(half)) expect(clear(s.x, s.z)).toBeGreaterThan(EDGE.halfRoad + 1);
    for (const c of cityPlan(half).cranes) expect(clear(c.x, c.z)).toBeGreaterThan(EDGE.halfRoad + EDGE.walk + 1);
  });

  it('近處大樓的影子不會落進工地', () => {
    for (const b of cityPlan(half).parts) {
      const top = b.y + b.h, x = b.x - (top * SUN.x) / SUN.y, z = b.z - (top * SUN.z) / SUN.y;
      expect(Math.max(Math.abs(x) - b.w / 2, Math.abs(z) - b.d / 2), `${b.x},${b.z} 高 ${top}`).toBeGreaterThan(half);
    }
  });
});

describe('都市細節', () => {
  const plan = cityPlan(half), d = cityDetails(plan, half), count = (k: string) => d.items.filter((i) => i.kind === k).length;

  it('每次開啟都相同,每種構件都有,數值都有效', () => {
    expect(cityDetails(plan, half)).toEqual(d);
    for (const k of KINDS) expect(count(k), k).toBeGreaterThan(0);
    for (const i of d.items) expect([i.x, i.y, i.z, i.dir, i.sx, i.sy, i.sz].every(Number.isFinite) && i.sx > 0 && i.sy > 0 && i.sz > 0, i.kind).toBe(true);
    for (const s of d.shades) expect([...s.o, ...s.a, ...s.b].every(Number.isFinite)).toBe(true);
  });
  it('數量有上限,不會拖慢畫面', () => {
    expect(count('box')).toBeLessThan(9000); expect(count('balcony')).toBeLessThan(1200); expect(d.items.length).toBeLessThan(11000); expect(d.shades.length).toBeLessThan(2500);
  });
  it('都在鏡頭到不了的地方', () => {
    const camera = half - Math.min(params.truck.edgeMargin, params.dozer.edgeMargin, params.loader.edgeMargin) + params.camera.maxDistance;
    // 樓上的陽台等比樓房本身多凸出一點;街道上的東西都比樓低,鏡頭在上方
    for (const i of d.items) if (i.y > 3.4) expect(Math.max(Math.abs(i.x), Math.abs(i.z)) - 1.4, i.kind).toBeGreaterThan(camera);
  });
  it('街道物件與行人不在行車道上;號誌只有燈臂伸出', () => {
    for (const i of d.items) if (['tree', 'planter', 'cafe', 'bench', 'signal', 'shelter'].includes(i.kind)) expect(clear(i.x, i.z), i.kind).toBeGreaterThan(EDGE.halfRoad + 0.9);
    for (const w of d.walkers) expect(w.r - half - EDGE.road).toBeGreaterThan(EDGE.halfRoad + 3);
    // 停著的車靠邊,留出中間車道
    for (const i of d.items) if (i.kind === 'parked') { expect(clear(i.x, i.z)).toBeGreaterThan(9); expect(clear(i.x, i.z)).toBeLessThan(EDGE.halfRoad - 0.9); }
  });
  /** 沿路(t)與垂直道路(out)的半寬;街道物件都朝向道路或沿著道路 */
  const HALF: Record<string, [number, number]> = { tree: [0.25, 0.25], planter: [2.6, 0.7], cafe: [1.3, 1.3], bench: [1.9, 0.35], shelter: [2.35, 0.9], signal: [0.15, 0.15], palm: [0.35, 0.35] };
  /** 換算成四邊之一的座標 */
  const spot = (x: number, z: number) => { const flip = Math.abs(z) > Math.abs(x), out = flip ? z : x; return { side: (flip ? 2 : 0) + (out > 0 ? 1 : 0), out: Math.abs(out), t: flip ? x : z }; };
  const street0 = [...d.items.filter((i) => i.kind in HALF), ...verge(half).map((v) => ({ ...v, kind: 'palm' }))].map((i) => ({ kind: i.kind, ...spot(i.x, i.z) }));

  it('街道上的東西彼此不重疊,也不插進樓裡', () => {
    for (const i of d.items) if (i.kind in HALF || i.kind === 'parked') for (const b of plan.parts) if (b.y < 1) expect(Math.max(Math.abs(i.x - b.x) - b.w / 2, Math.abs(i.z - b.z) - b.d / 2), i.kind).toBeGreaterThan(0.3);
    const hits: string[] = [];
    street0.forEach((p, a) => street0.slice(a + 1).forEach((q) => {
      const [pt, po] = HALF[p.kind], [qt, qo] = HALF[q.kind];
      if (p.side === q.side && Math.abs(p.t - q.t) < pt + qt && Math.abs(p.out - q.out) < po + qo) hits.push(`${p.kind} ${q.kind} ${p.t.toFixed(1)},${p.out.toFixed(1)}`);
    }));
    expect(hits).toEqual([]);
  });
  it('行人的路線上沒有東西擋著,而且走在斑馬線的範圍', () => {
    const kerb = half + EDGE.road + EDGE.halfRoad;
    for (const w of d.walkers) {
      expect(w.r - kerb).toBeGreaterThan(3.1); expect(w.r - kerb).toBeLessThan(6.5);
      expect(street0.filter((p) => Math.abs(p.out - w.r) < HALF[p.kind][1] + 0.25).map((p) => p.kind)).toEqual([]);
    }
  });
  /** 構件背後的那面牆 */
  const wall = (x: number, y: number, z: number, dir: number, gap: number) => {
    const nx = Math.round(Math.sin(dir)), nz = Math.round(Math.cos(dir));
    return plan.parts.flatMap((b) => { const off = nx ? (x - b.x) * nx - b.w / 2 : (z - b.z) * nz - b.d / 2, u = nx ? z - b.z : x - b.x, wide = nx ? b.d : b.w; return b.style < 3 && !b.round && Math.abs(off - gap) < 1e-6 && Math.abs(u) <= wide / 2 + 0.01 && y >= b.y - 1e-6 && y <= b.y + b.h ? [{ b, u, wide }] : []; })[0];
  };
  it('陽台、冷氣與窗台都貼在牆上、對齊窗格、不高過屋頂也不超出轉角', () => {
    const off = (v: number, p: number) => Math.abs(v / p - Math.round(v / p));
    for (const i of d.items) if (i.kind === 'balcony' || i.kind === 'ac') {
      const w = wall(i.x, i.y, i.z, i.dir, 0); expect(w, i.kind).toBeDefined();
      const tall = i.kind === 'balcony' ? 2.4 : 0.6, broad = i.kind === 'balcony' ? 1.45 : 0.45;
      expect(i.y + tall, i.kind).toBeLessThanOrEqual(w.b.y + w.b.h); expect(Math.abs(w.u) + broad, i.kind).toBeLessThanOrEqual(w.wide / 2);
      if (i.kind === 'balcony') { expect(off(w.u, 3.3)).toBeLessThan(1e-6); expect(off(i.y - w.b.y, 3.5)).toBeLessThan(1e-6); }
    }
    let sills = 0, visors = 0;
    for (const i of d.items) if (i.kind === 'box' && (i.sz === 0.18 || i.sz === 0.76)) {
      const w = wall(i.x, i.y, i.z, i.dir, i.sz / 2); expect(w).toBeDefined(); expect(i.y + i.sy).toBeLessThanOrEqual(w.b.y + w.b.h);
      if (i.sz === 0.18) { sills++; expect(off(w.u, 3.3)).toBeLessThan(1e-6); expect(off(i.y - w.b.y - 0.93, 3.5)).toBeLessThan(1e-6); } else visors++;
    }
    expect(sills).toBeGreaterThan(100); expect(visors).toBeGreaterThan(20);
  });
  it('牆上的影子不超出牆面', () => {
    for (const s of d.shades) {
      const dir = s.a[0] ? (s.o[2] > 0 ? Math.PI : 0) : s.o[0] > 0 ? -Math.PI / 2 : Math.PI / 2;
      for (const e of [-0.5, 0.5]) for (const f of [0, 1]) expect(wall(s.o[0] + s.a[0] * e + s.b[0] * f, s.o[1] + s.b[1] * f, s.o[2] + s.a[2] * e + s.b[2] * f, dir, 0.16), `${s.o}`).toBeDefined();
    }
  });
  it('中畫質省略構件時,它的影子也一起省略', () => {
    const n = (k: string) => count(k);
    expect(d.pools.filter((p) => p.fine).length).toBe(n('cafe') + n('planter'));
    expect(d.shades.filter((s) => s.fine).length).toBeGreaterThan(10);
  });
  it('屋頂設備彼此不重疊', () => {
    const roof = d.items.filter((i) => ['tank', 'cooler', 'dish'].includes(i.kind));
    for (let a = 0; a < roof.length; a++) for (let b = a + 1; b < roof.length; b++) if (Math.abs(roof[a].y - roof[b].y) < 1) expect(Math.hypot(roof[a].x - roof[b].x, roof[a].z - roof[b].z)).toBeGreaterThan(3);
  });
});

describe('輪胎與履帶痕跡', () => {
  const setup = () => { const site = new Site(params, params.soil.cell, desertLand), layer = new TrackLayer(params); layer.update(site); return { site, layer }; };

  it('不動就沒有痕跡', () => { const { site, layer } = setup(); expect(layer.update(site)).toEqual([]); });

  it('間隔固定,且落在兩條履帶下方', () => {
    const { site, layer } = setup(), e = site.excavator, all = [];
    e.heading = 0; layer.update(site);
    for (let i = 0; i < 50; i++) { e.z += 0.04; all.push(...layer.update(site)); }
    const left = all.filter((s) => s.x > e.x);
    expect(left.length).toBe(Math.floor(2 / PITCH + 1e-6));
    for (const s of all) expect(Math.abs(s.x - e.x)).toBeCloseTo(params.excavator.trackGauge / 2);
    for (let i = 1; i < left.length; i++) expect(left[i].z - left[i - 1].z).toBeCloseTo(PITCH);
  });

  it('拉回平地時不畫連線', () => {
    const { site, layer } = setup();
    site.truck.x += 12;
    expect(layer.update(site)).toEqual([]);
  });
});
