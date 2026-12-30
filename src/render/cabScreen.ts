import * as THREE from 'three/webgpu';
import { font, t } from '../i18n';
import type { P2 } from './parts';

const W = 384, H = 256;
type Ctx = CanvasRenderingContext2D;
export interface Readout {
  /** 左上角的狀態;moving 時換色 */ mode: string; moving: boolean;
  /** 前方、左側比另一邊抬高的角度(度) */ front: number; left: number;
  /** 左側的側面圖 */ picture: (c: Ctx) => void;
  amount: { label: string; value: number; full: number; /** 不是土量時顯示的文字 */ text?: string }; /** 引擎負載 0–1 */ effort: number;
  /** 右下角:上車身相對履帶的方向(弧度),或一項讀數 */ swing?: number; reading?: { label: string; text: string };
}
/** 手臂圖的繪圖範圍與位置;前後與高低同比例,手臂任何姿勢都在框內 */
export const BOX = { x: 8, y: 44, w: 228, h: 204 };
interface Joint { r: number; y: number }
/** 側面圖:scale 為每公尺像素,x0、y0 為機具原點在畫面上的位置 */
function sketch(c: Ctx, scale: number, x0: number, y0: number, draw: (X: (r: number) => number, Y: (y: number) => number, poly: (points: readonly Joint[], color: string) => void, wheel: (r: number, y: number, radius: number) => void) => void) {
  const X = (r: number) => x0 + r * scale, Y = (y: number) => y0 - y * scale;
  c.save(); c.beginPath(); c.rect(BOX.x, BOX.y, BOX.w, BOX.h); c.clip();
  c.strokeStyle = '#6d5a3a'; c.lineWidth = 3; c.beginPath(); c.moveTo(8, Y(0)); c.lineTo(236, Y(0)); c.stroke();
  draw(X, Y, (points, color) => { c.fillStyle = color; c.beginPath(); points.forEach((p, i) => (i ? c.lineTo(X(p.r), Y(p.y)) : c.moveTo(X(p.r), Y(p.y)))); c.closePath(); c.fill(); },
    (r, y, radius) => { c.fillStyle = '#57615a'; c.beginPath(); c.arc(X(r), Y(y), radius * scale, 0, 7); c.fill(); c.fillStyle = '#1b2822'; c.beginPath(); c.arc(X(r), Y(y), radius * scale * 0.45, 0, 7); c.fill(); });
  c.restore();
}
const LINE = '#ffc14d', BODY = '#8d7440', DARK = '#57615a', SOIL = '#b98a4e';
const line = (c: Ctx, X: (r: number) => number, Y: (y: number) => number, joints: readonly Joint[]) => {
  c.strokeStyle = LINE; c.lineWidth = 6; c.lineJoin = c.lineCap = 'round'; c.beginPath();
  joints.forEach((p, k) => (k ? c.lineTo(X(p.r), Y(p.y)) : c.moveTo(X(p.r), Y(p.y)))); c.stroke();
};
/** 以 pivot 為軸轉 angle 後的點;u 向前、v 向上 */
const turn = (pivot: Joint, angle: number, points: readonly P2[]) => points.map(([u, v]): Joint => ({ r: pivot.r + Math.cos(angle) * u - Math.sin(angle) * v, y: pivot.y + Math.sin(angle) * u + Math.cos(angle) * v }));

/** 挖土機:關節由車身轉軸往前,最後一點為斗刃 */
export const excavatorPicture = (arm: readonly Joint[]) => (c: Ctx) => sketch(c, 11.6, 66, 166, (X, Y) => {
  c.fillStyle = BODY; c.fillRect(X(-2.6), Y(2.35), 3.9 * 11.6, 1.25 * 11.6); c.fillStyle = DARK; c.fillRect(X(-2), Y(0.95), 4 * 11.6, 0.95 * 11.6);
  line(c, X, Y, arm);
  c.fillStyle = '#eaf3ec'; for (const p of arm.slice(0, -1)) { c.beginPath(); c.arc(X(p.r), Y(p.y), 3.5, 0, 7); c.fill(); }
});
/** 吊車:吊臂、鋼索與吊鉤;load 為吊索在物件上張開的半寬,0 為空鉤 */
export const cranePicture = (pivot: Joint, tip: Joint, hook: Joint, load: number) => (c: Ctx) => sketch(c, 9.4, 46, 226, (X, Y, poly, wheel) => {
  poly([{ r: -3.4, y: 0.8 }, { r: -3.4, y: 1.5 }, { r: 3.3, y: 1.5 }, { r: 3.3, y: 0.8 }], DARK); for (const r of [-1.95, 1.95]) wheel(r, 0.68, 0.68);
  poly([{ r: -3, y: 1.6 }, { r: -3, y: 2.7 }, { r: 0.2, y: 2.7 }, { r: 0.2, y: 3.2 }, { r: 1.6, y: 3.2 }, { r: 1.8, y: 1.6 }], BODY);
  line(c, X, Y, [pivot, tip]);
  c.strokeStyle = '#d9e6da'; c.lineWidth = 2; c.beginPath(); c.moveTo(X(tip.r), Y(tip.y)); c.lineTo(X(hook.r), Y(hook.y)); c.stroke();
  c.fillStyle = '#ff8a4d'; c.beginPath(); c.arc(X(hook.r), Y(hook.y), 4.5, 0, 7); c.fill();
  if (load > 0) { c.beginPath(); c.moveTo(X(hook.r), Y(hook.y)); c.lineTo(X(hook.r - load), Y(hook.y - 1.5)); c.lineTo(X(hook.r + load), Y(hook.y - 1.5)); c.closePath(); c.stroke(); c.fillStyle = '#7fd0ff'; c.fillRect(X(hook.r - load - 0.8), Y(hook.y - 1.5), (load + 0.8) * 2 * 9.4, 6); }
});
/** 破壞球:吊臂、鋼索與盪動中的球 */
export const wreckerPicture = (pivot: Joint, tip: Joint, ball: Joint, radius: number) => (c: Ctx) => sketch(c, 11, 46, 226, (X, Y, poly) => {
  poly([{ r: -2.4, y: 0.1 }, { r: -2.6, y: 0.5 }, { r: -2.4, y: 1 }, { r: 2.4, y: 1 }, { r: 2.6, y: 0.5 }, { r: 2.4, y: 0.1 }], DARK);
  poly([{ r: -2.9, y: 1.2 }, { r: -2.9, y: 2.6 }, { r: 0.2, y: 2.6 }, { r: 0.2, y: 3 }, { r: 1.5, y: 3 }, { r: 1.6, y: 1.2 }], BODY);
  line(c, X, Y, [pivot, tip]);
  c.strokeStyle = '#d9e6da'; c.lineWidth = 2; c.beginPath(); c.moveTo(X(tip.r), Y(tip.y)); c.lineTo(X(ball.r), Y(ball.y)); c.stroke();
  c.fillStyle = '#ff8a4d'; c.beginPath(); c.arc(X(ball.r), Y(ball.y), radius * 11, 0, 7); c.fill();
});
/** 卡車:車斗依實際角度升起,土面高度依載量 */
export const truckPicture = (hinge: Joint, length: number, wall: number, bed: number, fill: number) => (c: Ctx) => sketch(c, 26, 123, 232, (_X, _Y, poly, wheel) => {
  poly([{ r: -3.2, y: 0.8 }, { r: -3.2, y: 1.1 }, { r: 3.8, y: 1.1 }, { r: 3.8, y: 0.8 }], DARK);
  poly([{ r: 1.95, y: 0.9 }, { r: 1.95, y: 2.8 }, { r: 3.55, y: 2.8 }, { r: 3.88, y: 1.7 }, { r: 3.88, y: 0.9 }], BODY);
  if (fill > 0.01) poly(turn(hinge, bed, [[0.1, 0], [0.1, wall * fill * 0.75], [length * 0.5, wall * fill * 1.15], [length, wall * fill * 0.8], [length, 0]]), SOIL);
  poly(turn(hinge, bed, [[0, -0.12], [0, 0.06], [length - 0.12, 0.06], [length - 0.12, wall], [length, wall], [length, -0.12]]), LINE);
  for (const r of [2.4, -1.22, -2.38]) wheel(r, 0.5, 0.5);
});
/** 灑水車:水壓越足,車後的水灑得越遠 */
export const tankerPicture = (spray: { r: number; y: number; reach: number; length: number }, flow: number) => (c: Ctx) => sketch(c, 23, 141, 226, (X, Y, poly, wheel) => {
  poly([{ r: -3.3, y: 0.8 }, { r: -3.3, y: 1.1 }, { r: 3.8, y: 1.1 }, { r: 3.8, y: 0.8 }], DARK);
  poly([{ r: 1.95, y: 0.9 }, { r: 1.95, y: 2.8 }, { r: 3.55, y: 2.8 }, { r: 3.88, y: 1.7 }, { r: 3.88, y: 0.9 }], BODY);
  poly([{ r: -3.05, y: 1.2 }, { r: -3.2, y: 1.45 }, { r: -3.2, y: 2.25 }, { r: -3.05, y: 2.5 }, { r: 1.35, y: 2.5 }, { r: 1.5, y: 2.25 }, { r: 1.5, y: 1.45 }, { r: 1.35, y: 1.2 }], LINE);
  for (const r of [2.4, -1.22, -2.38]) wheel(r, 0.5, 0.5);
  if (flow < 0.05) return;
  c.strokeStyle = '#7fd0ff'; c.lineWidth = 3; c.lineCap = 'round';
  for (const k of [-0.5, 0, 0.5]) { const far = (spray.reach + k * spray.length) * (0.4 + 0.6 * flow); c.beginPath(); c.moveTo(X(spray.r), Y(spray.y)); c.quadraticCurveTo(X(spray.r - far * 0.6), Y(spray.y + 0.15), X(spray.r - far), Y(0.05)); c.stroke(); }
});
/** 推土機:edge 為刀刃相對履帶底面的高度,heap 為刀前土量 0–1 */
export const dozerPicture = (reach: number, height: number, edge: number, heap: number) => (c: Ctx) => sketch(c, 48, 100, 192, (X, Y, poly) => {
  poly([{ r: -1.7, y: 0.1 }, { r: -1.8, y: 0.5 }, { r: -1.5, y: 0.9 }, { r: 1.4, y: 0.9 }, { r: 1.75, y: 0.5 }, { r: 1.55, y: 0.1 }], DARK);
  poly([{ r: -1.7, y: 0.95 }, { r: -1.7, y: 1.8 }, { r: -1.15, y: 1.8 }, { r: -1.15, y: 2.75 }, { r: 0, y: 2.75 }, { r: 0.1, y: 1.9 }, { r: 1.7, y: 1.7 }, { r: 1.7, y: 0.95 }], BODY);
  if (heap > 0.03) poly([{ r: reach - 0.05, y: 0 }, { r: reach - 0.05, y: heap * height }, { r: reach + 0.28 * heap, y: 0 }], SOIL);
  line(c, X, Y, [{ r: 0, y: 0.5 }, { r: reach - 0.2, y: edge + 0.3 }]);
  poly([{ r: reach, y: edge }, { r: reach - 0.2, y: edge + height * 0.5 }, { r: reach - 0.02, y: edge + height }, { r: reach - 0.14, y: edge + height }, { r: reach - 0.32, y: edge + height * 0.5 }, { r: reach - 0.12, y: edge }], LINE);
});
/** 裝載機:pin 為鏟斗轉軸,tilt 為鏟斗角度 */
export const loaderPicture = (pivot: Joint, pin: Joint, tilt: number, lip: { u: number; v: number }, fill: number) => (c: Ctx) => sketch(c, 27, 100, 214, (X, Y, poly, wheel) => {
  poly([{ r: -3.1, y: 0.8 }, { r: -3.1, y: 2.05 }, { r: -1.05, y: 2.05 }, { r: -1.05, y: 3 }, { r: 0.2, y: 3 }, { r: 0.3, y: 1.8 }, { r: 1.2, y: 1.8 }, { r: 1.5, y: 0.8 }], BODY);
  for (const r of [-1.55, 1.55]) wheel(r, 0.72, 0.72);
  if (fill > 0.02) poly(turn(pin, tilt, [[0.05, lip.v + 0.05], [0.05, 0.1 + 0.45 * fill], [0.45, 0.15 + 0.6 * fill], [lip.u - 0.1, lip.v + 0.05]]), SOIL);
  line(c, X, Y, [pivot, pin]);
  poly(turn(pin, tilt, [[lip.u, lip.v], [0.1, lip.v], [-0.12, 0], [-0.1, 0.45], [0.18, 0.86], [0.27, 0.8], [0.02, 0.4], [0.02, 0.02], [0.16, lip.v + 0.12], [lip.u, lip.v + 0.05]]), LINE);
});
/** 壓路機:鋼輪上的刻線隨行進轉動,振動時兩側出現波紋 */
export const rollerPicture = (rear: number, wheelRadius: number, hitch: number, drum: number, radius: number, turned: number, buzz: number) => (c: Ctx) => sketch(c, 36, 118, 200, (X, Y, poly, wheel) => {
  poly([{ r: -3, y: 0.7 }, { r: -3, y: 1.65 }, { r: -1.35, y: 2 }, { r: -1.35, y: 2.9 }, { r: 0, y: 2.9 }, { r: 0.1, y: 1.7 }, { r: hitch, y: 0.7 }], BODY);
  poly([{ r: hitch, y: 0.68 }, { r: hitch, y: 0.95 }, { r: drum + radius + 0.15, y: 0.95 }, { r: drum + radius + 0.15, y: 0.68 }], DARK);
  wheel(rear, wheelRadius, wheelRadius);
  const x = X(drum), y = Y(radius), R = radius * 36;
  c.fillStyle = LINE; c.beginPath(); c.arc(x, y, R, 0, 7); c.fill();
  c.strokeStyle = '#1b2822'; c.lineWidth = 3;
  for (let i = 0; i < 3; i++) { const a = turned + (i * Math.PI) / 3; c.beginPath(); c.moveTo(x - Math.cos(a) * R * 0.75, y - Math.sin(a) * R * 0.75); c.lineTo(x + Math.cos(a) * R * 0.75, y + Math.sin(a) * R * 0.75); c.stroke(); }
  if (buzz > 0.1) { c.strokeStyle = '#ff8a4d'; for (const k of [1.25, 1.5]) for (const at of [0.25, 0.75]) { c.beginPath(); c.arc(x, y, R * k, Math.PI * at - 0.3, Math.PI * at + 0.3); c.stroke(); } }
});
/** 平地機:上方為俯視的刮刀斜角,箭頭為土排出的一側;下方為側面圖 */
export const graderPicture = (cfg: { wheelbase: number; rearAxle: number; tandem: number; wheelRadius: number; blade: { reach: number; height: number; width: number } }, edge: number, angle: number) => (c: Ctx) => sketch(c, 27, 133, 226, (_X, _Y, poly, wheel) => {
  const { rearAxle, tandem, wheelbase, wheelRadius: R, blade: { reach, height, width } } = cfg;
  poly([{ r: -4, y: 0.9 }, { r: -4, y: 2 }, { r: -1.95, y: 2.1 }, { r: -1.95, y: 3 }, { r: -0.7, y: 3 }, { r: -0.6, y: 1.7 }, { r: 0.4, y: 1.9 }, { r: 1.6, y: 1.8 }, { r: 3, y: 1.3 }, { r: 3, y: 0.9 }, { r: 2.2, y: 1.1 }, { r: 1.4, y: 1.5 }, { r: -0.4, y: 1.45 }, { r: -0.9, y: 0.9 }], BODY);
  for (const r of [rearAxle - tandem, rearAxle + tandem, rearAxle + wheelbase]) wheel(r, R, R);
  poly([{ r: reach, y: edge }, { r: reach - 0.14, y: edge + height * 0.5 }, { r: reach, y: edge + height }, { r: reach - 0.14, y: edge + height }, { r: reach - 0.28, y: edge + height * 0.5 }, { r: reach - 0.14, y: edge }], LINE);
  // 俯視:上方為車頭,左右與駕駛所見相同
  const cx = 122, cy = 92, h = (width / 2) * 30, dx = Math.cos(angle) * h, dy = Math.sin(angle) * h;
  c.strokeStyle = DARK; c.lineWidth = 8; c.beginPath(); c.moveTo(cx, cy - 34); c.lineTo(cx, cy + 34); c.stroke();
  c.strokeStyle = LINE; c.lineWidth = 7; c.lineCap = 'round'; c.beginPath(); c.moveTo(cx - dx, cy + dy); c.lineTo(cx + dx, cy - dy); c.stroke();
  if (Math.abs(angle) > 0.09) { const k = Math.sign(angle), ex = cx - k * (dx + 12), ey = cy + k * dy; c.fillStyle = SOIL; c.beginPath(); c.moveTo(ex - k * 12, ey); c.lineTo(ex, ey - 9); c.lineTo(ex, ey + 9); c.closePath(); c.fill(); }
});
const tilt = (v: number, up: string, down: string, flat: string) => { const a = Math.round(Math.abs(v)); return a ? `${v > 0 ? up : down} ${a}°` : `${flat} 0°`; };
/** 駕駛艙螢幕:每秒重畫約 10 次,內容都是真實狀態。 */
export class CabScreen {
  readonly material = new THREE.MeshBasicMaterial({ color: 0x0d1512, fog: false });
  private ctx: CanvasRenderingContext2D | null = null; private map: THREE.CanvasTexture | null = null; private wait = 0;
  constructor() {
    // 測試環境沒有畫布,只留底色
    if (typeof document === 'undefined') return;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    this.ctx = c.getContext('2d'); this.map = new THREE.CanvasTexture(c);
    this.map.colorSpace = THREE.SRGBColorSpace; this.map.anisotropy = 4;
    this.material.map = this.map; this.material.color.set(0xffffff);
  }
  update(i: Readout, dt: number) {
    if ((this.wait -= dt) > 0 || !this.ctx || !this.map) return;
    this.wait = 0.1;
    const c = this.ctx, text = (s: string, x: number, y: number, size: number, color = '#d9e6da', align: CanvasTextAlign = 'left', most = 128) => { c.font = `600 ${size}px ${font()}`; c.textAlign = align; c.fillStyle = color; c.fillText(s, x, y, most); };
    const bar = (x: number, y: number, w: number, v: number, color: string) => { c.fillStyle = '#26332d'; c.fillRect(x, y, w, 14); c.fillStyle = color; c.fillRect(x, y, w * Math.min(1, Math.max(0, v)), 14); };
    c.fillStyle = '#0e1713'; c.fillRect(0, 0, W, H);
    c.fillStyle = '#1b2822'; c.fillRect(0, 0, W, 38);
    text(i.mode, 14, 28, 23, i.moving ? '#7fd0ff' : '#ffc14d');
    text(`${tilt(i.front, t('cab.frontUp'), t('cab.rearUp'), t('cab.pitch'))}  ${tilt(i.left, t('cab.leftUp'), t('cab.rightUp'), t('cab.roll'))}`, W - 14, 27, 18, '#b9c9bd', 'right', 226);
    i.picture(c);
    const { label, value, full } = i.amount, fill = value / full;
    text(label, 248, 70, 17, '#9fb2a5'); text(i.amount.text ?? `${value.toFixed(value < 10 ? 2 : 1)} m³`, 248, 98, 24); bar(248, 108, 122, fill, fill > 0.95 && !i.amount.text ? '#ff8a4d' : '#7ed491');
    text(t('cab.engine'), 248, 150, 17, '#9fb2a5'); bar(248, 160, 122, i.effort, i.effort > 0.85 ? '#ff8a4d' : '#ffc14d');
    if (i.reading) { text(i.reading.label, 248, 208, 17, '#9fb2a5'); text(i.reading.text, 248, 236, 24); }
    if (i.swing === undefined) { this.map.needsUpdate = true; return; }
    // 車身方向:方框為履帶,指針為駕駛艙朝向
    text(t('cab.body'), 248, 214, 17, '#9fb2a5', 'left', 56);
    c.save(); c.translate(334, 214); c.strokeStyle = '#57615a'; c.lineWidth = 4; c.strokeRect(-13, -19, 26, 38);
    c.rotate(-i.swing); c.fillStyle = '#ffc14d'; c.beginPath(); c.moveTo(0, -26); c.lineTo(10, 10); c.lineTo(-10, 10); c.fill(); c.restore();
    this.map.needsUpdate = true;
  }
}
