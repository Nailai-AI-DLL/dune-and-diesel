import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import { t } from '../i18n';
import type { BreakerState } from '../sim/breaker';
import type { ExcavatorState } from '../sim/excavator';
import { ExcavatorModel } from './excavatorModel';
import type { Skin } from './machineFittings';
import { block, Hoses, Kit, rod, slab, soften, turned } from './machineParts';
import type { P2 } from './parts';

/** 鋼釺露出錘身的位置(沿工具方向,公尺) */
const NOSE = 1.52;
/** 每敲一下鋼釺前後移動的距離 */
const THROW = 0.07;

/** 破碎錘:與挖土機相同的機身,小臂前端換成液壓破碎錘。 */
export class BreakerModel extends ExcavatorModel {
  declare private chisel: THREE.Group;
  declare private feed: Hoses;

  constructor(cfg: Params['breaker'], dig: Params['dig']) {
    super(cfg, dig, (s) => {
      const b = s as BreakerState, on = b.power > 0.3;
      return { mode: on ? t('cab.hammer') : null, lamp: on && b.touching, amount: { label: t('cab.crack'), value: b.crack, full: 1, text: `${Math.round(b.crack * 100)}%` } };
    });
    this.turret.add(this.feed.mesh);
  }

  /** 夾板、錘身、鋼釺。z 為鋼釺方向,y 朝背面;釺尖在模擬所用的位置 */
  protected override front(s: Skin) {
    const k = new Kit(), L = this.cfg.bucketLength;
    // 接小臂與連桿的夾座
    const ear: P2[] = soften([[-0.13, -0.1], [-0.12, 0.46], [0.16, 0.5], [0.46, 0.34], [0.46, -0.24], [0.12, -0.2]], 0.07);
    for (const x of [-0.225, 0.225]) k.add(s.steel, slab(ear, 0.05, 0.012), x);
    k.add(s.pin, rod(0.06, 0.56, 'x')).add(s.pin, rod(0.05, 0.54, 'x'), 0, 0.38, 0.05).add(s.dark, block(0.5, 0.6, 0.07, 0.015), 0, 0.05, 0.44);
    // 兩片側板夾住錘身,下端收窄;板上的減重孔露出裡面的錘身
    const cheek = soften([[0.42, -0.27], [0.42, 0.3], [1.18, 0.3], [1.44, 0.17], [1.44, -0.17], [1.18, -0.27]], 0.06);
    const slot = (a: number, b: number) => soften([[a, -0.1], [a, 0.13], [b, 0.13], [b, -0.1]], 0.05).reverse();
    for (const x of [-0.245, 0.245]) k.add(s.arm, slab(cheek, 0.05, 0.012, [slot(0.6, 0.78), slot(0.92, 1.1)]), x);
    k.add(s.dark, block(0.42, 0.44, 0.86, 0.03), 0, 0.015, 0.88).add(s.dark, block(0.36, 0.3, 0.2, 0.03), 0, 0, 1.36);
    // 貫穿螺栓、耐磨條、橫向加強筋
    for (const x of [-1, 1]) {
      for (const [z, y] of [[0.53, 0.2], [0.53, -0.18], [0.85, 0.22], [0.85, -0.19], [1.17, 0.2], [1.17, -0.18], [1.36, 0.09], [1.36, -0.09]]) k.add(s.pin, rod(0.028, 0.04, 'x', 6), x * 0.28, y, z);
      k.add(s.steel, block(0.02, 0.05, 0.72, 0.008), x * 0.275, 0.262, 0.82).add(s.steel, block(0.02, 0.05, 0.72, 0.008), x * 0.275, -0.232, 0.82);
    }
    for (const z of [0.62, 0.84, 1.06]) k.add(s.steel, block(0.44, 0.03, 0.05, 0.008), 0, -0.24, z).add(s.steel, block(0.44, 0.03, 0.05, 0.008), 0, 0.27, z);
    k.add(s.hazard, block(0.34, 0.02, 0.14, 0.006), 0, 0.3, 0.52).add(s.dark, rod(0.05, 0.13, 'y', 16), -0.11, 0.285, 0.72).add(s.dark, rod(0.05, 0.13, 'y', 16), 0.11, 0.285, 0.72);
    k.add(s.dark, rod(0.036, 0.46, 'x', 12), 0, 0.34, 0.72);
    // 鋼釺套筒
    k.add(s.steel, turned([[0.09, 0], [0.155, 0.01], [0.165, 0.05], [0.16, 0.12], [0.12, 0.15], [0.09, 0.15]]), 0, 0, 1.42, { y: -90 });
    k.into(this.bucket);
    this.chisel = new THREE.Group();
    const n = L - NOSE + 0.12;
    new Kit().add(s.steel, turned([[0, 0], [0.078, 0], [0.08, 0.05], [0.08, n - 0.3], [0.066, n - 0.2], [0.018, n - 0.01], [0, n]]), 0, 0, 0, { y: -90 })
      .add(s.dark, rod(0.084, 0.03, 'z', 24), 0, 0, 0.2).into(this.chisel);
    this.chisel.position.z = NOSE - 0.12;
    this.bucket.add(this.chisel);
    this.feed = new Hoses([-0.2, 0.2], 0.024, s.rubber);
    this.feed.mesh.name = 'feedHoses';
  }

  override update(s: ExcavatorState) {
    super.update(s);
    const b = s as BreakerState, S = this.cfg.stickLength, beat = b.strokes % 1;
    // 打下去很快,彈回較慢;沒頂著地面時幅度小
    const kick = b.power * THROW * (beat < 0.25 ? 1 - beat / 0.25 : (beat - 0.25) / 0.75);
    this.chisel.position.z = NOSE - 0.12 - kick * (b.touching ? 1 : 0.5);
    this.feed.around(this.on(this.armEnd, S, 0), this.on(this.armEnd, S - 0.82, 0.12), this.on(this.bucket, 0.72, 0.36), 0.62);
  }
}
