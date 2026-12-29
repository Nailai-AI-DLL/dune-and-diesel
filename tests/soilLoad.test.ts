import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { SoilLoad } from '../src/render/soilLoad';

/** 開口朝上的方斗:長 2、寬 1.6、深 1 */
const tray = () => new SoilLoad({ exposed: [[-1, 1], [1, 1]], back: [[-1, 0], [1, 0]], width: 1.6, shoulder: 1, clods: 80 });
/** 挖土機鏟斗:開口朝下畫,捲起來才朝上 */
const scoop = () => new SoilLoad({ exposed: [[0, -0.1], [1.4, -0.1]], back: [[0, 0.3], [0.7, 0.6], [1.4, 0]], width: 1, shoulder: 0.7, clods: 80 });
/** 畫出來的土面頂點 [x, y, u] */
function points(s: SoilLoad) {
  const g = s.surface.geometry, p = g.attributes.position, used = new Set(g.index!.array.slice(0, g.drawRange.count));
  return [...used].map((i) => [p.getX(i), p.getY(i), p.getZ(i)]);
}
/** 以直射線量土的體積 */
function volume(s: SoilLoad) {
  s.updateMatrixWorld(true); s.surface.geometry.boundingSphere = null;
  const ray = new THREE.Raycaster(); let sum = 0;
  for (let x = -0.76; x < 0.8; x += 0.08) for (let u = -0.96; u < 1; u += 0.08) { ray.set(new THREE.Vector3(x, 3, u), new THREE.Vector3(0, -1, 0)); sum += (ray.intersectObject(s.surface)[0]?.point.y ?? 0) * 0.0064; }
  return sum;
}
const height = (s: SoilLoad, from: number, to: number) => { const l = points(s).filter(([x, , u]) => Math.abs(x) < 0.4 && u >= from && u <= to).map(([, y]) => y); return l.length ? Math.max(...l) : 0; };

describe('斗內的土', () => {
  it('看起來的份量與載量成正比,不論斗怎麼傾斜', () => {
    for (const angle of [0, 0.5, -0.8]) {
      const s = tray(), full = (s.set(0.9, 1, angle), volume(s));
      for (const f of [0.25, 0.5, 0.7]) { s.set(f, 1, angle); expect(volume(s) / full, `${angle} ${f}`).toBeCloseTo(f / 0.9, 1); }
    }
  });
  it('超過靜止坡度才塌,往低的一端堆', () => {
    const s = tray();
    s.set(0.4, 1, 0); const flat = height(s, -1, -0.7), top = height(s, 0.7, 1);
    s.set(0.4, 1, 0.3); expect(height(s, -1, -0.7)).toBeCloseTo(flat, 5);
    // 前端抬高,土滑向後端
    s.set(0.4, 1, 1); expect(height(s, -1, -0.7)).toBeGreaterThan(flat + 0.1); expect(height(s, 0.7, 1)).toBeLessThan(top - 0.1);
    // 放平後坡面留著一部分,不會自動變平
    s.set(0.4, 1, 0); expect(height(s, -1, -0.7)).toBeGreaterThan(height(s, 0.7, 1) + 0.1);
  });
  it('任何載量與角度都不超出裝滿時的輪廓,數值都有效;法線朝斗口', () => {
    for (const [s, home, lo, hi] of [[tray(), 0, 0, 1.06], [scoop(), Math.PI, -0.14, 0.601]] as const) for (let f = 0.02; f <= 1.2; f += 0.09) for (let a = -3; a <= 3; a += 0.5) for (const soil of [0, 1, 2]) {
      s.set(f, soil, home + a);
      let low = Infinity, high = -Infinity, valid = true;
      for (const [x, y, u] of points(s)) { valid &&= Number.isFinite(x + y + u); low = Math.min(low, y); high = Math.max(high, y); }
      expect(valid).toBe(true); expect(low).toBeGreaterThanOrEqual(lo - 1e-3); expect(high).toBeLessThanOrEqual(hi);
      const n = s.surface.geometry.attributes.normal; expect(Math.sign(n.getY(60))).toBe(home ? -1 : 1);
    }
  });
  it('空斗不顯示,每一斗的形狀不同;沙的土塊比碎石少', () => {
    const s = tray(), m = new THREE.Matrix4(), seen = () => { let n = 0; for (let i = 0; i < s.clods.count; i++) { s.clods.getMatrixAt(i, m); if (m.elements[0] || m.elements[1]) n++; } return n; };
    s.set(0, 1, 0); expect(s.visible).toBe(false);
    s.set(0.5, 1, 0); expect(s.visible).toBe(true); const first = points(s).map((p) => p[1]);
    s.set(0, 1, 0); s.set(0.5, 1, 0); const second = points(s).map((p) => p[1]);
    expect(Math.max(...first.slice(0, 200).map((v, i) => Math.abs(v - second[i])))).toBeGreaterThan(0.01);
    s.set(0.9, 0, 0); const sand = seen(); s.set(0.9, 2, 0); expect(seen()).toBeGreaterThan(sand * 1.5);
  });
});
