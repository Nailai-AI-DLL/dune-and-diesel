import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import type { Time } from '../config/settings';

/** 指向太陽的方向:約 38° 仰角的下午陽光 */
export const SUN = new THREE.Vector3(0.62, 0.62, -0.48).normalize();

/** 一個時段的天空與光線。三個時段的數值都已定案,不可改動 */
export interface Look {
  /** 天空最亮的方向 */ glowAt: THREE.Vector3; /** 投影的主光從哪裡來 */ from: THREE.Vector3;
  sun: number; power: number; environment: number;
  horizon: number; low: number; zenith: number; /** 太陽或月亮周圍的光暈顏色、範圍大與小的強度 */ glow: number; halo: number; core: number;
  /** 反光裡的地面顏色 */ bounce: number;
  /** 地面天光的倍率 */ ambient: [number, number, number];
  /** 自己不受光照的東西(塵土、水霧、玻璃髒污)的倍率 */ tint: [number, number, number];
  cloud: number; stars: number; moon: number;
  /** 亮著的窗戶比例 */ windows: number; /** 路燈、車燈、燈具光暈與工作燈的強度 */ lamps: number; /** 四角照明塔照到地面的強度 */ masts: number;
}
const dir = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).normalize();
export const LOOKS: Readonly<Record<Time, Look>> = {
  day: { glowAt: SUN, from: SUN, sun: 0xffe2b8, power: 3.6, environment: 0.75, horizon: 0xe3d3ba, low: 0xb9cbd8, zenith: 0x4f86bd, glow: 0xffd9a0, halo: 0.22, core: 0.25, bounce: 0xa88d68, ambient: [1, 1, 1], tint: [1, 1, 1], cloud: 0xfaf3e8, stars: 0, moon: 0, windows: 0, lamps: 0, masts: 0 },
  // 太陽剛落到樓後:天邊還是橘的,影子拉長
  dusk: { glowAt: dir(0.62, 0.02, 0.78), from: dir(0.6, 0.3, 0.74), sun: 0xffb184, power: 1.05, environment: 0.5, horizon: 0xb08478, low: 0x74708f, zenith: 0x263c66, glow: 0xff8a48, halo: 0.2, core: 0.4, bounce: 0x54484a, ambient: [0.36, 0.35, 0.44], tint: [0.4, 0.34, 0.36], cloud: 0xe79a78, stars: 0.12, moon: 0, windows: 0.3, lamps: 0.6, masts: 24 },
  // 都市的夜空不是全黑,天邊被燈火映亮;月光給出影子的方向
  night: { glowAt: dir(-0.34, 0.42, 0.84), from: dir(-0.42, 0.62, 0.66), sun: 0xa9c0ea, power: 0.3, environment: 0.2, horizon: 0x342f36, low: 0x151c2e, zenith: 0x060a15, glow: 0x8fa6d0, halo: 0.05, core: 0.12, bounce: 0x1a1815, ambient: [0.06, 0.07, 0.1], tint: [0.065, 0.07, 0.09], cloud: 0x262733, stars: 1, moon: 1, windows: 0.42, lamps: 1, masts: 18 },
};

const day = LOOKS.day, c = (hex: number) => uniform(new THREE.Color(hex)), v = (a: readonly [number, number, number]) => uniform(new THREE.Vector3(...a));
/** 材質共用的時段數值;白天為原本的固定值與倍率 1 */
export const now = {
  glowAt: uniform(day.glowAt.clone()), from: uniform(day.from.clone()), horizon: c(day.horizon), low: c(day.low), zenith: c(day.zenith), glow: c(day.glow), halo: uniform(day.halo), core: uniform(day.core),
  bounce: c(day.bounce), ambient: v(day.ambient), tint: v(day.tint), cloud: c(day.cloud), stars: uniform(0), moon: uniform(0), windows: uniform(0), lamps: uniform(0),
};
export function apply(look: Look) {
  now.glowAt.value.copy(look.glowAt); now.from.value.copy(look.from);
  for (const k of ['horizon', 'low', 'zenith', 'glow', 'bounce', 'cloud'] as const) now[k].value.set(look[k]);
  for (const k of ['halo', 'core', 'stars', 'moon', 'windows', 'lamps'] as const) now[k].value = look[k];
  now.ambient.value.set(...look.ambient); now.tint.value.set(...look.tint);
}
