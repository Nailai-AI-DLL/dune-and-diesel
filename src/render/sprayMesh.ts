import * as THREE from 'three/webgpu';
import { attribute, float, mix, smoothstep, texture, uniform, vec2, vec3 } from 'three/tsl';
import type { Params } from '../config/params';
import { now } from './daylight';
import { detailTextures, streakTexture } from './textures';

/** 噴嘴:左右位置、水扇朝向(0 為正後方,+ 往左)、水扇半角、水速(公尺/秒) */
export const NOZZLES = [[0, 0, 0.8, 2.7], [0.55, 0.3, 0.75, 2.9], [-0.55, -0.3, 0.75, 2.9], [1.05, 0.85, 0.6, 3.9], [-1.05, -0.85, 0.6, 3.9]] as const;
/** 上列噴嘴涵蓋的寬度(公尺) */
const WIDTH = 6.5;
const ACROSS = 14, ALONG = 10, RISE = 1.6, FALL = 9.8, /** 水在空中的秒數,比落到平地略久,車後較低時不會懸空 */ AIR = 0.76;

/** 灑水車後方的水扇:每個噴嘴噴出一片往外散開、沿拋物線落地的水。原點與車身相同。 */
export class SprayMesh {
  readonly mesh: THREE.Mesh;
  private flow = uniform(0); private clock = uniform(0); private wide = uniform(1);

  constructor({ spray }: Params['tanker']) {
    const at: number[] = [], out: number[] = [], sheet: number[] = [], index: number[] = [];
    NOZZLES.forEach(([x, yaw, half, speed], n) => {
      const first = at.length / 3;
      for (let j = 0; j <= ALONG; j++) for (let i = 0; i <= ACROSS; i++) {
        const u = i / ACROSS, a = yaw + (u * 2 - 1) * half;
        at.push(x, spray.y, spray.r); out.push(Math.sin(a) * speed, RISE, -Math.cos(a) * speed); sheet.push(u, j / ALONG, n);
        if (i < ACROSS && j < ALONG) { const p = first + j * (ACROSS + 1) + i; index.push(p, p + 1, p + ACROSS + 1, p + 1, p + ACROSS + 2, p + ACROSS + 1); }
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); // 屬性不可取名 out:那是 WebGL2 著色器的保留字,水會整片消失
    g.setAttribute('jet', new THREE.Float32BufferAttribute(out, 3)); g.setAttribute('sheet', new THREE.Float32BufferAttribute(sheet, 3));
    g.setIndex(index);
    const { flow, clock, wide: spread } = this, s = attribute<'vec3'>('sheet', 'vec3'), v = attribute<'vec3'>('jet', 'vec3'), time = s.y.mul(AIR);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    // 水壓不足時噴得較近
    m.positionNode = attribute<'vec3'>('position', 'vec3').mul(vec3(spread.min(1), 1, 1)).add(v.mul(vec3(flow.mul(0.6).add(0.4).mul(spread), flow, flow.mul(0.6).add(0.4))).mul(time)).sub(vec3(0, time.mul(time).mul(FALL / 2), 0));
    // 越往外水絲越散,最後成為水滴
    const run = s.y.sub(clock.mul(1.7)), wide = s.x.add(s.z.mul(0.37));
    const strand = texture(streakTexture(), vec2(run.mul(0.35), wide.mul(1.3))).r, drops = texture(detailTextures().sand, vec2(wide.mul(1.1), run.mul(0.7))).b;
    const body = mix(strand.mul(0.6).add(0.32), smoothstep(0.3, 0.62, drops).mul(strand.mul(0.8).add(0.35)), smoothstep(0.15, 0.95, s.y));
    const side = smoothstep(0, 0.18, s.x).mul(smoothstep(1, 0.82, s.x));
    m.colorNode = vec3(0.86, 0.91, 0.95).mul(now.tint.mul(1.6).min(1));
    m.opacityNode = body.mul(side).mul(mix(float(0.9), float(0.75), s.y)).mul(smoothstep(0, 0.35, flow)).mul(smoothstep(1, 0.9, s.y)).clamp(0, 1);
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 4; this.mesh.visible = false;
  }
  /** width 為灑水寬度設定,水扇跟著變寬 */
  update(flow: number, width: number, clock: number) { this.wide.value = width / WIDTH; this.mesh.visible = flow > 0.01; this.flow.value = flow; this.clock.value = clock % 1000; }
}
