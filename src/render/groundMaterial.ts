import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cameraViewMatrix, float, mix, normalLocal, normalize, positionWorld, sin, smoothstep, step, texture, uniform, vec2, vec3, vec4, vertexColor } from 'three/tsl';
import { now } from './daylight';
import { detailTextures, rockTexture, streakTexture } from './textures';

/** 未動過的乾沙土底色;頂點顏色為其倍率 */
const dry = new THREE.Color(0xccb594);

/** 地面乾燥的刻度,見 DeformableTerrain.dried */
export const drying = uniform(0);
/** 貼地流動的沙:travel 為風吹過的距離,strength 為 0–1 */
export const blowing = { travel: uniform(0), strength: uniform(0) };

/**
 * 地面材質。頂點需有 color(顏色倍率)與 ground(x:翻動程度 0–1、y:濕潤程度 0–1、z:灑水的濕度刻度、w:露出岩石的程度 0–1)。
 * 細節依世界座標從三個方向鋪上,挖出的直壁才不會拉長變形。marks 為壓痕圖。
 */
export function groundMaterial(marks?: { texture: THREE.Texture; world: number; texels: number }) {
  const { sand, clods } = detailTextures(), p = positionWorld, n = normalLocal.toVarying();
  const w = n.abs().pow(vec3(4)), sides = w.div(w.x.add(w.y).add(w.z));
  const state = attribute<'vec4'>('ground', 'vec4'), loose = state.x, wet = state.y, rock = smoothstep(0.25, 0.75, state.w);
  const near = smoothstep(110, 25, p.sub(cameraPosition).length());

  const wide = texture(sand, vec2(p.z, p.x.negate()).div(11.3));
  const broad = texture(sand, vec2(p.x.mul(0.8).add(p.z.mul(0.6)), p.z.mul(0.8).sub(p.x.mul(0.6))).div(37)), spread = broad.b, macro = broad.b.mul(0.5).add(wide.b.mul(0.5));
  // 兩種大小與方向的同一張圖依區塊交替,看不出固定間隔的重複
  const turned = vec2(p.x.mul(0.6).sub(p.z.mul(0.8)), p.x.mul(0.8).add(p.z.mul(0.6))).div(3.7), swap = smoothstep(0.42, 0.58, spread);
  const one = texture(sand, p.xz.div(2.7)), two = texture(sand, turned);
  const lump = texture(clods, p.xz.div(2.1));
  // 直壁只取較正對的那個方向,省一次取樣
  const facing = step(w.z, w.x), wall = texture(clods, mix(p.xy, p.zy, facing).div(2.3)), steep = sides.x.add(sides.z);
  // 岩石表面;坑壁上改從側面鋪
  const slab = texture(rockTexture(), mix(p.xz, mix(p.xy, p.zy, facing), step(0.6, steep)).div(6.3));
  const slope = (t: THREE.Node<'vec4'>) => t.xy.sub(0.5).mul(2);
  const oneSlope = slope(one), twoLocal = slope(two), twoSlope = vec2(twoLocal.x.mul(0.6).add(twoLocal.y.mul(0.8)), twoLocal.y.mul(0.6).sub(twoLocal.x.mul(0.8)));
  const fine = mix(one, two, swap), a = mix(oneSlope, twoSlope, swap).mul(0.75), b = slope(wide).mul(0.16), c = slope(lump).mul(1.15), e = mix(slope(wall), slope(slab), rock).mul(1.1);
  const top = mix(mix(a, c, loose), slope(slab).mul(1.1), rock).add(vec2(b.y.negate(), b.x));

  // 壓痕:深淺由圖得知,邊緣的坡度由鄰近兩點相減
  let press: THREE.Node<'float'> = float(0), rut: THREE.Node<'vec2'> = vec2(0);
  if (marks) {
    const at = vec2(p.x.div(marks.world).add(0.5), p.z.div(marks.world).add(0.5)), d = 1 / marks.texels;
    press = texture(marks.texture, at).r;
    rut = vec2(texture(marks.texture, at.add(vec2(d, 0))).r.sub(press), texture(marks.texture, at.add(vec2(0, d))).r.sub(press)).mul(-0.7).mul(near);
  }

  // 高度往 +x、+z 變化的量,轉成法線偏移
  const bump = vec3(top.x.add(rut.x), 0, top.y.add(rut.y)).mul(sides.y).add(mix(vec3(e.x, e.y, 0), vec3(0, e.y, e.x), facing).mul(steep));
  // 泥土幾乎不反光,用最便宜的漫射材質;它佔畫面最大,高解析度時差很多
  const m = new THREE.MeshLambertNodeMaterial();
  const world = normalize(n.sub(bump.mul(mix(float(0.35), float(1), near))));
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(world, 0)).xyz);

  // 低處較暗、石粒有深有淺,再加上大範圍的色差避免看出重複
  const flatTone = fine.b.mul(0.62).add(0.68).mul(wide.b.mul(0.16).add(0.92)).mul(mix(float(1), spread.mul(0.5).add(0.76), float(0.8))), clodTone = lump.b.mul(0.95).add(0.5);
  const sideTone = wall.b.mul(0.9).add(0.52);
  const slabTone = slab.b.mul(1).add(0.42).mul(slab.a.mul(0.16).add(0.9)).mul(wide.b.mul(0.3).add(0.85));
  const tone = mix(mix(mix(flatTone, clodTone, loose), slabTone, rock), mix(sideTone, slabTone, rock), steep);
  const stone = mix(fine.a, lump.a.mul(0.6), loose).mul(float(1).sub(rock)), tint = mix(vec3(1), mix(vec3(0.7, 0.72, 0.76), vec3(1.25, 1.22, 1.18), stone), smoothstep(0.05, 0.3, stone).mul(0.9).mul(sides.y));
  const patch = mix(vec3(0.84, 0.84, 0.85), vec3(1.2, 1.17, 1.12), macro);
  const albedo = vec3(dry.r, dry.g, dry.b).mul(vertexColor().rgb).mul(tone).mul(tint).mul(patch).mul(float(1).sub(press.mul(0.32))).mul(float(1).sub(wet.mul(0.06)));
  // 灑過水的地面:顏色變深、偏暖,邊緣與變乾時依沙粒深淺一塊塊退去
  const damp = state.z.sub(drying).clamp(0, 1), patchy = wide.b.mul(0.55).add(fine.b.mul(0.3)).add(spread.mul(0.3)), soaked = smoothstep(0.06, 0.6, damp.mul(1.3).sub(float(1).sub(patchy).mul(0.32).mul(smoothstep(0.9, 0.3, damp)))).toVar();
  const wetted = albedo.mul(mix(vec3(1), vec3(0.49, 0.465, 0.44), soaked));
  // 風起時一縷縷的沙貼著地面流過,只在平坦、未翻動的乾沙上
  const down = p.x.mul(0.92).add(p.z.mul(0.39)), across = p.z.mul(0.92).sub(p.x.mul(0.39));
  // 兩層平滑雜訊以不同速度流動,重疊處才看得到,像一縷縷忽隱忽現的細沙
  const bend = sin(down.div(7)).mul(0.5).add(sin(down.div(17)).mul(1.1)), veins = streakTexture();
  const flow = texture(veins, vec2(down.sub(blowing.travel.mul(1.8)).div(46), across.add(bend).div(9))).r, part = texture(veins, vec2(down.sub(blowing.travel.mul(1.1)).div(83), across.div(31)).add(0.3)).r;
  // 從高處俯看時減弱,否則會像平行的刮痕
  const veil = smoothstep(0.5, 0.85, flow).mul(smoothstep(0.35, 0.7, part)).mul(blowing.strength).mul(near).mul(sides.y).mul(float(1).sub(loose)).mul(float(1).sub(rock)).mul(float(1).sub(soaked)).mul(mix(float(0.5), float(0.2), smoothstep(0.25, 0.7, normalize(cameraPosition.sub(p)).y)));
  const shown = mix(wetted, vec3(dry.r, dry.g, dry.b).mul(1.5), veil);
  m.colorNode = shown;
  // 剛灑過的濕地斜看時微微反映天空
  const graze = float(1).sub(normalize(cameraPosition.sub(p)).dot(world).clamp(0, 1)), gloss = vec3(0.5, 0.6, 0.72).mul(graze.pow(4)).mul(smoothstep(0.45, 1, damp)).mul(0.3).mul(near);
  // 天光:朝上的面受天空照亮,朝側面與下方的受地面反光;數值配合 skyEnvironment
  m.emissiveNode = shown.mul(mix(vec3(0.2, 0.16, 0.12), vec3(0.35, 0.37, 0.4), world.y.mul(0.5).add(0.5))).add(gloss).mul(now.ambient);
  return m;
}
