import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, dot, float, length, max, min, mix, normalize, positionWorld, smoothstep, texture, uniform, vec2, vec3 } from 'three/tsl';
import { now } from './daylight';
import { detailTextures, streakTexture } from './textures';

/** 玻璃髒污程度:0 乾淨、1 預設 */
export const grime = uniform(1);

type P3 = [number, number, number];
/** 一片玻璃:rows 由下往上,每列為左右兩端;pane 屬性為玻璃上的公尺座標(左右、上下),供髒污定位 */
function sheet(rows: readonly [P3, P3][]) {
  const pos: number[] = [], pane: number[] = [], index: number[] = [];
  let t = 0;
  rows.forEach(([a, b], i) => {
    if (i) { const [p, q] = rows[i - 1], mid = (u: P3, v: P3) => [0, 1, 2].map((k) => (u[k] + v[k]) / 2), m = mid(a, b), n = mid(p, q); t += Math.hypot(m[0] - n[0], m[1] - n[1], m[2] - n[2]); }
    const half = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2;
    pos.push(...a, ...b); pane.push(-half, t, half, t);
    if (i) { const k = i * 2; index.push(k - 2, k - 1, k, k, k - 1, k + 1); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('pane', new THREE.Float32BufferAttribute(pane, 2)); g.setIndex(index); g.computeVertexNormals();
  return { g, height: t, half: Math.max(...pane.filter((_, i) => i % 2 === 0)) };
}

/**
 * 隔著看出去的髒玻璃:薄塵、四周積垢、流痕與泥點;朝太陽看時塵膜會泛光。
 * wipers 為各支雨刷掃過的扇形:[軸心左右, 軸心上下, 內半徑, 外半徑],掃過的地方較乾淨,邊緣留一道積塵。
 */
export function dirtyGlass(rows: readonly [P3, P3][], o: { wipers?: readonly [number, number, number, number][]; seed?: number; heavy?: number } = {}) {
  const { g, height, half } = sheet(rows), at = attribute<'vec2'>('pane', 'vec2'), uv = at.add((o.seed ?? 0) * 0.37);
  const cloud = texture(streakTexture(), uv.div(0.9)).r, blot = texture(streakTexture(), uv.div(2.7).add(0.3)).r, fine = texture(detailTextures().sand, uv.div(0.42)).b;
  const run = texture(streakTexture(), vec2(uv.x.div(0.34), uv.y.div(4.5))).r, spots = texture(detailTextures().sand, uv.div(0.75)).a;
  // 離玻璃邊的距離;下緣積得較厚
  const edge = min(min(at.x.add(half), float(half).sub(at.x)), min(at.y.mul(0.7), float(height).sub(at.y)));
  const crust = smoothstep(0.17, 0, edge.add(cloud.sub(0.5).mul(0.16))).mul(fine.mul(0.7).add(0.35));
  let film: THREE.Node<'float'> = cloud.mul(0.15).add(blot.mul(0.14)).add(fine.mul(0.13)).add(smoothstep(0.52, 0.85, run).mul(0.22));
  let splash: THREE.Node<'float'> = smoothstep(0.5, 0.85, spots).mul(smoothstep(0.42, 0.7, blot)).mul(0.5);
  if (o.wipers) {
    let swept: THREE.Node<'float'> = float(0), trace: THREE.Node<'float'> = float(0), ridge: THREE.Node<'float'> = float(0);
    const wave = cloud.sub(0.5).mul(0.012);
    for (const [x, y, inner, outer] of o.wipers) {
      const r = length(at.sub(vec2(x, y)));
      const own = smoothstep(inner - 0.015, inner + 0.015, r.add(wave)).mul(smoothstep(outer + 0.008, outer - 0.008, r.add(wave))).mul(smoothstep(y, y + 0.05, at.y));
      // 膠條刮過留下的同心細紋,以及外緣堆起的積塵
      trace = max(trace, smoothstep(0.6, 0.85, texture(streakTexture(), vec2(r.mul(5.5), 0.37)).r).mul(own));
      ridge = max(ridge, smoothstep(0.05, 0, r.sub(outer + 0.012).abs()).mul(smoothstep(outer - 0.02, outer + 0.004, r)).mul(smoothstep(y + 0.02, y + 0.12, at.y)));
      swept = max(swept, own);
    }
    film = mix(film.mul(1.4), film.mul(0.16).add(trace.mul(0.07)), swept);
    splash = splash.mul(mix(float(1), float(0.25), swept));
    // 被另一支雨刷掃過的地方不會留積塵
    film = film.add(ridge.mul(float(1).sub(swept)).mul(0.5).mul(fine.add(0.4)));
  }
  const look = normalize(positionWorld.sub(cameraPosition)), glow = max(dot(look, now.glowAt), 0).pow(5);
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const dirt = max(film.mul(glow.mul(1.3).add(1)).add(crust.mul(0.62)), splash).mul(grime).mul(o.heavy ?? 1);
  m.colorNode = mix(vec3(0.33, 0.25, 0.155), vec3(0.95, 0.76, 0.5), glow.mul(0.8).add(film.mul(0.5)).clamp(0, 1)).mul(mix(float(1), float(0.55), splash.mul(1.6).clamp(0, 1))).mul(now.tint);
  m.opacityNode = dirt.add(0.025).clamp(0, 0.88);
  const mesh = new THREE.Mesh(g, m);
  // 在塵土粒子之後畫,塵土才會隔在玻璃外
  mesh.renderOrder = 8;
  return mesh;
}
