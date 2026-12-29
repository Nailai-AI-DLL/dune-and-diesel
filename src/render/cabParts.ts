import * as THREE from 'three/webgpu';
import { Spring } from './cabMotion';
import { CabScreen, type Readout } from './cabScreen';
import { finish } from './machinePaint';
import { block, Kit, pipe, rod, slab, soften, tidy } from './machineParts';
import type { P2 } from './parts';

/** 四台駕駛艙共用的零件:表面、操作桿、方向盤、踏板、座椅、儀表。 */
/** 繞 Y 軸旋轉成形:[半徑, 高度] */
export const lathe = (profile: readonly P2[], sides = 28) => tidy(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), sides), () => 0);
export const DEG = Math.PI / 180;
/** 近看用的表面:紋路較細,並壓暗天光,才有坐在車內的感覺 */
const inner = (color: number, roughness: number, dust: number, more = {}) => finish({ color, roughness, dust, wear: 0, scale: 4, shade: 0.85, ...more });
const makeSkins = () => ({
  plastic: inner(0x3b3e41, 0.72, 0.24), panel: inner(0x6a6c69, 0.8, 0.28), lining: inner(0x8b877d, 0.95, 0.15), fabric: inner(0x353c46, 0.98, 0.3), mat: inner(0x2a2b2c, 0.9, 0.85),
  grip: inner(0x1f2123, 0.5, 0.12), metal: inner(0x8f8f8b, 0.35, 0.12, { metalness: 0.75 }), frame: inner(0x6a6d6c, 0.62, 0.22), white: inner(0xd6d2c6, 0.6, 0.12),
  pedal: inner(0x6e675c, 0.85, 0.75), mirror: new THREE.MeshStandardMaterial({ color: 0xc4ccd0, roughness: 0.05, metalness: 1 }),
  red: inner(0xa32a1e, 0.45, 0.1), yellow: inner(0xc8952f, 0.5, 0.2),
});
/** 警示燈:亮與不亮時的顏色 */
export const lampSkin = (color: number) => new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.25), emissive: color, emissiveIntensity: 0, roughness: 0.3 });

export interface CabFeel { /** 引擎負載、液壓動作,0–1 */ load: number; hydraulics: number; /** 震動強度設定,0 為不震 */ tremor: number }
export type CabSkin = ReturnType<typeof makeSkins>;
let made: CabSkin | null = null;
/** 四台共用同一組材質 */
export const skins = () => (made ??= makeSkins());
/** 引擎運轉時的細微抖動 */
export const tremble = (time: number, k: number, feel: CabFeel) => Math.sin(time * (83 + k * 9)) * (0.0014 + 0.0035 * feel.load) * feel.tremor;

/** 收尾:設定投影,並讓點畫面選機具時不會點到自己的駕駛艙 */
export function seal(group: THREE.Group) {
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const clear = (o.material as THREE.Material).transparent;
    // 只有骨架與家具投影;桿子、指針等小零件的影子看不出來,卻會多畫一倍
    o.castShadow = !clear && o.parent === group && !(o.material instanceof THREE.MeshBasicMaterial); o.receiveShadow = !clear;
    o.raycast = () => {};
  });
}
/** 以駕駛艙朝向為準,前方與左側各抬高多少度 */
export function slopes(group: THREE.Group) {
  group.updateWorldMatrix(true, false);
  const w = group.matrixWorld.elements;
  return { front: Math.asin(w[9]) / DEG, left: Math.asin(w[1]) / DEG };
}

/** 操作桿:彎頸握把、拇指鍵與扳機,底部有跟著歪斜的防塵套。原點在桿座。 */
export class Joystick {
  readonly handle = new THREE.Group(); readonly boot: THREE.Mesh;
  private ahead = new Spring(); private side = new Spring(); private axis = new THREE.Vector3();
  constructor(group: THREE.Group, x: number, y = 0.7, z = 0.375) {
    const s = skins(), k = new Kit(), outline: P2[] = [[0.056, -0.006]];
    for (let i = 0; i < 5; i++) outline.push([0.054 - i * 0.008, 0.003 + i * 0.013], [0.044 - i * 0.008, 0.009 + i * 0.013]);
    // 防塵套:底部固定,上半隨桿子歪斜,套口封住
    this.boot = new THREE.Mesh(lathe([...outline, [0.012, 0.07], [0, 0.071]]), s.grip);
    this.boot.matrixAutoUpdate = false; this.boot.matrix.setPosition(x, y, z);
    k.add(s.metal, rod(0.0075, 0.12, 'y', 14), 0, 0.07, 0);
    k.add(s.grip, lathe([[0.012, 0.1], [0.024, 0.108], [0.0245, 0.118], [0.019, 0.128], [0.0175, 0.15], [0.0195, 0.172], [0.018, 0.195], [0.0205, 0.215], [0.026, 0.232], [0.0275, 0.248], [0.024, 0.262], [0.013, 0.269], [0, 0.27]]), 0, 0, 0);
    // 朝向駕駛的按鍵與前側扳機
    k.add(s.plastic, block(0.034, 0.026, 0.022, 0.008), 0, 0.244, -0.018, { x: 18 }).add(s.yellow, block(0.009, 0.018, 0.008, 0.003), 0.006, 0.246, -0.0285, { x: 18 }).add(s.metal, rod(0.0042, 0.007, 'z', 14), -0.008, 0.241, -0.029, { x: 18 });
    k.add(s.plastic, block(0.013, 0.036, 0.014, 0.005), 0, 0.2, 0.021, { x: -12 });
    k.into(this.handle); this.handle.position.set(x, y, z);
    group.add(this.boot, this.handle);
  }
  /** forward、left 為 -1 至 1;jx、jz 為額外的抖動(弧度) */
  update(forward: number, left: number, dt: number, jx = 0, jz = 0) {
    const swing = 17 * DEG;
    this.handle.rotation.set(this.ahead.to(forward, dt) * swing + jx, 0, -this.side.to(left, dt) * swing + jz);
    // 以桿軸的斜率把套子推歪,任何高度的套子中心都落在桿軸上
    const d = this.axis.set(0, 1, 0).applyQuaternion(this.handle.quaternion), m = this.boot.matrix;
    m.elements[4] = d.x / d.y; m.elements[6] = d.z / d.y;
    this.boot.matrixWorldNeedsUpdate = true;
  }
}

/** 只前後扳動的桿子,附防塵套與握把;原點在桿座 */
export class Lever {
  readonly handle = new THREE.Group(); private ahead = new Spring();
  constructor(group: THREE.Group, x: number, y: number, z: number, tall: number, head: THREE.Material, private swing = 15 * DEG) {
    const s = skins(), k = new Kit(), base = new Kit();
    // 圓頂防塵套以桿座為球心,桿子怎麼擺都從球面穿出
    base.add(s.grip, lathe([[0.052, -0.004], [0.052, 0.006], [0.045, 0.022], [0.03, 0.036], [0.012, 0.043], [0, 0.044]]), x, y, z).add(s.frame, block(0.12, 0.012, 0.14, 0.005), x, y - 0.002, z).into(group);
    k.add(s.metal, rod(0.0085, tall, 'y', 14), 0, tall / 2, 0).add(head, lathe([[0, -0.03], [0.014, -0.026], [0.024, -0.008], [0.026, 0.008], [0.02, 0.024], [0, 0.03]]), 0, tall + 0.012, 0);
    k.into(this.handle); this.handle.position.set(x, y, z);
    group.add(this.handle);
  }
  update(forward: number, dt: number, jitter = 0) { this.handle.rotation.x = this.ahead.to(forward, dt) * this.swing + jitter; }
}

/** 方向盤連轉向柱。lean 為盤面往駕駛傾斜的角度(度);stalk 為左側的前進/倒退撥桿 */
export class SteeringWheel {
  readonly wheel = new THREE.Group(); readonly stalk = new THREE.Group();
  readonly column = new THREE.Group(); private gear = new Spring(20, 0.75);
  constructor(group: THREE.Group, x: number, y: number, z: number, readonly radius: number, lean: number, length: number, o: { knob?: boolean; stalk?: boolean } = {}) {
    const s = skins(), k = new Kit();
    k.add(s.grip, tidy(new THREE.TorusGeometry(radius, 0.0155, 12, 56).rotateX(Math.PI / 2), () => 0));
    // 三根輻條;盤心略低於盤緣
    for (const a of [90, -90, 180]) k.add(s.frame, block(0.034, 0.011, radius - 0.03, 0.004).translate(0, 0, (radius + 0.03) / 2), 0, -0.012, 0, { y: a });
    k.add(s.plastic, lathe([[0, -0.05], [0.05, -0.05], [0.062, -0.02], [0.058, 0.004], [0.035, 0.012], [0, 0.013]], 32)).add(s.metal, lathe([[0.02, 0.011], [0.018, 0.016], [0, 0.017]], 24));
    // 單手打方向用的旋鈕
    if (o.knob) k.add(s.metal, rod(0.007, 0.03, 'y', 12), radius * 0.78, 0.02, radius * 0.62).add(s.grip, lathe([[0.012, 0.025], [0.024, 0.032], [0.026, 0.05], [0.016, 0.064], [0, 0.067]], 24), radius * 0.78, 0, radius * 0.62);
    k.into(this.wheel);
    k.add(s.plastic, rod(0.032, length, 'y', 24), 0, -0.05 - length / 2, 0).add(s.frame, rod(0.046, 0.07, 'y', 24), 0, -0.1, 0);
    k.into(this.column);
    if (o.stalk) {
      const n = new Kit();
      n.add(s.metal, pipe([[0.03, 0, 0], [0.11, 0.004, 0], [0.165, 0.022, 0]], 0.006, true, 10)).add(s.yellow, block(0.05, 0.02, 0.026, 0.008), 0.185, 0.028, 0, { z: 20 });
      n.into(this.stalk); this.stalk.position.y = -0.095; this.column.add(this.stalk);
    }
    this.column.add(this.wheel); this.column.position.set(x, y, z); this.column.rotation.x = -lean * DEG;
    group.add(this.column);
  }
  /** turn 為盤面轉角(弧度),+ 為左轉;gear 為 1 前進、-1 倒退、0 空檔 */
  update(turn: number, gear: number, dt: number, jitter = 0) { this.wheel.rotation.y = turn + jitter; this.stalk.rotation.y = -this.gear.to(gear, dt) * 16 * DEG; }
}

/** 腳踏板:以腳跟為軸往前踩 */
export class Pedal {
  readonly plate = new THREE.Group(); private press = new Spring(26, 0.8);
  constructor(group: THREE.Group, x: number, y: number, z: number, wide: number, tall: number) {
    const s = skins(), k = new Kit();
    k.add(s.pedal, block(wide, tall, 0.014, 0.005), 0, tall / 2, 0);
    for (let i = 0; i < 5; i++) k.add(s.grip, block(wide - 0.012, 0.007, 0.008, 0.002), 0, tall * (0.18 + i * 0.16), -0.008);
    k.add(s.frame, rod(0.012, wide + 0.03, 'x', 14)).add(s.frame, block(0.022, 0.014, 0.1, 0.004), 0, tall * 0.55, 0.05);
    k.into(this.plate); this.plate.position.set(x, y, z); this.plate.rotation.x = 28 * DEG;
    group.add(this.plate);
  }
  update(pressed: number, dt: number) { this.plate.rotation.x = (28 + 17 * this.press.to(pressed, dt)) * DEG; }
}

/** 座椅:坐墊、椅背、兩側護邊與底座。原點為座椅中央的地板 */
export function chair(k: Kit, x = 0, y = 0, z = 0) {
  const s = skins();
  k.add(s.fabric, block(0.42, 0.13, 0.44, 0.05), x, y + 0.5, z - 0.2).add(s.plastic, block(0.3, 0.38, 0.32, 0.03), x, y + 0.26, z - 0.22).add(s.fabric, block(0.42, 0.5, 0.11, 0.045), x, y + 0.8, z - 0.47, { x: -8 });
  for (const a of [-1, 1]) k.add(s.fabric, block(0.05, 0.15, 0.4, 0.024), x + a * 0.19, y + 0.545, z - 0.2);
}
/** 扶手操作台:前端隆起處放操作桿(桿座高 0.7),後段是扶手墊 */
export function armConsole(k: Kit, x: number) {
  const s = skins();
  k.add(s.plastic, slab(soften([[-0.42, 0.44], [-0.42, 0.63], [0.2, 0.65], [0.3, 0.7], [0.46, 0.685], [0.5, 0.6], [0.42, 0.44]], 0.05), 0.155, 0.02), x);
  k.add(s.panel, slab(soften([[0.27, 0.68], [0.3, 0.707], [0.46, 0.692], [0.47, 0.67]], 0.012), 0.125, 0.006), x).add(s.fabric, block(0.12, 0.05, 0.36, 0.024), x, 0.665, -0.12).add(s.plastic, block(0.09, 0.42, 0.16, 0.02), x, 0.26, 0.02);
}
/** 右側操作台上的翹板開關、油門旋鈕與鑰匙;原點為操作台中央 */
export function switches(k: Kit, x: number, y = 0, z = 0) {
  const s = skins();
  k.add(s.panel, block(0.135, 0.03, 0.135, 0.006), x - 0.005, y + 0.651, z + 0.168);
  for (let i = 0; i < 4; i++) { const at = x - 0.045 + (i % 2) * 0.034, to = z + Math.floor(i / 2) * 0.046; k.add(s.grip, block(0.024, 0.016, 0.034, 0.005), at, y + 0.672, to + 0.14, { x: i % 3 ? 10 : -10 }).add(s.white, block(0.01, 0.003, 0.004, 0.001), at, y + 0.682, to + 0.148); }
  k.add(s.grip, lathe([[0.024, 0], [0.023, 0.02], [0.02, 0.024], [0, 0.024]]), x + 0.035, y + 0.66, z + 0.15).add(s.white, block(0.003, 0.003, 0.018, 0.001), x + 0.035, y + 0.685, z + 0.158).add(s.metal, lathe([[0.012, 0], [0.012, 0.008], [0, 0.008]], 16), x + 0.035, y + 0.66, z + 0.205).add(s.metal, block(0.004, 0.024, 0.016, 0.002), x + 0.035, y + 0.68, z + 0.205);
}

/** 儀表:螢幕、兩只指針錶與三顆警示燈。面向 -Z,由各機具擺放位置與角度 */
export class Instruments {
  readonly pod = new THREE.Group(); readonly needles: THREE.Group[] = []; readonly screen = new CabScreen();
  private dials = [new Spring(9, 0.75), new Spring(9, 0.75)];
  constructor(group: THREE.Group, readonly lamps: readonly THREE.MeshStandardMaterial[]) {
    const s = skins(), pod = this.pod, k = new Kit();
    k.add(s.plastic, block(0.235, 0.165, 0.035, 0.014), 0, 0, 0.02).add(s.grip, block(0.205, 0.138, 0.004, 0.001), 0, 0, 0.0015);
    for (let i = 0; i < 5; i++) k.add(s.grip, block(0.024, 0.01, 0.006, 0.003), -0.076 + i * 0.038, -0.0745, 0.001);
    // 錶座在螢幕下方,以背後的連接片相連
    k.add(s.plastic, block(0.11, 0.06, 0.016, 0.004), 0, -0.09, 0.03);
    k.add(s.plastic, slab(soften([[0, -0.2], [0, -0.092], [0.05, -0.092], [0.075, -0.2]], 0.015), 0.235, 0.012));
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.192, 0.128).rotateY(Math.PI), this.screen.material);
    plate.position.z = -0.0012; pod.add(plate);
    for (const [i, x] of [0.06, -0.06].entries()) {
      k.add(s.metal, rod(0.045, 0.012, 'z', 36), x, -0.146, -0.002).add(s.grip, rod(0.041, 0.004, 'z', 36), x, -0.146, -0.0085);
      // 刻度由左下到右下;最後兩格為紅色
      for (let t = 0; t <= 8; t++) { const a = (-120 + t * 30) * DEG, r = 0.033; k.add(t > 6 ? s.red : s.white, block(0.0032, t % 2 ? 0.006 : 0.01, 0.0015, 0.0004), x - Math.sin(a) * r, -0.146 + Math.cos(a) * r, -0.0112, { z: a / DEG }); }
      const n = new THREE.Group(), nk = new Kit();
      nk.add(s.red, block(0.0034, 0.036, 0.002, 0.0008), 0, 0.012, 0).add(s.plastic, rod(0.0065, 0.004, 'z', 16), 0, 0, -0.001).into(n);
      n.position.set(x, -0.146, -0.0135); pod.add(n); this.needles[i] = n;
    }
    for (const [i, m] of this.lamps.entries()) {
      const dot = new THREE.Mesh(rod(0.0065, 0.006, 'z', 16), m); dot.position.set(0.028 - i * 0.028, 0.0755, 0.001); pod.add(dot);
    }
    k.into(pod);
    group.add(pod);
  }
  /** at 為位置;up、yaw 為面向駕駛的仰角與水平角(度) */
  place(at: [number, number, number], up: number, yaw: number) { this.pod.position.set(...at); this.pod.rotation.set(up * DEG, yaw * DEG, 0, 'YXZ'); this.pod.updateMatrix(); }
  /** dials 為兩只錶的 0–1 讀數,0 在左下、滿載在右下;lit 依序為三顆燈 */
  update(dials: readonly [number, number], lit: readonly boolean[], view: Readout, dt: number, jitter: (k: number) => number) {
    dials.forEach((v, i) => { this.needles[i].rotation.z = (-120 + 240 * this.dials[i].to(Math.min(1, v), dt)) * DEG + jitter(i) * 3; });
    this.lamps.forEach((m, i) => { m.emissiveIntensity = lit[i] ? 2.2 : 0; });
    this.screen.update(view, dt);
  }
}
