import * as THREE from 'three/webgpu';
import type { DeformableTerrain } from '../sim/terrain';

/** 坑洞暗角的取樣距離(公尺) */
const SHADE = 1.5;
const CHUNK = 32;
/** 沙、土、碎石、岩石的顏色倍率:露出的原生面與挖鬆後 */
const CUT = [[0.97, 0.85, 0.7], [0.66, 0.54, 0.44], [0.5, 0.54, 0.62], [0.5, 0.61, 0.86]], LOOSE = [[1.06, 0.96, 0.82], [0.84, 0.73, 0.62], [0.66, 0.7, 0.78], [0.68, 0.82, 1.12]];
interface Chunk { x0: number; z0: number; geometry: THREE.BufferGeometry; /** 上次抹平壓痕時的高度 */ level: Float32Array }

/** 依格子中心建立地形網格,切成 32 m 區塊,只更新變動的部分。 */
export class TerrainMesh {
  readonly group = new THREE.Group();
  private chunks: Chunk[] = [];
  /** 每區塊的格數 */ private readonly k: number;
  /** 上次更新寫入的頂點數 */ updatedVertices = 0;
  /** 這次更新中地面有明顯升降的位置(x, z 交錯),該處的壓痕要抹平 */ readonly moved: number[] = [];
  private readonly far: number;

  constructor(private t: DeformableTerrain, material: THREE.Material, private zone: { x: number; z: number; half: number }) {
    this.far = Math.max(1, Math.round(SHADE / t.cell));
    const k = this.k = Math.round(CHUNK / t.cell), side = k + 1;
    const index = new Uint32Array(k * k * 6);
    for (let z = 0, o = 0; z < k; z++) for (let x = 0; x < k; x++) {
      const a = z * side + x, b = a + 1, c = a + side, d = c + 1;
      index.set([a, c, b, b, c, d], o); o += 6;
    }
    const shared = new THREE.BufferAttribute(index, 1);
    for (let z0 = 0; z0 < t.n; z0 += k) for (let x0 = 0; x0 < t.n; x0 += k) {
      const g = new THREE.BufferGeometry(), count = side * side;
      for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['ground', 4]] as const) {
        const attr = new THREE.BufferAttribute(new Float32Array(count * size), size);
        attr.setUsage(THREE.DynamicDrawUsage);
        g.setAttribute(name, attr);
      }
      g.setIndex(shared);
      const mid = CHUNK / 2, x = x0 * t.cell - t.half + mid, z = z0 * t.cell - t.half + mid;
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, 0, z), Math.hypot(mid, mid, 20));
      const mesh = new THREE.Mesh(g, material);
      mesh.receiveShadow = mesh.castShadow = true;
      this.group.add(mesh);
      const chunk = { x0, z0, geometry: g, level: new Float32Array(count) };
      this.chunks.push(chunk);
      this.write(chunk, 0, k, 0, k);
    }
    this.moved.length = 0;
  }

  /** 頂點世界座標;最外圈貼齊地圖邊緣 */
  private world(i: number) {
    const { n, cell, half } = this.t;
    return i <= 0 ? -half : i >= n - 1 ? half : (i + 0.5) * cell - half;
  }

  private write(c: Chunk, ax: number, bx: number, az: number, bz: number) {
    const t = this.t, n = t.n, side = this.k + 1;
    const pos = c.geometry.attributes.position.array as Float32Array;
    const nor = c.geometry.attributes.normal.array as Float32Array;
    const col = c.geometry.attributes.color.array as Float32Array;
    const ground = c.geometry.attributes.ground.array as Float32Array, far = this.far;
    for (let z = az; z <= bz; z++) for (let x = ax; x <= bx; x++) {
      const gx = Math.min(n - 1, c.x0 + x), gz = Math.min(n - 1, c.z0 + z), i = gz * n + gx, o = (z * side + x) * 3;
      pos[o] = this.world(c.x0 + x); pos[o + 1] = t.top(i); pos[o + 2] = this.world(c.z0 + z);
      const v = z * side + x, y = pos[o + 1];
      if (Math.abs(y - c.level[v]) > 0.012) { c.level[v] = y; this.moved.push(pos[o], pos[o + 2]); }
      const xl = Math.max(0, gx - 1), xr = Math.min(n - 1, gx + 1), zl = Math.max(0, gz - 1), zr = Math.min(n - 1, gz + 1);
      const nx = (t.top(gz * n + xl) - t.top(gz * n + xr)) / ((xr - xl) * t.cell);
      const nz = (t.top(zl * n + gx) - t.top(zr * n + gx)) / ((zr - zl) * t.cell);
      const len = Math.hypot(nx, 1, nz);
      nor[o] = nx / len; nor[o + 1] = 1 / len; nor[o + 2] = nz / len;
      // 未動過的地表最亮;露出的原生土依土質上色,越深越暗;鬆土依混合比例上色
      const dug = Math.max(0, t.origin[i] - t.hard[i]), /* 岩石不必挖開就看得到,上面只剩薄薄一層土時隱約透出 */ rock = Math.max(0, 1 - (t.hard[i] - t.rock[i]) / 0.35), cut = Math.min(1, dug * 4), dark = 1 - 0.2 * Math.min(1, dug / 5), loose = Math.min(1, t.loose[i] * 12);
      const native = CUT[Math.min(2, t.kind(i, t.hard[i] - 1e-4))], m = Math.min(2.999, t.mix[i]), a = Math.floor(m), f = m - a;
      // 壓實層:依填土的土質上色,比鬆土深一點、表面平滑
      const pack = Math.min(1, t.packed[i] * 40), pm = Math.min(2.999, t.packedMix[i]), pa = Math.floor(pm), pf = pm - pa;
      for (let k = 0; k < 3; k++) {
        const firm = (CUT[pa][k] * 0.55 + LOOSE[pa][k] * 0.45) * (1 - pf) + (CUT[pa + 1][k] * 0.55 + LOOSE[pa + 1][k] * 0.45) * pf;
        const soil = 1 + (native[k] * dark - 1) * cut, plain = soil + (CUT[3][k] - soil) * rock, bare = plain + (firm - plain) * pack, fresh = LOOSE[a][k] * (1 - f) + LOOSE[a + 1][k] * f;
        col[o + k] = bare + (fresh - bare) * loose;
      }
      // 比周圍低的地方照到的天光較少
      const around = (t.top(gz * n + Math.max(0, gx - far)) + t.top(gz * n + Math.min(n - 1, gx + far)) + t.top(Math.max(0, gz - far) * n + gx) + t.top(Math.min(n - 1, gz + far) * n + gx)) / 4;
      const shade = 1 - Math.min(0.42, Math.max(0, around - y - 0.05) * 0.45);
      for (let k = 0; k < 3; k++) col[o + k] *= shade;
      ground[v * 4] = Math.max(loose, cut * 0.75 * (1 - pack)); ground[v * 4 + 1] = cut * (1 - loose) * 0.9 + loose * 0.3 * Math.min(1, m);
      // 乾的格子記目前的刻度,之後與濕處之間仍平順過渡
      ground[v * 4 + 2] = Math.max(t.wet[i], t.dried);
      ground[v * 4 + 3] = rock * (1 - pack) * (1 - loose);
      // 卸土區:淺色邊框,區內略深
      const edge = Math.max(Math.abs(pos[o] - this.zone.x), Math.abs(pos[o + 2] - this.zone.z)) - this.zone.half;
      if (edge < 0) {
        const [r, g, b] = edge > -0.8 ? [1.5, 1.6, 1.8] : [0.86, 0.82, 0.8];
        col[o] *= r; col[o + 1] *= g; col[o + 2] *= b;
      }
    }
    this.updatedVertices += (bx - ax + 1) * (bz - az + 1);
    for (const a of ['position', 'normal', 'color', 'ground']) c.geometry.attributes[a].needsUpdate = true;
  }

  update() {
    this.updatedVertices = 0; this.moved.length = 0;
    const reach = this.far + 1, clip = (v: number) => Math.min(this.k, Math.max(0, v));
    for (const d of this.t.takeDirty()) for (const c of this.chunks) {
      // 法線與暗角會用到附近的格子,範圍跟著往外擴
      const ax = d.x0 - reach - c.x0, bx = d.x1 + reach - c.x0, az = d.z0 - reach - c.z0, bz = d.z1 + reach - c.z0;
      if (bx < 0 || ax > this.k || bz < 0 || az > this.k) continue;
      this.write(c, clip(ax), clip(bx), clip(az), clip(bz));
    }
  }
}
