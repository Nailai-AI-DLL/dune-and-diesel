import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import { BEAM, COLUMN, MOST, PANEL, plan, SLAB, type Wall } from '../sim/rubble';
import { finish } from './machinePaint';
import { Kit, pipe, tidy } from './machineParts';

const noise = (x: number, y: number, z: number) => { const v = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return v - Math.floor(v); };

/** 殘破的水泥塊:邊角被敲掉,表面略微不平。尺寸為半邊長 */
function chunk(hx: number, hy: number, hz: number, seed: number) {
  const fine = (h: number) => Math.max(1, Math.round((h * 2) / 0.17)), g = new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2, fine(hx), fine(hy), Math.max(2, fine(hz))), at = g.getAttribute('position'), v = new THREE.Vector3(), h = [hx, hy, hz];
  for (let i = 0; i < at.count; i++) {
    v.fromBufferAttribute(at, i); const q = [v.x, v.y, v.z], rim = q.map((a, k) => Math.abs(Math.abs(a) - h[k]) < 1e-4), on = rim.filter(Boolean).length, r = noise(Math.round(v.x * 50) + seed, Math.round(v.y * 50), Math.round(v.z * 50));
    // 稜線缺角,平面只有極淺的起伏;只往內縮,不會凸進隔壁
    const deep = on > 1 ? 0.003 + 0.028 * r ** 4 * (on > 2 ? 1.5 : 1) : 0.004 * r;
    q.forEach((a, k) => { if (rim[k]) q[k] = a - Math.sign(a) * deep; });
    at.setXYZ(i, q[0], q[1], q[2]);
  }
  g.computeVertexNormals();
  return tidy(g, (i) => { v.fromBufferAttribute(at, i); return [v.x, v.y, v.z].filter((a, k) => Math.abs(Math.abs(a) - h[k]) < 0.05).length > 1 ? 1 : 0.2; });
}
/** 斷口露出的四根鋼筋,往 +Z 伸出;x、y 以斷面半寬為 1 */
function bars() {
  const k = new Kit(), g = new THREE.Group(), m = new THREE.MeshBasicMaterial();
  [[-1, -1, 0.3, 0.1], [1, -1, 0.42, -0.16], [-1, 1, 0.24, 0.2], [1, 1, 0.36, 0.05]].forEach(([x, y, long, bend]) => k.add(m, pipe([[x * 0.62, y * 0.6, -0.12], [x * 0.62, y * 0.6, 0.06], [x * 0.62 + bend * 0.5, y * 0.6 - 0.06, long * 0.6], [x * 0.62 + bend * 1.6, y * 0.6 - 0.35, long]], 0.055)));
  k.into(g); return (g.children[0] as THREE.Mesh).geometry;
}

/** 殘破的建物與水泥塊。每種構件一個 InstancedMesh,斷口另外畫鋼筋 */
export class WallMesh {
  readonly group = new THREE.Group();
  private kinds: THREE.InstancedMesh[]; private rods: THREE.InstancedMesh; private full: THREE.Vector3[] = [];
  private seen = -1; private still = 0;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private at = new THREE.Vector3(); private size = new THREE.Vector3(); private o = new THREE.Quaternion(); private z = new THREE.Vector3(0, 0, 1); private d = new THREE.Vector3();

  constructor(p: Params) {
    const list = plan(p.wall), most = list.length + MOST + 40;
    const look = (color: number, dust = 0.12) => finish({ color, roughness: 0.93, bare: 0xa9a8a4, wear: 0.3, dust, even: true, repeated: true, scale: 0.8 });
    this.kinds = [PANEL, BEAM, COLUMN, SLAB].map((kind) => {
      const b = list.filter((c) => c.kind === kind).at(-1)!; this.full.push(new THREE.Vector3(b.hx, b.hy, b.hz));
      return new THREE.InstancedMesh(chunk(b.hx, b.hy, b.hz, kind * 7), look([0x93938f, 0x82827f, 0x7b7b78, 0x96907f][kind], kind === SLAB ? 0.6 : 0.12), most);
    });
    this.rods = new THREE.InstancedMesh(bars(), finish({ color: 0x6b432e, roughness: 0.85, bare: 0x8a6a55, wear: 0.4, dust: 0.3, even: true }), most * 2);
    for (const o of [...this.kinds, this.rods]) { o.castShadow = o.receiveShadow = true; o.frustumCulled = false; o.count = 0; this.group.add(o); }
  }

  /** t 為兩步之間的位置 0–1 */
  update(wall: Wall, t: number) {
    this.still = wall.moving || wall.version !== this.seen ? 0 : this.still + 1;
    // 全部停住後再畫一次就不必更新
    if (this.still > 2) return;
    this.seen = wall.version;
    const next = [0, 0, 0, 0]; let n = 0;
    for (const b of wall.pieces) {
      const f = this.full[b.kind], [x, y, z, qx, qy, qz, qw] = b.was;
      this.at.set(x + (b.x - x) * t, y + (b.y - y) * t, z + (b.z - z) * t);
      this.q.set(qx, qy, qz, qw).slerp(this.o.set(b.qx, b.qy, b.qz, b.qw), t);
      this.kinds[b.kind].setMatrixAt(next[b.kind]++, this.m.compose(this.at, this.q, this.size.set(b.hx / f.x, b.hy / f.y, b.hz / f.z)));
      // 鋼筋:沿最長的方向,兩端各一束
      if (b.fixed ? !b.open : (b.kind === PANEL || b.kind === SLAB) && !b.cuts) continue;
      const long = b.hx >= b.hy ? b.hx : b.hy, across = b.kind === PANEL || b.kind === SLAB ? [0.15, 0.09] : b.hx >= b.hy ? [b.hz, b.hy] : [b.hx, b.hz];
      for (const side of [-1, 1]) {
        if (b.fixed && !(b.open & (side > 0 ? 2 : 1))) continue;
        this.d.set(b.hx >= b.hy ? side : 0, b.hx >= b.hy ? 0 : side, 0);
        const turn = this.o.setFromUnitVectors(this.z, this.d).premultiply(this.q), at = this.d.multiplyScalar(long).applyQuaternion(this.q).add(this.at);
        this.rods.setMatrixAt(n++, this.m.compose(at, turn, this.size.set(across[0], across[1], 0.9)));
      }
    }
    this.kinds.forEach((k, i) => { k.count = next[i]; k.instanceMatrix.needsUpdate = true; }); this.rods.count = n; this.rods.instanceMatrix.needsUpdate = true;
  }
  /** 開場前先讓每種都畫一次,材質才會編譯好 */
  warm() { for (const o of [...this.kinds, this.rods]) if (!o.count) { o.count = 1; o.setMatrixAt(0, this.m.makeScale(0, 0, 0)); } this.seen = -1; }
}
