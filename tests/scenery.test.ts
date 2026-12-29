import { describe, expect, it } from 'vitest';
import { params } from '../src/config/params';
import { PITCH, TrackLayer } from '../src/feel/tracks';
import { cityPlan, EDGE, street, verge } from '../src/render/cityPlan';
import { SUN } from '../src/render/sky';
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

describe('街道淨空', () => {
  /** 離最近街道中心多遠 */
  const clear = (x: number, z: number) => Math.min(...[[x, z], [z, x]].flatMap(([at, other]) => Array.from({ length: 2 * EDGE.blocks + 1 }, (_, i) => i - EDGE.blocks).filter((k) => k !== 0 || Math.abs(other) > half).map((k) => Math.abs(at - street(half, k)))));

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
