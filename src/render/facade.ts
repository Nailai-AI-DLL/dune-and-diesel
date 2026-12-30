import * as THREE from 'three/webgpu';
import { abs, attribute, atan, cameraPosition, cameraViewMatrix, color, dot, float, floor, fract, fwidth, hash, max, min, mix, normalGeometry, normalize, positionGeometry, positionWorld, smoothstep, step, texture, uv, vec2, vec3, vec4 } from 'three/tsl';
import { GRID } from './cityPlan';
import { now, SUN } from './daylight';
import { detailTextures } from './textures';

export type F = THREE.Node<'float'>;
/** 亂數編號要保持為正:負數轉成無號整數後全變成 0,整面牆的窗戶會一模一樣 */
const NONNEGATIVE = 5000;
/** 重複圖樣中 lo–hi 之間為 1;看得太遠、格子比像素還小時改用平均值,不會閃爍 */
export const band = (t: F, lo: number, hi: number): F => {
  const f = fract(t), w = fwidth(t).max(0.0001);
  const sharp = smoothstep(float(lo).sub(w), float(lo).add(w), f).mul(float(1).sub(smoothstep(float(hi).sub(w), float(hi).add(w), f)));
  return mix(sharp, float(hi - lo), smoothstep(0.25, 0.7, w));
};
/** v 是否在 lo–hi 之間,邊緣以 w 柔化;不重複 */
const within = (v: F, lo: F, hi: F, w: F): F => smoothstep(lo.sub(w), lo.add(w), v).mul(float(1).sub(smoothstep(hi.sub(w), hi.add(w), v)));

/** 夜裡哪些窗亮著、什麼顏色:住家一扇一扇,辦公樓一段樓層一起亮。太遠時收斂成平均 */
function windowLight(id: F, bay: F, storey: F, homes: F, many: F) {
  const office = floor(bay.div(5)).add(floor(storey).mul(37)).add(floor(id.div(911)).mul(13)).add(NONNEGATIVE), pick = mix(hash(office.add(211)), hash(id.add(4243)), homes);
  const strength = hash(id.add(577)).mul(0.9).add(0.35), on = mix(step(pick, now.windows).mul(strength), now.windows.mul(0.8), many);
  const tone = mix(mix(color(0xffb566), color(0xffd9a3), hash(id.add(97))), color(0xe6eeff), mix(step(0.45, hash(office.add(5))), step(0.88, hash(id.add(13))), homes));
  return { on, tone: mix(tone, color(0xffd3a0), many) };
}
/** 路燈映在低樓層牆上的暖光 */
const streetGlow = (wall: THREE.Node<'vec3'>, height: F) => wall.mul(color(0xffb873)).mul(height.max(0).div(7).negate().exp().mul(0.3)).mul(now.lamps);

/**
 * 大樓牆面。窗戶不是貼在牆上的色塊:依視線與陽光方向算出內凹的窗洞、窗洞裡的陰影、
 * 玻璃後的房間,帷幕玻璃則映出對面的天際線。看得太遠時全部收斂成平均色,不會閃爍。
 */
export function facade(round: boolean, late = false) {
  const size = attribute<'vec3'>('size', 'vec3'), look = attribute<'vec3'>('look', 'vec3'), tint = attribute<'vec3'>('tint', 'vec3');
  const p = positionGeometry, n = normalGeometry, style = look.x, seed = look.y, base = look.z;
  const side = step(0.5, abs(n.x)), roof = step(0.5, abs(n.y)), wallOnly = float(1).sub(roof);
  const across: F = round ? uv().x.mul(size.x).mul(Math.PI) : mix(p.x.mul(size.x), p.z.mul(size.z), side), up: F = p.y.mul(size.y);
  const is = (k: number): F => step(k - 0.5, style).mul(float(1).sub(step(k + 0.5, style)));
  const punched = is(0), curtain = is(1), ribbon = is(2), pick = (a: number, b: number, c: number): F => punched.mul(a).add(curtain.mul(b)).add(ribbon.mul(c));
  const wide = pick(GRID.bay[0], GRID.bay[1], GRID.bay[2]).add(is(3).mul(5)), tall = float(GRID.storey);
  const bay = across.div(wide).add(0.5), storey = up.div(tall), fu = fract(bay), fv = fract(storey);
  // 窗洞在每一格裡的範圍;沒有窗的牆面也給一個範圍,才不會除以零
  const u0 = pick(0.24, 0.05, 0.03), u1 = pick(0.76, 0.95, 0.97).add(is(3)), v0 = pick(0.3, 0.16, 0.34), v1 = pick(0.78, 0.97, 0.86).add(is(3));
  const flat = band(bay, 0.24, 0.76).mul(band(storey, 0.3, 0.78)).mul(punched).add(band(bay, 0.05, 0.95).mul(band(storey, 0.16, 0.97)).mul(curtain)).add(band(bay, 0.03, 0.97).mul(band(storey, 0.34, 0.86)).mul(ribbon)).mul(wallOnly);
  const wu = fwidth(bay).max(0.0001), wv = fwidth(storey).max(0.0001), many = smoothstep(0.12, 0.45, max(wu, wv)), near = float(1).sub(many);

  // 視線進入牆面後的走向(公尺)
  const view = normalize(positionWorld.sub(cameraPosition)), T = round ? vec3(n.z, 0, n.x.negate()) : mix(vec3(1, 0, 0), vec3(0, 0, 1), side);
  const into = dot(view, n).negate().max(0.12), tu = dot(view, T), tv = view.y, deep = pick(0.42, 0.1, 0.5).mul(near);
  const gu = fu.add(tu.div(into).mul(deep).div(wide)), gv = fv.add(tv.div(into).mul(deep).div(tall));
  const seen = mix(float(1), within(gu, u0, u1, wu).mul(within(gv, v0, v1, wv)), near);
  const glass = flat.mul(seen), reveal = flat.mul(float(1).sub(seen));
  // 窗洞四壁:頂面背光、窗台受光
  const lintel = step(v1, gv), sill = step(gv, v0), jamb = mix(mix(float(0.62), float(0.34), lintel), float(1), sill);

  // 陽光照進窗洞的範圍;背光面沒有
  const sun = late ? now.from : vec3(SUN.x, SUN.y, SUN.z), facing = dot(sun, n), lean = deep.div(facing.max(0.1));
  const sunlit = within(gu.add(dot(sun, T).mul(lean).div(wide)), u0, u1, wu.add(0.004)).mul(within(gv.add(sun.y.mul(lean).div(tall)), v0, v1, wv.add(0.004)));
  const shade = mix(float(1), mix(float(0.5), float(1), sunlit), smoothstep(0, 0.1, facing).mul(near));

  // 每扇窗各自的亂數;太遠時收斂成平均
  const id = floor(bay).add(floor(storey).mul(57)).add(floor(side.mul(2).add(n.x).add(n.z.mul(3))).mul(911)).add(floor(seed.mul(131))).add(NONNEGATIVE);
  const each = mix(hash(id), float(0.5), many), other = mix(hash(id.add(7919)), float(0.5), many);
  // 玻璃後的房間:找出視線先碰到側牆、天花板、地板還是後牆
  const x = gu.sub(u0).mul(wide).clamp(0, 6), room = u1.sub(u0).mul(wide), y = gv.mul(tall).clamp(0, GRID.storey), far = float(4.5);
  const hitX = mix(x, room.sub(x), step(0, tu)).div(abs(tu).max(0.02)), hitY = mix(y, tall.sub(y), step(0, tv)).div(abs(tv).max(0.02)), hitZ = far.div(into);
  const reach = min(min(hitX, hitY), hitZ), depth = reach.mul(into).div(far).clamp(0, 1), flatHit = step(hitY, min(hitX, hitZ)), ceiling = flatHit.mul(step(0, tv)), back = step(hitZ, min(hitX, hitY));
  const lamp = ceiling.mul(within(fract(depth.mul(2)), float(0.4), float(0.6), float(0.06))).mul(step(0.55, other));
  const inside = mix(color(0x6d675d), color(0x9a8f7d), other).mul(mix(float(0.8), float(1.25), ceiling)).mul(mix(float(1), float(0.72), back)).mul(mix(float(0.55), float(0.1), depth)).add(color(0xffe9c4).mul(lamp.mul(0.8)));
  // 捲簾放下的高度、兩側的窗簾
  const drop = other.mul(other).mul(step(0.35, each)).mul(0.9), high = gv.sub(v0).div(v1.sub(v0)), along = gu.sub(u0).div(u1.sub(u0));
  const blind = max(step(float(1).sub(drop), high), step(abs(along.sub(0.5)), 0.5).mul(step(0.36, abs(along.sub(0.5)))).mul(step(each, 0.4)).mul(punched)).mul(float(1).sub(curtain.mul(0.75))).mul(near);
  const cloth = mix(color(0xcfc3ab), color(0xa9a294), fract(each.mul(7))).mul(float(0.9).add(fract(along.mul(9)).mul(0.1)));
  // 窗框與分割
  const edge = min(min(gu.sub(u0), u1.sub(gu)).mul(wide), min(gv.sub(v0), v1.sub(gv)).mul(tall)), split = abs(along.sub(0.5)).mul(room);
  const frame = max(step(edge, 0.06), step(split, 0.035).mul(float(1).sub(curtain))).mul(near).mul(glass);

  // 帷幕玻璃映出對面的樓:依反射方向查一條固定的天際線
  const r = view.add(n.mul(into.mul(2))), turn = atan(r.x, r.z).mul(9).add(positionWorld.x.add(positionWorld.z).mul(0.035)), rise = r.y.div(vec2(r.x, r.z).length().max(0.05)).add(positionWorld.y.mul(0.0025));
  const tower = hash(floor(turn).add(500)), skyline = float(1).sub(smoothstep(-0.02, 0.03, rise.sub(tower.mul(tower).mul(0.75).add(0.06))));
  const mirrored = skyline.mul(mix(float(0.45), float(0.7), tower)).mul(near.mul(0.7).add(0.3));

  const { sand } = detailTextures(), spot = vec2(across, up.add(base)).add(seed.mul(3));
  // 牆面:細紋、雨水沖刷的直條、窗台下的水痕、樓板接縫
  const grain = texture(sand, spot.div(5)).b, streak = texture(sand, spot.div(vec2(2.6, 46))).b, patch = texture(sand, spot.div(37)).b;
  const under = within(fu, u0, u1, float(0.05)).mul(smoothstep(0.05, 0.3, fv)).mul(step(fv, v0)).mul(punched);
  const joint = float(1).sub(band(storey, 0.02, 1)).mul(near), dirt = smoothstep(0.42, 0.75, streak).mul(0.17).add(under.mul(streak).mul(0.22)).add(smoothstep(0.4, 0.8, patch).mul(0.1));
  const wall = tint.mul(mix(float(1), float(0.82), roof)).mul(mix(float(0.8), float(1), smoothstep(0, 7, up.add(base)))).mul(grain.mul(0.2).add(0.9)).mul(float(1).sub(dirt)).mul(float(1).sub(joint.mul(0.2)));

  const tone = mix(mix(color(0x26343d), color(0x51656f), each), mix(color(0x3d5b69), color(0x86a5af), each.mul(0.4).add(fract(seed).mul(0.5))), curtain);
  const pane = mix(mix(tone, inside, near.mul(mix(float(0.75), float(0.1), curtain))), tone.mul(0.42), mirrored.mul(curtain.mul(0.6).add(0.1)));
  const metal = mix(color(0xe3ddd0), color(0x59605f), max(curtain, step(0.55, fract(seed.mul(3.7)))));
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = mix(mix(mix(wall, wall.mul(jamb), reveal), mix(pane, cloth, blind).mul(shade), glass), metal.mul(shade), frame);
  const clear = glass.mul(float(1).sub(blind.mul(0.8))).mul(float(1).sub(frame));
  m.roughnessNode = mix(float(0.92), float(0.14), clear);
  m.metalnessNode = clear.mul(mix(float(0.3), float(0.78), curtain)).mul(float(1).sub(mirrored.mul(0.5)));
  // 每片玻璃都裝得不完全平,反光才會一塊一塊的
  const tilt = vec3(hash(id.add(31)).sub(0.5), hash(id.add(67)).sub(0.5), hash(id.add(101)).sub(0.5)).mul(0.07).mul(clear).mul(near);
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(n.add(tilt), 0)).xyz);
  if (late) {
    // 亮著的房間:看得到深處較暗的牆與天花板上的燈,拉上簾子的透出柔光
    const { on, tone: bulb } = windowLight(id, bay, storey, punched, many), room = mix(float(1), float(0.3), depth).mul(mix(float(1), float(0.75), back)).add(lamp.mul(2.5));
    const glow = bulb.mul(mix(mix(float(0.55), room, near), cloth.x.mul(0.8), blind)).mul(clear.max(glass.mul(blind).mul(0.8))).mul(on);
    m.emissiveNode = glow.add(streetGlow(wall, up.add(base)).mul(float(1).sub(glass)));
  }
  return m;
}

/** 遠處與低畫質用的簡單牆面:窗戶只是色塊,花費約為完整牆面的幾分之一。明暗與完整牆面的平均一致,兩者並排看不出接縫 */
export function plainFacade(round: boolean, late = false) {
  const size = attribute<'vec3'>('size', 'vec3'), look = attribute<'vec3'>('look', 'vec3'), tint = attribute<'vec3'>('tint', 'vec3');
  const p = positionGeometry, n = normalGeometry, style = look.x, seed = look.y, base = look.z;
  const side = step(0.5, abs(n.x)), roof = step(0.5, abs(n.y));
  const across: F = round ? uv().x.mul(size.x).mul(Math.PI) : mix(p.x.mul(size.x), p.z.mul(size.z), side);
  const up: F = p.y.mul(size.y);
  const is = (k: number): F => step(k - 0.5, style).mul(float(1).sub(step(k + 0.5, style)));
  const punched = is(0), curtain = is(1), ribbon = is(2);
  const bay = across.div(punched.mul(3.3).add(curtain.mul(1.7)).add(ribbon.mul(6)).add(is(3).mul(5))).add(0.5), storey = up.div(3.5);
  const glass = band(bay, 0.24, 0.76).mul(band(storey, 0.3, 0.78)).mul(punched)
    .add(band(bay, 0.05, 0.95).mul(band(storey, 0.16, 0.97)).mul(curtain))
    .add(band(bay, 0.03, 0.97).mul(band(storey, 0.34, 0.86)).mul(ribbon)).mul(float(1).sub(roof));
  // 每扇窗深淺不同;太遠時收斂成平均
  const many = smoothstep(0.3, 1, max(fwidth(bay), fwidth(storey)));
  const each = mix(hash(floor(bay).add(floor(storey).mul(57)).add(floor(side.mul(2).add(n.x).add(n.z.mul(3))).mul(911)).add(floor(seed.mul(131))).add(NONNEGATIVE)), float(0.5), many);
  const blind = step(0.8, each).mul(float(1).sub(curtain)).mul(float(1).sub(many));
  const pane = mix(mix(color(0x26343d), color(0x51656f), each), mix(color(0x3d5b69), color(0x86a5af), each.mul(0.55).add(fract(seed).mul(0.45))), curtain);
  const wall = tint.mul(mix(float(1), float(0.82), roof)).mul(mix(float(0.86), float(1), smoothstep(0, 9, up.add(base))));
  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = mix(wall.mul(0.94), mix(pane, color(0xb9ab93), blind.mul(0.8)), glass);
  m.roughnessNode = mix(float(0.92), float(0.16), glass.mul(float(1).sub(blind)));
  m.metalnessNode = glass.mul(float(1).sub(blind)).mul(mix(float(0.35), float(0.75), curtain));
  if (late) {
    const id = floor(bay).add(floor(storey).mul(57)).add(floor(side.mul(2).add(n.x).add(n.z.mul(3))).mul(911)).add(floor(seed.mul(131))).add(NONNEGATIVE), { on, tone } = windowLight(id, bay, storey, punched, many);
    m.emissiveNode = tone.mul(glass).mul(on).mul(0.55).add(streetGlow(wall, up.add(base)).mul(float(1).sub(glass)));
  }
  return m;
}
