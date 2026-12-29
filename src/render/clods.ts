import * as THREE from 'three/webgpu';
import type { Clod } from '../sim/site';
import { lump, soilColor } from './parts';

const MAX = 6500, PER = 14, G = 9.8;
/** 每團土所帶的土塊、小塊與碎粒的最小半徑與變化量(公尺) */
const SIZES = [[0.085, 0.11], [0.05, 0.05], [0.04, 0.05], [0.018, 0.03], [0.018, 0.03], [0.015, 0.02], [0.012, 0.018], [0.012, 0.018], [0.03, 0.03], [0.025, 0.03], [0.02, 0.02], [0.02, 0.02], [0.012, 0.016], [0.012, 0.016]];
/** 倒土時正常流量下一團土的體積,以此決定大小 */
const USUAL = 0.012;
const rand = (n: number) => { const v = Math.sin(n * 12.9898) * 43758.5453; return v - Math.floor(v); };

/**
 * 空中的土塊。位置來自模擬,大小與散布只為好看:大塊走在前面、碎粒落後,
 * 掉得越久散得越開,看起來是一股往下砸的土流。
 */
export class ClodMesh {
  readonly mesh: THREE.InstancedMesh;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler(); private c = new THREE.Color();
  private at = new THREE.Vector3(); private size = new THREE.Vector3();
  constructor(private heightAt: (x: number, z: number) => number) {
    this.mesh = new THREE.InstancedMesh(lump(), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }), MAX);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    // 先建立逐顆顏色,預編譯的材質才會包含它
    for (let i = 0; i < MAX; i++) this.mesh.setColorAt(i, soilColor(1, this.c));
  }
  /** 同 ParticleMesh.warm */
  warm() { this.mesh.count = 1; this.mesh.setMatrixAt(0, this.m.makeScale(0, 0, 0)); }
  update(clods: readonly Clod[]) {
    let n = 0;
    for (const c of clods) {
      if (n + PER > MAX) break;
      // 由落下速度反推已掉多久、多遠
      const t = Math.max(0, -c.vy) / G, fallen = 0.5 * G * t * t, bulk = Math.min(1.2, Math.max(0.35, Math.cbrt(c.volume / USUAL))), wide = 0.2 + 0.3 * t;
      const floor = this.heightAt(c.x, c.z);
      for (let k = 0; k < PER; k++, n++) {
        const h = c.id * PER + k, a = rand(h + 0.3) * 6.283, far = Math.sqrt(rand(h + 0.9)) * wide * (k ? 1 : 0.6), [least, vary] = SIZES[k];
        const r = (least + rand(h) ** 2 * vary) * bulk, tumble = t * (3 + rand(h + 0.5) * 9);
        this.q.setFromEuler(this.e.set(h + tumble, h * 2, tumble * 0.6));
        const y = c.y + (rand(h + 0.6) - 0.5) * 0.3 + fallen * (k / PER) * 0.35;
        this.m.compose(this.at.set(c.x + Math.cos(a) * far, Math.max(y, floor), c.z + Math.sin(a) * far), this.q, this.size.set(r, r * (0.7 + rand(h + 0.2) * 0.25), r));
        this.mesh.setMatrixAt(n, this.m);
        this.mesh.setColorAt(n, soilColor(c.mix, this.c).multiplyScalar(0.92 + rand(h + 0.7) * 0.3));
      }
    }
    this.mesh.count = n;
    if (n) { this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor!.needsUpdate = true; }
  }
}
