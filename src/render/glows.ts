import * as THREE from 'three/webgpu';
import { attribute, cameraProjectionMatrix, cameraViewMatrix, smoothstep, vec4 } from 'three/tsl';

/** 燈頭的光暈:永遠面向鏡頭的柔邊亮點,全部合成一次繪製 */
export class Glows {
  readonly mesh: THREE.Mesh;
  private center: THREE.BufferAttribute; private shine: THREE.BufferAttribute;
  constructor(readonly count: number) {
    const g = new THREE.BufferGeometry(), corner = new Float32Array(count * 8), index: number[] = [];
    for (let i = 0; i < count; i++) { corner.set([-1, -1, 1, -1, 1, 1, -1, 1], i * 8); const k = i * 4; index.push(k, k + 1, k + 2, k, k + 2, k + 3); }
    this.center = new THREE.BufferAttribute(new Float32Array(count * 12), 3); this.shine = new THREE.BufferAttribute(new Float32Array(count * 16), 4);
    g.setAttribute('position', this.center); g.setAttribute('shine', this.shine); g.setAttribute('corner', new THREE.BufferAttribute(corner, 2)); g.setIndex(index);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }), at = attribute<'vec2'>('corner', 'vec2'), look = attribute<'vec4'>('shine', 'vec4');
    // 往鏡頭方向移一點,才不會被自己的燈殼切掉
    const seen = cameraViewMatrix.mul(vec4(attribute<'vec3'>('position', 'vec3'), 1));
    m.vertexNode = cameraProjectionMatrix.mul(seen.add(vec4(at.mul(look.w), look.w.mul(0.3).min(0.5), 0)));
    const far = at.toVarying().length().toVar(), soft = smoothstep(1, 0, far);
    m.colorNode = look.xyz.toVarying().mul(soft.pow(4).mul(0.55).add(smoothstep(0.2, 0.08, far)));
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 4; this.mesh.raycast = () => {};
  }
  set(i: number, x: number, y: number, z: number, size: number, color: THREE.Color, k = 1) {
    for (let n = i * 4; n < i * 4 + 4; n++) { this.center.setXYZ(n, x, y, z); this.shine.setXYZW(n, color.r * k, color.g * k, color.b * k, size); }
  }
  commit() { this.center.needsUpdate = this.shine.needsUpdate = true; }
}
