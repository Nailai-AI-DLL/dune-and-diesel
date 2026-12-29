import * as THREE from 'three/webgpu';
import { abs, attribute, cameraViewMatrix, color, float, floor, fract, fwidth, hash, max, min, mix, mod, normalGeometry, positionGeometry, positionWorld, smoothstep, step, texture, uv, vec4 } from 'three/tsl';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cityPlan, EDGE, verge, type Block } from './cityPlan';
import { SUN } from './sky';
import { seeded, detailTextures } from './textures';

type F = THREE.Node<'float'>;
/** 重複圖樣中 lo–hi 之間為 1;看得太遠、格子比像素還小時改用平均值,不會閃爍 */
const band = (t: F, lo: number, hi: number): F => {
  const f = fract(t), w = fwidth(t).max(0.0001);
  const sharp = smoothstep(float(lo).sub(w), float(lo).add(w), f).mul(float(1).sub(smoothstep(float(hi).sub(w), float(hi).add(w), f)));
  return mix(sharp, float(hi - lo), smoothstep(0.25, 0.7, w));
};
const WALLS = [0xd8c8ab, 0xe6ddcb, 0xc4b193, 0xb7b2a8, 0xcfa987, 0xf0ebe0, 0xa79c8b, 0xddd0b8];

function facade(round: boolean) {
  const size = attribute<'vec3'>('size', 'vec3'), look = attribute<'vec3'>('look', 'vec3'), tint = attribute<'vec3'>('tint', 'vec3');
  const p = positionGeometry, n = normalGeometry, style = look.x, seed = look.y, base = look.z;
  const side = step(0.5, abs(n.x)), roof = step(0.5, abs(n.y));
  const across: F = round ? uv().x.mul(size.x).mul(Math.PI) : mix(p.x.mul(size.x), p.z.mul(size.z), side);
  const up = p.y.mul(size.y);
  const is = (k: number) => step(k - 0.5, style).mul(float(1).sub(step(k + 0.5, style)));
  const punched = is(0), curtain = is(1), ribbon = is(2);
  const bay = across.div(punched.mul(3.3).add(curtain.mul(1.7)).add(ribbon.mul(6)).add(is(3).mul(5))).add(0.5), storey = up.div(3.5);
  const glass = band(bay, 0.24, 0.76).mul(band(storey, 0.3, 0.78)).mul(punched)
    .add(band(bay, 0.05, 0.95).mul(band(storey, 0.16, 0.97)).mul(curtain))
    .add(band(bay, 0.03, 0.97).mul(band(storey, 0.34, 0.86)).mul(ribbon)).mul(float(1).sub(roof));
  // 每扇窗深淺不同;太遠時收斂成平均
  const many = smoothstep(0.3, 1, max(fwidth(bay), fwidth(storey)));
  const each = mix(hash(floor(bay).add(floor(storey).mul(57)).add(floor(side.mul(2).add(n.x).add(n.z.mul(3))).mul(911)).add(floor(seed.mul(131)))), float(0.5), many);
  const blind = step(0.8, each).mul(float(1).sub(curtain)).mul(float(1).sub(many));
  const pane = mix(mix(color(0x26343d), color(0x51656f), each), mix(color(0x3d5b69), color(0x86a5af), each.mul(0.55).add(fract(seed).mul(0.45))), curtain);
  const wall = tint.mul(mix(float(1), float(0.82), roof)).mul(mix(float(0.86), float(1), smoothstep(0, 9, up.add(base))));
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = mix(wall, mix(pane, color(0xb9ab93), blind.mul(0.8)), glass);
  m.roughnessNode = mix(float(0.92), float(0.16), glass.mul(float(1).sub(blind)));
  m.metalnessNode = glass.mul(float(1).sub(blind)).mul(mix(float(0.35), float(0.75), curtain));
  return m;
}

function buildings(parts: Block[], round: boolean) {
  const list = parts.filter((p) => p.round === round), g = round ? new THREE.CylinderGeometry(0.5, 0.5, 1, 28) : new THREE.BoxGeometry(1, 1, 1);
  g.translate(0, 0.5, 0);
  const mesh = new THREE.InstancedMesh(g, facade(round), list.length), m = new THREE.Matrix4(), c = new THREE.Color();
  const size = new Float32Array(list.length * 3), look = new Float32Array(list.length * 3), tint = new Float32Array(list.length * 3);
  list.forEach((b, i) => {
    mesh.setMatrixAt(i, m.makeScale(b.w, b.h, b.d).setPosition(b.x, b.y, b.z));
    size.set([b.w, b.h, b.d], i * 3); look.set([b.style, b.seed, b.y], i * 3);
    if (b.style === 1) c.set(0x7d8a8e); else c.set(WALLS[Math.floor(b.tone * WALLS.length)]);
    if (b.style === 3) c.lerp(new THREE.Color(0xa8a196), 0.6);
    c.toArray(tint, i * 3);
  });
  for (const [name, a] of [['size', size], ['look', look], ['tint', tint]] as const) g.setAttribute(name, new THREE.InstancedBufferAttribute(a, 3));
  mesh.frustumCulled = false;
  return mesh;
}

/** 街道、標線、人行道與街廓地面,全由座標算出 */
function streets(half: number, parts: Block[]) {
  const group = new THREE.Group(), m = new THREE.MeshStandardNodeMaterial(), p = positionWorld, first = half + EDGE.road, { sand } = detailTextures();
  /** 離最近街道中心多遠;中央那條只存在於工地範圍以外 */
  const nearest = (a: F, other: F): F => {
    const beyond = abs(mod(a.sub(first).add(EDGE.block / 2), EDGE.block).sub(EDGE.block / 2));
    const middle = mix(float(999), a, step(first - EDGE.halfRoad, other));
    return min(mix(abs(a.sub(first)), beyond, step(first, a)), middle);
  };
  const ax = abs(p.x), az = abs(p.z), dx = nearest(ax, az), dz = nearest(az, ax), d = min(dx, dz), other = max(dx, dz);
  const w = fwidth(d).clamp(0.01, 4), R = EDGE.halfRoad, road = float(1).sub(smoothstep(float(R).sub(w), float(R).add(w), d));
  const along = mix(p.x, p.z, step(dx, dz)), open = smoothstep(R + 0.5, R + 1, other);
  const line = (at: number): F => float(1).sub(smoothstep(float(0.07), float(0.07).add(w), abs(d.sub(at)))).mul(float(0.14).div(float(0.14).add(w)));
  const dash = band(along.div(9), 0, 0.4);
  const marks = line(0.22).add(line(R - 0.5)).add(line(R / 2).mul(dash)).mul(open).clamp(0, 1);
  // 路口斑馬線
  const cross = band(d.div(1.2), 0.25, 0.75).mul(step(R + 1, other)).mul(step(other, float(R + 4))).mul(step(d, float(R - 0.8)));
  const grain = texture(sand, p.xz.div(6)).b, dirt = texture(sand, p.xz.div(43)).b;
  const asphalt = mix(color(0x4b4a48), color(0x6b665e), dirt.mul(0.7).add(grain.mul(0.3)));
  const tiles = band(p.x.div(1.5), 0.03, 1).mul(band(p.z.div(1.5), 0.03, 1)).mul(0.14).add(0.86);
  const kerb = smoothstep(R + 0.45, R + 0.3, d), walk = float(1).sub(smoothstep(R + EDGE.walk - 0.2, R + EDGE.walk + 0.2, d));
  const paving = mix(mix(color(0xa8977b), color(0xc4b493), dirt), mix(color(0xb5a58b), color(0xd8ccb5), dirt).mul(tiles), walk);
  m.colorNode = mix(mix(paving, color(0xd9d4c8), kerb), mix(asphalt, color(0xd8d3c6), max(marks, cross).mul(0.8)), road);
  m.roughnessNode = mix(float(0.95), float(0.82), road);
  const hole = half + EDGE.fence, reach = 3200;
  const square = (h: number) => [[-h, -h], [h, -h], [h, h], [-h, h]].map(([x, y]) => new THREE.Vector2(x, y));
  const shape = new THREE.Shape(square(reach));
  shape.holes.push(new THREE.Path(square(hole)));
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), m);
  mesh.receiveShadow = true;
  group.add(mesh);

  // 大樓的影子:把樓沿陽光方向壓平到地面,用同一種路面但只剩天光;工地範圍內不畫
  const dark = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
  dark.colorNode = (m.colorNode as THREE.Node<'vec3'>).mul(0.42);
  dark.roughness = 1;
  dark.normalNode = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz;
  dark.maskNode = max(ax, az).greaterThan(hole);
  const flat = new THREE.Matrix4().set(1, -SUN.x / SUN.y, 0, 0, 0, 0, 0, 0.05, 0, -SUN.z / SUN.y, 1, 0, 0, 0, 0, 1), at = new THREE.Matrix4();
  for (const round of [false, true]) {
    const list = parts.filter((b) => b.round === round), g = (round ? new THREE.CylinderGeometry(0.5, 0.5, 1, 16) : new THREE.BoxGeometry(1, 1, 1)).translate(0, 0.5, 0);
    const shade = new THREE.InstancedMesh(g, dark, list.length);
    list.forEach((b, i) => shade.setMatrixAt(i, at.makeScale(b.w, b.h, b.d).setPosition(b.x, b.y, b.z).premultiply(flat)));
    shade.frustumCulled = false;
    group.add(shade);
  }
  return group;
}

const part = (w: number, h: number, d: number, x: number, y: number, z: number, tint: number, turn?: THREE.Euler) => {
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
export const boxes = part;
export const painted = (roughness = 0.75, metalness = 0.05) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness, metalness });

/** 同一形狀放在多個位置 */
export function scatter(g: THREE.BufferGeometry, material: THREE.Material, places: { x: number; z: number; y?: number; dir?: number; scale?: number; stretch?: number }[]) {
  const mesh = new THREE.InstancedMesh(g, material, places.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  places.forEach(({ x, y = 0, z, dir = 0, scale = 1, stretch = 1 }, i) => mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, dir), new THREE.Vector3(scale, scale * stretch, scale))));
  mesh.frustumCulled = false;
  return mesh;
}

/** 塔吊的塔身(高 1 公尺為單位會變形,故直接依高度建立) */
function crane(h: number) {
  const yellow = 0xd9a22b, out: THREE.BufferGeometry[] = [], s = 1.1;
  for (const x of [-s, s]) for (const z of [-s, s]) out.push(part(0.22, h, 0.22, x, h / 2, z, yellow));
  for (let y = 1.5; y < h - 2; y += 3) for (let k = 0; k < 4; k++) {
    const flip = Math.floor(y / 3) % 2 ? 0.86 : -0.86, onX = k < 2, off = k % 2 ? s : -s;
    out.push(onX ? part(0.12, 3.5, 0.12, 0, y, off, yellow, new THREE.Euler(0, 0, flip * 0.75)) : part(0.12, 3.5, 0.12, off, y, 0, yellow, new THREE.Euler(flip * 0.75, 0, 0)));
  }
  return mergeGeometries(out);
}
/** 吊臂、平衡臂、駕駛室與吊鉤;原點在塔頂 */
function jib() {
  const yellow = 0xd9a22b, L = 46, out = [part(1.8, 1.9, 1.9, 1.4, 0.2, 1, 0xe8e2d4), part(0.5, 9, 0.5, 0, 4.5, 0, yellow), part(2.4, 2.6, 3, 0, -0.2, -14, 0x8f8a80)];
  for (const [x, y] of [[-0.7, 0], [0.7, 0], [0, 1.3]]) out.push(part(0.16, 0.16, L, x, y, L / 2, yellow));
  for (const x of [-0.7, 0.7]) out.push(part(0.2, 0.3, 15, x, 0, -7.5, yellow));
  for (let z = 1; z < L; z += 2) out.push(part(0.08, 1.7, 0.08, 0.35, 0.65, z, yellow, new THREE.Euler(z % 4 === 1 ? 0.6 : -0.6, 0, 0.45)), part(0.08, 1.7, 0.08, -0.35, 0.65, z, yellow, new THREE.Euler(z % 4 === 1 ? 0.6 : -0.6, 0, -0.45)));
  out.push(part(0.07, 0.07, Math.hypot(L * 0.7, 8), 0, 5, L * 0.35, 0x55524c, new THREE.Euler(Math.atan2(8, L * 0.7), 0, 0)), part(0.07, 0.07, Math.hypot(13, 8.5), 0, 4.6, -6.5, 0x55524c, new THREE.Euler(-Math.atan2(8.5, 13), 0, 0)));
  out.push(part(0.06, 14, 0.06, 0, -7, L * 0.62, 0x45423d), part(0.7, 0.9, 0.7, 0, -14, L * 0.62, 0xc9a24a));
  return mergeGeometries(out);
}

function palm() {
  const out: THREE.BufferGeometry[] = [paint(new THREE.CylinderGeometry(0.16, 0.26, 7, 7).translate(0, 3.5, 0), 0x8a7355)];
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * Math.PI * 2 + (i % 2) * 0.2, lift = 0.75 - (i % 3) * 0.5, g = new THREE.PlaneGeometry(0.75, 3.2, 2, 5).toNonIndexed(), pos = g.attributes.position;
    // 葉片沿長度下垂,兩側往下折
    for (let k = 0; k < pos.count; k++) {
      const x = pos.getX(k), t = (pos.getY(k) + 1.6) / 3.2;
      pos.setXYZ(k, x * Math.sin(Math.min(1, t * 1.15 + 0.08) * Math.PI), lift * t * 1.6 - t * t * 2.3 - Math.abs(x) * 0.45, t * 3.1);
    }
    g.rotateY(a).translate(0, 7, 0).computeVertexNormals();
    out.push(paint(g, i % 2 ? 0x6f7f45 : 0x5d7040));
  }
  out[0] = out[0].toNonIndexed();
  return mergeGeometries(out);
}
const lamp = () => mergeGeometries([part(0.16, 9, 0.16, 0, 4.5, 0, 0x8d8c88), part(0.1, 0.1, 2.6, 0, 8.95, 1.2, 0x8d8c88), part(0.3, 0.12, 0.9, 0, 8.9, 2.5, 0xd9d6cc)]);
function car() {
  const dark = 0x1c2226, tyre = 0x151515, body = 0xffffff;
  const out = [part(1.8, 0.62, 4.4, 0, 0.62, 0, body), part(1.58, 0.52, 2.3, 0, 1.15, -0.25, dark), part(1.5, 0.08, 1.8, 0, 1.44, -0.3, body)];
  for (const x of [-0.8, 0.8]) for (const z of [-1.35, 1.35]) out.push(paint(new THREE.CylinderGeometry(0.33, 0.33, 0.24, 12).rotateZ(Math.PI / 2).translate(x, 0.33, z), tyre));
  return mergeGeometries(out);
}

/** 工地四周的都市:樓群、街道、行道樹、路燈、塔吊與車流。只是佈景,不影響模擬。 */
export class City {
  readonly group = new THREE.Group();
  private cars: THREE.InstancedMesh;
  private route: { lane: number; at: number; speed: number }[] = [];
  private jibs: { mesh: THREE.Mesh; dir: number; phase: number }[] = [];
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private up = new THREE.Vector3(0, 1, 0); private at = new THREE.Vector3(); private one = new THREE.Vector3(1, 1, 1);
  private time = 0;

  /** still:系統要求減少動態時,車輛與塔吊都靜止 */
  constructor(private half: number, private still = false) {
    const plan = cityPlan(half), random = seeded(5), solid = painted(), yellow = painted(0.6, 0.2), jibShape = jib();
    this.group.add(streets(half, plan.parts), buildings(plan.parts, false), buildings(plan.parts, true));
    for (const c of plan.cranes) {
      const tower = new THREE.Mesh(crane(c.h), yellow), top = new THREE.Mesh(jibShape, yellow);
      tower.position.set(c.x, 0, c.z); top.position.set(c.x, c.h, c.z); top.rotation.y = c.dir;
      this.group.add(tower, top);
      this.jibs.push({ mesh: top, dir: c.dir, phase: random() * 6 });
    }
    // 行道樹與路燈沿外側人行道交錯
    const spots = verge(half), lamps = spots.filter((v) => v.lamp), trees = spots.filter((v) => !v.lamp).map(({ x, z }) => ({ x, z, dir: random() * 6, scale: 0.85 + random() * 0.4 }));
    const leaf = painted(0.8, 0); leaf.side = THREE.DoubleSide;
    this.group.add(scatter(palm(), leaf, trees), scatter(lamp(), solid, lamps));

    // 環繞工地的車流,同車道等速,不會追撞
    const paints = [0xf2f0ea, 0xe9e6df, 0xf2f0ea, 0xb9bcbd, 0x3a3d40, 0x8d2f28, 0x2f4a66, 0xc9b48c], count = 14, c = new THREE.Color();
    for (let lane = 0; lane < 4; lane++) for (let i = 0; i < count; i++) this.route.push({ lane, at: (i + random() * 0.6) / count, speed: [9, 11, 11, 9][lane] });
    this.cars = new THREE.InstancedMesh(car(), painted(0.35, 0.3), this.route.length);
    this.route.forEach((_, i) => this.cars.setColorAt(i, c.set(paints[Math.floor(random() * paints.length)])));
    this.cars.frustumCulled = false;
    this.group.add(this.cars);
    this.move();
  }

  private move() {
    this.route.forEach(({ lane, at, speed }, i) => {
      // 內側兩線逆時針、外側兩線順時針;轉角以圓弧相接
      const way = lane < 2 ? 1 : -1, r = this.half + EDGE.road + [-8.2, -2.9, 2.9, 8.2][lane], bend = 15 + (r - this.half - EDGE.road), side = 2 * (r - bend), arc = (Math.PI / 2) * bend, lap = 4 * (side + arc);
      let d = (((at * lap + way * speed * this.time) % lap) + lap) % lap;
      const quarter = Math.floor(d / (side + arc)); d -= quarter * (side + arc);
      let x = r, z = -side / 2 + d, a = 0;
      if (d > side) { a = (d - side) / bend; x = r - bend + Math.cos(a) * bend; z = side / 2 + Math.sin(a) * bend; }
      const turn = -quarter * (Math.PI / 2), c = Math.cos(turn), s = Math.sin(turn);
      this.m.compose(this.at.set(c * x + s * z, 0, c * z - s * x), this.q.setFromAxisAngle(this.up, turn - a + (way > 0 ? 0 : Math.PI)), this.one);
      this.cars.setMatrixAt(i, this.m);
    });
    this.cars.instanceMatrix.needsUpdate = true;
  }

  update(dt: number) {
    if (this.still) return;
    this.time += dt;
    this.move();
    for (const j of this.jibs) j.mesh.rotation.y = j.dir + Math.sin(this.time * 0.035 + j.phase) * 0.9;
  }
}
