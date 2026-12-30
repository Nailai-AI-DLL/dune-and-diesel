import * as THREE from 'three/webgpu';
import { expect, test } from 'vitest';
import { params } from '../src/config/params';
import { Preferences } from '../src/config/settings';
import { apply, LOOKS, now, SUN } from '../src/render/daylight';
import { siteEdge } from '../src/render/siteEdge';
import { LAMP, lampsIn, reach, WorkLights } from '../src/render/workLights';

const store = (text: string | null) => { let v = text; return { getItem: () => v, setItem: (_: string, s: string) => { v = s; } }; };

test('時段預設白天;舊設定與不認得的值都當白天,選過的會記住', () => {
  expect(new Preferences(store(null)).now.time).toBe('day');
  expect(new Preferences(store('{"lang":"ja"}')).now).toMatchObject({ lang: 'ja', time: 'day' });
  expect(new Preferences(store('{"time":"noon"}')).now.time).toBe('day');
  const s = store(null); new Preferences(s).set({ time: 'night' });
  expect(new Preferences(s).now.time).toBe('night');
});

test('白天的光線維持定案的數值', () => {
  expect(SUN.toArray().map((v) => +v.toFixed(4))).toEqual([0.6202, 0.6202, -0.4802]);
  expect(LOOKS.day).toMatchObject({ sun: 0xffe2b8, power: 3.6, environment: 0.75, horizon: 0xe3d3ba, low: 0xb9cbd8, zenith: 0x4f86bd, glow: 0xffd9a0, halo: 0.22, core: 0.25, bounce: 0xa88d68, ambient: [1, 1, 1], tint: [1, 1, 1], windows: 0, lamps: 0, masts: 0 });
});

test('換到夜晚再換回白天,共用的數值完全還原', () => {
  const read = () => JSON.stringify(Object.entries(now).map(([k, u]) => [k, u.value]));
  apply(LOOKS.day); const before = read();
  apply(LOOKS.night); expect(read()).not.toBe(before);
  apply(LOOKS.day); expect(read()).toBe(before);
});

/** 兩盞燈合併在同一個網格 */
const machine = () => {
  const root = new THREE.Group(), lamp = new THREE.MeshStandardMaterial({ name: LAMP }), a = new THREE.BoxGeometry(0.1, 0.1, 0.04).translate(-0.4, 1.5, 1), b = new THREE.BoxGeometry(0.1, 0.1, 0.04).translate(0.4, 1.5, 1);
  const g = new THREE.BufferGeometry(), all = [...a.toNonIndexed().attributes.position.array, ...b.toNonIndexed().attributes.position.array];
  g.setAttribute('position', new THREE.Float32BufferAttribute(all, 3));
  root.add(new THREE.Mesh(g, lamp)); return { root, lamp, mesh: root.children[0] as THREE.Mesh };
};

test('同一個網格裡的兩盞燈分得開', () => {
  const { lamps } = lampsIn(machine().root);
  expect(lamps.map((l) => +l.at.x.toFixed(2)).sort()).toEqual([-0.4, 0.4]);
});

test('夜裡只有正在開的機具亮燈,白天全部關掉並還原材質', () => {
  const lights = new WorkLights(params.world.size / 2), one = machine(), two = machine(); two.mesh.material = one.lamp;
  const spots = () => lights.group.children.filter((o) => o instanceof THREE.SpotLight && o.visible).length;
  lights.set(LOOKS.day); lights.update(one.root, false);
  expect([spots(), lights.shining, one.mesh.material === one.lamp]).toEqual([0, null, true]);
  lights.set(LOOKS.night); lights.update(one.root, false);
  expect(one.mesh.material).not.toBe(one.lamp); expect(two.mesh.material).toBe(one.lamp); expect(spots()).toBe(6);
  // 光往機具前方(+Z)照
  const [beam] = lights.shining!; expect(reach(beam, 0, 0, 7)).toBeGreaterThan(1); expect(reach(beam, 0, 0, -7)).toBe(0);
  // 機具轉向,光跟著轉
  one.root.rotation.y = Math.PI; lights.update(one.root, false);
  expect(reach(beam, 0, 0, -7)).toBeGreaterThan(1);
  lights.update(two.root, false); expect(one.mesh.material).toBe(one.lamp); expect(two.mesh.material).not.toBe(one.lamp);
  lights.set(LOOKS.day); expect(two.mesh.material).toBe(one.lamp); expect(spots()).toBe(0);
});

test('夜裡辦公室的亮窗跟著辦公室一起隱藏,不會浮在半空;白天不畫', () => {
  const edge = siteEdge(64), windows = () => edge.group.children.filter((o) => o instanceof THREE.InstancedMesh && o.material instanceof THREE.MeshBasicMaterial && o.visible).length, eye = new THREE.PerspectiveCamera();
  edge.update(eye); expect(windows()).toBe(0);
  edge.setTime(true); edge.update(eye); expect(windows()).toBe(4);
  eye.position.set(70, 5, 0); edge.update(eye); expect(windows()).toBe(3);
  edge.setTime(false); edge.update(eye); expect(windows()).toBe(0);
});

test('黃昏與夜晚維持定案的顏色與亮度', () => {
  const dir = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).normalize();
  expect(LOOKS.dusk).toEqual({ glowAt: dir(0.62, 0.02, 0.78), from: dir(0.6, 0.3, 0.74), sun: 0xffb184, power: 1.05, environment: 0.5, horizon: 0xb08478, low: 0x74708f, zenith: 0x263c66, glow: 0xff8a48, halo: 0.2, core: 0.4, bounce: 0x54484a, ambient: [0.36, 0.35, 0.44], tint: [0.4, 0.34, 0.36], cloud: 0xe79a78, stars: 0.12, moon: 0, windows: 0.3, lamps: 0.6, masts: 24 });
  expect(LOOKS.night).toEqual({ glowAt: dir(-0.34, 0.42, 0.84), from: dir(-0.42, 0.62, 0.66), sun: 0xa9c0ea, power: 0.3, environment: 0.2, horizon: 0x342f36, low: 0x151c2e, zenith: 0x060a15, glow: 0x8fa6d0, halo: 0.05, core: 0.12, bounce: 0x1a1815, ambient: [0.06, 0.07, 0.1], tint: [0.065, 0.07, 0.09], cloud: 0x262733, stars: 1, moon: 1, windows: 0.42, lamps: 1, masts: 18 });
  // 工作燈與照明塔:[強度, 角度, 邊緣柔和度, 衰減]
  const lights = new WorkLights(params.world.size / 2), spots = () => lights.group.children.filter((o) => o instanceof THREE.SpotLight).map((s) => [s.intensity, s.angle, s.penumbra, s.decay]), mast = [18, 1.05, 0.7, 1];
  lights.set(LOOKS.night); lights.update(machine().root, false);
  expect(spots()).toEqual([mast, mast, mast, mast, [30, 0.72, 0.75, 1.15], [26, 0.62, 0.8, 1.15]]);
});
