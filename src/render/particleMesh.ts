import * as THREE from 'three/webgpu';
import { cameraFar, cameraNear, instancedDynamicBufferAttribute, linearDepth, texture, viewportLinearDepth } from 'three/tsl';
import type { Grain, Particles } from '../feel/particles';
import { lump, soilColor } from './parts';
import { now } from './daylight';
import { reach } from './workLights';
import { seeded } from './textures';

/** 邊緣不規則的塵團:許多小柔邊圓疊在一起,邊界淡到完全透明 */
function cloudTexture() {
  const size = 128, c = document.createElement('canvas'), random = seeded(3);
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 46; i++) {
    const a = random() * Math.PI * 2, far = Math.sqrt(random()) * 34, r = 12 + random() * 16, x = 64 + Math.cos(a) * far, y = 64 + Math.sin(a) * far, d = g.createRadialGradient(x, y, 0, x, y, r);
    d.addColorStop(0, 'rgba(255,255,255,.2)'); d.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = d; g.fillRect(0, 0, size, size);
  }
  return new THREE.CanvasTexture(c);
}
/** 揚起的細塵比土本身亮且淡 */
const MIST = new THREE.Color(0xe6ecee);
const PALE = new THREE.Color(0xf0dfc2);

/**
 * 塵土為永遠面向鏡頭的柔邊塵團,碎土為小石塊。
 * 塵團大面積重疊時最吃顯示卡,因此數量少而濃、不算霧、形狀貼合可見範圍;調整時用整車卸土測試。
 */
export class ParticleMesh {
  readonly group = new THREE.Group();
  private dust: THREE.InstancedMesh;
  private crumbs: THREE.InstancedMesh;
  /** 濃度與邊緣柔化(1 除以淡出距離) */ private look: THREE.InstancedBufferAttribute;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private roll = new THREE.Quaternion(); private e = new THREE.Euler();
  private at = new THREE.Vector3(); private scale = new THREE.Vector3(); private z = new THREE.Vector3(0, 0, 1); private c = new THREE.Color();

  constructor(private p: Particles) {
    const max = p.maxDust + p.maxHaze;
    this.look = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2);
    const cloud = new THREE.MeshBasicNodeMaterial({ color: 0xffffff, transparent: true, depthWrite: false, fog: false }), look = instancedDynamicBufferAttribute<'vec2'>(this.look, 'vec2');
    // 靠近後方物體時逐漸淡出,才不會切出生硬的邊
    const gap = viewportLinearDepth.sub(linearDepth()).mul(cameraFar.sub(cameraNear)).mul(look.y).clamp(0, 1);
    cloud.opacityNode = texture(cloudTexture()).a.mul(look.x).mul(gap);
    this.dust = new THREE.InstancedMesh(new THREE.CircleGeometry(0.5, 9), cloud, max);
    this.dust.renderOrder = 5;
    this.crumbs = new THREE.InstancedMesh(lump(), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }), p.maxCrumbs);
    this.crumbs.receiveShadow = true;
    for (const mesh of [this.dust, this.crumbs]) {
      mesh.frustumCulled = false; mesh.count = 0; this.group.add(mesh);
      // 先建立逐顆顏色,預編譯的材質才會包含它
      for (let i = 0; i < mesh.instanceMatrix.count; i++) mesh.setColorAt(i, soilColor(1, this.c));
    }
  }

  /** 進場前先各顯示一個看不見的,讓著色器提早編譯,第一次揚塵時才不會停頓 */
  warm() { for (const mesh of [this.dust, this.crumbs]) { mesh.count = 1; mesh.setMatrixAt(0, this.m.makeScale(0, 0, 0)); } }

  /** 塵團不受場景光照,夜裡逐顆算出它在燈光裡有多亮 */
  private shade(d: Grain, lights: readonly THREE.SpotLight[]) {
    const t = now.tint.value; let k = 0; for (const s of lights) k += reach(s, d.x, d.y, d.z);
    k = Math.min(1.1, k * 0.16); this.c.setRGB(this.c.r * (t.x + k), this.c.g * (t.y + k * 0.9), this.c.b * (t.z + k * 0.75));
    return this.c;
  }

  /** lights 為夜裡亮著的工作燈;白天為 null */
  update(camera: THREE.Camera, lights: readonly THREE.SpotLight[] | null = null) {
    const { dust, haze, crumbs } = this.p;
    const put = (d: Grain, i: number, grow: number, wide: number) => {
      const t = d.age / d.life, size = d.size * (1 + grow * t), dist = this.at.set(d.x, d.y, d.z).distanceTo(camera.position);
      this.roll.setFromAxisAngle(this.z, wide > 1 ? d.spin * 0.3 : d.turn + d.spin * d.age);
      this.dust.setMatrixAt(i, this.m.compose(this.at, this.q.copy(camera.quaternion).multiply(this.roll), this.scale.set(size * wide, size, 1)));
      // 快速浮現、慢慢淡出;貼近鏡頭時淡掉,不遮視線
      const near = 1.5 + d.size * 0.6, fade = wide > 1 ? Math.sin(Math.PI * t) : Math.min(1, t * 10) * (1 - t) ** 1.5;
      this.look.setXY(i, d.alpha * fade * Math.min(1, Math.max(0, (dist - near) / (2 + d.size))), 1 / Math.max(0.8, d.size * 0.35));
      this.dust.setColorAt(i, d.water ? MIST : soilColor(d.mix, this.c).lerp(PALE, d.pale).multiplyScalar(0.86 + 0.28 * Math.min(0.5, d.pale)));
      if (lights) { if (d.water) this.c.copy(MIST); this.dust.setColorAt(i, this.shade(d, lights)); }
    };
    dust.forEach((d, i) => put(d, i, 1.5, 1));
    haze.forEach((d, i) => put(d, dust.length + i, 0.7, 2.1));
    crumbs.forEach((c, i) => {
      const r = c.size * Math.min(1, (c.life - c.age) * 4);
      // 滾動角度與走過的距離相符,大塊滾得慢
      this.q.setFromEuler(this.e.set(c.z / c.size + c.turn, c.turn * 3, -c.x / c.size));
      this.crumbs.setMatrixAt(i, this.m.compose(this.at.set(c.x, c.y + r * 0.45, c.z), this.q, this.scale.set(r, r * 0.8, r)));
      this.crumbs.setColorAt(i, soilColor(c.mix, this.c).multiplyScalar(0.95 + (c.turn % 1) * 0.25));
    });
    this.dust.count = dust.length + haze.length; this.crumbs.count = crumbs.length;
    if (this.dust.count) { this.dust.instanceMatrix.needsUpdate = this.look.needsUpdate = true; this.dust.instanceColor!.needsUpdate = true; }
    if (crumbs.length) { this.crumbs.instanceMatrix.needsUpdate = true; this.crumbs.instanceColor!.needsUpdate = true; }
  }
}
