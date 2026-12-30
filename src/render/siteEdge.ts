import * as THREE from 'three/webgpu';
import { abs, color, float, mix, mod, normalWorldGeometry, normalize, positionWorld, smoothstep, sin, step, vec3, vec4, cameraViewMatrix } from 'three/tsl';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { boxes, painted, scatter } from './cityParts';
import { EDGE } from './cityPlan';
import { groundMaterial } from './groundMaterial';
import { seeded } from './textures';

const HEIGHT = 2.5;
/** 沿邊放置的物件;鏡頭退到該側場邊外時整組隱藏,才不會擋住機具 */
type Place = { x: number; z: number; dir?: number };
/** 工地邊界:可操作範圍外的裸土、護欄、圍籬、臨時辦公室與照明燈 */
export function siteEdge(half: number) {
  const group = new THREE.Group(), fence = half + EDGE.fence, solid = painted(0.85, 0.05), random = seeded(11);
  const square = (h: number) => [[-h, -h], [h, -h], [h, h], [-h, h]].map(([x, y]) => new THREE.Vector2(x, y));

  // 場地邊緣到圍籬之間的地面,與場內同一種材質
  const shape = new THREE.Shape(square(fence));
  shape.holes.push(new THREE.Path(square(half)));
  const g = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), n = g.attributes.position.count;
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  g.setAttribute('ground', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
  const strip = new THREE.Mesh(g, groundMaterial());
  strip.receiveShadow = true;
  group.add(strip);

  // 圍籬只有朝內的一面;鏡頭退到圍籬外時自然看不到,不會擋住視線
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0.15 }), p = positionWorld, along = mix(p.x, p.z, step(0.5, abs(normalWorldGeometry.x)));
  const wave = sin(along.mul(Math.PI * 2 / 0.32)).mul(0.35), tangent = vec3(abs(normalWorldGeometry.z), 0, abs(normalWorldGeometry.x));
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(normalWorldGeometry.add(tangent.mul(wave))), 0)).xyz);
  const seam = smoothstep(0.03, 0.06, abs(mod(along, 3).sub(1.5))), stripe = step(1.75, p.y).mul(step(p.y, 2.2));
  m.colorNode = mix(mix(color(0xe4dfd2), color(0x4f7286), stripe).mul(seam.mul(0.45).add(0.55)), color(0xc4ab88), smoothstep(0.7, 0, p.y).mul(0.7)).mul(float(1));
  for (let k = 0; k < 4; k++) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(fence * 2, HEIGHT).translate(0, HEIGHT / 2, -fence), m);
    wall.rotation.y = (k * Math.PI) / 2;
    group.add(wall);
  }

  // 混凝土護欄標出可操作範圍
  const profile = new THREE.Shape([[-0.32, 0], [0.32, 0], [0.32, 0.12], [0.14, 0.38], [0.1, 0.85], [-0.1, 0.85], [-0.14, 0.38], [-0.32, 0.12]].map(([x, y]) => new THREE.Vector2(x, y)));
  const rail = new THREE.ExtrudeGeometry(profile, { depth: 2.9, bevelEnabled: false }).translate(0, 0, -1.45).rotateY(Math.PI / 2), at = half + EDGE.barrier, spots = [];
  for (let k = 0; k < 4; k++) for (let t = -at + 1.6; t < at - 1; t += 3.05) {
    const a = (k * Math.PI) / 2, jog = (random() - 0.5) * 0.16;
    spots.push({ x: Math.cos(a) * t + Math.sin(a) * (at + jog), z: -Math.sin(a) * t + Math.cos(a) * (at + jog), dir: a + (random() - 0.5) * 0.05 });
  }
  const barrier = scatter(rail, new THREE.MeshStandardMaterial({ color: 0xb8b0a0, roughness: 0.95 }), spots);

  // 臨時辦公室:兩層貨櫃屋,門窗朝場內(+Z)
  const cabin = (y: number, tint: number) => {
    const out = [boxes(6, 2.6, 2.4, 0, y + 1.35, 0, tint), boxes(6.1, 0.14, 2.5, 0, y + 0.07, 0, 0x55585a), boxes(6.1, 0.14, 2.5, 0, y + 2.68, 0, 0x55585a), boxes(0.85, 2, 0.06, -2, y + 1.1, 1.21, 0x7e8486)];
    for (const x of [-0.4, 1.6]) out.push(boxes(1.25, 0.95, 0.06, x, y + 1.6, 1.21, 0x26333b), boxes(1.4, 0.08, 0.12, x, y + 1.08, 1.23, 0xf0ede4));
    return out;
  };
  // 二樓走道接到樓梯頂端,樓梯沿走道方向往下到地面
  const slope = Math.atan2(2.82, 3.3), run = Math.hypot(2.82, 3.3), yellow = 0xd9a22b, stair = new THREE.Euler(0, 0, -slope);
  const office = mergeGeometries([...cabin(0, 0xe6e1d5), ...cabin(2.8, 0xd9d4c6), boxes(6.2, 0.08, 1, 0, 2.82, 1.7, 0x6b6e70), boxes(6.2, 0.06, 0.06, 0, 3.85, 2.18, yellow),
    ...[-3.05, -1.5, 0, 1.5, 3.05].flatMap((x) => [boxes(0.06, 1.05, 0.06, x, 3.35, 2.18, yellow), boxes(0.08, 2.8, 0.08, x, 1.4, 2.12, 0x6b6e70)]),
    boxes(run, 0.1, 0.9, 4.75, 1.41, 1.7, 0x6b6e70, stair), boxes(run, 0.06, 0.06, 4.75, 2.44, 2.18, yellow, stair), ...[0.2, 0.5, 0.8].map((t) => boxes(0.06, 1.05, 0.06, 3.1 + 3.3 * t, 2.82 * (1 - t) + 0.5, 2.18, yellow))]);
  const line = half + 4.6, props: THREE.InstancedMesh[] = [], sides: { mesh: THREE.Object3D; x: number; z: number }[] = [];
  /** 依所在的邊分組擺放 */
  const along4 = (g: THREE.BufferGeometry, material: THREE.Material, places: Place[]) => {
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const here = places.filter((s) => (x ? s.x * x : s.z * z) === line);
      if (!here.length) continue;
      const mesh = scatter(g, material, here);
      props.push(mesh); sides.push({ mesh, x, z });
    }
  };
  const offices = [{ x: -24, z: line, dir: Math.PI }, { x: -35, z: line, dir: Math.PI }, { x: line, z: 12, dir: -Math.PI / 2 }, { x: -line, z: -20, dir: Math.PI / 2 }, { x: 8, z: -line }];
  along4(office, solid, offices);
  // 夜裡辦公室有幾扇窗亮著;跟著所在那一側一起隱藏
  const lit = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc987).multiplyScalar(0.9) }), before = props.length;
  along4(mergeGeometries([[-0.4, 0], [1.6, 0], [1.6, 2.8]].map(([x, y]) => new THREE.PlaneGeometry(1.15, 0.85).translate(x, y + 1.6, 1.245))), lit, offices);
  const windows = props.splice(before); let night = false;

  // 建材堆:鋼管、棧板
  const pipes: THREE.BufferGeometry[] = [];
  for (const [y, k] of [[0.3, 5], [0.82, 4], [1.34, 3]]) for (let i = 0; i < k; i++) pipes.push(new THREE.CylinderGeometry(0.3, 0.3, 6, 14, 1, true).rotateZ(Math.PI / 2).translate(0, y, (i - (k - 1) / 2) * 0.6));
  along4(mergeGeometries(pipes), new THREE.MeshStandardMaterial({ color: 0x8b8f8c, roughness: 0.7, metalness: 0.2, side: THREE.DoubleSide }), [{ x: 26, z: line }, { x: 34, z: line }, { x: -line, z: 14, dir: Math.PI / 2 }, { x: line, z: -24, dir: Math.PI / 2 }]);
  along4(mergeGeometries([boxes(1.4, 0.14, 1.1, 0, 0.07, 0, 0x9c7a4c), boxes(1.25, 0.9, 1, 0, 0.6, 0, 0xc2b08c)]), solid, Array.from({ length: 16 }, (_, i) => ({ x: (i % 8) * 1.7 + (i < 8 ? -8 : 0) - (i < 8 ? 0 : line), z: i < 8 ? line : 24, dir: (random() - 0.5) * 0.2 })).map((s, i) => (i < 8 ? s : { x: -line, z: 24 + (i % 8) * 1.7, dir: s.dir })));

  const mast = scatter(mergeGeometries([boxes(1.1, 0.7, 1.6, 0, 0.45, 0, 0xd9a22b), boxes(0.14, 9, 0.14, 0, 4.8, 0, 0x8d8c88), boxes(2.2, 0.1, 0.1, 0, 9.2, 0, 0x8d8c88), ...[-0.85, -0.28, 0.28, 0.85].map((x) => boxes(0.42, 0.36, 0.2, x, 9.4, 0.1, 0xe9e6dc))]), solid,
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => ({ x: x * line, z: z * line, dir: Math.atan2(-x, -z) })));
  for (const mesh of [barrier, mast, ...props]) { mesh.castShadow = mesh.receiveShadow = true; group.add(mesh); }
  const update = (camera: THREE.Camera) => { for (const s of sides) s.mesh.visible = camera.position.x * s.x + camera.position.z * s.z < half + 1 && (night || !windows.includes(s.mesh as THREE.InstancedMesh)); };
  const setTime = (late: boolean) => { night = late; for (const w of windows) w.visible = late; };
  group.add(...windows); setTime(false);
  return { group, update, setTime };
}
