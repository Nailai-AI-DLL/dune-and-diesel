import * as THREE from 'three/webgpu';
import type { Terrain } from '../sim/terrain';

/** 拍攝方向相對機具正前方的角度 */
const SIDE = -0.75;
const ease = (t: number) => t * t * (3 - 2 * t);
/** 首頁與選機具的鏡頭:緩慢環視一台機具,並讓它落在畫面右側,左邊留給文字。 */
export class MenuCamera {
  private angle = 0; private time = 0; private far = 15; private tall = 4.2;
  private at = new THREE.Vector3(); private seen = false; private first = true;
  /** 切換鏡頭時的起點,逐漸過渡到新的位置 */ private from = { p: new THREE.Vector3(), q: new THREE.Quaternion(), fov: 50 }; private left = 0;
  constructor(private terrain: Terrain, private still: boolean) {}

  /** 第一次出現,不需過渡 */
  start() { this.first = true; }
  /** 記住目前畫面,接下來由它滑到新的鏡頭 */
  cut(cam: THREE.PerspectiveCamera) { this.from = { p: cam.position.clone(), q: cam.quaternion.clone(), fov: cam.fov }; this.left = this.first || this.still ? 0 : 1; this.first = this.seen = false; }

  update(cam: THREE.PerspectiveCamera, s: { x: number; y: number; z: number; heading: number }, dt: number, close: boolean, /** 手臂往前伸出很遠,要拍遠一點 */ long: boolean) {
    const k = this.seen && !this.still ? 1 - Math.exp(-3.5 * dt) : 1, ahead = long ? 2.2 : 0, goal = new THREE.Vector3(s.x + Math.sin(s.heading) * ahead, s.y + (long ? 2.3 : 1.7), s.z + Math.cos(s.heading) * ahead);
    // 在前方斜角之間緩慢來回,看得到機具正面
    if (!this.still) this.time += dt;
    const want = s.heading + SIDE + Math.sin(this.time * 0.09) * 0.4;
    if (!this.seen || this.at.distanceTo(goal) > 60) { this.at.copy(goal); this.angle = want; }
    this.seen = true;
    this.at.lerp(goal, k);
    this.far += ((close ? (long ? 16 : 11.5) : long ? 18.5 : 15.5) - this.far) * k; this.tall += ((close ? 2.6 : 4.4) - this.tall) * k;
    this.angle += Math.atan2(Math.sin(want - this.angle), Math.cos(want - this.angle)) * k;
    const a = this.angle, x = this.at.x + Math.sin(a) * this.far, z = this.at.z + Math.cos(a) * this.far;
    // 不埋進沙丘,視線也不被山丘擋住
    let y = Math.max(this.at.y + this.tall, this.terrain.heightAt(x, z) + 1.4);
    for (let t = 0.3; t < 1; t += 0.1) { const over = this.terrain.heightAt(this.at.x + (x - this.at.x) * t, this.at.z + (z - this.at.z) * t) + 0.6 - (this.at.y + (y - this.at.y) * t); if (over > 0) y += over / t; }
    cam.position.set(x, y, z);
    // 往畫面左方看一點,機具就會在右側;直式畫面改放在上半部
    const aside = Math.min(1, Math.max(0, cam.aspect - 1)) * this.far * 0.27, low = cam.aspect < 1 ? 2.2 : 0;
    cam.lookAt(this.at.x + Math.cos(a) * -aside, this.at.y - low, this.at.z + Math.sin(a) * aside);
    if (cam.fov !== 42) { cam.fov = 42; cam.updateProjectionMatrix(); }
    this.blend(cam, dt, false);
  }

  /** 由舊鏡頭滑到 cam 目前的位置;instant 為直接切換 */
  blend(cam: THREE.PerspectiveCamera, dt: number, instant: boolean) {
    if (instant) this.left = 0;
    if (this.left <= 0) return;
    this.left = Math.max(0, this.left - dt / 1.2);
    const t = ease(1 - this.left), fov = cam.fov;
    cam.position.lerpVectors(this.from.p, cam.position.clone(), t);
    cam.quaternion.copy(this.from.q.clone().slerp(cam.quaternion, t));
    cam.fov = this.from.fov + (fov - this.from.fov) * t; cam.updateProjectionMatrix();
  }
}
