import * as THREE from 'three/webgpu';
import { abs, attribute, float, mix, smoothstep, step, uv, vec3 } from 'three/tsl';
import { PITCH, type Stamp } from '../feel/tracks';

const MAX = 2048;
/**
 * 整片場地的壓痕圖:0 為平整,越大壓得越深。每幀只把新的壓痕與被翻動的位置畫上去,
 * 不需從 CPU 重傳整張圖。
 */
export class MarkMap {
  readonly target: THREE.RenderTarget;
  private scene = new THREE.Scene();
  private camera: THREE.OrthographicCamera;
  private quads: THREE.InstancedMesh;
  private kind = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1);
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private up = new THREE.Vector3(0, 0, 1);
  private at = new THREE.Vector3(); private size = new THREE.Vector3();
  private fresh = true;
  /** 一次畫不完、留到下一幀再抹平的位置 */ private waiting: number[] = [];

  constructor(private renderer: THREE.WebGPURenderer, world: number, resolution = 4096) {
    this.target = new THREE.RenderTarget(resolution, resolution, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const h = world / 2;
    this.camera = new THREE.OrthographicCamera(-h, h, h, -h, 0, 2);
    this.camera.position.z = 1;
    // kind:0 抹平、1 履帶、2 輪胎、3 鋼輪
    const kind = attribute<'float'>('kind', 'float'), { x: u, y: v } = uv();
    const side = abs(u.sub(0.5)).mul(2), edge = smoothstep(1, 0.86, side);
    const shoe = mix(float(0.4), float(1), smoothstep(0.16, 0.1, abs(v.sub(0.5))));
    // 輪胎:左右交錯的斜紋
    const lug = v.add(abs(u.sub(0.5)).mul(1.4)).add(step(0.5, u).mul(0.5)).fract();
    const tyre = mix(float(0.35), float(0.85), smoothstep(0.2, 0.12, abs(lug.sub(0.5))));
    // 鋼輪:平滑的淺痕,兩側有一道較深的輪緣
    const drum = mix(float(0.22), float(0.5), smoothstep(0.94, 0.985, side));
    const wipe = smoothstep(1, 0.6, uv().sub(0.5).length().mul(2));
    const pressed = step(0.5, kind), material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthTest: false, depthWrite: false, fog: false });
    material.colorNode = vec3(mix(mix(shoe, tyre, step(1.5, kind)), drum, step(2.5, kind)).mul(pressed));
    material.opacityNode = mix(wipe, mix(edge, smoothstep(1, 0.97, side), step(2.5, kind)), pressed);
    const g = new THREE.PlaneGeometry(1, 1);
    this.quads = new THREE.InstancedMesh(g, material, MAX);
    g.setAttribute('kind', this.kind);
    this.kind.setUsage(THREE.DynamicDrawUsage);
    this.quads.frustumCulled = false;
    this.scene.add(this.quads);
  }

  /** wiped 為被翻動的位置(x, z 交錯),先抹平再壓上新痕跡 */
  update(wiped: readonly number[], stamps: readonly Stamp[], wipeSize: number) {
    if (this.waiting.length) { wiped = [...this.waiting, ...wiped]; this.waiting = []; }
    if (!this.fresh && !wiped.length && !stamps.length) return;
    let n = 0;
    const put = (x: number, z: number, dir: number, w: number, l: number, kind: number) => {
      // 畫面平面的 +Y 對應世界的 -Z
      this.m.compose(this.at.set(x, -z, 0), this.q.setFromAxisAngle(this.up, dir + Math.PI), this.size.set(w, l, 1));
      this.quads.setMatrixAt(n, this.m); this.kind.setX(n++, kind);
    };
    const room = MAX - Math.min(stamps.length, MAX / 2);
    if (wiped.length > room * 2) this.waiting = wiped.slice(room * 2);
    for (let i = 0; i < wiped.length && n < room; i += 2) put(wiped[i], wiped[i + 1], 0, wipeSize, wipeSize, 0);
    for (let i = 0; i < stamps.length && n < MAX; i++) { const s = stamps[i]; put(s.x, s.z, s.dir, s.width, PITCH * 1.04, s.smooth ? 3 : s.tyre ? 2 : 1); }
    this.quads.count = n;
    this.quads.instanceMatrix.needsUpdate = this.kind.needsUpdate = true;
    const { renderer } = this, clear = renderer.autoClear;
    // 第一次先把整張圖清成平整,之後保留既有痕跡
    renderer.autoClear = this.fresh;
    this.scene.background = this.fresh ? new THREE.Color(0) : null;
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(null);
    renderer.autoClear = clear;
    this.fresh = false;
  }
}
