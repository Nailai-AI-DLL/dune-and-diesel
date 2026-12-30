import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import { pullPoint, wreckerTip, type WreckerState } from '../sim/wrecker';
import { armCabin } from './excavatorModel';
import { Crawler, shadows, surfaces, type Skin } from './machineFittings';
import { finish } from './machinePaint';
import { block, Hoses, Kit, pipe, rod, slab, soften, tidy, tray, turned } from './machineParts';
import { setBeam, type P2 } from './parts';
import { WreckerCab } from './wreckerCab';

const PAINT = 0x3c6a70, FLOOR = 1.32;
type V = [number, number, number];
/** 兩點之間的直管 */
function strut(a: V, b: V, radius: number, sides = 8) {
  const from = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(from), long = d.length(), g = new THREE.CylinderGeometry(radius, radius, long, sides);
  g.translate(0, long / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate(...a);
  return tidy(g, () => 0.3);
}

/** 破壞球吊車:履帶底盤、上車身、桁架吊臂與鋼球。鋼索與鋼球以世界座標擺放。 */
export class WreckerModel {
  readonly root = new THREE.Group(); readonly eye = new THREE.Object3D();
  private body = new THREE.Group(); private upper = new THREE.Group(); private boom = new THREE.Group(); private cabShell = new THREE.Group();
  private tracks: Crawler; private drums: THREE.Group[] = []; private ball = new THREE.Group();
  private rope: THREE.Mesh; private stays: THREE.Mesh[] = []; private pull: Hoses; private wound = 0;
  /** 坐進去才顯示的內裝 */ readonly interior: WreckerCab;
  /** 吊臂支架頂端 */ private readonly mast = new THREE.Vector3(0, 4.35, -1.35);

  constructor(private cfg: Params['wrecker'], base: Params['excavator'], dig: Params['dig']) {
    const s = surfaces({ paint: PAINT, body: [1.6, 1], cab: [0.42, -0.25] });
    this.tracks = new Crawler({ x: cfg.halfTrack, half: 2.05, radius: 0.46, width: cfg.shoe, shoes: 52, grousers: 1 }, s);
    this.chassis(s); this.house(s); this.lattice(s); this.weight(s);
    this.cabShell.position.set(1.0, FLOOR + 0.05, 0.75); armCabin(this.cabShell, s);
    this.boom.position.set(0, cfg.boomPivot.y, cfg.boomPivot.r);
    const wire = (r: number) => tidy(new THREE.CylinderGeometry(r, r, 1, 8).rotateX(Math.PI / 2).translate(0, 0, 0.5), () => 0);
    this.rope = new THREE.Mesh(wire(0.028), s.pin); this.stays = [-1, 1].map(() => new THREE.Mesh(wire(0.018), s.pin));
    this.pull = new Hoses([0], 0.017, s.pin, 14); this.pull.mesh.name = 'pullLine';
    this.upper.add(this.cabShell, this.eye, this.boom, ...this.drums, ...this.stays);
    this.body.add(this.tracks.group, this.upper); this.root.add(this.body, this.ball, this.rope, this.pull.mesh);
    shadows(this.root, s);
    this.interior = new WreckerCab(cfg, base, dig); this.interior.group.position.copy(this.cabShell.position); this.interior.group.visible = false;
    this.eye.position.copy(this.cabShell.position).add(this.interior.eye); this.upper.add(this.interior.group);
  }

  private chassis(s: Skin) {
    const k = new Kit();
    k.add(s.frame, tray(soften([[-0.85, -0.95], [0.85, -0.95], [0.85, 0.95], [-0.85, 0.95]], 0.4), 0.42), 0, 0.5, 0);
    for (const z of [-0.95, 0.95]) k.add(s.frame, block(2.5, 0.34, 0.5, 0.04), 0, 0.62, z);
    k.add(s.frame, rod(0.86, 0.16, 'y', 48), 0, 0.98, 0).add(s.dark, rod(0.78, 0.12, 'y', 48), 0, 1.1, 0);
    for (let i = 0; i < 30; i++) { const a = (i / 30) * Math.PI * 2; k.add(s.pin, rod(0.018, 0.03, 'y', 6), Math.sin(a) * 0.82, 1.07, Math.cos(a) * 0.82); }
    k.into(this.body);
  }

  /** 上車身:機房、配重、吊臂支架、兩個捲揚鼓輪與拉索導輪 */
  private house(s: Skin) {
    const k = new Kit(), { boomPivot: { r, y }, lead } = this.cfg, top = this.mast;
    k.add(s.frame, tray(soften([[-1.4, -2.5], [1.4, -2.5], [1.5, 1.5], [0.45, 1.5], [0.45, 1.75], [-0.75, 1.75], [-0.75, 1.0], [-1.4, 0.8]], 0.1), 0.24), 0, FLOOR - 0.2, 0);
    // 機房左右各一列側門,中間讓給鼓輪
    for (const a of [-1, 1]) {
      k.add(s.body, block(0.72, 1.25, 2.15, 0.06), a * 1.02, FLOOR + 0.68, -1.3).add(s.dark, block(0.6, 0.02, 1.9, 0.006), a * 1.02, FLOOR + 1.315, -1.3);
      for (const z of [-0.72, -1.38, -2.04]) k.add(s.body, block(0.035, 0.98, 0.58, 0.015), a * 1.39, FLOOR + 0.66, z).add(s.trim, block(0.03, 0.035, 0.12, 0.01), a * 1.415, FLOOR + 0.72, z + 0.19);
      for (let i = 0; i < 7; i++) k.add(s.trim, block(0.014, 0.03, 0.44, 0.004), a * 1.41, FLOOR + 0.9 + i * 0.045, -2.04);
      k.add(s.dark, pipe([[a * 1.3, FLOOR + 1.3, -0.35], [a * 1.3, FLOOR + 1.75, -0.35], [a * 1.3, FLOOR + 1.75, -2.2], [a * 1.3, FLOOR + 1.3, -2.2]], 0.018, false));
    }
    k.add(s.dark, rod(0.06, 0.6, 'y', 20), -1.05, FLOOR + 1.6, -1.7).add(s.dark, rod(0.1, 0.28, 'y', 20), -1.05, FLOOR + 1.45, -1.7);
    // 右前方:油箱與踏板
    k.add(s.body, block(0.6, 0.72, 0.95, 0.05), -1.02, FLOOR + 0.4, 0.28).add(s.trim, rod(0.06, 0.05, 'y', 18), -1.02, FLOOR + 0.79, 0.1).add(s.dark, block(0.5, 0.015, 0.6, 0.006), -1.02, FLOOR + 0.77, 0.42);
    // 配重三層,後緣弧形
    const back: P2[] = [[-1.42, -2.3], [-1.45, -2.55], [-1.25, -2.78], [-0.75, -2.93], [0, -2.98], [0.75, -2.93], [1.25, -2.78], [1.45, -2.55], [1.42, -2.3]];
    for (let i = 0; i < 4; i++) k.add(s.dark, tray(back, 0.33, 0.035), 0, FLOOR - 0.1 + i * 0.34, 0);
    for (const a of [-1, 1]) k.add(s.hazard, block(0.6, 0.15, 0.03, 0.01), a * 0.45, FLOOR + 0.42, -2.95, { y: -a * 5 }).add(s.red, block(0.16, 0.07, 0.03, 0.01), a * 1.1, FLOOR + 0.9, -2.84, { y: -a * 28 });
    // 吊臂座、支架與斜撐
    for (const a of [-1, 1]) {
      const x = a * 0.42;
      k.add(s.body, slab(soften([[r - 0.75, FLOOR], [r - 0.2, y + 0.2], [r + 0.2, y + 0.2], [r + 0.45, FLOOR]], 0.08), 0.08, 0.014), x);
      k.add(s.body, strut([x, FLOOR, 0.35], [a * 0.3, top.y, top.z], 0.065, 12)).add(s.body, strut([x, FLOOR + 0.1, -2.2], [a * 0.3, top.y, top.z], 0.065, 12)).add(s.dark, strut([x, FLOOR + 1.3, -0.24], [x, FLOOR + 1.3, -1.92], 0.04));
    }
    k.add(s.pin, rod(0.09, 1.0, 'x', 24), 0, y, r).add(s.pin, rod(0.06, 0.78, 'x', 20), top.x, top.y, top.z);
    for (const x of [-0.2, 0, 0.2]) k.add(s.steel, turned([[0, -0.035], [0.17, -0.035], [0.14, -0.01], [0.14, 0.01], [0.17, 0.035], [0, 0.035]]), x, top.y, top.z);
    // 拉索導輪
    for (const x of [-0.13, 0.13]) k.add(s.steel, slab(soften([[lead.r - 0.45, FLOOR], [lead.r - 0.12, lead.y + 0.12], [lead.r + 0.08, lead.y + 0.12], [lead.r - 0.05, FLOOR]], 0.05), 0.04, 0.01), x);
    k.add(s.steel, turned([[0, -0.05], [0.16, -0.05], [0.12, -0.015], [0.12, 0.015], [0.16, 0.05], [0, 0.05]]), 0, lead.y, lead.r - 0.08).add(s.pin, rod(0.04, 0.34, 'x', 16), 0, lead.y, lead.r - 0.08);
    k.into(this.upper);
    for (const z of [-0.55, -1.45]) {
      const g = new THREE.Group();
      k.add(s.dark, turned([[0, 0], [0.36, 0], [0.36, 0.03], [0.24, 0.03], [0.24, 0.67], [0.36, 0.67], [0.36, 0.7], [0, 0.7]]), -0.35, 0, 0);
      for (let i = 0; i < 13; i++) k.add(s.pin, tidy(new THREE.TorusGeometry(0.255, 0.025, 6, 28).rotateY(Math.PI / 2), () => 0), -0.29 + i * 0.048, 0, 0);
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; for (const x of [-0.362, 0.362]) k.add(s.steel, rod(0.025, 0.02, 'x', 6), x, Math.sin(a) * 0.29, Math.cos(a) * 0.29); }
      k.into(g); g.position.set(0, FLOOR + 0.5, z); this.drums.push(g);
    }
  }

  /** 桁架吊臂:四根主管與斜撐,兩端收窄 */
  private lattice(s: Skin) {
    const k = new Kit(), L = this.cfg.boomLength, skin = finish({ color: PAINT, roughness: 0.5, dust: 0.35, wear: 0.62 });
    /** 各處斷面的半寬與半高 */
    const size = (z: number): P2 => { const near = Math.min(1, z / 2.2), far = Math.min(1, (L - z) / 2.4), t = Math.min(near, far); return [0.2 + 0.24 * t, 0.1 + 0.34 * t]; };
    const corner = (z: number, i: number): V => { const [w, h] = size(z); return [i & 1 ? w : -w, i & 2 ? h : -h, z]; };
    const stops = [0, 2.2]; for (let i = 1; i < 12; i++) stops.push(2.2 + (i * (L - 4.6)) / 12); stops.push(L - 2.4, L - 0.15);
    stops.slice(1).forEach((z, n) => {
      const from = stops[n];
      for (let i = 0; i < 4; i++) k.add(skin, strut(corner(from, i), corner(z, i), 0.045, 10));
      for (const [a, b] of [[0, 1], [2, 3], [0, 2], [1, 3]]) {
        const [p, q] = n % 2 ? [a, b] : [b, a];
        k.add(skin, strut(corner(from, p), corner(z, q), 0.022, 6)).add(skin, strut(corner(z, a), corner(z, b), 0.02, 6));
      }
    });
    // 根部與臂頭:加強板、插銷與滑輪
    for (const x of [-0.26, 0.26]) k.add(s.body, slab(soften([[-0.12, -0.14], [-0.12, 0.14], [0.75, 0.22], [0.75, -0.22]], 0.06), 0.05, 0.01), x);
    for (const x of [-0.2, 0.2]) k.add(s.body, slab(soften([[L - 0.9, -0.2], [L - 0.9, 0.2], [L - 0.1, 0.24], [L + 0.18, 0.08], [L + 0.18, -0.12], [L - 0.1, -0.2]], 0.07), 0.05, 0.01), x);
    k.add(s.pin, rod(0.05, 0.5, 'x', 20), 0, 0, L).add(s.pin, rod(0.04, 0.5, 'x', 20), 0, 0.16, L - 0.35).add(s.steel, turned([[0, -0.05], [0.26, -0.05], [0.22, -0.012], [0.22, 0.012], [0.26, 0.05], [0, 0.05]]), 0, 0, L);
    k.add(s.red, rod(0.05, 0.09, 'y', 14), 0, 0.3, L - 0.2).into(this.boom);
  }

  /** 鋼球:鑄鋼球體、頂上的頸座與卸扣。原點為球心 */
  private weight(s: Skin) {
    const k = new Kit(), R = this.cfg.ball.radius, skin = finish({ color: 0x4a4541, roughness: 0.62, metalness: 0.45, bare: 0x6d6963, wear: 0.4, dust: 0.3, scratched: true, even: true });
    const g = new THREE.IcosahedronGeometry(R, 5), at = g.getAttribute('position'), v = new THREE.Vector3();
    // 撞出來的淺凹痕
    for (let i = 0; i < at.count; i++) { v.fromBufferAttribute(at, i); const n = v.clone().normalize(), dent = Math.max(0, Math.sin(n.x * 5.3 + n.y * 2.1) * Math.sin(n.y * 6.1 - n.z * 3.7) * Math.sin(n.z * 5.7 + n.x * 2.9)); v.multiplyScalar(1 - 0.05 * dent); at.setXYZ(i, v.x, v.y, v.z); }
    k.add(skin, tidy(g, (i, n) => 0.25 + 0.5 * Math.abs(n.getY(i))));
    k.add(s.steel, rod(0.2, 0.2, 'y', 28), 0, R + 0.02, 0).add(s.steel, rod(0.12, 0.14, 'y', 24), 0, R + 0.17, 0).add(s.steel, pipe([[-0.1, R + 0.2, 0], [-0.11, R + 0.36, 0], [0, R + 0.46, 0], [0.11, R + 0.36, 0], [0.1, R + 0.2, 0]], 0.032)).add(s.pin, rod(0.035, 0.32, 'x', 14), 0, R + 0.24, 0);
    k.into(this.ball);
  }

  setInterior(inside: boolean) { this.cabShell.visible = !inside; this.interior.group.visible = inside; }

  update(s: WreckerState) {
    const { cfg } = this, UP = new THREE.Vector3(0, 1, 0);
    this.body.position.set(s.x, s.y, s.z); this.body.rotation.set(-s.pitch, s.heading, s.roll, 'YXZ');
    this.tracks.update(s.trackL, s.trackR);
    this.upper.rotation.y = s.swing; this.boom.rotation.x = -s.boom; this.boom.updateMatrix();
    this.stays.forEach((o, i) => { const x = i ? 0.2 : -0.2, a = this.mast.clone().setX(x), b = new THREE.Vector3(x, 0.16, cfg.boomLength - 0.35).applyMatrix4(this.boom.matrix); setBeam(o, a, b); o.scale.z = a.distanceTo(b); });
    this.drums[0].rotation.x = s.rope / 0.27; if (s.pull) this.wound = s.pull; this.drums[1].rotation.x = this.wound / 0.27;
    const t = wreckerTip(s, cfg), l = pullPoint(s, cfg), tip = new THREE.Vector3(t.x, t.y, t.z), at = new THREE.Vector3(s.ballX, s.ballY, s.ballZ), n = tip.clone().sub(at), gap = n.length(); n.divideScalar(gap || 1);
    this.ball.position.copy(at); this.ball.quaternion.setFromUnitVectors(UP, n); this.ball.rotateY(s.heading + s.swing);
    const top = at.clone().addScaledVector(n, cfg.ball.radius + 0.42); setBeam(this.rope, top, tip); this.rope.scale.z = top.distanceTo(tip);
    // 拉索:收緊時是直的,放鬆時往下垂
    const lead = new THREE.Vector3(l.x, l.y, l.z), dir = lead.clone().sub(at), far = dir.length(), hook = at.clone().addScaledVector(dir.divideScalar(far || 1), cfg.ball.radius), sag = s.pull ? 0 : Math.min(1.1, far * 0.12);
    const a = lead.clone().lerp(hook, 0.33), b = lead.clone().lerp(hook, 0.67); a.y -= sag; b.y -= sag;
    this.pull.arch(lead, a, b, hook);
  }
}
