import * as THREE from 'three/webgpu';
import { mix, smoothstep, uv } from 'three/tsl';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Block, Plan } from './cityPlan';
import { now } from './daylight';
import { Glows } from './glows';

const AMBER = new THREE.Color(0xffbe78), RED = new THREE.Color(0xff3420);
/** 貼在地上的一片光:u 為左右、v 為由近到遠;平均的圓形或往前散開的車燈 */
function pool(tint: number, strength: number, beam: boolean) {
  const m = new THREE.MeshBasicNodeMaterial({ color: tint, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 }), p = uv();
  const round = smoothstep(0.5, 0, p.sub(0.5).length()), wide = mix(0.16, 0.5, p.y), ahead = smoothstep(wide, wide.mul(0.2), p.x.sub(0.5).abs()).mul(smoothstep(0, 0.12, p.y)).mul(smoothstep(1, 0.1, p.y));
  m.opacityNode = (beam ? ahead : round.pow(1.6)).mul(strength).mul(now.lamps);
  return m;
}
const flat = (w: number, d: number, z = 0) => new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).rotateY(Math.PI).translate(0, 0.07, z);

/** 都市夜裡才有的東西:路燈的光、車燈、高樓頂的警示燈。白天整組不畫。 */
export class CityNight {
  readonly group = new THREE.Group();
  private heads: THREE.InstancedMesh; private beams: THREE.InstancedMesh; private warn: Glows; private tops: THREE.Vector3[] = [];

  constructor(plan: Plan, lamps: readonly { x: number; z: number; dir: number }[], cars: number) {
    const spots = new THREE.InstancedMesh(flat(24, 24), pool(0xffb468, 0.34, false), lamps.length), m = new THREE.Matrix4(), bulbs = new Glows(lamps.length);
    lamps.forEach(({ x, z, dir }, i) => {
      // 燈頭從燈桿往車道伸出 2.5 公尺
      const hx = x + Math.sin(dir) * 2.5, hz = z + Math.cos(dir) * 2.5;
      spots.setMatrixAt(i, m.makeTranslation(hx, 0, hz)); bulbs.set(i, hx, 8.8, hz, 2.2, AMBER, 1.5);
    });
    bulbs.commit();
    const lamp = (x: number, y: number, z: number, w: number, tint: number, k: number) => { const g = new THREE.BoxGeometry(w, 0.16, 0.1).translate(x, y, z), c = new THREE.Color(tint).multiplyScalar(k); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).map((_, i) => [c.r, c.g, c.b][i % 3]), 3)); return g; };
    this.heads = new THREE.InstancedMesh(mergeGeometries([-0.62, 0.62].flatMap((x) => [lamp(x, 0.68, 2.15, 0.38, 0xfff2d8, 4), lamp(x, 0.8, -2.19, 0.36, 0xff2a18, 1.8)])), new THREE.MeshBasicMaterial({ vertexColors: true }), cars);
    this.beams = new THREE.InstancedMesh(flat(6, 13, 8.6), pool(0xfff0d4, 0.4, true), cars);
    // 較高的樓頂與塔吊頂端
    const high = (b: Block) => b.y + b.h > 75 && b.w > 0.5 && !plan.parts.some((o) => o !== b && Math.abs(o.x - b.x) < 3 && Math.abs(o.z - b.z) < 3 && o.y + o.h > b.y + b.h + 0.1);
    for (const b of plan.parts) if (high(b)) this.tops.push(new THREE.Vector3(b.x, b.y + b.h + 0.6, b.z));
    for (const c of plan.cranes) this.tops.push(new THREE.Vector3(c.x, c.h + 9.5, c.z));
    this.warn = new Glows(this.tops.length);
    for (const o of [spots, this.heads, this.beams]) o.frustumCulled = false;
    this.group.add(spots, bulbs.mesh, this.heads, this.beams, this.warn.mesh);
    this.group.visible = false; this.blink(0);
  }
  /** 車燈跟著第 i 輛車 */
  car(i: number, m: THREE.Matrix4) { this.heads.setMatrixAt(i, m); this.beams.setMatrixAt(i, m); }
  moved() { this.heads.instanceMatrix.needsUpdate = this.beams.instanceMatrix.needsUpdate = true; }
  /** 警示燈緩慢明滅,各棟不同步;不閃爍 */
  blink(time: number) {
    this.tops.forEach((p, i) => this.warn.set(i, p.x, p.y, p.z, 1.6 + Math.hypot(p.x, p.z) * 0.006, RED, 0.5 + 0.9 * (0.5 + 0.5 * Math.sin(time * 1.6 + i * 1.7)) ** 2));
    this.warn.commit();
  }
}
