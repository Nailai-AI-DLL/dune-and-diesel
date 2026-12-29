import * as THREE from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { P2 } from './parts';

/** 機具外觀的零件形狀。輸出皆含 wear(邊角為 1),供 machinePaint 決定哪裡掉漆。 */
const DEG = Math.PI / 180;

/** 去掉多餘屬性並標上磨損程度 */
export function tidy(g: THREE.BufferGeometry, wear: (i: number, n: THREE.BufferAttribute) => number) {
  const flat = g.index ? g.toNonIndexed() : g, n = flat.attributes.normal as THREE.BufferAttribute;
  for (const name of Object.keys(flat.attributes)) if (name !== 'position' && name !== 'normal') flat.deleteAttribute(name);
  flat.clearGroups();
  flat.setAttribute('wear', new THREE.BufferAttribute(Float32Array.from({ length: n.count }, (_, i) => wear(i, n)), 1));
  return flat;
}

/** 圓角方塊;小圓角只切一段以省三角形 */
export const block = (w: number, h: number, d: number, r = 0.03) =>
  tidy(new RoundedBoxGeometry(w, h, d, r > 0.025 ? 2 : 1, Math.min(r, w / 2.01, h / 2.01, d / 2.01)),
    (i, n) => Math.min(1, (1 - Math.max(Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i)))) * 5));

/** 把轉角修圓 */
export function soften(outline: readonly P2[], r: number, steps = 5): P2[] {
  return outline.flatMap((p, i) => {
    const a = outline[(i + outline.length - 1) % outline.length], b = outline[(i + 1) % outline.length];
    const toward = (q: P2): P2 => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]), k = Math.min(r, l * 0.45) / l; return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]; };
    const s = toward(a), e = toward(b);
    return Array.from({ length: steps + 1 }, (_, k): P2 => { const t = k / steps, u = 1 - t; return [u * u * s[0] + 2 * u * t * p[0] + t * t * e[0], u * u * s[1] + 2 * u * t * p[1] + t * t * e[1]]; });
  });
}

/** 側面輪廓(長度、高度)沿寬度拉伸並削邊;外緣不超出輪廓。輸出 +Z 為長度、+Y 為上。 */
export function slab(outline: readonly P2[], width: number, bevel = 0.018, holes: readonly (readonly P2[])[] = []) {
  const v = (l: readonly P2[]) => l.map(([x, y]) => new THREE.Vector2(x, y)), shape = new THREE.Shape(v(outline));
  shape.holes.push(...holes.map((h) => new THREE.Path(v(h))));
  const g = new THREE.ExtrudeGeometry(shape, { depth: width - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 1 });
  g.translate(0, 0, -width / 2 + bevel).rotateY(-Math.PI / 2);
  return tidy(g, (i, n) => { const x = Math.abs(n.getX(i)); return x > 0.1 && x < 0.95 ? 1 : 0; });
}
/** 俯視輪廓(左右、前後)往上拉伸,底面在 y=0 */
export function tray(outline: readonly P2[], height: number, bevel = 0.03) {
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: height - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 1 });
  g.translate(0, 0, bevel).rotateX(-Math.PI / 2);
  return tidy(g, (i, n) => { const y = Math.abs(n.getY(i)); return y > 0.1 && y < 0.95 ? 1 : 0; });
}

/** 削邊圓柱,軸向為 x、y 或 z */
export function rod(radius: number, length: number, axis: 'x' | 'y' | 'z' = 'x', sides = 20, chamfer = Math.min(0.015, radius * 0.25, length * 0.45)) {
  const c = chamfer, h = length / 2;
  const mid = tidy(new THREE.CylinderGeometry(radius, radius, length - 2 * c, sides, 1, true), () => 0);
  const cap = (up: number) => tidy(new THREE.CylinderGeometry(up > 0 ? radius - c : radius, up > 0 ? radius : radius - c, c, sides, 1, false).translate(0, up * (h - c / 2), 0),
    (i, n) => (Math.abs(n.getY(i)) < 0.95 ? 1 : 0));
  const g = mergeGeometries([mid, cap(1), cap(-1)]);
  if (axis === 'x') g.rotateZ(Math.PI / 2); else if (axis === 'z') g.rotateX(Math.PI / 2);
  return g;
}

/** 沿路徑的圓管:扶手、油管 */
export function pipe(points: readonly [number, number, number][], radius: number, smooth = true, sides = 8) {
  const v = points.map((p) => new THREE.Vector3(...p));
  const path = smooth ? new THREE.CatmullRomCurve3(v, false, 'centripetal') : bent(v, radius * 4);
  return tidy(new THREE.TubeGeometry(path, smooth ? v.length * 7 : v.length * 9, radius, sides), () => 0.35);
}
/** 直段加圓弧轉角 */
function bent(v: THREE.Vector3[], r: number) {
  const path = new THREE.CurvePath<THREE.Vector3>();
  let from = v[0];
  for (let i = 1; i < v.length - 1; i++) {
    const cut = (q: THREE.Vector3) => v[i].clone().addScaledVector(q.clone().sub(v[i]).normalize(), Math.min(r, q.distanceTo(v[i]) * 0.45));
    const a = cut(v[i - 1]), b = cut(v[i + 1]);
    path.add(new THREE.LineCurve3(from, a)); path.add(new THREE.QuadraticBezierCurve3(a, v[i], b));
    from = b;
  }
  path.add(new THREE.LineCurve3(from, v[v.length - 1]));
  return path;
}

/** 收集零件,同材質合併成一個網格;細節再多,繪製次數也只和材質數有關。 */
export class Kit {
  private bins = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(material: THREE.Material, g: THREE.BufferGeometry, x = 0, y = 0, z = 0, turn: { x?: number; y?: number; z?: number } = {}) {
    if (turn.x) g.rotateX(turn.x * DEG);
    if (turn.y) g.rotateY(turn.y * DEG);
    if (turn.z) g.rotateZ(turn.z * DEG);
    g.translate(x, y, z);
    const bin = this.bins.get(material);
    if (bin) bin.push(g); else this.bins.set(material, [g]);
    return this;
  }
  /** 左右對稱各放一個 */
  pair(material: THREE.Material, make: () => THREE.BufferGeometry, x: number, y = 0, z = 0) {
    return this.add(material, make(), x, y, z).add(material, make(), -x, y, z);
  }
  into(group: THREE.Object3D) {
    for (const [material, list] of this.bins) group.add(new THREE.Mesh(mergeGeometries(list), material));
    this.bins.clear();
  }
}

const Z = new THREE.Vector3(0, 0, 1);
/** 會隨關節彎曲的油管束:每條以數段短管接成 */
export class Hoses {
  readonly mesh: THREE.InstancedMesh;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private s = new THREE.Vector3();
  private p = new THREE.Vector3(); private d = new THREE.Vector3();
  constructor(private readonly across: readonly number[], radius: number, material: THREE.Material, private readonly parts = 16) {
    const g = tidy(new THREE.CylinderGeometry(radius, radius, 1, 8, 1).rotateX(Math.PI / 2), () => 0);
    this.mesh = new THREE.InstancedMesh(g, material, across.length * parts);
    this.mesh.frustumCulled = false;
  }
  /** a、b 為兩端;ca、cb 決定離開兩端的方向與鬆弛 */
  arch(a: THREE.Vector3, ca: THREE.Vector3, cb: THREE.Vector3, b: THREE.Vector3) {
    this.follow(new THREE.CubicBezierCurve3(a, ca, cb, b).getPoints(this.parts));
  }
  /** 在關節側面繞過插銷:由 a 沿上方轉到 b,中段離插銷 clear 公尺 */
  around(pivot: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, clear: number) {
    const from = Math.atan2(a.y - pivot.y, a.z - pivot.z), ra = Math.hypot(a.y - pivot.y, a.z - pivot.z), rb = Math.hypot(b.y - pivot.y, b.z - pivot.z);
    // 固定走上方(角度遞減),任何姿勢都不會突然換邊
    const sweep = (((from - Math.atan2(b.y - pivot.y, b.z - pivot.z)) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    this.follow(Array.from({ length: this.parts + 1 }, (_, i) => {
      const t = i / this.parts, k = Math.sin(Math.PI * t) ** 0.6, r = (ra + (rb - ra) * t) * (1 - k) + clear * k, at = from - sweep * t;
      return new THREE.Vector3(0, pivot.y + Math.sin(at) * r, pivot.z + Math.cos(at) * r);
    }));
  }
  private follow(pts: readonly THREE.Vector3[]) {
    for (let i = 0; i < this.parts; i++) {
      this.d.subVectors(pts[i + 1], pts[i]);
      const l = this.d.length();
      this.q.setFromUnitVectors(Z, this.d.divideScalar(l || 1));
      this.s.set(1, 1, l * 1.08);
      this.across.forEach((x, k) => {
        this.p.addVectors(pts[i], pts[i + 1]).multiplyScalar(0.5); this.p.x += x;
        this.mesh.setMatrixAt(k * this.parts + i, this.m.compose(this.p, this.q, this.s));
      });
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** 輪廓往內縮,做出中段較寬、上下翼板較窄的箱型斷面 */
export function inset(outline: readonly P2[], d: number): P2[] {
  let area = 0;
  outline.forEach((p, i) => { const q = outline[(i + 1) % outline.length]; area += p[0] * q[1] - q[0] * p[1]; });
  const sign = area > 0 ? 1 : -1;
  return outline.map((p, i) => {
    const a = outline[(i + outline.length - 1) % outline.length], b = outline[(i + 1) % outline.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [p[0] - ((b[1] - a[1]) / l) * d * sign, p[1] + ((b[0] - a[0]) / l) * d * sign];
  });
}
/** 依位置改寫磨損程度,例如推土刀越靠近刀刃磨得越亮 */
export function scuff(g: THREE.BufferGeometry, at: (x: number, y: number, z: number, before: number) => number) {
  const p = g.attributes.position, w = g.attributes.wear;
  for (let i = 0; i < p.count; i++) w.setX(i, at(p.getX(i), p.getY(i), p.getZ(i), w.getX(i)));
  return g;
}
/** 繞 X 軸旋轉成形:[半徑, 左右位置] */
export function turned(profile: readonly P2[], sides = 36) {
  return tidy(new THREE.LatheGeometry(profile.map(([r, x]) => new THREE.Vector2(r, x)), sides).rotateZ(-Math.PI / 2), () => 0);
}
