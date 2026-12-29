import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import { boomTip, type CraneState } from '../sim/crane';
import { CraneCab } from './craneCab';
import { armCabin } from './excavatorModel';
import { Ram, shadows, surfaces, wheel, type Skin } from './machineFittings';
import { finish } from './machinePaint';
import { block, Hoses, Kit, pipe, rod, slab, soften, tidy, tray, turned } from './machineParts';
import { setBeam, type P2 } from './parts';

/** 底盤甲板與上車身底板的高度 */
const DECK = 1.32, FLOOR = 1.62;
/** 各節吊臂:寬、高、長 */
const SECTIONS = [[0.62, 0.74, 7], [0.5, 0.61, 7], [0.39, 0.49, 7.1]] as const;

/** 輪式吊車:四個大輪、上車身、三節伸縮吊臂、鋼索與吊鉤。鋼索與吊鉤以世界座標擺放。 */
export class CraneModel {
  readonly root = new THREE.Group();
  readonly eye = new THREE.Object3D();
  private body = new THREE.Group(); private upper = new THREE.Group(); private boom = new THREE.Group();
  private sections: THREE.Group[] = []; private cabShell = new THREE.Group();
  private wheels: { hub: THREE.Group; spin: THREE.Object3D; steers: boolean }[] = [];
  private ram: Ram; private drum = new THREE.Group(); private hoses: Hoses;
  private ropes: THREE.Mesh[] = []; private block = new THREE.Group();
  /** 坐進去才顯示的內裝 */ readonly interior: CraneCab;

  constructor(private cfg: Params['crane'], base: Params['excavator'], dig: Params['dig']) {
    const s = surfaces({ paint: 0xb8452c, body: [1.6, 0.7], cab: [0.42, -0.25] }), rim = finish({ color: 0xa9a69c, roughness: 0.5, dust: 0.6, wear: 0.4, even: true });
    this.chassis(s); this.house(s); this.arm(s); this.tackle(s);
    for (const [z, steers] of [[cfg.rearAxle + cfg.wheelbase, true], [cfg.rearAxle, false]] as const) for (const side of [-1, 1]) {
      const hub = new THREE.Group(), spin = wheel({ radius: cfg.wheel, width: 0.52, rim: 0.36, outer: side, chunky: true }, s, rim);
      hub.position.set(side * cfg.halfTrack, cfg.wheel, z); hub.add(spin); this.body.add(hub); this.wheels.push({ hub, spin, steers });
    }
    this.cabShell.position.set(0.85, FLOOR + 0.05, 0.62); armCabin(this.cabShell, s);
    this.ram = new Ram(1.55, 0.15, s);
    this.hoses = new Hoses([-0.42, -0.36], 0.022, s.rubber); this.hoses.mesh.name = 'boomHoses';
    this.boom.position.set(0, cfg.boomPivot.y, cfg.boomPivot.r);
    this.upper.add(this.cabShell, this.eye, this.boom, this.ram.group, this.drum, this.hoses.mesh);
    this.body.add(this.upper); this.root.add(this.body, this.block, ...this.ropes);
    shadows(this.root, s);
    this.interior = new CraneCab(cfg, base, dig);
    this.interior.group.position.copy(this.cabShell.position); this.interior.group.visible = false;
    this.eye.position.copy(this.cabShell.position).add(this.interior.eye);
    this.upper.add(this.interior.group);
  }

  /** 車架、甲板、葉子板、收起的外伸撐腳、燈與踏階 */
  private chassis(s: Skin) {
    const k = new Kit(), { front, rear, halfWidth: hw, rearAxle, wheelbase, halfTrack, wheel: R } = this.cfg, mid = (front + rear) / 2, len = front - rear;
    k.add(s.frame, block(0.95, 0.5, len - 0.5, 0.03), 0, 1.0, mid).add(s.body, block(1.35, 0.1, len - 0.3, 0.03), 0, DECK - 0.05, mid);
    for (const z of [rearAxle, rearAxle + wheelbase]) {
      k.add(s.frame, rod(0.13, 2 * halfTrack - 0.4, 'x', 20), 0, R, z).add(s.frame, block(0.44, 0.42, 0.46, 0.08), 0, R, z);
      for (const a of [-1, 1]) {
        // 輪拱:沿輪胎外圍的弧形板
        const arch: P2[] = []; for (let i = 0; i <= 10; i++) { const t = (Math.PI * (0.12 + 0.76 * i / 10)); arch.push([Math.cos(t) * (R + 0.17), Math.sin(t) * (R + 0.09)]); }
        const inner = [...arch].reverse().map(([u, v]): P2 => [u * 0.96, v - 0.045]);
        k.add(s.body, slab([...arch, ...inner], 0.6, 0.008), a * halfTrack, R, z).add(s.frame, block(0.42, 0.11, 0.12, 0.012), a * 0.62, 1.37, z);
      }
    }
    // 甲板兩側:工具箱、油箱、防滑板與踏階
    for (const a of [-1, 1]) {
      k.add(s.body, block(0.6, 0.62, 1.75, 0.05), a * (hw - 0.34), 0.96, 0).add(s.dark, block(0.56, 0.02, 1.7, 0.006), a * (hw - 0.34), 1.28, 0);
      for (const z of [-0.45, 0.42]) k.add(s.body, block(0.03, 0.44, 0.78, 0.012), a * (hw - 0.03), 0.98, z).add(s.trim, block(0.03, 0.035, 0.13, 0.01), a * (hw - 0.012), 1.06, z);
      for (const y of [0.34, 0.56]) k.add(s.dark, block(0.12, 0.035, 0.46, 0.01), a * (hw - 0.06), y, 0.42);
      for (const z of [0.2, 0.64]) k.add(s.dark, block(0.04, 0.42, 0.03, 0.008), a * (hw - 0.09), 0.48, z);
    }
    // 前後外伸撐腳(收起):橫樑、立柱與腳墊
    for (const z of [front - 0.42, rear + 0.42]) {
      k.add(s.frame, block(2 * hw - 0.1, 0.3, 0.36, 0.02), 0, 0.92, z);
      for (const a of [-1, 1]) {
        k.add(s.body, block(0.22, 0.95, 0.24, 0.02), a * (hw - 0.08), 0.98, z).add(s.chrome, rod(0.06, 0.16, 'y', 20), a * (hw - 0.08), 0.44, z).add(s.steel, block(0.34, 0.05, 0.34, 0.015), a * (hw - 0.12), 0.36, z);
        k.add(s.hazard, block(0.02, 0.5, 0.16, 0.005), a * (hw + 0.03), 1.1, z);
      }
    }
    for (const a of [-1, 1]) {
      k.add(s.trim, block(0.34, 0.2, 0.08, 0.03), a * 0.78, 1.18, front - 0.2).add(s.lamp, block(0.2, 0.14, 0.04, 0.03), a * 0.82, 1.18, front - 0.15).add(s.amber, block(0.07, 0.14, 0.04, 0.02), a * 0.66, 1.18, front - 0.15);
      k.add(s.trim, block(0.34, 0.14, 0.05, 0.015), a * 0.78, 1.16, rear + 0.2).add(s.red, block(0.2, 0.1, 0.03, 0.01), a * 0.82, 1.16, rear + 0.17).add(s.amber, block(0.08, 0.1, 0.03, 0.01), a * 0.66, 1.16, rear + 0.17);
      k.add(s.pin, block(0.08, 0.13, 0.08, 0.02), a * 0.34, 0.86, front - 0.2);
    }
    k.add(s.dark, block(1.2, 0.3, 0.16, 0.04), 0, 0.88, front - 0.16).add(s.dark, block(1.2, 0.3, 0.16, 0.04), 0, 0.88, rear + 0.16);
    // 迴轉齒環
    k.add(s.frame, rod(0.72, 0.16, 'y', 48), 0, DECK + 0.08, 0).add(s.dark, rod(0.66, 0.16, 'y', 48), 0, DECK + 0.2, 0);
    for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2; k.add(s.pin, rod(0.018, 0.03, 'y', 6), Math.sin(a) * 0.685, DECK + 0.17, Math.cos(a) * 0.685); }
    k.into(this.body);
  }

  /** 上車身:底板、引擎室、配重、吊臂座與捲揚機 */
  private house(s: Skin) {
    const k = new Kit(), { boomPivot: { r, y } } = this.cfg;
    k.add(s.frame, tray(soften([[-0.95, -2.55], [0.95, -2.55], [0.95, 0.3], [1.32, 0.3], [1.32, 1.35], [-0.72, 1.35], [-0.95, 0.9]], 0.1), 0.24), 0, FLOOR - 0.18, 0);
    // 吊臂座:兩片厚側板,後端是插銷
    const cheek = soften([[-2.3, FLOOR], [-2.2, 2.35], [r - 0.32, y + 0.22], [r + 0.02, y + 0.32], [r + 0.34, y + 0.12], [0.2, 2.02], [1.15, 1.96], [1.3, FLOOR]], 0.1);
    for (const x of [-0.43, 0.43]) k.add(s.body, slab(cheek, 0.08, 0.014), x);
    k.add(s.pin, rod(0.11, 1.06, 'x', 28), 0, y, r).add(s.dark, rod(0.2, 0.74, 'x', 28), 0, y, r).add(s.pin, rod(0.08, 1.0, 'x', 24), 0, 1.86, 0.95);
    // 右側引擎室與百葉,左側駕駛艙後方的油箱
    k.add(s.body, block(0.5, 0.72, 2.0, 0.05), -0.74, FLOOR + 0.41, -0.85).add(s.trim, block(0.012, 0.42, 1.2, 0.004), -0.995, FLOOR + 0.45, -1.05);
    for (let i = 0; i < 8; i++) k.add(s.body, block(0.014, 0.035, 1.16, 0.005), -1.0, FLOOR + 0.27 + i * 0.052, -1.05, { z: -28 });
    k.add(s.dark, rod(0.055, 0.5, 'y', 20), -0.78, FLOOR + 1.0, -0.4).add(s.dark, rod(0.09, 0.26, 'y', 20), -0.78, FLOOR + 0.88, -0.4).add(s.dark, block(0.4, 0.015, 1.0, 0.006), -0.74, FLOOR + 0.775, -1.2);
    k.add(s.body, block(0.46, 0.6, 1.15, 0.05), 0.73, FLOOR + 0.34, -0.75).add(s.trim, rod(0.06, 0.05, 'y', 18), 0.73, FLOOR + 0.66, -0.4).add(s.dark, block(0.36, 0.015, 0.6, 0.006), 0.73, FLOOR + 0.645, -0.95);
    // 配重:分成三塊,後緣弧形
    const back: P2[] = [[-1.22, -1.95], [-1.3, -2.45], [-1.12, -2.9], [-0.7, -3.12], [0, -3.2], [0.7, -3.12], [1.12, -2.9], [1.3, -2.45], [1.22, -1.95]];
    for (let i = 0; i < 3; i++) k.add(s.dark, tray(back, 0.3, 0.035), 0, FLOOR - 0.12 + i * 0.31, 0);
    for (const a of [-1, 1]) k.add(s.hazard, block(0.55, 0.14, 0.03, 0.01), a * 0.4, FLOOR + 0.35, -3.18, { y: -a * 8 }).add(s.pin, pipe([[a * 0.75 - 0.09, FLOOR + 0.78, -2.6], [a * 0.75 - 0.09, FLOOR + 0.9, -2.6], [a * 0.75 + 0.09, FLOOR + 0.9, -2.6], [a * 0.75 + 0.09, FLOOR + 0.78, -2.6]], 0.024, false));
    k.add(s.trim, rod(0.055, 0.03, 'y', 16), -0.95, FLOOR + 0.82, -2.35).add(s.amber, rod(0.045, 0.1, 'y', 16), -0.95, FLOOR + 0.88, -2.35);
    for (const x of [-0.3, 0.3]) k.add(s.frame, block(0.05, 0.5, 0.5, 0.02), x, 2.18, -2.3);
    k.into(this.upper);
    // 捲揚機:繞滿鋼索的鼓輪
    k.add(s.dark, turned([[0, 0], [0.3, 0], [0.3, 0.03], [0.2, 0.03], [0.2, 0.47], [0.3, 0.47], [0.3, 0.5], [0, 0.5]]), -0.25, 0, 0);
    for (let i = 0; i < 11; i++) k.add(s.pin, tidy(new THREE.TorusGeometry(0.21, 0.02, 6, 28).rotateY(Math.PI / 2), () => 0), -0.2 + i * 0.04, 0, 0);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; for (const x of [-0.262, 0.262]) k.add(s.pin, rod(0.022, 0.02, 'x', 6), x, Math.sin(a) * 0.24, Math.cos(a) * 0.24); }
    k.into(this.drum); this.drum.position.set(0, 2.3, -2.3);
  }

  /** 三節伸縮吊臂;末節前端為滑輪組 */
  private arm(s: Skin) {
    // 吊臂離地遠,不帶底盤那樣的泥
    const red = finish({ color: 0xb8452c, roughness: 0.45, dust: 0.3, wear: 0.5 }), pale = finish({ color: 0xd8d3c4, roughness: 0.5, dust: 0.35, wear: 0.5 });
    SECTIONS.forEach(([w, h, len], i) => {
      const g = new THREE.Group(), k = new Kit(), skin = i ? pale : red, from = i ? 0 : -0.25, long = len - from, x = w / 2, y = h / 2;
      // 八角斷面:上下緣收窄
      const c = 0.09, ring: P2[] = [[-x + c, -y], [x - c, -y], [x, -y + c], [x, y - c * 0.6], [x - c * 0.6, y], [-x + c * 0.6, y], [-x, y - c * 0.6], [-x, -y + c]];
      const tube = new THREE.ExtrudeGeometry(new THREE.Shape(ring.map(([a, b]) => new THREE.Vector2(a, b))), { depth: long, bevelEnabled: false }); tube.translate(0, 0, from);
      k.add(skin, tidy(tube, () => 0));
      // 前端套環與滑塊,側面標線
      k.add(s.dark, block(w + 0.07, h + 0.07, 0.16, 0.02), 0, 0, len - 0.08); for (const a of [-1, 1]) k.add(s.trim, block(0.014, 0.05, long - 1.4, 0.004), a * (x + 0.004), y * 0.35, from + long / 2 - 0.2);
      if (!i) {
        k.add(s.dark, block(0.74, 0.5, 0.42, 0.04), 0, 0, 0).add(s.frame, slab(soften([[2.7, -h / 2 + 0.02], [2.95, -0.62], [3.42, -0.62], [3.8, -h / 2 + 0.02]], 0.06), 0.34, 0.012)).add(s.pin, rod(0.07, 0.5, 'x', 24), 0, -0.52, 3.18);
        for (let j = 0; j < 4; j++) k.add(s.dark, block(0.16, 0.05, 0.07, 0.01), 0, y + 0.03, 0.9 + j * 1.75);
      }
      if (i === 2) {
        // 臂頭:側板與兩組滑輪;模擬的臂端在滑輪軸心
        for (const a of [-0.17, 0.17]) k.add(red, slab(soften([[6.8, -0.24], [6.8, 0.24], [7.35, 0.3], [7.62, 0.24], [7.82, 0], [7.68, -0.26], [7.3, -0.3]], 0.07), 0.045, 0.01), a);
        k.add(s.pin, rod(0.05, 0.44, 'x', 20), 0, 0, 7.6).add(s.pin, rod(0.04, 0.44, 'x', 20), 0, 0.2, 7.25);
        for (const [y2, z, r] of [[0, 7.6, 0.21], [0.2, 7.25, 0.15]]) for (const a of [-0.07, 0.07]) k.add(s.steel, turned([[0, -0.03], [r, -0.03], [r - 0.035, -0.008], [r - 0.035, 0.008], [r, 0.03], [0, 0.03]]), a, y2, z);
      }
      k.into(g); this.boom.add(g); this.sections.push(g);
    });
  }

  /** 吊鉤滑輪組與鋼索 */
  private tackle(s: Skin) {
    const k = new Kit(), hook: [number, number, number][] = [[0, -0.12, 0], [0, -0.2, 0.01], [0, -0.28, 0.09], [0, -0.39, 0.09], [0, -0.46, 0], [0, -0.42, -0.1], [0, -0.34, -0.125]];
    for (const a of [-0.1, 0.1]) k.add(s.hazard, slab(soften([[-0.17, 0.1], [-0.13, 0.42], [0.13, 0.42], [0.17, 0.1], [0.08, -0.02], [-0.08, -0.02]], 0.05), 0.03, 0.008), a);
    k.add(s.dark, block(0.23, 0.07, 0.1, 0.012), 0, 0.01, 0).add(s.steel, turned([[0, -0.04], [0.16, -0.04], [0.13, -0.01], [0.13, 0.01], [0.16, 0.04], [0, 0.04]]), 0, 0.25, 0).add(s.pin, rod(0.035, 0.28, 'x', 18), 0, 0.25, 0).add(s.dark, rod(0.055, 0.16, 'y', 18), 0, -0.05, 0).add(s.steel, pipe(hook, 0.042, true, 12));
    // 鉤尖在模擬所用的位置
    const parts = new THREE.Group(); k.into(parts); parts.position.y = 0.42; this.block.add(parts);
    const wire = tidy(new THREE.CylinderGeometry(0.013, 0.013, 1, 8).rotateX(Math.PI / 2).translate(0, 0, 0.5), () => 0);
    this.ropes = [-1, 1].map(() => new THREE.Mesh(wire, s.pin));
  }

  /** 駕駛艙視角時,外部艙殼換成內裝 */
  setInterior(inside: boolean) { this.cabShell.visible = !inside; this.interior.group.visible = inside; }

  update(s: CraneState) {
    const { cfg } = this, { boomPivot: { r, y }, limits } = cfg, more = s.extend - limits.extend.min;
    this.body.position.set(s.x, s.y, s.z); this.body.rotation.set(-s.pitch, s.heading, s.roll, 'YXZ');
    this.upper.rotation.y = s.swing; this.boom.rotation.x = -s.boom; this.boom.updateMatrix();
    this.sections[1].position.z = 0.25 + more / 2; this.sections[2].position.z = more;
    this.drum.rotation.x = (s.rope + s.extend) / 0.21;
    for (const w of this.wheels) { if (w.steers) w.hub.rotation.y = s.steer; w.spin.rotation.x = s.travel / cfg.wheel; }
    const on = (z: number, v: number) => new THREE.Vector3(0, v, z).applyMatrix4(this.boom.matrix);
    this.ram.set(new THREE.Vector3(0, 1.86, 0.95), on(3.18, -0.52));
    const foot = new THREE.Vector3(0, y - 0.45, r + 0.55), to = on(1.1, -0.05), mid = on(0.35, -0.6);
    this.hoses.arch(foot, foot.clone().add(new THREE.Vector3(0, 0.12, 0.3)), mid, to);
    // 鋼索繞過臂端滑輪,兩股垂到吊鉤
    const tip = boomTip(s, cfg), a = new THREE.Vector3(tip.x, tip.y, tip.z), b = new THREE.Vector3(s.hookX, s.hookY, s.hookZ), side = new THREE.Vector3(Math.sin(s.heading + s.swing), 0, Math.cos(s.heading + s.swing));
    this.block.position.copy(b); this.block.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), a.clone().sub(b).normalize()); this.block.rotateY(s.heading + s.swing);
    const top = new THREE.Vector3(0, 0.67, 0).applyQuaternion(this.block.quaternion).add(b);
    this.ropes.forEach((o, i) => { const off = i ? 1 : -1, from = a.clone().addScaledVector(side, off * 0.18), end = top.clone().addScaledVector(side, off * 0.13); setBeam(o, from, end); o.scale.z = from.distanceTo(end); });
  }
}
