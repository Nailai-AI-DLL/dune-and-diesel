import * as THREE from 'three/webgpu';
import { City } from './city';
import { siteEdge } from './siteEdge';
import { hazeNode, skyDome, skyEnvironment } from './sky';
import { apply, LOOKS, type Look } from './daylight';
import type { Time } from '../config/settings';
import { WorkLights } from './workLights';

/** 陰影涵蓋機具周圍的半徑(公尺) */
const REACH = 26;
export function createScene(renderer: THREE.WebGPURenderer, worldSize: number, still = false, time: Time = 'day') {
  const scene = new THREE.Scene(), half = worldSize / 2;
  const sky = skyDome(2400), late = skyDome(2400, false, true), city = new City(half, still), edge = siteEdge(half);
  scene.fogNode = hazeNode();

  const sun = new THREE.DirectionalLight(0xffe2b8, 3.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(3072, 3072);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -REACH; sc.right = sc.top = REACH; sc.near = 1; sc.far = 130;
  sun.shadow.normalBias = 0.04;
  sun.shadow.radius = 1.8;
  // 由近到遠畫:先機具與場地,再都市,最後天空
  city.group.traverse((o) => { o.renderOrder = 1; });
  const lights = new WorkLights(half);
  scene.add(sky, late, lights.group, sun, sun.target, city.group, edge.group);

  let look: Look = LOOKS.day;
  const reflections = new Map<Time, THREE.Texture>();
  /** 換時段:天空、霧、反光、主光、都市與燈一起換。著色器會重新編譯,由呼叫端先畫一次 */
  const setTime = (time: Time) => {
    look = LOOKS[time]; apply(look);
    // 反光由當下的天空算出,每個時段只算一次
    if (!reflections.has(time)) reflections.set(time, skyEnvironment(renderer));
    scene.environment = reflections.get(time)!; scene.environmentIntensity = look.environment;
    sun.color.set(look.sun); sun.intensity = look.power;
    sky.visible = time === 'day'; late.visible = !sky.visible;
    lights.set(look); city.setTime(look.lamps > 0, sun); edge.setTime(look.lamps > 0);
  };
  setTime(time);

  /** 陰影範圍跟著機具;對齊格點以免陰影邊緣閃爍 */
  const follow = (x: number, y: number, z: number) => {
    const gx = Math.round(x), gy = Math.round(y), gz = Math.round(z);
    sun.target.position.set(gx, gy, gz);
    sun.position.copy(sun.target.position).addScaledVector(look.from, 60);
  };
  /** 天空永遠以鏡頭為中心 */
  const update = (camera: THREE.Camera, dt: number) => { sky.position.copy(camera.position); late.position.copy(camera.position); city.update(dt); edge.update(camera); };
  return { scene, follow, update, city, lights, setTime };
}
