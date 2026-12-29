import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** 帶顏色的方塊,可先旋轉再移到定點 */
export const boxes = (w: number, h: number, d: number, x: number, y: number, z: number, tint: number, turn?: THREE.Euler) => {
  const g = new THREE.BoxGeometry(w, h, d);
  if (turn) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(turn));
  g.translate(x, y, z);
  return paint(g, tint);
};
export function paint(g: THREE.BufferGeometry, tint: number) {
  const c = new THREE.Color(tint), a = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < a.length; i += 3) c.toArray(a, i);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
export const painted = (roughness = 0.75, metalness = 0.05) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness, metalness });

/** 同一形狀放在多個位置 */
export function scatter(g: THREE.BufferGeometry, material: THREE.Material, places: { x: number; z: number; y?: number; dir?: number; scale?: number; stretch?: number }[]) {
  const mesh = new THREE.InstancedMesh(g, material, places.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  places.forEach(({ x, y = 0, z, dir = 0, scale = 1, stretch = 1 }, i) => mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, dir), new THREE.Vector3(scale, scale * stretch, scale))));
  mesh.frustumCulled = false;
  return mesh;
}

/** 轎車:側面輪廓擠出成形。白色部分會乘上車色 */
export function car() {
  const slab = (points: number[][], width: number, tint: number, bevel = 0) => {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y))), { depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1, steps: 1 });
    // 輪廓畫在 X–Y 平面,轉成車頭朝 +Z
    g.translate(0, 0, -(width - bevel * 2) / 2).rotateY(-Math.PI / 2); g.deleteAttribute('uv');
    return paint(g.index ? g.toNonIndexed() : g, tint);
  };
  const box = (...a: Parameters<typeof boxes>) => { const g = boxes(...a).toNonIndexed(); g.deleteAttribute('uv'); return g; };
  const out = [slab([[-2.15, 0.36], [2.1, 0.34], [2.2, 0.62], [2.02, 0.8], [0.95, 0.95], [-1.65, 0.97], [-2.2, 0.88]], 1.78, 0xffffff, 0.06), slab([[-1.6, 0.95], [1, 0.95], [0.32, 1.38], [-1.1, 1.4]], 1.5, 0x1c2226, 0.03), slab([[-1.12, 1.38], [0.32, 1.37], [0.2, 1.45], [-0.98, 1.47]], 1.46, 0xffffff, 0.03)];
  out.push(box(1.72, 0.02, 4.1, 0, 0.03, 0, 0x24211d));
  for (const x of [-0.62, 0.62]) out.push(box(0.36, 0.14, 0.08, x, 0.68, 2.14, 0xf3efe2), box(0.34, 0.14, 0.08, x, 0.8, -2.18, 0x7d1f1a));
  for (const x of [-0.8, 0.8]) for (const z of [-1.32, 1.36]) { const g = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 12).rotateZ(Math.PI / 2).translate(x, 0.33, z).toNonIndexed(), hub = new THREE.CylinderGeometry(0.19, 0.19, 0.26, 8).rotateZ(Math.PI / 2).translate(x, 0.33, z).toNonIndexed(); g.deleteAttribute('uv'); hub.deleteAttribute('uv'); out.push(paint(g, 0x151515), paint(hub, 0x9a9b98)); }
  return mergeGeometries(out);
}
