import * as THREE from 'three/webgpu';
import { cameraPosition, color, float, Fn, fog, mix, normalize, positionLocal, positionWorld, smoothstep, texture, vec2, vec3, fract, floor, hash } from 'three/tsl';
import { now } from './daylight';
import { detailTextures } from './textures';

const { glowAt: sun, horizon, low, zenith } = now;
type V3 = THREE.Node<'vec3'>;

/** 天空在某方向的顏色;霧也用同一個顏色,遠方才會自然溶進天空 */
const skyColor = Fn(([dir]: [V3]) => {
  const up = dir.y.max(0), toSun = dir.dot(sun).max(0);
  const glow = toSun.mul(toSun).mul(toSun).pow2();
  const base = mix(mix(horizon, low, smoothstep(0.02, 0.22, up)), zenith, smoothstep(0.1, 0.85, up));
  return base.add(now.glow.mul(glow.mul(now.halo).add(glow.pow2().pow2().pow2().mul(now.core))));
});

/** 遠處被空氣中的沙塵沖淡;每公尺的量,約 900 m 剩三分之一 */
const HAZE = 1 / 850;
export function hazeNode() {
  const to = positionWorld.sub(cameraPosition), d = to.length(), dir = to.div(d);
  // 高處空氣較乾淨,高樓上半部比較清楚
  const thin = positionWorld.y.max(0).div(420).negate().exp();
  const amount = float(1).sub(d.mul(HAZE).mul(thin).negate().exp());
  return fog(skyColor(normalize(vec3(dir.x, dir.y.max(0).mul(0.4), dir.z))), amount);
}

/** 夜空的星與月;黃昏與夜晚才用,白天的天空材質裡沒有這些 */
function heavens(dir: V3) {
  const grid = dir.mul(60), cell = floor(grid).add(64), id = cell.x.add(cell.y.mul(131)).add(cell.z.mul(17161)), off = vec3(hash(id), hash(id.add(17)), hash(id.add(31))).sub(0.5).mul(0.5);
  const star = smoothstep(0.075, 0.01, fract(grid).sub(0.5).sub(off).length()).mul(smoothstep(0.95, 1, hash(id.add(71)))).mul(smoothstep(0.1, 0.5, dir.y));
  const near = dir.dot(sun), disc = smoothstep(0.99978, 0.99984, near), mottled = texture(detailTextures().sand, dir.xy.mul(9)).b.mul(0.5).add(0.7);
  return color(0xdfe8ff).mul(star.mul(now.stars).mul(0.9)).add(color(0xf2efe2).mul(disc.mul(mottled).mul(now.moon).mul(1.6)));
}

/** 天空球。給環境反光用的版本下半為地面色、沒有太陽圓盤,避免反光出現亮點 */
export function skyDome(radius: number, forReflection = false, late = false) {
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  const dir = normalize(positionLocal), sky = skyColor(dir);
  if (forReflection) m.colorNode = mix(now.bounce.mul(0.8), sky.mul(vec3(1.16, 0.98, 0.84)), smoothstep(-0.03, 0.03, dir.y));
  else {
    // 高空薄雲:把雜訊鋪在很高的平面上,越近地平線越淡
    const at = dir.xz.div(dir.y.max(0.02).add(0.12)), { sand } = detailTextures();
    const wisps = texture(sand, at.mul(vec2(0.11, 0.045))).b.mul(0.6).add(texture(sand, at.mul(vec2(0.31, 0.13)).add(0.37)).b.mul(0.4));
    const cloud = smoothstep(0.5, 0.78, wisps).mul(smoothstep(0.06, 0.35, dir.y)).mul(0.5);
    const disc = smoothstep(0.99985, 0.99994, dir.dot(sun)).mul(8);
    m.colorNode = late ? mix(sky.add(heavens(dir)), now.cloud, cloud.mul(0.8)) : mix(sky, color(0xfaf3e8), cloud).add(color(0xfff0d0).mul(disc));
  }
  const dome = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 24), m);
  // 最後才畫,被地面與大樓擋住的部分就不必計算
  dome.frustumCulled = false; dome.renderOrder = 2;
  return dome;
}

/** 由天空算出的環境光:陰影裡有藍天與地面的反光,金屬也有東西可映 */
export function skyEnvironment(renderer: THREE.WebGPURenderer) {
  const scene = new THREE.Scene(), pmrem = new THREE.PMREMGenerator(renderer);
  scene.add(skyDome(10, true));
  const target = pmrem.fromScene(scene, 0.02, 0.1, 50);
  pmrem.dispose();
  return target.texture;
}
