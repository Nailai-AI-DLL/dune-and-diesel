import * as THREE from 'three/webgpu';
import { Glows } from './glows';
import type { Look } from './daylight';

/** 機具外觀用的燈面材質;以它找出每台機具的燈在哪裡 */
export const LAMP = 'lamp';
const WARM = new THREE.Color(0xffe3b5), COOL = new THREE.Color(0xf3f1ea);

interface Lamp { holder: THREE.Object3D; at: THREE.Vector3 }
/** 一個網格裡可能有好幾盞燈:相距超過 0.2 公尺的頂點算不同盞 */
export function lampsIn(root: THREE.Object3D): { meshes: THREE.Mesh[]; lamps: Lamp[] } {
  const meshes: THREE.Mesh[] = [], lamps: Lamp[] = [], v = new THREE.Vector3();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || (o.material as THREE.Material).name !== LAMP) return;
    meshes.push(o);
    const own: { box: THREE.Box3 }[] = [], p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const near = own.find((c) => c.box.distanceToPoint(v) < 0.2); if (near) near.box.expandByPoint(v); else own.push({ box: new THREE.Box3(v.clone(), v.clone()) }); }
    for (const { box } of own) { const at = box.getCenter(new THREE.Vector3()); at.z = box.max.z + 0.02; lamps.push({ holder: o, at }); }
  });
  return { meshes, lamps };
}

/** 光錐照到某點的強度,與聚光燈的衰減一致;1/公尺 */
export function reach(light: THREE.SpotLight, x: number, y: number, z: number): number {
  const p = light.position, t = light.target.position, dx = x - p.x, dy = y - p.y, dz = z - p.z, d = Math.max(0.6, Math.hypot(dx, dy, dz));
  const ax = t.x - p.x, ay = t.y - p.y, az = t.z - p.z, cos = (dx * ax + dy * ay + dz * az) / (d * Math.hypot(ax, ay, az));
  const outer = Math.cos(light.angle), inner = Math.cos(light.angle * (1 - light.penumbra)), k = Math.min(1, Math.max(0, (cos - outer) / Math.max(1e-6, inner - outer)));
  return (light.intensity * k * k * (3 - 2 * k)) / d ** light.decay;
}

/**
 * 夜間的燈:四角的照明塔照亮整片場地,正在開的那一台打開工作燈,其他停著的不亮。
 * 白天全部關掉(visible 為 false),著色器裡就沒有這些燈,畫面與花費都和原本相同。
 */
export class WorkLights {
  readonly group = new THREE.Group();
  private masts: THREE.SpotLight[] = []; /** 車頭與吊臂上的燈 */ private beams: THREE.SpotLight[] = [];
  private glows = new Glows(10); private towers = new Glows(16);
  private on = 0; private found = new Map<THREE.Object3D, ReturnType<typeof lampsIn>>(); private lit: THREE.Object3D | null = null;
  private bright: THREE.MeshStandardMaterial | null = null; private plain: THREE.Material | null = null;
  private a = new THREE.Vector3(); private b = new THREE.Vector3(); private q = new THREE.Quaternion();

  constructor(half: number) {
    const spot = (tint: THREE.Color, angle: number, soft: number, decay: number) => { const s = new THREE.SpotLight(tint, 0, 0, angle, soft, decay); s.visible = false; this.group.add(s, s.target); return s; };
    const line = half + 4.6;
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, z], k) => {
      // 光從比燈頭高的地方來,沙丘背後才不會整片全黑
      const s = spot(COOL, 1.05, 0.7, 1); s.position.set(x * line, 24, z * line); s.target.position.set(x * 8, 0, z * 8); this.masts.push(s);
      // 四個燈頭排成一列,位置同 siteEdge 的燈塔
      const dir = Math.atan2(-x, -z), c = Math.cos(dir), n = Math.sin(dir);
      [-0.85, -0.28, 0.28, 0.85].forEach((u, i) => this.towers.set(k * 4 + i, x * line + c * u + n * 0.25, 9.4, z * line - n * u + c * 0.25, 1.5, COOL, 2.2));
    });
    this.towers.commit();
    this.beams.push(spot(WARM, 0.72, 0.75, 1.15), spot(WARM, 0.62, 0.8, 1.15));
    this.group.add(this.glows.mesh, this.towers.mesh);
    this.set(null);
  }
  /** 換時段;null 或 lamps 為 0 時全部關掉 */
  set(look: Look | null) {
    this.on = look?.lamps ?? 0;
    for (const s of [...this.masts, ...this.beams]) s.visible = this.on > 0;
    for (const s of this.masts) s.intensity = look?.masts ?? 0;
    this.glows.mesh.visible = this.towers.mesh.visible = this.on > 0;
    if (!this.on) this.shut();
  }
  /** 目前亮著、會照到塵土的燈;白天為 null */
  get shining(): readonly THREE.SpotLight[] | null { return this.on ? this.beams : null; }
  private shut() { if (this.lit && this.plain) for (const m of this.found.get(this.lit)!.meshes) m.material = this.plain; this.lit = null; }
  private of(root: THREE.Object3D) { let f = this.found.get(root); if (!f) this.found.set(root, (f = lampsIn(root))); return f; }

  /** 每幀跟著正在開的機具;inside 為坐在駕駛艙裡,不畫眼前的光暈;armed 為有大臂或吊臂的機具 */
  update(root: THREE.Object3D, inside: boolean, armed = false) {
    if (!this.on) return;
    const { meshes, lamps } = this.of(root);
    if (this.lit !== root) {
      this.shut(); this.lit = root;
      if (!this.bright && meshes[0]) { this.plain = meshes[0].material as THREE.Material; this.bright = (this.plain as THREE.MeshStandardMaterial).clone(); this.bright.emissiveIntensity = 5; }
      if (this.bright) for (const m of meshes) m.material = this.bright;
    }
    root.updateWorldMatrix(true, true);
    this.glows.mesh.visible = !inside;
    // 燈多半裝在車頭或艙頂;吊臂上另有一盞的,獨立成第二道光
    const groups = [...new Set(lamps.map((l) => l.holder))];
    for (let i = 0; i < this.glows.count; i++) {
      const l = lamps[i]; if (!l) { this.glows.set(i, 0, -50, 0, 0, WARM, 0); continue; }
      this.a.copy(l.at).applyMatrix4(l.holder.matrixWorld); this.glows.set(i, this.a.x, this.a.y, this.a.z, 0.55, WARM, 1.1 * this.on);
    }
    this.glows.commit();
    // 沒有大臂的機具,兩道光都從最前面的燈打出去,一近一遠;從艙頂照會先打亮自己的引擎蓋
    const ahead = (l: Lamp) => root.worldToLocal(this.a.copy(l.at).applyMatrix4(l.holder.matrixWorld)).z, front = lamps.reduce<Lamp | null>((best, l) => (!best || ahead(l) > ahead(best) ? l : best), null)?.holder;
    this.beams.forEach((s, k) => {
      const holder = armed ? groups[Math.min(k, groups.length - 1)] : front!, own = lamps.filter((l) => l.holder === holder);
      if (!own.length) { s.intensity = 0; return; }
      this.a.set(0, 0, 0); for (const l of own) this.a.addScaledVector(l.at, 1 / own.length);
      this.a.applyMatrix4(holder.matrixWorld);
      this.b.set(0, 0, 1).applyQuaternion(holder.getWorldQuaternion(this.q));
      const flat = Math.hypot(this.b.x, this.b.z), arm = armed && k > 0 && groups.length > 1, out0 = armed ? 0 : 1.1;
      // 朝前方地面打;吊臂抬高時仍照著工作處
      const f = flat > 0.05 ? 1 / flat : 0, out = arm ? 3.4 : k ? 15 : 7;
      s.position.set(this.a.x + this.b.x * f * out0, this.a.y + (arm ? 0 : 0.9), this.a.z + this.b.z * f * out0);
      s.target.position.set(this.a.x + this.b.x * f * out, this.a.y - (arm ? 4.5 : k ? 3 : 3.2), this.a.z + this.b.z * f * out);
      s.intensity = (k ? 26 : 30) * this.on;
    });
  }
}
