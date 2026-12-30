import * as THREE from 'three/webgpu';
import { abs, cameraViewMatrix, color, float, fwidth, lights, max, min, mix, mod, positionWorld, smoothstep, step, texture, vec4 } from 'three/tsl';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cityPlan, EDGE, verge, type Block } from './cityPlan';
import { cityDetails } from './cityDetail';
import { CityDetail } from './cityDetailMesh';
import { boxes, car, paint, painted, scatter } from './cityParts';
import { band, facade, plainFacade, type F } from './facade';
import { now, SUN } from './daylight';
import { CityNight } from './cityNight';
import { seeded, detailTextures } from './textures';

const WALLS = [0xd8c8ab, 0xe6ddcb, 0xc4b193, 0xb7b2a8, 0xcfa987, 0xf0ebe0, 0xa79c8b, 0xddd0b8];

/** 這個距離內的樓用完整牆面;更遠的隔著霾,窗戶只有幾個像素,看不出差別 */
const RICH = 330;
const reach = (b: Block) => Math.hypot(b.x, b.z) - Math.max(b.w, b.d) / 2;
function buildings(parts: Block[], round: boolean, rich: boolean) {
  // 由近到遠繪製,被擋住的牆面就不必再算
  const list = parts.filter((p) => p.round === round && reach(p) < RICH === rich).sort((a, b) => reach(a) - reach(b)), g = round ? new THREE.CylinderGeometry(0.5, 0.5, 1, 28) : new THREE.BoxGeometry(1, 1, 1);
  g.translate(0, 0.5, 0);
  const mesh = new THREE.InstancedMesh(g, rich ? facade(round) : plainFacade(round), list.length), m = new THREE.Matrix4(), c = new THREE.Color();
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
  const group = new THREE.Group(), shadows = new THREE.Group(), m = new THREE.MeshStandardNodeMaterial(), p = positionWorld, first = half + EDGE.road, { sand } = detailTextures();
  /** 離最近街道中心多遠;中央那條只存在於工地範圍以外 */
  const nearest = (a: F, other: F): F => {
    const beyond = abs(mod(a.sub(first).add(EDGE.block / 2), EDGE.block).sub(EDGE.block / 2));
    const middle = mix(float(999), a, step(first - EDGE.halfRoad, other));
    return min(mix(abs(a.sub(first)), beyond, step(first, a)), middle);
  };
  const ax = abs(p.x), az = abs(p.z), dx = nearest(ax, az), dz = nearest(az, ax), d = min(dx, dz), other = max(dx, dz);
  const w = fwidth(d).clamp(0.01, 4), R = EDGE.halfRoad, road = float(1).sub(smoothstep(float(R).sub(w), float(R).add(w), d));
  const along = mix(p.x, p.z, step(dx, dz)), open = smoothstep(R + 6.9, R + 7.4, other);
  const line = (at: number): F => float(1).sub(smoothstep(float(0.07), float(0.07).add(w), abs(d.sub(at)))).mul(float(0.14).div(float(0.14).add(w)));
  const dash = band(along.div(9), 0, 0.4);
  const marks = line(0.22).add(line(R - 0.5)).add(line(R / 2).mul(dash)).mul(open).clamp(0, 1);
  // 路口斑馬線,對齊行人走的位置(cityDetail.ts 的 walkers)
  const cross = band(d.div(1.2), 0.25, 0.75).mul(step(R + 3.1, other)).mul(step(other, float(R + 6.5))).mul(step(d, float(R - 0.8)));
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
    shadows.add(shade);
  }
  group.add(shadows);
  // 夜裡街道籠罩在路燈的暖光裡;白天沒有這一項
  const glow = (m.colorNode as THREE.Node<'vec3'>).mul(color(0xffb873)).mul(mix(float(0.12), float(0.3), road)).mul(now.lamps);
  return { group, shadows, late(on: boolean) { m.emissiveNode = on ? glow : null; m.needsUpdate = true; } };
}

/** 塔吊的塔身(高 1 公尺為單位會變形,故直接依高度建立) */
function crane(h: number) {
  const yellow = 0xd9a22b, out: THREE.BufferGeometry[] = [], s = 1.1;
  for (const x of [-s, s]) for (const z of [-s, s]) out.push(boxes(0.22, h, 0.22, x, h / 2, z, yellow));
  for (let y = 1.5; y < h - 2; y += 3) for (let k = 0; k < 4; k++) {
    const flip = Math.floor(y / 3) % 2 ? 0.86 : -0.86, onX = k < 2, off = k % 2 ? s : -s;
    out.push(onX ? boxes(0.12, 3.5, 0.12, 0, y, off, yellow, new THREE.Euler(0, 0, flip * 0.75)) : boxes(0.12, 3.5, 0.12, off, y, 0, yellow, new THREE.Euler(flip * 0.75, 0, 0)));
  }
  return mergeGeometries(out);
}
/** 吊臂、平衡臂、駕駛室與吊鉤;原點在塔頂 */
function jib() {
  const yellow = 0xd9a22b, L = 46, out = [boxes(1.8, 1.9, 1.9, 1.4, 0.2, 1, 0xe8e2d4), boxes(0.5, 9, 0.5, 0, 4.5, 0, yellow), boxes(2.4, 2.6, 3, 0, -0.2, -14, 0x8f8a80)];
  for (const [x, y] of [[-0.7, 0], [0.7, 0], [0, 1.3]]) out.push(boxes(0.16, 0.16, L, x, y, L / 2, yellow));
  for (const x of [-0.7, 0.7]) out.push(boxes(0.2, 0.3, 15, x, 0, -7.5, yellow));
  for (let z = 1; z < L; z += 2) out.push(boxes(0.08, 1.7, 0.08, 0.35, 0.65, z, yellow, new THREE.Euler(z % 4 === 1 ? 0.6 : -0.6, 0, 0.45)), boxes(0.08, 1.7, 0.08, -0.35, 0.65, z, yellow, new THREE.Euler(z % 4 === 1 ? 0.6 : -0.6, 0, -0.45)));
  out.push(boxes(0.07, 0.07, Math.hypot(L * 0.7, 8), 0, 5, L * 0.35, 0x55524c, new THREE.Euler(Math.atan2(8, L * 0.7), 0, 0)), boxes(0.07, 0.07, Math.hypot(13, 8.5), 0, 4.6, -6.5, 0x55524c, new THREE.Euler(-Math.atan2(8.5, 13), 0, 0)));
  out.push(boxes(0.06, 14, 0.06, 0, -7, L * 0.62, 0x45423d), boxes(0.7, 0.9, 0.7, 0, -14, L * 0.62, 0xc9a24a));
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
const lamp = () => mergeGeometries([boxes(0.16, 9, 0.16, 0, 4.5, 0, 0x8d8c88), boxes(0.1, 0.1, 2.6, 0, 8.95, 1.2, 0x8d8c88), boxes(0.3, 0.12, 0.9, 0, 8.9, 2.5, 0xd9d6cc)]);
/** 工地四周的都市:樓群、街道、行道樹、路燈、塔吊與車流。只是佈景,不影響模擬。 */
export class City {
  readonly group = new THREE.Group();
  private cars: THREE.InstancedMesh;
  private route: { lane: number; at: number; speed: number }[] = [];
  private jibs: { mesh: THREE.Mesh; dir: number; phase: number }[] = [];
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private up = new THREE.Vector3(0, 1, 0); private at = new THREE.Vector3(); private one = new THREE.Vector3(1, 1, 1);
  private time = 0;
  private detail: CityDetail;
  private walls: { mesh: THREE.InstancedMesh; rich: boolean; round: boolean }[] = [];
  private skins = new Map<string, THREE.Material>();
  private streets: ReturnType<typeof streets>; private night: CityNight; private late = false; /** 入夜後照到都市的燈 */ private only: ReturnType<typeof lights> | null = null; private quality: 'high' | 'medium' | 'low' = 'high';

  /** still:系統要求減少動態時,車輛與塔吊都靜止 */
  constructor(private half: number, private still = false) {
    const plan = cityPlan(half), random = seeded(5), solid = painted(), yellow = painted(0.6, 0.2), jibShape = jib();
    this.streets = streets(half, plan.parts); this.group.add(this.streets.group);
    for (const rich of [true, false]) for (const round of [false, true]) {
      const mesh = buildings(plan.parts, round, rich);
      if (!mesh.count) continue;
      this.group.add(mesh);
      this.walls.push({ mesh, rich, round }); this.skins.set(`${rich},${round},false`, mesh.material as THREE.Material);
    }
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
    this.detail = new CityDetail(cityDetails(plan, half));
    this.group.add(this.detail.group);
    this.night = new CityNight(plan, lamps, this.route.length); this.group.add(this.night.group);
    this.move();
  }

  /** 依畫質增減最近一圈的細節;低畫質連近處的牆面也改用簡單版 */
  level(quality: 'high' | 'medium' | 'low') {
    this.detail.level(quality);
    this.quality = quality; this.dress();
  }
  /** 依畫質與時段選牆面;沒用到的不會建立 */
  private dress() {
    for (const { mesh, rich, round } of this.walls) {
      const full = rich && this.quality !== 'low', key = `${full},${round},${this.late}`;
      let skin = this.skins.get(key);
      if (!skin) this.skins.set(key, (skin = full ? facade(round, this.late) : plainFacade(round, this.late)));
      // 入夜後才改畫質時,新建的牆面同樣只受主光照射
      const m = skin as THREE.NodeMaterial; if (m.lightsNode !== this.only) { m.lightsNode = this.only; m.needsUpdate = true; }
      mesh.material = skin;
    }
  }
  /** 入夜時亮起窗戶、招牌、路燈與車燈。都市只受主光照射,不必計算工地裡的燈 */
  setTime(late: boolean, sun: THREE.Light) {
    this.streets.shadows.visible = !late; this.streets.late(late); this.detail.setTime(late); this.night.group.visible = late;
    const only = this.only = late ? lights([sun]) : null;
    this.late = late; this.dress();
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || o.material instanceof THREE.MeshBasicMaterial || o.material instanceof THREE.MeshBasicNodeMaterial) return;
      const m = o.material as THREE.NodeMaterial; if (m.lightsNode === only) return; m.lightsNode = only; m.needsUpdate = true;
    });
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
      this.cars.setMatrixAt(i, this.m); if (this.late) this.night.car(i, this.m);
    });
    this.cars.instanceMatrix.needsUpdate = true; if (this.late) this.night.moved();
  }

  update(dt: number) {
    if (this.still) return;
    this.time += dt;
    this.move();
    this.detail.walk(this.time); if (this.late) this.night.blink(this.time);
    for (const j of this.jibs) j.mesh.rotation.y = j.dir + Math.sin(this.time * 0.035 + j.phase) * 0.9;
  }
}
