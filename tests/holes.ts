import * as THREE from 'three/webgpu';
import { meshes } from './loose';

/** 從 eye 往四面八方看(每格約 0.15 度),找出既沒碰到零件也沒碰到玻璃的方向。回傳成片的破洞:位置與格數。 */
export function holes(root: THREE.Object3D, eye: THREE.Vector3, size = 600, least = 4): string[] {
  root.updateMatrixWorld(true);
  const tris: THREE.Vector3[][] = [], out: { text: string; n: number }[] = [];
  for (const m of meshes(root)) {
    const p = m.geometry.attributes.position, index = m.geometry.index;
    for (let i = 0, n = index?.count ?? p.count; i < n; i += 3) tris.push([0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(p, index?.getX(i + k) ?? i + k).applyMatrix4(m.matrixWorld).sub(eye)));
  }
  const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1), neg = (v: THREE.Vector3) => v.clone().negate();
  // 六個方向各投影一張圖;三角形先切掉太靠近眼睛或在背後的部分
  for (const [ahead, u, v] of [[Z, X, Y], [neg(Z), X, Y], [X, Z, Y], [neg(X), Z, Y], [Y, X, Z], [neg(Y), X, Z]]) {
    const seen = new Uint8Array(size * size), NEAR = 0.01;
    for (const t of tris) {
      const q = t.map((p) => [p.dot(u), p.dot(v), p.dot(ahead)]), cut: number[][] = [];
      for (let i = 0; i < 3; i++) {
        const a = q[i], b = q[(i + 1) % 3];
        if (a[2] >= NEAR) cut.push(a);
        if (a[2] >= NEAR !== b[2] >= NEAR) { const k = (NEAR - a[2]) / (b[2] - a[2]); cut.push(a.map((c, j) => c + (b[j] - c) * k)); }
      }
      const s = cut.map(([x, y, z]) => [((x / z + 1) * size) / 2, ((y / z + 1) * size) / 2]);
      for (let k = 2; k < s.length; k++) {
        const [a, b, c] = [s[0], s[k - 1], s[k]], area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (!area) continue;
        const side = (p: number[], r: number[], x: number, y: number) => ((r[0] - p[0]) * (y - p[1]) - (r[1] - p[1]) * (x - p[0])) * Math.sign(area) >= -1e-9;
        const lo = (i: number) => Math.max(0, Math.ceil(Math.min(a[i], b[i], c[i]) - 0.5)), hi = (i: number) => Math.min(size - 1, Math.floor(Math.max(a[i], b[i], c[i]) - 0.5));
        for (let y = lo(1); y <= hi(1); y++) for (let x = lo(0); x <= hi(0); x++) if (!seen[y * size + x] && side(a, b, x + 0.5, y + 0.5) && side(b, c, x + 0.5, y + 0.5) && side(c, a, x + 0.5, y + 0.5)) seen[y * size + x] = 1;
      }
    }
    for (let i = 0; i < seen.length; i++) if (!seen[i]) {
      let n = 0, sx = 0, sy = 0; const stack = [i]; seen[i] = 1;
      while (stack.length) { const j = stack.pop()!, x = j % size, y = (j - x) / size; n++; sx += x; sy += y; for (const [a, b] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) if (a >= 0 && b >= 0 && a < size && b < size && !seen[b * size + a]) { seen[b * size + a] = 1; stack.push(b * size + a); } }
      if (n < least) continue;
      const d = ahead.clone().addScaledVector(u, ((sx / n + 0.5) / size) * 2 - 1).addScaledVector(v, ((sy / n + 0.5) / size) * 2 - 1).normalize();
      out.push({ n, text: `左右 ${Math.round((Math.atan2(d.x, d.z) * 180) / Math.PI)}° 上下 ${Math.round((Math.asin(d.y) * 180) / Math.PI)}° 共 ${n} 格` });
    }
  }
  return out.sort((a, b) => b.n - a.n).map((o) => o.text);
}
