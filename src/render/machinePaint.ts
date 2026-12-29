import * as THREE from 'three/webgpu';
import { abs, attribute, float, fract, instanceIndex, mix, normalGeometry, positionGeometry, smoothstep, step, texture, vec2, vec3 } from 'three/tsl';
import { detailTextures, streakTexture } from './textures';

const rgb = (hex: number) => { const c = new THREE.Color(hex); return vec3(c.r, c.g, c.b); };
/** 沾在機身上的乾沙,配合地面顏色 */
const DUST = 0xc3a981;

export interface Finish {
  color: number; roughness?: number; metalness?: number;
  /** 邊角磨掉漆後露出的顏色與程度 */ bare?: number; wear?: number;
  /** 整體沾塵程度 0–1 */ dust?: number;
  /** 由此高度往下泥土漸多:[乾淨, 最髒],以零件群組自己的座標計 */ mud?: [number, number];
  /** 黃黑警示斜紋 */ hazard?: boolean;
  /** 刮痕:沿長度方向的細亮線,用於鏟斗 */ scratched?: boolean;
  /** 會旋轉的零件(輪胎):髒污平均分布,不分上下 */ even?: boolean;
  /** 紋路放大倍率,近看的零件用較大的值 */ scale?: number;
  /** 天光遮蔽,1 為不遮,用於車內 */ shade?: number;
  /** 重複排列的零件(履帶板)逐片錯開紋路 */ repeated?: boolean;
}

/**
 * 機具表面:漆面、邊角磨損、積塵與泥土。紋路依零件自己的座標鋪上,隨零件移動不會滑動。
 * 幾何需有 wear 屬性(0–1,邊角為 1),由 machineParts 的零件函式產生。
 */
export function finish(f: Finish) {
  const { color, roughness = 0.5, metalness = 0, bare = 0x6f6a62, wear = 0.6, dust = 0.35, mud } = f;
  const p = positionGeometry, n = abs(normalGeometry), edge = attribute<'float'>('wear', 'float');
  // 依面的朝向選擇平面,各面都不會拉長變形;along 為水平、up 為垂直
  const side = step(n.y, n.x).mul(step(n.z, n.x)), top = step(n.x, n.y).mul(step(n.z, n.y)).mul(float(1).sub(side));
  const shift = f.repeated ? float(instanceIndex).mul(0.37) : float(0);
  const uv = mix(mix(vec2(p.x, p.y), vec2(p.x, p.z), top), vec2(p.z, p.y), side).add(vec2(shift, shift.mul(1.7))).mul(f.scale ?? 1);
  const grain = texture(detailTextures().sand, uv.div(1.3)).b.sub(0.3), cloud = texture(streakTexture(), uv.div(3.1)).r;
  const run = texture(streakTexture(), vec2(uv.x.div(0.9), uv.y.div(11))).r;

  let base: THREE.Node<'vec3'> = rgb(color);
  if (f.hazard) base = mix(rgb(0x26241f), base, step(0.5, fract(p.x.add(p.y).mul(3.2))));
  // 漆面深淺不均與往下流的水痕
  base = base.mul(cloud.mul(0.16).add(0.9)).mul(mix(float(1), float(0.84), smoothstep(0.55, 0.9, run).mul(float(1).sub(top))));
  // 磨損:邊角優先,平面只有零星刮傷
  const worn = smoothstep(0.46, 0.68, edge.mul(wear).add(grain.mul(1.5)).add(cloud.sub(0.5).mul(0.35))).mul(step(0.001, wear)).toVar();
  let metal = rgb(bare).mul(grain.add(1));
  let shine: THREE.Node<'float'> = float(0);
  if (f.scratched) {
    const lines = texture(detailTextures().sand, vec2(uv.y.mul(1.9).add(uv.x.mul(0.05)), uv.x.mul(0.09))).b;
    shine = smoothstep(0.3, 0.5, lines); base = base.mul(shine.mul(0.55).add(0.8)); metal = metal.mul(1.25);
  }
  // 朝上的面積塵,低處與凹處沾泥
  const low = mud ? smoothstep(mud[0], mud[1], p.y.add(cloud.sub(0.5).mul(0.35)).add(grain.mul(0.5))) : float(0);
  const lying = (f.even ? float(0.4) : smoothstep(0.35, 0.95, normalGeometry.y)).mul(0.6).add(0.22).mul(dust).mul(cloud.mul(0.9).add(0.55)).mul(grain.mul(1.6).add(1));
  const dirt = lying.add(low.mul(0.78).mul(cloud.mul(0.7).add(0.5))).mul(float(1).sub(worn.mul(0.6))).clamp(0, 0.92).toVar();

  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = mix(mix(base, metal, worn), rgb(DUST).mul(mix(float(0.88), float(0.56), low)).mul(grain.mul(0.9).add(1)), dirt);
  m.roughnessNode = mix(mix(float(roughness).sub(shine.mul(0.15)), float(0.42), worn), float(0.96), dirt);
  m.metalnessNode = mix(float(metalness), float(0.65), worn).mul(float(1).sub(dirt));
  if (f.shade !== undefined) m.aoNode = float(f.shade);
  return m;
}
