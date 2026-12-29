import * as THREE from 'three/webgpu';
import type { Params } from '../config/params';
import type { Terrain } from '../sim/terrain';

export interface CameraInput { dx: number; dy: number; wheel: number; padYaw: number; padZoom: number }
/** 鏡頭跟隨的機具:位置、視線方向,以及注視點往前與往上的距離 */
export interface CameraTarget { x: number; y: number; z: number; facing: number; ahead: number; up: number; /** 手臂特別長的機具把鏡頭拉遠的倍率 */ wide?: number }
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 第三人稱環繞與駕駛艙鏡頭。yaw 為相對車身朝向的視線方向。 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: 'orbit' | 'cab' = 'orbit';
  private yaw: number; private pitch: number; private distance: number;
  private cabYaw = 0; private cabPitch = 0.25; private cabFov: number;
  /** 平滑跟隨的車身朝向 */
  private facing: number | null = null;
  private focus = new THREE.Vector3();
  /** 換車或拉回後,舊注視點與新注視點的差,逐漸歸零 */ private lag = new THREE.Vector3();
  private jumped = false;
  /** 為了越過山丘而抬高的距離 */ private rise = 0;
  private time = 0;

  constructor(private p: Params['camera'], private terrain: Terrain) {
    this.camera = new THREE.PerspectiveCamera(p.fov, 1, 0.1, 2600);
    this.yaw = p.yawOffset; this.pitch = p.pitch; this.distance = p.distance; this.cabFov = p.cabFov;
  }
  toggle() { this.mode = this.mode === 'orbit' ? 'cab' : 'orbit'; }

  /** 機具瞬間改變(換車、拉回平地)時呼叫,鏡頭會滑順移過去 */
  jump() { this.jumped = true; }

  /** shake 0–1 以上,為震動強度 */
  update(s: CameraTarget, eye: THREE.Object3D, input: CameraInput, dt: number, shake = 0) {
    const p = this.p, k = p.dragSensitivity;
    const heading = s.facing;
    const dYaw = -input.dx * k + input.padYaw * p.padYawSpeed * dt;
    const zoom = Math.exp(input.wheel * 0.001 + input.padZoom * p.padZoomSpeed * dt);
    this.facing ??= heading;
    // 走最短的方向轉過去
    if (this.jumped) this.facing += Math.round((heading - this.facing) / (2 * Math.PI)) * 2 * Math.PI;
    this.facing += (heading - this.facing) * (1 - Math.exp(-p.follow * dt));
    const cam = this.camera;
    let fov: number;
    if (this.mode === 'cab') {
      this.cabYaw = clamp(this.cabYaw + dYaw, -2.4, 2.4);
      this.cabPitch = clamp(this.cabPitch + input.dy * k, -0.8, 1.2);
      this.cabFov = clamp(this.cabFov * zoom, p.minCabFov, p.maxCabFov);
      fov = this.cabFov;
      eye.getWorldPosition(cam.position);
      cam.rotation.set(-this.cabPitch, heading + this.cabYaw + Math.PI, 0, 'YXZ');
    } else {
      this.yaw += dYaw;
      this.pitch = clamp(this.pitch + input.dy * k, p.minPitch, p.maxPitch);
      this.distance = clamp(this.distance * zoom, p.minDistance, p.maxDistance);
      fov = p.fov;
      const view = this.facing + this.yaw;
      // 看向機具與鏟斗之間,讓挖掘位置留在畫面內
      const goal = new THREE.Vector3(s.x + Math.sin(this.facing) * s.ahead, s.y + s.up, s.z + Math.cos(this.facing) * s.ahead);
      if (this.jumped) this.lag.copy(this.focus).sub(goal);
      this.lag.multiplyScalar(Math.exp(-p.switchSpeed * dt));
      const { x: tx, y: ty, z: tz } = this.focus.copy(goal).add(this.lag);
      const far = this.distance * (s.wide ?? 1), flat = Math.cos(this.pitch) * far;
      const x = tx - Math.sin(view) * flat, z = tz - Math.cos(view) * flat;
      const base = Math.max(ty + Math.sin(this.pitch) * far, this.terrain.heightAt(x, z) + 0.4);
      // 視線被山丘擋住時把鏡頭抬高越過去
      let need = 0;
      for (let t = 0.35; t < 1; t += 0.1) {
        const over = this.terrain.heightAt(tx + (x - tx) * t, tz + (z - tz) * t) + 0.5 - (ty + (base - ty) * t);
        need = Math.max(need, over / t);
      }
      this.rise += (Math.min(need, this.distance) - this.rise) * (1 - Math.exp(-4 * dt));
      const y = base + this.rise;
      cam.position.set(x, y, z);
      cam.lookAt(tx, ty, tz);
    }
    if (shake > 0.001) {
      // 數個不同頻率的正弦相加,平滑而不規則,不會跳動
      this.time += dt;
      const w = (a: number, b: number) => (Math.sin(this.time * a) + Math.sin(this.time * b)) / 2, turn = 0.0045 * shake, move = 0.02 * shake;
      cam.rotateX(turn * w(61, 97)); cam.rotateY(turn * 0.7 * w(53, 83)); cam.rotateZ(turn * 0.5 * w(47, 71));
      cam.position.y += move * w(67, 103);
    }
    this.jumped = false;
    if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); }
  }
  resize(aspect: number) { this.camera.aspect = aspect; this.camera.updateProjectionMatrix(); }
}
