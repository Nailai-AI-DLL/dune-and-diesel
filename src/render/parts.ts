import * as THREE from 'three/webgpu';

export type P2 = [number, number];
export const mat = (color: number, roughness = 0.7, metalness = 0.1) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

/** 在手臂平面畫的側面輪廓,沿寬度拉伸;輸出 +Z 為長度方向、+Y 為上。 */
export function plate(outline: readonly P2[], width: number, material: THREE.Material, offset = 0) {
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y))),
    { depth: width, bevelEnabled: false });
  g.translate(0, 0, -width / 2 + offset);
  g.rotateY(-Math.PI / 2);
  return new THREE.Mesh(g, material);
}
export function box(w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  return mesh;
}

/** 土質顏色:沙、土、碎石、岩石之間漸變 */
const SOILS = [0xd0b187, 0xb39571, 0xa99a84, 0xa59c8f].map((c) => new THREE.Color(c));
export function soilColor(mix: number, out = new THREE.Color()) {
  const k = Math.min(2, Math.max(0, Math.floor(mix)));
  return out.copy(SOILS[k]).lerp(SOILS[k + 1], Math.min(1, mix - k));
}

/** 不規則的土塊形狀,半徑約 1 */
export function lump() {
  const g = new THREE.IcosahedronGeometry(1, 0), p = g.attributes.position;
  // 相同位置的頂點要一起移動,才不會裂開
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), v = Math.sin(x * 12.7 + y * 31.1 + z * 7.3) * 0.24 + 0.94;
    p.setXYZ(i, x * v, y * v, z * v);
  }
  g.computeVertexNormals();
  return g;
}

export const setBeam = (mesh: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) => {
  mesh.position.copy(a);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), b.clone().sub(a).normalize());
};

/** 油壓缸:固定長度的缸筒加上伸縮的活塞桿。 */
export class Cylinder {
  readonly group = new THREE.Group();
  private rod: THREE.Mesh;
  constructor(barrelLength: number, radius: number, barrel: THREE.Material, chrome: THREE.Material) {
    const g = new THREE.CylinderGeometry(radius, radius, barrelLength, 14).rotateX(Math.PI / 2).translate(0, 0, barrelLength / 2);
    this.rod = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.55, radius * 0.55, 1, 12).rotateX(Math.PI / 2).translate(0, 0, 0.5), chrome);
    this.group.add(new THREE.Mesh(g, barrel), this.rod);
  }
  set(a: THREE.Vector3, b: THREE.Vector3) {
    setBeam(this.group, a, b);
    this.rod.scale.z = a.distanceTo(b);
  }
}

const SHOES = 44;
/** 左右兩條履帶,履帶板沿環形路徑移動 */
export class TrackPair {
  readonly mesh: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  constructor(private x: number, private half: number, private radius: number, width: number, material: THREE.Material) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(width, 0.07, 0.19), material, SHOES * 2);
    this.mesh.frustumCulled = false;
  }
  /** 左右累計行走距離;前進時上緣向前 */
  update(left: number, right: number) {
    const { half, radius: r, m } = this, straight = 2 * half, arc = Math.PI * r, loop = 2 * straight + 2 * arc;
    [left, right].forEach((travel, side) => {
      for (let i = 0; i < SHOES; i++) {
        let d = ((((i / SHOES) * loop + travel) % loop) + loop) % loop, z: number, y: number, a: number;
        if (d < straight) { z = -half + d; y = r; a = 0; }
        else if ((d -= straight) < arc) { a = d / r; z = half + Math.sin(a) * r; y = Math.cos(a) * r; }
        else if ((d -= arc) < straight) { z = half - d; y = -r; a = Math.PI; }
        else { d -= straight; a = Math.PI + d / r; z = -half + Math.sin(a) * r; y = Math.cos(a) * r; }
        this.mesh.setMatrixAt(side * SHOES + i, m.makeRotationX(a).setPosition(side ? -this.x : this.x, y + r + 0.04, z));
      }
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
