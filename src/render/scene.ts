import * as THREE from 'three/webgpu';
import { City } from './city';
import { siteEdge } from './siteEdge';
import { hazeNode, skyDome, skyEnvironment, SUN } from './sky';

/** 陰影涵蓋機具周圍的半徑(公尺) */
const REACH = 26;
export function createScene(renderer: THREE.WebGPURenderer, worldSize: number, still = false) {
  const scene = new THREE.Scene(), half = worldSize / 2;
  const sky = skyDome(2400), city = new City(half, still), edge = siteEdge(half);
  scene.fogNode = hazeNode();
  scene.environment = skyEnvironment(renderer);
  scene.environmentIntensity = 0.75;

  const sun = new THREE.DirectionalLight(0xffe2b8, 3.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(3072, 3072);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -REACH; sc.right = sc.top = REACH; sc.near = 1; sc.far = 130;
  sun.shadow.normalBias = 0.04;
  sun.shadow.radius = 1.8;
  // 由近到遠畫:先機具與場地,再都市,最後天空
  city.group.traverse((o) => { o.renderOrder = 1; });
  scene.add(sky, sun, sun.target, city.group, edge.group);

  /** 陰影範圍跟著機具;對齊格點以免陰影邊緣閃爍 */
  const follow = (x: number, y: number, z: number) => {
    const gx = Math.round(x), gy = Math.round(y), gz = Math.round(z);
    sun.target.position.set(gx, gy, gz);
    sun.position.copy(sun.target.position).addScaledVector(SUN, 60);
  };
  /** 天空永遠以鏡頭為中心 */
  const update = (camera: THREE.Camera, dt: number) => { sky.position.copy(camera.position); city.update(dt); edge.update(camera); };
  return { scene, follow, update, city };
}
