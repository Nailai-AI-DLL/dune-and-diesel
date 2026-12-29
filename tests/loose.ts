import * as THREE from 'three/webgpu';

export const meshes = (o: THREE.Object3D) => { const l: THREE.Mesh[] = []; o.traverse((c) => { if (c instanceof THREE.Mesh) l.push(c); }); return l; };

/** 找出沒有跟主體相連的零件:先拆成一塊塊相連的面,再量兩塊的表面是否相交、相距 1.5 公分內,或一塊包在另一塊裡 */
export function loose(root: THREE.Object3D, most = 12): string[] {
  root.updateMatrixWorld(true);
  const GAP = 0.015, parts: { box: THREE.Box3; tris: THREE.Triangle[] }[] = [], v = new THREE.Vector3();
  const union = (n: number) => { const up = Array.from({ length: n }, (_, i) => i), top = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }; return { top, join: (a: number, b: number) => { up[top(a)] = top(b); } }; };
  for (const m of meshes(root)) {
    if (m instanceof THREE.InstancedMesh || !m.visible || !m.parent!.visible) continue;
    const p = m.geometry.attributes.position, index = m.geometry.index, u = union(p.count), seen = new Map<string, number>(), found = new Map<number, THREE.Triangle[]>(), tris: number[][] = [];
    for (let i = 0; i < p.count; i++) { const key = [p.getX(i), p.getY(i), p.getZ(i)].map((x) => Math.round(x * 2e4)).join(); const j = seen.get(key); if (j === undefined) seen.set(key, i); else u.join(i, j); }
    for (let i = 0, n = index?.count ?? p.count; i < n; i += 3) { const t = [0, 1, 2].map((k) => index?.getX(i + k) ?? i + k); u.join(t[0], t[1]); u.join(t[1], t[2]); tris.push(t); }
    for (const t of tris) { const k = u.top(t[0]), [a, b, c] = t.map((i) => new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld)); if (!found.has(k)) found.set(k, []); found.get(k)!.push(new THREE.Triangle(a, b, c)); }
    for (const t of found.values()) { const box = new THREE.Box3(); for (const q of t) box.expandByPoint(q.a).expandByPoint(q.b).expandByPoint(q.c); parts.push({ box: box.expandByScalar(GAP / 2), tris: t }); }
  }
  const ray = new THREE.Ray(), hit = new THREE.Vector3(), near = new THREE.Vector3();
  const touch = (A: (typeof parts)[0], B: (typeof parts)[0]) => {
    const zone = A.box.clone().intersect(B.box), pick = (t: THREE.Triangle[]) => t.filter((q) => zone.intersectsTriangle(q)), [a, b] = [pick(A.tris), pick(B.tris)];
    for (const [P, Q] of [[a, b], [b, a]]) for (const t of P) for (const [s, e] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]]) {
      const long = s.distanceTo(e); if (long < 1e-6) continue;
      ray.origin.copy(s); ray.direction.subVectors(e, s).divideScalar(long);
      for (const q of Q) { if (q.closestPointToPoint(s, near).distanceTo(s) < GAP) return true; if (ray.intersectTriangle(q.a, q.b, q.c, false, hit) && hit.distanceTo(s) <= long) return true; }
    }
    // 整塊包在裡面:往斜向射線,穿過奇數個面
    for (const [P, Q] of [[A, B], [B, A]]) { ray.origin.copy(P.tris[0].a); ray.direction.set(0.31, 0.83, 0.47).normalize(); if (Q.box.containsPoint(ray.origin) && Q.tris.filter((q) => ray.intersectTriangle(q.a, q.b, q.c, false, hit)).length % 2) return true; }
    return false;
  };
  const u = union(parts.length), size = new Map<number, number>();
  parts.forEach((a, i) => { for (let j = i + 1; j < parts.length; j++) if (u.top(i) !== u.top(j) && a.box.intersectsBox(parts[j].box) && touch(a, parts[j])) u.join(i, j); });
  parts.forEach((_, i) => size.set(u.top(i), (size.get(u.top(i)) ?? 0) + 1));
  const main = [...size].sort((a, b) => b[1] - a[1])[0][0];
  // 大的零件排前面,只列前 12 個
  return [...parts.entries()].sort(([, a], [, b]) => b.box.getSize(v).length() - a.box.getSize(v).length()).flatMap(([i, { box }]) => (u.top(i) === main ? [] : [`${box.getCenter(v).toArray().map((x) => x.toFixed(2)).join(',')} 大小 ${box.getSize(v).toArray().map((x) => x.toFixed(2)).join('×')}`])).slice(0, most);
}
