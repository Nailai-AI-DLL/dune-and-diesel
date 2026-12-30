import * as THREE from 'three/webgpu';
import { finish } from './machinePaint';
import { block, Kit, pipe, rod, slab, soften, tidy, turned } from './machineParts';
import { mat, setBeam } from './parts';
import { LAMP } from './workLights';

/** 各部位的表面。同一種顏色依髒污程度分開,高處乾淨、低處沾泥。 */
const PAINT = 0xcf9b33;
const common = () => {
  const paint = PAINT;
  return {
    arm: finish({ color: paint, dust: 0.3, wear: 0.62 }),
    stick: finish({ color: paint, dust: 0.3, wear: 0.7 }),
    frame: finish({ color: 0x34363a, roughness: 0.7, mud: [0.85, -0.25], dust: 0.5, bare: 0x807a70 }),
    dark: finish({ color: 0x2f3236, roughness: 0.65, dust: 0.45, wear: 0.4 }),
    ram: finish({ color: 0x26282b, roughness: 0.45, dust: 0.08, wear: 0 }),
    trim: finish({ color: 0x1c1e21, roughness: 0.55, dust: 0.2, wear: 0 }),
    rubber: finish({ color: 0x17181a, roughness: 0.6, dust: 0.3, wear: 0 }),
    hazard: finish({ color: paint, hazard: true, dust: 0.35 }),
    steel: finish({ color: 0x7d7a73, roughness: 0.6, metalness: 0.3, bare: 0xb9b5ac, wear: 0.8, dust: 0.45, scratched: true }),
    /** 壓路機的鋼輪:整面磨得均勻,只留淡淡的刮痕與土 */ drum: finish({ color: 0x9a968c, roughness: 0.42, metalness: 0.45, bare: 0xb9b5ac, wear: 0.35, dust: 0.3, even: true }),
    pin: finish({ color: 0x8b8a86, roughness: 0.4, metalness: 0.7, wear: 0.3, dust: 0.3 }),
    shoe: finish({ color: 0x57524b, roughness: 0.6, metalness: 0.5, bare: 0xaaa59b, wear: 0.95, dust: 0.75, mud: [0.02, -0.02], repeated: true }),
    chrome: mat(0xd8dde2, 0.16, 0.95),
    lamp: new THREE.MeshStandardMaterial({ color: 0xcfcabb, roughness: 0.15, emissive: 0xfff1cf, emissiveIntensity: 0.25, name: LAMP }),
    red: mat(0x9c2a20, 0.3, 0), amber: mat(0xd9811c, 0.3, 0),
    glass: new THREE.MeshStandardMaterial({ color: 0x86a0a8, roughness: 0.06, metalness: 0.1, transparent: true, opacity: 0.3, depthWrite: false }),
    tyre: finish({ color: 0x232426, roughness: 0.92, dust: 0.75, wear: 0, even: true }),
    rim: finish({ color: paint, dust: 0.55, wear: 0.6, even: true }),
  };
};
let base: ReturnType<typeof common> | null = null;
/** 各台共用同一組材質;車身與駕駛艙依各自座標決定泥土高度([乾淨, 最髒])。 */
export function surfaces(o: { body: [number, number]; cab: [number, number]; paint?: number }) {
  const color = o.paint ?? PAINT;
  return { ...(base ??= common()), body: finish({ color, mud: o.body, dust: 0.4 }), cab: finish({ color, mud: o.cab, dust: 0.35 }) };
}
export type Skin = ReturnType<typeof surfaces>;
export const shadows = (root: THREE.Object3D, s: Skin) => root.traverse((o) => { if (o instanceof THREE.Mesh) { o.castShadow = o.material !== s.glass; o.receiveShadow = true; } });

/** 油壓缸:缸筒含端蓋與油管接頭,活塞桿伸縮,兩端有耳環 */
export class Ram {
  readonly group = new THREE.Group();
  private shaft: THREE.Mesh; private eye = new THREE.Group();
  constructor(length: number, radius: number, s: Skin) {
    const k = new Kit(), port = radius + 0.02;
    k.add(s.ram, rod(radius, length, 'z', 24), 0, 0, length / 2)
      .add(s.ram, rod(radius * 1.14, 0.13, 'z', 24), 0, 0, length - 0.06)
      .add(s.ram, rod(radius * 1.08, 0.07, 'z', 24), 0, 0, 0.12)
      .add(s.pin, rod(radius * 0.95, radius * 1.9, 'x'))
      .add(s.ram, block(0.07, 0.06, 0.08, 0.01), 0, port, 0.2).add(s.ram, block(0.07, 0.06, 0.08, 0.01), 0, port, length - 0.18)
      .add(s.pin, pipe([[0, port + 0.03, 0.2], [0, port + 0.03, length - 0.18]], 0.018));
    k.into(this.group);
    this.shaft = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.55, radius * 0.55, 1, 20).rotateX(Math.PI / 2).translate(0, 0, 0.5), s.chrome);
    new Kit().add(s.pin, rod(radius * 0.95, radius * 1.7, 'x')).add(s.ram, block(radius * 1.3, radius * 1.3, 0.16, 0.02), 0, 0, -0.1).into(this.eye);
    this.group.add(this.shaft, this.eye);
  }
  set(a: THREE.Vector3, b: THREE.Vector3) {
    setBeam(this.group, a, b);
    const d = a.distanceTo(b);
    this.shaft.scale.z = d; this.eye.position.z = d;
  }
}

interface Tracks { /** 左右位置、輪軸到中心、路徑半徑、履帶寬 */ x: number; half: number; radius: number; width: number; shoes: number; /** 每片履帶板的凸筋數 */ grousers: 1 | 3 }
/** 履帶:三道凸筋的履帶板與鏈節沿環形路徑移動,驅動輪與導輪跟著轉。路徑與 parts 的 TrackPair 相同。 */
export class Crawler {
  readonly group = new THREE.Group();
  private shoes: THREE.InstancedMesh;
  private wheels: THREE.Group[] = [];
  private m = new THREE.Matrix4();
  constructor(private t: Tracks, s: Skin) {
    const { x, half, radius, width } = t, pitch = (4 * half + 2 * Math.PI * radius) / t.shoes, shoe = new Kit();
    shoe.add(s.shoe, block(width, 0.03, pitch * 0.95, 0.008), 0, -0.005, 0);
    for (const z of t.grousers === 3 ? [-0.078, 0, 0.078] : [0.03]) shoe.add(s.shoe, block(width, 0.03, 0.022, 0.006), 0, 0.02, z);
    for (const u of [-0.085, 0.085]) shoe.add(s.shoe, block(0.045, 0.075, 0.18, 0.01), u, -0.055, 0);
    const holder = new THREE.Group(); shoe.into(holder);
    this.shoes = new THREE.InstancedMesh((holder.children[0] as THREE.Mesh).geometry, s.shoe, t.shoes * 2);
    this.shoes.frustumCulled = false;
    this.group.add(this.shoes);

    const fixed = new Kit(), y = radius + 0.04, e = half - 0.33, rollers = Math.round((2 * e - 0.4) / 0.32) + 1, first = -((rollers - 1) * 0.32) / 2;
    for (const side of [-1, 1]) {
      const at = side * x;
      // 履帶架:上窄下寬,前端張緊、後端固定驅動馬達
      fixed.add(s.frame, slab(soften([[-e, 0.3], [-e, 0.52], [0.22 - e, 0.64], [e - 0.27, 0.64], [e, 0.54], [e, 0.36], [e - 0.12, 0.25], [0.12 - e, 0.25]], 0.06), 0.34, 0.025), at);
      fixed.add(s.frame, slab([[0.32 - e, 0.27], [0.32 - e, 0.33], [e - 0.32, 0.33], [e - 0.32, 0.27]], 0.42, 0.012), at);
      for (let i = 0; i < rollers; i++) fixed.add(s.frame, rod(0.1, 0.3, 'x', 16), at, 0.24, first + i * 0.32);
      for (let i = 0; i < rollers; i++) fixed.add(s.pin, rod(0.035, 0.37, 'x', 8), at, 0.24, first + i * 0.32);
      for (const z of [-0.6, 0.6]) fixed.add(s.frame, rod(0.065, 0.28, 'x', 16), at, 0.71, z).add(s.frame, block(0.1, 0.12, 0.14, 0.015), at, 0.65, z);
      fixed.add(s.frame, block(0.13, 0.05, 0.62, 0.015), at + side * 0.2, 0.5, 0);
      for (const z of [-0.75, 0.75]) fixed.add(s.frame, block(0.02, 0.16, 0.34, 0.008), at + side * 0.175, 0.47, z);
      fixed.add(s.frame, rod(0.2, 0.5, 'x', 24), at - side * 0.06, y, -half).add(s.frame, block(0.3, 0.12, 0.5, 0.03), at, y, half - 0.28);

      const drive = new THREE.Group(), idle = new THREE.Group(), d = new Kit(), i = new Kit();
      d.add(s.frame, rod(0.29, 0.06, 'x', 28)).add(s.frame, rod(0.19, 0.4, 'x', 24)).add(s.pin, rod(0.1, 0.43, 'x', 16));
      for (let k = 0; k < 13; k++) { const a = (k / 13) * Math.PI * 2; d.add(s.shoe, slab([[-0.045, 0.26], [-0.025, 0.36], [0.025, 0.36], [0.045, 0.26]], 0.05, 0.006), 0, 0, 0, { x: (a * 180) / Math.PI }); }
      for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2; d.add(s.pin, rod(0.016, 0.42, 'x', 6), 0, Math.cos(a) * 0.15, Math.sin(a) * 0.15); }
      i.add(s.frame, rod(0.31, 0.1, 'x', 28)).add(s.frame, rod(0.27, 0.2, 'x', 28)).add(s.frame, rod(0.12, 0.32, 'x', 20)).add(s.pin, rod(0.05, 0.35, 'x', 12));
      for (let k = 0; k < 5; k++) { const a = (k / 5) * Math.PI * 2; i.add(s.trim, rod(0.045, 0.206, 'x', 12), 0, Math.cos(a) * 0.19, Math.sin(a) * 0.19); }
      d.into(drive); i.into(idle);
      drive.position.set(at, y, -half); idle.position.set(at, y, half);
      this.group.add(drive, idle); this.wheels.push(drive, idle);
    }
    fixed.into(this.group);
  }
  /** 左右累計行走距離;前進時上緣向前 */
  update(left: number, right: number) {
    const { m } = this, { x, half, radius: r, shoes: SHOES } = this.t, straight = 2 * half, arc = Math.PI * r, loop = 2 * straight + 2 * arc;
    [left, right].forEach((travel, side) => {
      for (let i = 0; i < SHOES; i++) {
        let d = ((((i / SHOES) * loop + travel) % loop) + loop) % loop, z: number, y: number, a: number;
        if (d < straight) { z = -half + d; y = r; a = 0; }
        else if ((d -= straight) < arc) { a = d / r; z = half + Math.sin(a) * r; y = Math.cos(a) * r; }
        else if ((d -= arc) < straight) { z = half - d; y = -r; a = Math.PI; }
        else { d -= straight; a = Math.PI + d / r; z = -half + Math.sin(a) * r; y = Math.cos(a) * r; }
        this.shoes.setMatrixAt(side * SHOES + i, m.makeRotationX(a).setPosition(side ? -x : x, y + r + 0.04, z));
      }
      // wheels 依序為右驅動、右導輪、左驅動、左導輪
      const w = side ? 0 : 2; this.wheels[w + 1].rotation.x = (travel / r) % (Math.PI * 2);
      // 驅動輪每過一片履帶板轉一齒,齒落在板與板之間
      const pitch = loop / SHOES;
      this.wheels[w].rotation.x = Math.PI * 1.5 + (((travel - loop + arc / 2) / pitch + 0.5) % 13) * ((Math.PI * 2) / 13);
    });
    this.shoes.instanceMatrix.needsUpdate = true;
  }
}

/** 大型輪胎:胎面花紋與深碟輪圈。outer 為外側方向(+1 或 -1)。輪子會轉,髒污平均分布。 */
export function wheel(o: { radius: number; width: number; rim: number; outer: number; chunky: boolean }, s: Skin, rimSkin: THREE.Material = s.rim) {
  const { radius: R, width: W, rim } = o, k = new Kit(), h = W / 2, flip = { y: o.outer > 0 ? 0 : 180 }, deep = o.chunky ? 0.045 : 0.018, body = R - deep;
  k.add(s.tyre, turned([[rim, -h * 0.72], [rim + 0.03, -h * 0.94], [(rim + R) / 2, -h], [body - 0.05, -h * 0.94], [body, -h * 0.78], [body, h * 0.78], [body - 0.05, h * 0.94], [(rim + R) / 2, h], [rim + 0.03, h * 0.94], [rim, h * 0.72]], 40));
  const lugs = o.chunky ? 18 : 34;
  for (let i = 0; i < lugs; i++) for (const side of [-1, 1]) {
    // 左右花紋交錯
    const a = ((i + (side > 0 ? 0.5 : 0)) / lugs) * 360, g = block(h * (o.chunky ? 0.94 : 0.86), deep * 2, ((2 * Math.PI * R) / lugs) * (o.chunky ? 0.5 : 0.7), 0.01);
    if (o.chunky) g.rotateY(side * 0.42);
    k.add(s.tyre, g.translate(side * h * 0.48, R - deep, 0), 0, 0, 0, { x: a });
  }
  k.add(rimSkin, turned([[rim * 0.98, h * 0.8], [rim * 0.92, h * 0.8], [rim * 0.84, h * 0.3], [rim * 0.5, h * 0.22], [rim * 0.42, h * 0.5], [0.001, h * 0.5]], 32), 0, 0, 0, flip);
  k.add(rimSkin, turned([[0.001, -h * 0.5], [rim * 0.98, -h * 0.5], [rim * 0.98, -h * 0.8]], 32), 0, 0, 0, flip);
  k.add(s.pin, rod(rim * 0.24, h * 0.5, 'x', 18).translate(h * 0.42, 0, 0), 0, 0, 0, flip);
  for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; k.add(s.pin, rod(0.018, 0.04, 'x', 6).translate(h * 0.27, Math.cos(a) * rim * 0.64, Math.sin(a) * rim * 0.64), 0, 0, 0, flip); }
  const g = new THREE.Group();
  k.into(g);
  return g;
}

/** 座椅,原點在座墊下方中央 */
export function seat(k: Kit, s: Skin, x: number, y: number, z: number) {
  k.add(s.rubber, block(0.46, 0.14, 0.44, 0.05), x, y, z).add(s.rubber, block(0.44, 0.6, 0.13, 0.05), x, y + 0.35, z - 0.24, { x: -8 }).add(s.rubber, block(0.26, 0.16, 0.1, 0.04), x, y + 0.72, z - 0.3).add(s.trim, block(0.3, 0.4, 0.32, 0.03), x, y - 0.26, z);
}
/** 方向盤與轉向柱 */
export function steering(k: Kit, s: Skin, x: number, y: number, z: number) {
  const ring = tidy(new THREE.TorusGeometry(0.19, 0.016, 8, 28).rotateX(1.05), () => 0);
  k.add(s.trim, ring, x, y, z).add(s.trim, block(0.36, 0.02, 0.05, 0.008), x, y, z, { x: -30 }).add(s.trim, rod(0.03, 0.5, 'y', 12), x, y - 0.22, z + 0.13, { x: -30 });
}
/** 推土機與裝載機的駕駛艙:四柱、門窗、車頂。原點在艙底中央。 */
export function cabin(g: THREE.Object3D, s: Skin, o: { half: number; depth: number; sill: number; roof: number; overhang: number; wheel: boolean }) {
  const k = new Kit(), { half: w, sill } = o, d = o.depth / 2, top = o.roof - 0.05;
  const outline = soften([[-d, 0], [-d, top], [d - 0.1, top], [d, sill + 0.08], [d, 0]], 0.09);
  const door = soften([[-0.12, sill + 0.06], [-0.12, top - 0.1], [d - 0.19, top - 0.1], [d - 0.1, sill + 0.12], [d - 0.12, sill + 0.06]], 0.06).reverse();
  const rear = soften([[-d + 0.1, sill + 0.06], [-d + 0.1, top - 0.1], [-0.21, top - 0.1], [-0.21, sill + 0.06]], 0.06).reverse();
  for (const x of [-1, 1]) {
    k.add(s.trim, slab(outline, 0.05, 0.012, [door, rear]), x * (w - 0.03));
    k.add(s.cab, slab(soften([[-0.16, 0.06], [-0.16, sill], [d - 0.05, sill], [d - 0.04, 0.06]], 0.06), 0.03, 0.01), x * (w - 0.005)).add(s.cab, slab(soften([[-d + 0.03, 0.06], [-d + 0.03, sill], [-0.2, sill], [-0.2, 0.06]], 0.06), 0.03, 0.01), x * (w - 0.005));
    k.add(s.trim, block(0.03, 0.04, 0.13, 0.01), x * (w + 0.018), sill - 0.09, -0.05).add(s.dark, pipe([[x * w, sill + 0.1, -0.165], [x * (w + 0.06), sill + 0.14, -0.165], [x * (w + 0.06), top - 0.3, -0.165], [x * w, top - 0.26, -0.165]], 0.014, false));
    k.add(s.glass, slab([[-d + 0.08, sill + 0.04], [-d + 0.08, top - 0.08], [d - 0.17, top - 0.08], [d - 0.08, sill + 0.1], [d - 0.08, sill + 0.04]], 0.01, 0.002), x * (w - 0.03));
    k.add(s.trim, block(0.15, 0.1, 0.09, 0.02), x * w * 0.72, o.roof + 0.09, d - 0.02).add(s.lamp, block(0.12, 0.07, 0.03, 0.012), x * w * 0.72, o.roof + 0.09, d + 0.025);
  }
  const wide = 2 * w - 0.1;
  k.add(s.cab, block(wide, sill, 0.05, 0.02), 0, sill / 2, d - 0.03).add(s.cab, block(wide, sill, 0.05, 0.02), 0, sill / 2, -d + 0.03);
  k.add(s.trim, block(wide, 0.08, 0.06, 0.015), 0, top - 0.04, d - 0.12).add(s.trim, block(wide, 0.08, 0.05, 0.015), 0, top - 0.04, -d + 0.03);
  k.add(s.glass, slab([[d - 0.02, sill], [d - 0.02, sill + 0.08], [d - 0.115, top - 0.06], [d - 0.105, top - 0.06], [d - 0.008, sill + 0.08], [d - 0.008, sill]], wide, 0.002)).add(s.glass, block(wide, top - sill - 0.06, 0.012, 0.002), 0, (top + sill) / 2, -d + 0.03);
  k.add(s.cab, block(2 * (w + o.overhang), 0.1, o.depth + 0.18, 0.045), 0, o.roof, 0).add(s.trim, block(w * 1.1, 0.02, d * 0.9, 0.008), 0, o.roof + 0.055, -0.08);
  k.add(s.trim, rod(0.055, 0.03, 'y', 16), -w * 0.7, o.roof + 0.06, -d + 0.12).add(s.amber, rod(0.045, 0.1, 'y', 16), -w * 0.7, o.roof + 0.12, -d + 0.12);
  k.add(s.trim, pipe([[0.15, sill + 0.03, d + 0.01], [-0.05, sill + 0.4, d - 0.02], [-0.1, sill + 0.7, d - 0.055]], 0.009)).add(s.frame, block(wide, 0.05, o.depth - 0.1, 0.02), 0, 0.03, 0);
  seat(k, s, 0, 0.5, -0.18);
  for (const x of [-0.36, 0.36]) k.add(s.trim, block(0.22, 0.05, 0.2, 0.012), x * 0.7, 0.5, -0.16).add(s.trim, block(0.14, 0.2, 0.5, 0.03), x, 0.55, -0.08).add(s.trim, rod(0.014, 0.18, 'y', 8), x, 0.73, 0.1).add(s.rubber, block(0.045, 0.1, 0.05, 0.018), x, 0.84, 0.1);
  k.add(s.trim, block(wide * 0.8, 0.2, 0.22, 0.04), 0, sill + 0.02, d - 0.16);
  if (o.wheel) steering(k, s, 0, 0.88, 0.2);
  k.into(g);
}
