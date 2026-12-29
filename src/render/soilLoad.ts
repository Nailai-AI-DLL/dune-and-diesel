import * as THREE from 'three/webgpu';
import { abs, float, materialColor, mix, normalGeometry, normalLocal, positionGeometry, smoothstep, step, texture, transformNormalToView, vec2, vec3 } from 'three/tsl';
import { soilColor, type P2 } from './parts';
import { detailTextures } from './textures';

/** 斗內土面的靜止坡度:傾斜超過這個角度才會塌下來 */
const REPOSE = Math.tan((32 * Math.PI) / 180);
/** 土面相對斗口最多傾斜多少;再斜就由模擬倒出去了 */
const STEEPEST = 1.5;
/** 薄於此厚度(公尺)的地方不畫,露出斗底 */
const FILM = 0.006;
const rand = (n: number) => { const v = Math.sin(n * 12.9898 + 4.1) * 43758.5453; return v - Math.floor(v); };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** 平滑雜訊,-1 到 1 */
function noise(x: number, y: number, seed: number) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, at = (a: number, b: number) => rand((ix + a) * 17.3 + (iy + b) * 57.9 + seed * 3.7);
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  return ((at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v) * 2 - 1;
}

export interface LoadShape {
  /** 裝滿時的土面、貼著斗壁的一側,皆為由後到前的 [長度, 高度] */ exposed: readonly P2[]; back: readonly P2[];
  width: number; /** 裝滿時兩側土面高度相對中央的比例 */ shoulder: number;
  /** 斗背有凹槽的左右範圍,該處的土從 start 開始,不會從槽裡露出來 */ notch?: { from: number; to: number; start: number };
  /** 嵌在土面的土塊數量 */ clods: number;
}

/** 稜角磨鈍的土塊,半徑約 1 */
function crumb() {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), v = 0.9 + 0.16 * Math.sin(x * 4.7 + y * 6.1 + 1) + 0.1 * Math.sin(z * 9.3 - x * 7.7);
    p.setXYZ(i, x * v, y * v, z * v);
  }
  g.computeVertexNormals();
  return g;
}

let earth: THREE.MeshStandardNodeMaterial | null = null;
/** 翻鬆的土:兩種大小的土塊紋路,凹處較暗 */
function earthMaterial() {
  if (!earth) {
    const clods = detailTextures().clods, p = positionGeometry, n = abs(normalGeometry);
    // 平面朝上鋪、陡面朝正面鋪,紋路才不會拉長
    const uv = mix(p.xz, mix(p.xy, p.zy, step(n.z, n.x)), step(n.y, 0.62)), one = texture(clods, uv.div(0.95)), two = texture(clods, vec2(uv.y.add(uv.x.mul(0.35)), uv.x.sub(uv.y.mul(0.35))).div(0.37).add(0.4));
    const slope = one.xy.sub(0.5).mul(1.5).add(two.xy.sub(0.5).mul(1.1)), high = one.b.mul(0.6).add(two.b.mul(0.4));
    earth = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide, vertexColors: true });
    earth.colorNode = materialColor.mul(mix(float(0.5), float(1.18), smoothstep(0.22, 0.72, high))).mul(one.a.mul(0.12).add(1));
    earth.normalNode = transformNormalToView(normalLocal.sub(vec3(slope.x, 0, slope.y)).normalize());
  }
  // 各斗的土質不同,材質各自一份
  return earth.clone();
}

/**
 * 斗內的土。土面依載量與鏟斗角度計算:往低處堆、超過靜止坡度就塌下來,體積與載量成正比,
 * 永遠不超出裝滿時的輪廓。表面另外嵌入大小不一的土塊。只影響畫面,不影響模擬。
 */
export class SoilLoad extends THREE.Group {
  readonly surface: THREE.Mesh; readonly clods: THREE.InstancedMesh;
  /** 目前土面沿長度方向的坡度(斗的座標) */ private lean = 0;
  private seed = 1; private empty = true; private last = [-1, 0, -1, -1];
  private readonly mouth: number; private readonly cols: [x: number, start: number][]; private readonly rows: number;
  private readonly u: Float32Array; private readonly x: Float32Array; private readonly floor: Float32Array; private readonly cap: Float32Array; private readonly area: Float32Array;
  /** 每點的土厚 */ private readonly thick: Float32Array; private readonly bump: Float32Array;
  private readonly rim: number[]; private readonly pebbles: { j: number; i: number; r: number; turn: THREE.Quaternion; flat: number; shade: number }[] = [];

  constructor(private o: LoadShape) {
    super();
    const at = (chain: readonly P2[], u: number) => { let i = 1; while (i < chain.length - 1 && chain[i][0] < u) i++; const [a, b] = [chain[i - 1], chain[i]]; return a[1] + (b[1] - a[1]) * clamp((u - a[0]) / (b[0] - a[0] || 1), 0, 1); };
    const { exposed, back, width, shoulder, notch } = o, u0 = exposed[0][0], u1 = exposed[exposed.length - 1][0], grid = Math.max(0.055, Math.min(0.1, (u1 - u0) / 26));
    const n = this.rows = Math.round((u1 - u0) / grid), even = Math.round(width / grid);
    this.cols = Array.from({ length: even + 1 }, (_, j) => { const x = (j / even - 0.5) * width, a = Math.abs(x); return [x, notch && a > notch.from && a < notch.to ? notch.start : u0]; });
    // 凹槽邊緣各放兩欄,土面在槽邊垂直切齊
    if (notch) { for (const a of [-1, 1]) for (const x of [notch.from, notch.to]) this.cols.push([a * x, u0], [a * x, notch.start]); const mid = (notch.from + notch.to) / 2; this.cols.sort((p, q) => p[0] - q[0] || (p[1] - q[1]) * (Math.abs(p[0]) < mid === p[0] > 0 ? 1 : -1)); }
    const m = this.cols.length - 1, row = m + 1, count = (n + 1) * row, middle = (u0 + u1) / 2;
    this.mouth = Math.sign(at(exposed, middle) - at(back, middle)) || 1;
    [this.u, this.x, this.floor, this.cap, this.area, this.thick, this.bump] = Array.from({ length: 7 }, () => new Float32Array(count)) as [Float32Array, Float32Array, Float32Array, Float32Array, Float32Array, Float32Array, Float32Array];
    for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
      const k = i * row + j, [x, start] = this.cols[j], u = Math.max(start, u0 + ((u1 - u0) * i) / n), edge = Math.min(1, (width / 2 - Math.abs(x)) / (width * 0.32));
      this.u[k] = u; this.x[k] = x; this.floor[k] = at(back, u);
      this.cap[k] = Math.max(0, (at(exposed, u) - this.floor[k]) * this.mouth) * (shoulder + (1 - shoulder) * edge * (2 - edge));
      this.area[k] = (this.cols[Math.min(m, j + 1)][0] - this.cols[Math.max(0, j - 1)][0]) * (i === 0 || i === n ? 0.5 : 1);
    }
    // 四周往下封到斗底,打開尾門或從側面看才不會是空的
    this.rim = [...Array.from({ length: m }, (_, j) => j), ...Array.from({ length: n }, (_, i) => i * row + m), ...Array.from({ length: m }, (_, j) => n * row + m - j), ...Array.from({ length: n }, (_, i) => (n - i) * row)];
    const total = count + this.rim.length * 2, g = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color']) { const a = new THREE.BufferAttribute(new Float32Array(total * 3), 3); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); }
    const index = new THREE.BufferAttribute(new Uint16Array((n * m + this.rim.length) * 6), 1); index.setUsage(THREE.DynamicDrawUsage); g.setIndex(index);
    const reach = Math.hypot(u1 - u0, width) / 2 + 1;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.4, middle), reach);
    this.surface = new THREE.Mesh(g, earthMaterial());
    this.clods = new THREE.InstancedMesh(crumb(), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }), o.clods);
    this.clods.boundingSphere = g.boundingSphere.clone();
    const tone = new THREE.Color(), e = new THREE.Euler();
    for (let k = 0; k < o.clods; k++) {
      // 多數是碎粒,少數是大塊
      const r = 0.011 + 0.046 * rand(k + 0.7) ** 4 + 0.013 * rand(k + 0.2);
      this.pebbles.push({ i: rand(k + 0.4) * n, j: rand(k + 0.9) * m, r, turn: new THREE.Quaternion().setFromEuler(e.set(k, k * 2.3, k * 0.7)), flat: 0.65 + 0.3 * rand(k + 0.5), shade: rand(k + 0.6) });
      this.clods.setColorAt(k, tone.setScalar(0.72 + 0.42 * rand(k + 0.1)));
    }
    for (const mesh of [this.surface, this.clods]) { mesh.castShadow = mesh.receiveShadow = true; this.add(mesh); }
    this.set(1, 1, this.mouth > 0 ? 0 : Math.PI);
    this.empty = true;
  }

  /** fill 為載量比例;angle 為斗的長度方向相對水平面的角度(弧度) */
  set(fill: number, soil: number, angle: number) {
    fill = Math.min(1, fill);
    this.visible = fill > 0.004;
    if (!this.visible) { this.empty = true; return; }
    // 斗口朝上的分量;朝旁邊或朝下時土靠向低的一端
    const up = this.mouth * Math.cos(angle), side = Math.sin(angle), level = up > 0.05 ? clamp(side / up, -STEEPEST, STEEPEST) : Math.sign(side) * STEEPEST;
    // 每一斗的形狀都不同
    if (this.empty) { this.empty = false; this.seed = (this.seed % 97) + 1; this.lean = clamp(0, level - REPOSE, level + REPOSE); this.last[0] = -1; }
    this.lean = clamp(this.lean, level - REPOSE, level + REPOSE);
    const [f, l, s, seed] = this.last;
    if (Math.abs(fill - f) < 0.002 && Math.abs(this.lean - l) < 0.008 && Math.abs(soil - s) < 0.02 && seed === this.seed) return;
    this.last = [fill, this.lean, soil, this.seed];
    this.shape(fill, soil);
  }

  private shape(fill: number, soil: number) {
    const { u, x, floor, cap, area, thick, bump, mouth, rows: n, o } = this, m = this.cols.length - 1, row = m + 1, count = thick.length, half = o.width / 2, size = Math.min(1, o.width / 1.6);
    // 沙面平順,土與碎石凹凸不平
    const rough = 0.45 + 0.55 * Math.min(1, soil);
    let need = 0, lo = Infinity, hi = -Infinity;
    for (let k = 0; k < count; k++) {
      const wide = noise(x[k] * 2.1, u[k] * 2.1, this.seed), mid = noise(x[k] * 5.5 + 9, u[k] * 5.5, this.seed), fine = noise(x[k] * 13, u[k] * 13 + 5, this.seed);
      bump[k] = (wide * 0.085 + mid * 0.042 * rough) * size + fine * 0.014 * rough;
      // 土面高度 = level + 形狀;中央略高
      const lift = -this.lean * u[k] + bump[k] - 0.16 * size * (x[k] / half) ** 2 - mouth * floor[k];
      thick[k] = lift; need += cap[k] * area[k];
      lo = Math.min(lo, -lift); hi = Math.max(hi, cap[k] - lift);
    }
    need *= fill;
    // 找出剛好裝下這些土的水平高度
    for (let step = 0; step < 20; step++) {
      const level = (lo + hi) / 2; let sum = 0;
      for (let k = 0; k < count; k++) sum += clamp(thick[k] + level, 0, cap[k]) * area[k];
      if (sum < need) lo = level; else hi = level;
    }
    const g = this.surface.geometry, pos = g.attributes.position.array as Float32Array, nor = g.attributes.normal.array as Float32Array, col = g.attributes.color.array as Float32Array;
    for (let k = 0; k < count; k++) {
      // 裝滿時碰到輪廓的地方仍保留起伏,不會變成光滑的一片
      const raw = thick[k] + hi, top = cap[k] * (0.95 + clamp(bump[k] / size, -0.12, 0.05));
      thick[k] = clamp(raw, 0, top);
      pos[k * 3] = x[k]; pos[k * 3 + 1] = floor[k] + mouth * thick[k]; pos[k * 3 + 2] = u[k];
      // 靠近斗壁與低窪處較暗
      const wall = Math.min(1, (half - Math.abs(x[k])) / (0.16 * size)), shade = (0.62 + 0.38 * wall) * clamp(0.96 + bump[k] * 2.2, 0.75, 1.12);
      col[k * 3] = col[k * 3 + 1] = col[k * 3 + 2] = shade;
    }
    const y = (k: number) => pos[k * 3 + 1];
    for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
      const k = i * row + j; let a = j, b = j, c = i, d = i;
      while (a > 0 && x[k] - this.cols[a][0] < 1e-4) a--;
      while (b < m && this.cols[b][0] - x[k] < 1e-4) b++;
      while (c > 0 && u[k] - u[c * row + j] < 1e-4) c--;
      while (d < n && u[d * row + j] - u[k] < 1e-4) d++;
      const wide = this.cols[b][0] - this.cols[a][0], long = u[d * row + j] - u[c * row + j];
      const sx = wide > 1e-4 ? (y(i * row + b) - y(i * row + a)) / wide : 0, sz = long > 1e-4 ? (y(d * row + j) - y(c * row + j)) / long : 0, len = mouth / Math.hypot(sx, 1, sz);
      nor[k * 3] = -sx * len; nor[k * 3 + 1] = len; nor[k * 3 + 2] = -sz * len;
    }
    const index = g.index!.array as Uint16Array, middle = (u[0] + u[count - 1]) / 2; let out = 0;
    const tri = (a: number, b: number, c: number) => { index[out++] = a; index[out++] = mouth > 0 ? b : c; index[out++] = mouth > 0 ? c : b; };
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
      const a = i * row + j;
      if (Math.max(thick[a], thick[a + 1], thick[a + row], thick[a + row + 1]) < FILM) continue;
      tri(a, a + row, a + 1); tri(a + 1, a + row, a + row + 1);
    }
    this.rim.forEach((k, i) => {
      const a = count + i * 2, b = count + ((i + 1) % this.rim.length) * 2, sideways = Math.abs(x[k]) > half - 1e-3;
      for (let e = 0; e < 2; e++) {
        const q = (a + e) * 3;
        pos[q] = x[k]; pos[q + 1] = e ? floor[k] : y(k); pos[q + 2] = u[k];
        nor[q] = sideways ? Math.sign(x[k]) : 0; nor[q + 1] = 0; nor[q + 2] = sideways ? 0 : Math.sign(u[k] - middle);
        col[q] = col[q + 1] = col[q + 2] = 0.7;
      }
      if (Math.max(thick[k], thick[this.rim[(i + 1) % this.rim.length]]) >= FILM) { tri(a, b, a + 1); tri(b, b + 1, a + 1); }
    });
    g.setDrawRange(0, out); g.index!.needsUpdate = true;
    for (const name of ['position', 'normal', 'color']) g.attributes[name].needsUpdate = true;
    soilColor(soil, (this.surface.material as THREE.MeshStandardNodeMaterial).color);
    this.scatter(soil);
  }

  /** 土塊半埋在土面上;沙地只剩零星碎粒,碎石較多較大 */
  private scatter(soil: number) {
    const { thick, x, u, floor, mouth, rows: n, pebbles, clods } = this, m = this.cols.length - 1, row = m + 1, half = this.o.width / 2, p = new THREE.Vector3(), s = new THREE.Vector3(), t = new THREE.Matrix4();
    const scale = soil < 1 ? 0.4 + 0.6 * soil : 1 + 0.12 * (soil - 1), shown = soil < 1 ? 0.35 + 0.5 * soil : 0.85 + 0.15 * (soil - 1);
    pebbles.forEach((q, k) => {
      const i = Math.min(n - 1, Math.floor(q.i)), j = Math.min(m - 1, Math.floor(q.j)), a = i * row + j, fi = q.i - i, fj = q.j - j, r = q.r * scale;
      const lerp = (v: Float32Array) => (v[a] * (1 - fj) + v[a + 1] * fj) * (1 - fi) + (v[a + row] * (1 - fj) + v[a + row + 1] * fj) * fi;
      const deep = Math.min(thick[a], thick[a + 1], thick[a + row], thick[a + row + 1]);
      if (deep < r * 1.1 || q.shade > shown) { t.makeScale(0, 0, 0); clods.setMatrixAt(k, t); return; }
      p.set(clamp(lerp(x), -half + r, half - r), lerp(floor) + mouth * (lerp(thick) + r * 0.12), clamp(lerp(u), u[0] + r, u[u.length - 1] - r));
      clods.setMatrixAt(k, t.compose(p, q.turn, s.set(r, r * q.flat, r)));
    });
    clods.instanceMatrix.needsUpdate = true;
    soilColor(soil, (clods.material as THREE.MeshStandardMaterial).color).multiplyScalar(0.92);
  }
}
