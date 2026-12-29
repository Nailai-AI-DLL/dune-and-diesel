import * as THREE from 'three/webgpu';

/** 可重現的亂數,每次開啟畫面都一樣 */
export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** 四邊可無縫相接的平滑雜訊,0–1 */
function layer(size: number, cells: number, random: () => number) {
  const grid = Float32Array.from({ length: cells * cells }, random), out = new Float32Array(size * size);
  const fade = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    const v = (y / size) * cells, y0 = Math.floor(v), fy = fade(v - y0), a = y0 * cells, b = ((y0 + 1) % cells) * cells;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * cells, x0 = Math.floor(u), x1 = (x0 + 1) % cells, fx = fade(u - x0);
      out[y * size + x] = (grid[a + x0] * (1 - fx) + grid[a + x1] * fx) * (1 - fy) + (grid[b + x0] * (1 - fx) + grid[b + x1] * fx) * fy;
    }
  }
  return out;
}

/** 在高度圖撒上 count 顆半球狀石粒,邊界會繞回另一側;mask 記錄石粒深淺 */
function stones(h: Float32Array, mask: Float32Array, size: number, count: number, min: number, max: number, lift: number, random: () => number) {
  for (let i = 0; i < count; i++) {
    const r = min + (max - min) * random() ** 3, cx = random() * size, cy = random() * size, tone = random(), squash = 0.6 + random() * 0.4, turn = random() * Math.PI, c = Math.cos(turn), s = Math.sin(turn), R = Math.ceil(r);
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
      const d = Math.hypot(x * c + y * s, (y * c - x * s) / squash) / r;
      if (d >= 1) continue;
      const k = ((Math.floor(cy + y) + size) % size) * size + ((Math.floor(cx + x) + size) % size), rise = Math.sqrt(1 - d * d) * r * lift;
      h[k] += rise;
      mask[k] = Math.max(mask[k], 0.3 + 0.7 * tone);
    }
  }
}

/** 紅綠為坡度、藍為高低、透明度為石粒深淺(0 表示沒有石粒) */
function pack(h: Float32Array, mask: Float32Array, size: number, steep: number) {
  const data = new Uint8Array(size * size * 4);
  let lo = Infinity, hi = -Infinity;
  for (const v of h) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, l = y * size + ((x + size - 1) % size), r = y * size + ((x + 1) % size), u = ((y + size - 1) % size) * size + x, d = ((y + 1) % size) * size + x;
    data[i * 4] = byte(127.5 + (h[r] - h[l]) * steep * 127.5); data[i * 4 + 1] = byte(127.5 + (h[d] - h[u]) * steep * 127.5);
    data[i * 4 + 2] = byte(((h[i] - lo) / (hi - lo)) * 255); data[i * 4 + 3] = byte(mask[i] * 255);
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

let cache: { sand: THREE.DataTexture; clods: THREE.DataTexture } | null = null;
/** 地面細節:sand 為壓實沙土與零星石粒,clods 為翻鬆的土塊。程式產生,不需外部素材。 */
export function detailTextures() {
  if (cache) return cache;
  const size = 512, random = seeded(7);
  const fbm = (cells: number[], gain: number[]) => {
    const h = new Float32Array(size * size);
    cells.forEach((n, k) => { const l = layer(size, n, random); for (let i = 0; i < h.length; i++) h[i] += l[i] * gain[k]; });
    return h;
  };
  const flat = fbm([7, 15, 31, 64, 128, 256], [2.2, 2.2, 1.9, 1.5, 1.2, 1]), specks = new Float32Array(size * size);
  stones(flat, specks, size, 1500, 1.1, 7, 0.6, random);
  const rough = fbm([5, 11, 32, 90, 200], [10, 8, 4, 2.2, 1.2]), lumps = new Float32Array(size * size);
  stones(rough, lumps, size, 2600, 2, 17, 0.6, random);
  return (cache = { sand: pack(flat, specks, size, 0.32), clods: pack(rough, lumps, size, 0.2) });
}

let blocks: THREE.DataTexture | null = null;
/** 岩石表面:一塊塊帶稜角、略微傾斜的石面,之間有裂縫。透明度為每塊的深淺。 */
export function rockTexture() {
  if (blocks) return blocks;
  const size = 512, cells = 5, random = seeded(53), h = new Float32Array(size * size), tone = new Float32Array(size * size);
  const seeds = Array.from({ length: cells * cells }, () => ({ x: 0.1 + random() * 0.8, y: 0.1 + random() * 0.8, up: random() * 9, sx: (random() - 0.5) * 0.34, sy: (random() - 0.5) * 0.34, tone: random() }));
  const grain = [8, 21, 48, 110, 230].map((n) => layer(size, n, random)), warp = [layer(size, 13, random), layer(size, 13, random)], jag = [layer(size, 40, random), layer(size, 40, random)], open = layer(size, 6, random), step = size / cells;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, u = x / step + (warp[0][i] - 0.5) * 0.5 + (jag[0][i] - 0.5) * 0.16, v = y / step + (warp[1][i] - 0.5) * 0.5 + (jag[1][i] - 0.5) * 0.16, cx = Math.floor(u), cy = Math.floor(v);
    let best = 9, next = 9, at = seeds[0], dx = 0, dy = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const s = seeds[((cy + b + cells) % cells) * cells + ((cx + a + cells) % cells)], px = u - (cx + a + s.x), py = v - (cy + b + s.y), d = Math.hypot(px, py);
      if (d < best) { next = best; best = d; at = s; dx = px; dy = py; } else if (d < next) next = d;
    }
    // 裂縫時寬時窄,有些地方完全閉合
    const wide = Math.max(0, open[i] - 0.38) * 0.2, crack = wide > 0 ? Math.max(0, 1 - (next - best) / wide) * Math.min(1, wide * 22) : 0;
    h[i] = at.up + (dx * at.sx + dy * at.sy) * step - crack * 6 + grain[0][i] * 13 + grain[1][i] * 9 + grain[2][i] * 5.5 + grain[3][i] * 3.2 + grain[4][i] * 1.7;
    tone[i] = Math.max(0, at.tone * (1 - crack));
  }
  return (blocks = pack(h, tone, size, 0.24));
}

let streaks: THREE.DataTexture | null = null;
/** 平滑、可重複的雜訊,供貼地流沙使用;0–1 平均分布 */
export function streakTexture() {
  if (streaks) return streaks;
  const size = 128, random = seeded(29), a = layer(size, 8, random), b = layer(size, 19, random), data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) data.fill(Math.round((a[i] * 0.68 + b[i] * 0.32) * 255), i * 4, i * 4 + 4);
  streaks = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  streaks.wrapS = streaks.wrapT = THREE.RepeatWrapping;
  streaks.magFilter = THREE.LinearFilter; streaks.minFilter = THREE.LinearMipmapLinearFilter;
  streaks.generateMipmaps = true; streaks.needsUpdate = true;
  return streaks;
}
