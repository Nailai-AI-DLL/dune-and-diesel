import * as THREE from 'three/webgpu';
import { attribute, smoothstep, texture, uv, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { KINDS, type Details, type Item, type Kind, type Walker } from './cityDetail';
import { boxes, car, paint, painted } from './cityParts';
import { now } from './daylight';
import { seeded } from './textures';

const flat = (g: THREE.BufferGeometry) => (g.index ? g.toNonIndexed() : g);
const merge = (list: THREE.BufferGeometry[]) => mergeGeometries(list.map((g) => { const f = flat(g); for (const name of Object.keys(f.attributes)) if (!['position', 'normal', 'color'].includes(name)) f.deleteAttribute(name); return f; }));
const tube = (r: number, h: number, x: number, y: number, z: number, tint: number, sides = 10) => paint(new THREE.CylinderGeometry(r, r, h, sides).translate(x, y, z), tint);
/** 一叢枝葉:把多面體的角隨機推移,看起來就不是球 */
function leaves(r: number, x: number, y: number, z: number, tint: number, random: () => number) {
  const g = new THREE.IcosahedronGeometry(r, 1), p = g.attributes.position, seen = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(2)).join();
    if (!seen.has(key)) seen.set(key, 0.78 + random() * 0.4);
    const k = seen.get(key)!; p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.85, p.getZ(i) * k);
  }
  g.translate(x, y, z).computeVertexNormals();
  return paint(g, tint);
}

/** 白色部分會乘上每一件的顏色 */
const SHAPES: Record<Exclude<Kind, 'shop' | 'sign'>, () => THREE.BufferGeometry> = {
  box: () => boxes(1, 1, 1, 0, 0.5, 0, 0xffffff),
  // 陽台:樓板、落地門、扶手與欄板
  balcony: () => merge([boxes(2.9, 0.16, 1.3, 0, -0.06, 0.65, 0xd9d0bd), boxes(2, 2.3, 0.08, 0, 1.17, 0.03, 0x232d33), boxes(0.07, 2.3, 0.12, 0, 1.17, 0.05, 0xcfc8b8), boxes(2.14, 0.08, 0.14, 0, 2.34, 0.05, 0xcfc8b8),
    boxes(2.8, 0.78, 0.04, 0, 0.52, 1.26, 0xffffff), boxes(0.04, 0.78, 1.2, -1.4, 0.52, 0.64, 0xffffff), boxes(0.04, 0.78, 1.2, 1.4, 0.52, 0.64, 0xffffff), boxes(2.9, 0.07, 0.08, 0, 1.03, 1.26, 0x6f6b64), boxes(0.08, 0.07, 1.28, -1.4, 1.03, 0.64, 0x6f6b64), boxes(0.08, 0.07, 1.28, 1.4, 1.03, 0.64, 0x6f6b64)]),
  ac: () => merge([boxes(0.85, 0.58, 0.34, 0, 0.29, 0.24, 0xdedbd2), paint(new THREE.CylinderGeometry(0.22, 0.22, 0.02, 12).rotateX(Math.PI / 2).translate(-0.12, 0.29, 0.42), 0x3c3f40), boxes(0.9, 0.05, 0.4, 0, -0.03, 0.22, 0x8a8378)]),
  // 遮陽棚:斜布面、前緣垂布與兩側撐桿
  awning: () => merge([boxes(5.6, 0.06, 1.62, 0, -0.27, 0.77, 0xffffff, new THREE.Euler(0.34, 0, 0)), boxes(5.6, 0.26, 0.04, 0, -0.66, 1.54, 0xe2ddd0), boxes(0.05, 0.05, 1.5, -2.75, -0.55, 0.75, 0x55524c), boxes(0.05, 0.05, 1.5, 2.75, -0.55, 0.75, 0x55524c)]),
  tank: () => merge([tube(0.95, 1.7, 0, 1.35, 0, 0xe8e4da, 14), tube(0.4, 0.16, 0, 2.27, 0, 0xc9c4b8), ...[[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]].map(([x, z]) => boxes(0.1, 1, 0.1, x, 0, z, 0x7c7a74))]),
  cooler: () => merge([boxes(2.6, 1.35, 1.7, 0, 0.7, 0, 0xbfbfb8), boxes(2.4, 0.9, 0.04, 0, 0.7, 0.86, 0x6a6e6e), boxes(2.4, 0.9, 0.04, 0, 0.7, -0.86, 0x6a6e6e), tube(0.5, 0.18, -0.62, 1.45, 0, 0x3f4242, 14), tube(0.5, 0.18, 0.62, 1.45, 0, 0x3f4242, 14), boxes(0.35, 0.35, 3.4, 1.55, 0.35, -0.6, 0xaeb0ab), boxes(2.8, 0.5, 0.15, 0, -0.25, 0.6, 0x7c7a74), boxes(2.8, 0.5, 0.15, 0, -0.25, -0.6, 0x7c7a74)]),
  dish: () => merge([tube(0.04, 1.5, 0, 0.25, 0, 0x8d8c88, 6), paint(new THREE.SphereGeometry(0.75, 14, 6, 0, Math.PI * 2, 0, 0.85).rotateX(-0.9).translate(0, 0.75, -0.25), 0xd8d5cb), boxes(0.04, 0.04, 0.7, 0, 1.15, 0.35, 0x8d8c88, new THREE.Euler(0.5, 0, 0))]),
  tree: () => { const r = seeded(3), out = [paint(new THREE.CylinderGeometry(0.13, 0.2, 3, 7).translate(0, 1.5, 0), 0x6f5b45)]; for (const [x, y, z, s] of [[0, 4.3, 0, 1.7], [0.9, 3.6, 0.4, 1.15], [-0.8, 3.7, 0.5, 1.2], [0.1, 3.5, -0.9, 1.15], [-0.4, 5, -0.3, 1.05]]) out.push(leaves(s, x, y, z, r() < 0.5 ? 0x5d7143 : 0x6b7f4c, r)); return merge(out); },
  planter: () => { const r = seeded(8), out = [boxes(1.1, 0.55, 4.2, 0, 0.27, 0, 0xcabfa8), boxes(0.9, 0.04, 4, 0, 0.55, 0, 0x5b4a38)]; for (let i = 0; i < 6; i++) out.push(leaves(0.48 + r() * 0.16, (r() - 0.5) * 0.3, 0.85, -1.65 + i * 0.66, i % 2 ? 0x5f7544 : 0x73864f, r)); return merge(out); },
  cafe: () => merge([paint(new THREE.ConeGeometry(1.55, 0.55, 8, 1, true).translate(0, 2.45, 0), 0xffffff), tube(0.03, 2.5, 0, 1.25, 0, 0xcfc8b8, 6), tube(0.45, 0.05, 0, 0.75, 0, 0xe4ddcc, 12), ...[0, 2.1, 4.2].flatMap((a) => { const x = Math.sin(a) * 0.95, z = Math.cos(a) * 0.95; return [boxes(0.42, 0.06, 0.42, x, 0.45, z, 0x5a4a38), boxes(0.34, 0.45, 0.34, x, 0.22, z, 0x4a4036), boxes(0.42, 0.5, 0.05, x * 1.2, 0.72, z * 1.2, 0x5a4a38, new THREE.Euler(0, a, 0))]; })]),
  bench: () => merge([boxes(1.8, 0.07, 0.5, 0, 0.46, 0, 0x8a6a47), boxes(1.8, 0.42, 0.06, 0, 0.78, -0.25, 0x8a6a47), boxes(0.08, 0.46, 0.45, -0.75, 0.23, 0, 0x4c4a46), boxes(0.08, 0.46, 0.45, 0.75, 0.23, 0, 0x4c4a46), tube(0.24, 0.85, 1.6, 0.42, 0, 0x4f5e57, 10)]),
  signal: () => merge([boxes(0.16, 6, 0.16, 0, 3, 0, 0x4c4f50), boxes(0.12, 0.12, 5, 0, 5.9, 2.4, 0x4c4f50), ...[[4.6, 5.3], [0.25, 3.2]].flatMap(([z, y]) => [boxes(0.36, 1.05, 0.26, 0, y, z, 0x1f2222), boxes(0.2, 0.2, 0.3, 0, y + 0.32, z, 0xb23a2c), boxes(0.2, 0.2, 0.28, 0, y, z, 0x5a4a22), boxes(0.2, 0.2, 0.28, 0, y - 0.32, z, 0x2c5a3a)])]),
  shelter: () => merge([boxes(4.6, 0.12, 1.7, 0, 2.55, 0, 0x5f6b6e), boxes(4.4, 1.9, 0.05, 0, 1.35, -0.75, 0x9fb4b8), boxes(0.1, 2.5, 0.1, -2.1, 1.25, 0.6, 0x5f6b6e), boxes(0.1, 2.5, 0.1, 2.1, 1.25, 0.6, 0x5f6b6e), boxes(0.1, 2.5, 0.1, -2.1, 1.25, -0.75, 0x5f6b6e), boxes(0.1, 2.5, 0.1, 2.1, 1.25, -0.75, 0x5f6b6e), boxes(2.8, 0.08, 0.45, -0.4, 0.5, -0.4, 0x8a6a47), boxes(0.12, 1.8, 1.2, 2.1, 1.35, -0.05, 0xc98f2e)]),
  parked: car,
};

/** 店面與招牌的圖,由程式畫出。左半為 8 面招牌、右半為 4 種櫥窗。店名都是通用字,不是真實商店。 */
const SIGNS = [['CAFE', 'مقهى', '#6b2f22'], ['PHARMACY', 'صيدلية', '#1f6b4a'], ['BAKERY', 'مخبز', '#b5742a'], ['GROCERY', 'بقالة', '#2d5a86'], ['OPTICS', 'نظارات', '#e9e3d3'], ['BARBER', 'حلاق', '#2b2b2e'], ['FLOWERS', 'زهور', '#7d3a5a'], ['LAUNDRY', 'مغسلة', '#3c7f8c']];
function atlas() {
  const S = 1024, canvas = document.createElement('canvas'), c = canvas.getContext('2d')!, random = seeded(77);
  canvas.width = canvas.height = S;
  SIGNS.forEach(([en, ar, back], i) => {
    const y = i * 128, light = back !== '#e9e3d3';
    c.fillStyle = back; c.fillRect(0, y, 512, 128);
    c.fillStyle = light ? '#f7efdd' : '#26343d'; c.textBaseline = 'middle';
    // 招牌比圖格寬扁,先把字壓窄,貼上後才是正常比例
    c.save(); c.translate(0, y); c.scale(0.46, 1);
    c.font = '700 76px "Avenir Next Condensed","Arial Narrow",Arial,sans-serif'; c.textAlign = 'left'; c.fillText(en, 60, 68, 560);
    c.font = '700 74px "Geeza Pro",Tahoma,Arial,sans-serif'; c.textAlign = 'right'; c.fillText(ar, 1053, 62, 380); c.restore();
  });
  for (let i = 0; i < 4; i++) {
    const y = i * 256, x = 512, g = c.createLinearGradient(0, y, 0, y + 256);
    g.addColorStop(0, '#6d5d45'); g.addColorStop(0.45, '#3a342b'); g.addColorStop(1, '#1d1b18');
    c.fillStyle = g; c.fillRect(x, y, 512, 256);
    // 店內燈光,再依行業畫不同陳設
    c.fillStyle = '#ffe2ad'; for (let k = 0; k < 6; k++) c.fillRect(x + 40 + k * 78, y + 26, 34, 7);
    const box = (tint: string, bx: number, by: number, w: number, h: number) => { c.fillStyle = tint; c.fillRect(x + bx, y + by, w, h); }, disc = (tint: string, bx: number, by: number, r: number) => { c.fillStyle = tint; c.beginPath(); c.arc(x + bx, y + by, r, 0, 7); c.fill(); };
    if (i === 0) for (let k = 0; k < 5; k++) { box('#1b1713', 60 + k * 96, 40, 2, 44); disc('#ffd894', 61 + k * 96, 90, 12); box('#a87b4c', 26 + k * 96, 172, 66, 7); box('#2a221b', 56 + k * 96, 179, 6, 70); box('#7a4c30', 20 + k * 96, 196, 20, 50); }
    else if (i === 2) for (let k = 0; k < 15; k++) { box('#8a6a47', 14 + k * 33, 186, 31, 62); box('#5c4632', 14 + k * 33, 108, 31, 6); for (const by of [176, 98]) disc(`hsl(${20 + random() * 30} ${50 + random() * 25}% ${48 + random() * 20}%)`, 29 + k * 33, by, 9 + random() * 4); }
    else if (i === 3) for (let k = 0; k < 6; k++) { box('#d3d0c8', 22 + k * 82, 150, 66, 96); disc('#39464c', 55 + k * 82, 200, 24); box('#8fa3a8', 26 + k * 82, 60, 58, 72); }
    else for (let r = 0; r < 3; r++) for (let k = 0; k < 34; k++) { c.fillStyle = `hsl(${Math.floor(random() * 360)} ${18 + i * 6}% ${28 + random() * 34}%)`; const h = 14 + random() * 26; if (random() < 0.8) c.fillRect(x + 14 + k * 14.4, y + 116 + r * 52 - h, 11, h); }
    c.fillStyle = '#221e19'; if (i === 1) for (let r = 0; r < 3; r++) c.fillRect(x + 10, y + 116 + r * 52, 492, 5);
    // 門、直櫺與玻璃反光
    const door = x + 60 + i * 110; c.fillStyle = 'rgb(20 26 29 / .86)'; c.fillRect(door, y + 40, 92, 216);
    c.fillStyle = '#c9c1ae'; for (const at of [0, 126, 254, 380, 504]) c.fillRect(x + at, y, 8, 256); c.fillRect(x, y, 512, 10); c.fillRect(x, y + 244, 512, 12); c.fillRect(door - 6, y + 34, 6, 222); c.fillRect(door + 92, y + 34, 6, 222); c.fillRect(door - 6, y + 34, 104, 6);
    c.fillStyle = 'rgb(190 210 220 / .13)'; c.beginPath(); c.moveTo(x + 150, y + 10); c.lineTo(x + 290, y + 10); c.lineTo(x + 170, y + 244); c.lineTo(x + 30, y + 244); c.fill();
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

const up = new THREE.Vector3(0, 1, 0);
/** 同一種構件合成一次繪製;每件可有不同縮放與顏色 */
function many(g: THREE.BufferGeometry, material: THREE.Material, list: Item[]) {
  const mesh = new THREE.InstancedMesh(g, material, list.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color(), size = new THREE.Vector3(), at = new THREE.Vector3();
  list.forEach((s, i) => {
    // box 以外的構件只有等比縮放
    if (s.kind === 'box') size.set(s.sx, s.sy, s.sz); else size.setScalar(s.sx);
    mesh.setMatrixAt(i, m.compose(at.set(s.x, s.y, s.z), q.setFromAxisAngle(up, s.dir), size)); mesh.setColorAt(i, c.set(s.tint));
  });
  mesh.frustumCulled = false;
  return mesh;
}
const person = () => merge([paint(new THREE.CylinderGeometry(0.15, 0.24, 1.05, 8).translate(0, 0.95, 0), 0xffffff), boxes(0.12, 0.5, 0.15, -0.09, 0.25, 0.09, 0x3a332c), boxes(0.12, 0.5, 0.15, 0.09, 0.25, -0.09, 0x3a332c), boxes(0.09, 0.62, 0.11, -0.25, 1.12, 0.06, 0xe8e4dc), boxes(0.09, 0.62, 0.11, 0.25, 1.12, -0.06, 0xe8e4dc), paint(new THREE.SphereGeometry(0.125, 10, 8).translate(0, 1.62, 0), 0xa87755), paint(new THREE.SphereGeometry(0.135, 10, 5, 0, Math.PI * 2, 0, 1.5).translate(0, 1.64, -0.015), 0x2b2420)]);

/** 最近一圈的立體構件、街道物件與行人 */
export class CityDetail {
  readonly group = new THREE.Group();
  private fine: THREE.Object3D[] = [];
  /** 陽光造成的影子,入夜後不畫 */ private sunny = new THREE.Group(); private glowing: { m: THREE.MeshStandardNodeMaterial; glow: THREE.Node<'vec3'> }[] = [];
  private people: THREE.InstancedMesh;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private at = new THREE.Vector3(); private size = new THREE.Vector3();

  constructor(private details: Details) {
    const { items, shades, pools, walkers } = details, plain = painted(0.8, 0.02), leaf = painted(0.85, 0), glossy = painted(0.35, 0.3), art = atlas();
    plain.side = THREE.DoubleSide;
    this.group.add(this.sunny);
    const add = (o: THREE.Object3D, fine: boolean, to = this.group) => { to.add(o); if (fine) this.fine.push(o); };
    for (const kind of KINDS) for (const fine of [false, true]) {
      const list = items.filter((i) => i.kind === kind && i.fine === fine);
      if (!list.length) continue;
      if (kind === 'shop' || kind === 'sign') { add(this.pictures(kind, list, art), fine); continue; }
      add(many(SHAPES[kind](), kind === 'parked' ? glossy : kind === 'tree' || kind === 'planter' ? leaf : plain, list), fine);
    }
    // 牆上的影子:平行四邊形直接寫進矩陣
    const dark = new THREE.MeshBasicMaterial({ color: 0x1c1710, transparent: true, opacity: 0.36, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4, fog: false });
    for (const fine of [false, true]) {
      const list = shades.filter((s) => s.fine === fine), shade = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), dark, list.length);
      list.forEach(({ o, a, b }, i) => shade.setMatrixAt(i, this.m.set(a[0], b[0], 0, o[0], a[1], b[1], 1, o[1], a[2], b[2], 0, o[2], 0, 0, 0, 1)));
      shade.frustumCulled = false; add(shade, fine, this.sunny);
    }
    const soft = new THREE.MeshBasicNodeMaterial({ color: 0x1c1710, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12, fog: false });
    soft.opacityNode = smoothstep(0.36, 0.5, uv().sub(0.5).length()).oneMinus().mul(0.42);
    for (const fine of [false, true]) {
      const list = pools.filter((p) => p.fine === fine), pool = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), soft, list.length);
      list.forEach((p, i) => pool.setMatrixAt(i, this.m.compose(this.at.set(p.x, 0.04, p.z), this.q.setFromAxisAngle(up, p.dir), this.size.set(p.rx, 1, p.rz))));
      pool.frustumCulled = false; add(pool, fine, this.sunny);
    }
    this.people = new THREE.InstancedMesh(person(), painted(0.9, 0), walkers.length);
    const c = new THREE.Color(); walkers.forEach((w, i) => this.people.setColorAt(i, c.set(w.tint)));
    this.people.frustumCulled = false; add(this.people, true);
    this.walk(0);
  }
  /** 貼圖構件:每件取圖集中的一格 */
  private pictures(kind: 'shop' | 'sign', list: Item[], art: THREE.Texture) {
    const shop = kind === 'shop', g = shop ? new THREE.PlaneGeometry(5.8, 2.75).translate(0, 1.38, 0.1) : new THREE.BoxGeometry(5.4, 0.62, 0.16).translate(0, 0.31, 0.16);
    const cell = new Float32Array(list.length * 4);
    list.forEach((s, i) => cell.set(shop ? [0.5, 0.25, 0.5, 1 - (s.cell + 1) * 0.25] : [0.5, 0.125, 0, 1 - (s.cell + 1) * 0.125], i * 4));
    g.setAttribute('cell', new THREE.InstancedBufferAttribute(cell, 4));
    const m = new THREE.MeshStandardNodeMaterial({ roughness: shop ? 0.3 : 0.6, metalness: shop ? 0.15 : 0 }), pick = attribute<'vec4'>('cell', 'vec4');
    m.colorNode = texture(art, uv().mul(pick.xy).add(pick.zw));
    this.glowing.push({ m, glow: (m.colorNode as THREE.Node<'vec4'>).rgb.mul(shop ? vec3(2.6, 2.1, 1.5) : vec3(1.3)).mul(now.lamps) });
    return many(g, m, list);
  }
  /** 入夜時櫥窗與招牌亮燈 */
  setTime(late: boolean) { this.sunny.visible = !late; for (const { m, glow } of this.glowing) { m.emissiveNode = late ? glow : null; m.needsUpdate = true; } }

  /** 高畫質全部顯示,中畫質省略細小構件與行人,低畫質整組不畫 */
  level(quality: 'high' | 'medium' | 'low') {
    this.group.visible = quality !== 'low';
    for (const o of this.fine) o.visible = quality === 'high';
  }
  /** 行人沿固定的方形路線走,轉角直接轉向 */
  walk(time: number) {
    if (!this.group.visible || !this.people.visible) return;
    this.details.walkers.forEach((w: Walker, i) => {
      const side = w.r * 2, lap = side * 4, d = (((w.at * lap + w.speed * time) % lap) + lap) % lap, k = Math.floor(d / side), t = d - k * side - w.r, c = [1, 0, -1, 0][k], s = [0, 1, 0, -1][k];
      const step = time * Math.abs(w.speed) * 4.6 + i;
      this.at.set(c * w.r - s * t, Math.abs(Math.sin(step)) * 0.035, s * w.r + c * t);
      this.q.setFromAxisAngle(up, Math.atan2(-s, c) + (w.speed > 0 ? 0 : Math.PI) + Math.sin(step) * 0.07);
      this.people.setMatrixAt(i, this.m.compose(this.at, this.q, this.size.setScalar(w.scale)));
    });
    this.people.instanceMatrix.needsUpdate = true;
  }
}
