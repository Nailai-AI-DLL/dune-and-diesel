import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import type { TankerState } from '../sim/tanker';
import { shadows, surfaces, type Skin } from './machineFittings';
import { finish } from './machinePaint';
import { block, Kit, pipe, rod, slab, tidy } from './machineParts';
import { NOZZLES, SprayMesh } from './sprayMesh';
import { TankerCab } from './truckCab';
import { truckCabin, truckChassis, TruckWheels } from './truckModel';

/** 水箱:中心高度、半寬、半高、前後端 */
const TANK = { y: 1.86, half: 1.12, tall: 0.68, rear: -3.1, front: 1.42 };
/** 橢圓斷面、兩端微凸的筒身;grow 為外擴,from、sweep 只取一段圓周(彩帶) */
function shell(a: number, b: number, dome: number, grow = 0, from = 0, sweep = Math.PI * 2) {
  const ends = [[0.001, 0], [0.5, 0.12], [0.8, 0.38], [0.95, 0.7], [1, 1]] as const;
  const profile = dome ? [...ends.map(([r, k]) => new THREE.Vector2(r + grow, a + k * dome)), ...[...ends].reverse().map(([r, k]) => new THREE.Vector2(r + grow, b - k * dome))] : [new THREE.Vector2(1 + grow, a), new THREE.Vector2(1 + grow, b)];
  return tidy(new THREE.LatheGeometry(profile, sweep < 6 ? 14 : 56, from, sweep).rotateX(Math.PI / 2).scale(TANK.half, TANK.tall, 1), () => 0);
}

/** 灑水車:與卡車相同的底盤與駕駛室,後方為水箱、泵浦與灑水桿。 */
export class TankerModel {
  readonly root = new THREE.Group();
  readonly eye = new THREE.Object3D();
  private cab = new THREE.Group();
  private wheels: TruckWheels;
  private spray: SprayMesh;
  /** 水流動畫的時間,只在模擬前進時累加 */ clock = 0;
  /** 坐進去才顯示的內裝 */ readonly interior: TankerCab;

  constructor(private cfg: Params['tanker']) {
    const s = surfaces({ paint: 0x39718f, body: [1.5, 0.6], cab: [1.55, 0.6] }), rim = finish({ color: 0xa9a69c, roughness: 0.5, dust: 0.6, wear: 0.4, even: true });
    truckChassis(this.root, s, cfg); truckCabin(this.cab, s, cfg);
    this.tank(s); this.plumbing(s, cfg);
    this.root.add(this.cab, this.eye);
    this.wheels = new TruckWheels(this.root, s, rim, cfg);
    this.interior = new TankerCab(cfg);
    this.interior.group.visible = false;
    this.eye.position.copy(this.interior.eye);
    this.root.add(this.interior.group);
    shadows(this.root, s);
    this.spray = new SprayMesh(cfg);
    this.root.add(this.spray.mesh);
  }

  /** 水箱、鞍座、頂部走道、人孔與後爬梯 */
  private tank(s: Skin) {
    const k = new Kit(), { y, tall, rear, front } = TANK, white = finish({ color: 0xdcdbd2, roughness: 0.42, mud: [1.6, 0.9], dust: 0.4, wear: 0.4 }), top = y + tall;
    k.add(white, shell(rear, front, 0.16), 0, y);
    // 筒身焊環與兩側彩帶
    for (const z of [rear + 0.2, -1.6, -0.1, front - 0.2]) k.add(white, shell(z - 0.03, z + 0.03, 0, 0.012), 0, y);
    for (const a of [0, Math.PI]) k.add(s.cab, shell(rear + 0.24, front - 0.24, 0, 0.006, a + Math.PI / 2 - 0.24, 0.48), 0, y);
    // 鞍座:貼著筒底,坐在縱樑上
    for (const z of [-2.75, -1.55, -0.2, 1.05]) k.add(s.frame, slab([[z - 0.08, 1.08], [z - 0.08, 1.36], [z + 0.08, 1.36], [z + 0.08, 1.08]], 1.5, 0.015)).add(s.frame, block(1.0, 0.12, 0.26, 0.02), 0, 1.12, z);
    // 走道、扶手、人孔與通氣管
    k.add(s.dark, block(0.62, 0.03, 3.9, 0.008), 0, top + 0.05, -0.85);
    for (let i = 0; i < 14; i++) k.add(s.pin, block(0.56, 0.012, 0.03, 0.004), 0, top + 0.07, -2.66 + i * 0.28);
    for (const z of [-2.6, -1.4, -0.2, 0.9]) k.add(s.frame, block(0.5, 0.08, 0.06, 0.01), 0, top + 0.01, z);
    for (const a of [-1, 1]) {
      k.add(s.trim, pipe([[a * 0.31, top + 0.04, -2.7], [a * 0.31, top + 0.38, -2.7], [a * 0.31, top + 0.38, 0.95], [a * 0.31, top + 0.04, 0.95]], 0.016, false));
      for (const z of [-1.8, -0.85, 0.1]) k.add(s.trim, rod(0.014, 0.35, 'y', 8), a * 0.31, top + 0.21, z);
    }
    k.add(white, rod(0.27, 0.13, 'y', 28), 0, top + 0.1, -0.85).add(s.frame, rod(0.3, 0.035, 'y', 28), 0, top + 0.18, -0.85).add(s.pin, block(0.1, 0.03, 0.3, 0.01), 0, top + 0.21, -0.85);
    k.add(s.pin, pipe([[0, top - 0.02, 1.2], [0, top + 0.2, 1.2], [0, top + 0.22, 1.28], [0, top + 0.12, 1.32]], 0.03));
    // 後爬梯與固定座
    for (const x of [0.5, 0.84]) k.add(s.trim, pipe([[x, 1.0, rear - 0.13], [x, top + 0.02, rear - 0.13], [x * 0.75, top + 0.1, rear + 0.32]], 0.018, false));
    for (let i = 0; i < 6; i++) k.add(s.trim, rod(0.014, 0.34, 'x', 8), 0.67, 1.12 + i * 0.24, rear - 0.13);
    for (const x of [0.5, 0.84]) for (const h of [1.5, 2.15]) k.add(s.frame, block(0.04, 0.05, 0.28, 0.008), x, h, rear + 0.01);
    k.into(this.root);
  }

  /** 泵浦、水管、灑水桿與噴嘴 */
  private plumbing(s: Skin, { spray, halfWidth: hw, rear }: Params['tanker']) {
    const k = new Kit(), { y, r } = spray;
    // 泵浦在右側油箱後方,掛在縱樑上
    k.add(s.body, block(0.46, 0.42, 0.56, 0.05), 0.36 - hw, 0.8, -0.28).add(s.pin, rod(0.15, 0.12, 'x', 24), 0.1 - hw, 0.8, -0.28).add(s.frame, block(0.5, 0.1, 0.1, 0.015), -0.62, 0.96, -0.28);
    k.add(s.pin, pipe([[-0.72, 1.0, -0.28], [-0.62, 1.08, -0.42], [-0.6, 1.24, -0.5], [-0.6, 1.36, -0.5]], 0.055));
    k.add(s.pin, pipe([[-0.7, 0.86, -0.5], [-0.56, 0.84, -0.7], [-0.56, 0.84, -2.9], [-0.5, 0.9, r + 0.12], [-0.5, y, r + 0.02]], 0.045));
    // 灑水桿、吊架與噴嘴
    k.add(s.pin, rod(0.05, 2.26, 'x', 20), 0, y, r);
    for (const x of [-0.4, 0.4]) k.add(s.frame, block(0.07, 0.09, rear + 0.35 - r, 0.012), x, y, (rear + 0.35 + r) / 2);
    for (const [x, yaw] of NOZZLES) k.add(s.frame, rod(0.034, 0.1, 'z', 14).translate(0, 0, -0.07), x, y, r, { y: -(yaw * 180) / Math.PI }).add(s.chrome, block(0.09, 0.014, 0.05, 0.004).translate(0, 0, -0.12), x, y, r, { y: -(yaw * 180) / Math.PI });
    // 後方警示板與警示燈
    k.add(s.hazard, block(0.9, 0.16, 0.02, 0.006), -0.45, 1.2, rear + 0.16).add(s.frame, block(0.08, 0.3, 0.03, 0.008), -0.4, 1.08, rear + 0.19);
    k.add(s.trim, rod(0.06, 0.05, 'y', 16), -0.2, TANK.y + TANK.tall + 0.08, 0.98).add(s.amber, rod(0.05, 0.11, 'y', 16), -0.2, TANK.y + TANK.tall + 0.15, 0.98);
    k.into(this.root);
  }

  /** 駕駛艙視角時,外部艙殼換成內裝 */
  setInterior(inside: boolean) { this.cab.visible = !inside; this.interior.group.visible = inside; }

  update(s: TankerState) {
    this.root.position.set(s.x, s.y, s.z);
    this.root.rotation.set(-s.pitch, s.heading, s.roll, 'YXZ');
    this.wheels.update(s.steer, s.travel);
    this.spray.update(s.flow, this.cfg.spray.width, this.clock);
  }
}
