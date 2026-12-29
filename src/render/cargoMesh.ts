import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import { rise, shapeOf, type Cargo } from '../sim/cargo';
import { finish } from './machinePaint';
import { tidy } from './machineParts';
import { type P2 } from './parts';

/** 水管、鋼梁,以及吊著時的兩條吊索 */
export class CargoMesh {
  readonly group = new THREE.Group();
  private kinds: THREE.InstancedMesh[]; private legs: THREE.InstancedMesh; private loops: THREE.InstancedMesh[];
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private one = new THREE.Vector3(1, 1, 1);

  constructor(private p: Params, items: readonly Cargo[]) {
    const { pipe, beam } = p.cargo, R = pipe.radius, L = pipe.half, half = beam.flat + beam.radius, tall = rise(beam);
    // 水管:中空、兩端倒角,一端是較厚的承口
    const wall: P2[] = [[R - 0.07, -L], [R - 0.015, -L], [R, -L + 0.02], [R, L - 0.02], [R - 0.015, L], [R - 0.07, L], [R - 0.07, -L]];
    const tube = tidy(new THREE.LatheGeometry(wall.map(([r, y]) => new THREE.Vector2(r, y)), 40).rotateX(Math.PI / 2), () => 0);
    // 鋼梁:H 形斷面,倒角極小
    const w = half, t = 0.045, web = 0.03, ring: P2[] = [[-w, -tall], [w, -tall], [w, -tall + t], [web, -tall + t], [web, tall - t], [w, tall - t], [w, tall], [-w, tall], [-w, tall - t], [-web, tall - t], [-web, -tall + t], [-w, -tall + t]];
    const bar = tidy(new THREE.ExtrudeGeometry(new THREE.Shape(ring.map(([x, y]) => new THREE.Vector2(x, y))), { depth: beam.half * 2, bevelEnabled: false }).translate(0, 0, -beam.half), () => 0);
    const looks = [finish({ color: 0x56808f, roughness: 0.55, bare: 0x7b5a41, wear: 0.5, dust: 0.5, even: true, repeated: true }), finish({ color: 0x8c4630, roughness: 0.7, bare: 0x5d4a40, wear: 0.5, dust: 0.45, even: true, repeated: true })];
    this.kinds = [tube, bar].map((g, i) => new THREE.InstancedMesh(g, looks[i], items.filter((c) => c.kind === i).length));
    const strap = new THREE.MeshStandardMaterial({ color: 0xc9a13a, roughness: 0.85 });
    this.legs = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.022, 0.022, 1, 8).rotateX(Math.PI / 2).translate(0, 0, 0.5), strap, 2);
    const box = new THREE.ExtrudeGeometry(new THREE.Shape([[-half - 0.02, -tall - 0.02], [half + 0.02, -tall - 0.02], [half + 0.02, tall + 0.02], [-half - 0.02, tall + 0.02]].map(([x, y]) => new THREE.Vector2(x, y))), { depth: 0.07, bevelEnabled: false }).translate(0, 0, -0.035);
    this.loops = [new THREE.CylinderGeometry(R + 0.015, R + 0.015, 0.07, 32, 1, true).rotateX(Math.PI / 2), box].map((g) => new THREE.InstancedMesh(g, strap, 2));
    for (const o of [...this.kinds, this.legs, ...this.loops]) { o.castShadow = o.receiveShadow = true; o.frustumCulled = false; this.group.add(o); }
  }

  update(items: readonly Cargo[], held: number, hook: { x: number; y: number; z: number }) {
    const next = [0, 0], turn = (c: Cargo) => this.q.setFromEuler(new THREE.Euler(-Math.atan(c.slope), c.heading, 0, 'YXZ'));
    for (const c of items) this.kinds[c.kind].setMatrixAt(next[c.kind]++, this.m.compose(new THREE.Vector3(c.x, c.y, c.z), turn(c), this.one));
    for (const k of this.kinds) k.instanceMatrix.needsUpdate = true;
    const c = items[held];
    this.legs.visible = !!c; this.loops.forEach((l, i) => { l.visible = c?.kind === i; });
    if (!c) return;
    const a = shapeOf(c, this.p), top = new THREE.Vector3(hook.x, hook.y, hook.z), at = turn(c).clone(), Z = new THREE.Vector3(0, 0, 1);
    [-1, 1].forEach((side, i) => {
      const s = side * a.half * 0.42, mid = new THREE.Vector3(0, 0, s).applyQuaternion(at).add(c), end = new THREE.Vector3(0, rise(a), s).applyQuaternion(at).add(c), d = end.clone().sub(top), long = d.length();
      this.loops[c.kind].setMatrixAt(i, this.m.compose(mid, at, this.one));
      this.legs.setMatrixAt(i, this.m.compose(top, new THREE.Quaternion().setFromUnitVectors(Z, d.divideScalar(long || 1)), new THREE.Vector3(1, 1, long)));
    });
    this.legs.instanceMatrix.needsUpdate = this.loops[c.kind].instanceMatrix.needsUpdate = true;
  }
}
