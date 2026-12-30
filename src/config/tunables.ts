import { params, type Params } from './params';

const rad = 180 / Math.PI;
/** scale:顯示值 = 內部值 × scale */
export interface Tunable { path: string; label: string; min: number; max: number; step: number; unit: string; scale: number; /** 改變後需重新檢查全部坡面 */ soil?: boolean }
export interface TunableGroup { name: string; items: Tunable[] }
const t = (path: string, label: string, min: number, max: number, step: number, unit = '', scale = 1, soil = false): Tunable =>
  ({ path, label, min, max, step, unit, scale, soil });

/** 只列出遊玩中改了也安全的數值。機具尺寸、膨脹係數等會破壞模型或土量帳的不開放。 */
export const TUNABLES: TunableGroup[] = [
  { name: '挖土機', items: [
    t('excavator.speed.swing', '車身迴轉', 15, 120, 1, '°/秒', rad), t('excavator.speed.boom', '大臂', 10, 60, 1, '°/秒', rad),
    t('excavator.speed.stick', '小臂', 10, 80, 1, '°/秒', rad), t('excavator.speed.bucket', '鏟斗', 20, 140, 1, '°/秒', rad),
    t('excavator.ramp.start', '手臂起步', 0.05, 1, 0.05, '秒'), t('excavator.ramp.stop', '手臂停止', 0.05, 1, 0.05, '秒'),
    t('excavator.speed.drive', '行走速度', 2, 15, 0.5, 'km/h', 3.6),
  ] },
  { name: '挖土', items: [
    t('dig.capacity', '鏟斗容量', 0.5, 2, 0.1, 'm³'), t('dig.resistance', '挖掘阻力', 0, 4, 0.1), t('dig.minSpeed', '最低速度', 10, 100, 5, '%', 100),
    t('dig.pourTime', '倒土時間', 0.1, 2, 0.05, '秒'),
  ] },
  { name: '泥土', items: [
    t('soil.looseSlope', '鬆土坡度', 20, 45, 1, '°', rad, true), t('soil.hardSlope', '硬土坡度', 50, 80, 1, '°', rad, true),
    t('soil.sandResistance', '沙的阻力', 0.1, 1.5, 0.05), t('soil.gravelResistance', '碎石的阻力', 0.5, 4, 0.1),
    t('soil.slideSpeed', '崩落速度', 10, 200, 5, '%', 100), t('zone.sinkRate', '卸土區沉降', 1, 50, 1, 'cm/秒', 100),
  ] },
  { name: '卡車', items: [
    t('truck.speed.drive', '最高速度', 10, 60, 1, 'km/h', 3.6), t('truck.ramp.start', '加速到最高速', 1, 8, 0.5, '秒'),
    t('truck.ramp.brake', '煞停', 0.5, 4, 0.1, '秒'), t('truck.maxSteer', '方向盤轉角', 15, 45, 1, '°', rad),
    t('truck.speed.bed', '車斗升降', 5, 40, 1, '°/秒', rad), t('truck.bed.capacity', '車斗容量', 4, 12, 0.5, 'm³'),
  ] },
  { name: '推土機', items: [
    t('dozer.speed.drive', '前進速度', 3, 15, 0.5, 'km/h', 3.6), t('dozer.speed.turn', '原地轉向', 10, 70, 1, '°/秒', rad),
    t('dozer.speed.lift', '推土刀升降', 0.2, 1.5, 0.1, 'm/秒'), t('dozer.blade.maxCut', '每次切深', 5, 40, 1, 'cm', 100),
    t('dozer.blade.loadResistance', '推土阻力', 0, 2, 0.1),
  ] },
  { name: '裝載機', items: [
    t('loader.speed.drive', '最高速度', 8, 40, 1, 'km/h', 3.6), t('loader.speed.arm', '舉臂', 8, 60, 1, '°/秒', rad),
    t('loader.speed.tilt', '鏟斗', 15, 120, 1, '°/秒', rad), t('loader.maxSteer', '方向盤轉角', 15, 45, 1, '°', rad),
    t('loader.bucket.capacity', '鏟斗容量', 1, 4, 0.1, 'm³'), t('loader.resistance', '鏟土阻力', 0, 3, 0.1),
  ] },
  { name: '壓路機', items: [
    t('roller.speed.drive', '最高速度', 4, 20, 0.5, 'km/h', 3.6), t('roller.speed.shaking', '振動時的速度', 2, 15, 0.5, 'km/h', 3.6),
    t('roller.maxSteer', '方向盤轉角', 15, 45, 1, '°', rad), t('roller.still.rate', '一般壓實力', 0, 2, 0.05), t('roller.shaking.rate', '振動壓實力', 0, 3, 0.05),
    t('roller.shaking.level', '振動整平力', 0, 6, 0.1),
  ] },
  { name: '平地機', items: [
    t('grader.speed.drive', '最高速度', 8, 35, 1, 'km/h', 3.6), t('grader.speed.grading', '整平時的速度', 3, 16, 0.5, 'km/h', 3.6),
    t('grader.maxSteer', '方向盤轉角', 15, 45, 1, '°', rad), t('grader.speed.lift', '刮刀升降', 0.1, 1, 0.05, 'm/秒'), t('grader.speed.angle', '刮刀轉動', 10, 80, 1, '°/秒', rad),
    t('grader.blade.maxCut', '每次切深', 3, 25, 1, 'cm', 100), t('grader.blade.loadResistance', '刮土阻力', 0, 2, 0.05),
  ] },
  { name: '灑水車', items: [
    t('tanker.speed.drive', '最高速度', 8, 40, 1, 'km/h', 3.6), t('tanker.maxSteer', '方向盤轉角', 15, 45, 1, '°', rad),
    t('tanker.spray.width', '灑水寬度', 3, 10, 0.5, 'm'), t('tanker.spray.rate', '淋濕速度', 1, 10, 0.5), t('tanker.spray.dry', '乾燥時間', 1, 60, 1, '分鐘'),
  ] },
  { name: '破碎錘', items: [
    t('breaker.hammer.rate', '每秒敲擊次數', 3, 14, 1), t('breaker.hammer.rock', '敲碎岩石的時間', 0.3, 5, 0.1, '秒'),
    t('breaker.hammer.concrete', '敲碎水泥塊的時間', 0.2, 5, 0.1, '秒'), t('breaker.hammer.radius', '敲碎的半徑', 0.5, 1.6, 0.1, 'm'), t('breaker.hammer.depth', '敲碎的深度', 10, 100, 5, 'cm', 100),
    t('breaker.speed.swing', '車身迴轉', 15, 120, 1, '°/秒', rad), t('breaker.speed.boom', '大臂', 10, 60, 1, '°/秒', rad),
    t('breaker.speed.stick', '小臂', 10, 80, 1, '°/秒', rad), t('breaker.speed.bucket', '破碎錘角度', 20, 140, 1, '°/秒', rad),
  ] },
  { name: '吊車', items: [
    t('crane.speed.swing', '車身迴轉', 8, 60, 1, '°/秒', rad), t('crane.speed.boom', '吊臂起伏', 4, 30, 1, '°/秒', rad),
    t('crane.speed.extend', '吊臂伸縮', 0.5, 4, 0.1, 'm/秒'), t('crane.speed.rope', '吊鉤升降', 0.5, 4, 0.1, 'm/秒'),
    t('crane.ramp.slow', '起步與停止', 0.2, 2, 0.1, '秒'), t('crane.hook.damp', '晃動消退', 0.1, 4, 0.1),
    t('crane.speed.drive', '最高速度', 5, 30, 1, 'km/h', 3.6), t('crane.speed.carry', '吊著時的速度', 2, 20, 1, 'km/h', 3.6),
  ] },
  { name: '破壞球', items: [
    t('wrecker.speed.swing', '車身迴轉', 8, 60, 1, '°/秒', rad), t('wrecker.speed.boom', '吊臂起伏', 4, 30, 1, '°/秒', rad),
    t('wrecker.speed.rope', '鋼球升降', 0.5, 5, 0.1, 'm/秒'), t('wrecker.speed.pull', '拉回鋼球', 0.5, 6, 0.1, 'm/秒'),
    t('wrecker.ramp.slew', '起步與停止', 0.2, 2, 0.1, '秒'), t('wrecker.ball.damp', '擺動消退', 0, 1, 0.02), t('wrecker.ball.mass', '鋼球重量', 1, 8, 0.2, '噸', 0.001),
    t('wall.strength.panel', '牆板強度', 0.5, 6, 0.1, 'm/秒'), t('wall.strength.beam', '樑的強度', 0.5, 8, 0.1, 'm/秒'), t('wall.strength.column', '柱的強度', 0.5, 8, 0.1, 'm/秒'), t('wall.strength.slab', '樓板強度', 0.5, 6, 0.1, 'm/秒'), t('wall.brace', '剩幾根柱就倒', 0, 11, 1), t('wall.fall', '掉落砸壞力道', 0, 3, 0.1),
    t('wrecker.speed.drive', '行走速度', 1, 10, 0.5, 'km/h', 3.6),
  ] },
  { name: '鏡頭與畫面', items: [
    t('camera.follow', '鏡頭跟隨', 0.5, 8, 0.1), t('feel.shake', '鏡頭微震', 0, 200, 5, '%', 100), t('feel.dust', '塵土量', 0, 200, 5, '%', 100), t('feel.glass', '玻璃髒污', 0, 200, 5, '%', 100),
  ] },
  { name: '聲音', items: [
    t('audio.volume', '總音量', 0, 100, 5, '%', 100), t('audio.engine', '引擎與行走', 0, 150, 5, '%', 100),
    t('audio.hydraulics', '液壓', 0, 150, 5, '%', 100), t('audio.soil', '泥土', 0, 150, 5, '%', 100),
  ] },
];
const ALL = new Map(TUNABLES.flatMap((g) => g.items).map((i) => [i.path, i]));
const KEY = 'excavator-tuning';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
/** 即時修改設定;只記錄與預設不同的項目,重新整理後仍保留。 */
export class Tuning {
  private defaults = new Map<string, number>();
  /** 玩家調整某一項時呼叫(還原不算) */ onSet: (path: string) => void = () => {};
  constructor(readonly target: Params = params, private store: Store | null = null, private onSoil = () => {}) {
    for (const path of ALL.keys()) this.defaults.set(path, this.raw(path));
    try {
      const saved: unknown = JSON.parse(store?.getItem(KEY) ?? '{}');
      if (saved && typeof saved === 'object') for (const [k, v] of Object.entries(saved)) if (ALL.has(k) && Number.isFinite(v)) this.write(k, v as number);
    } catch { /* 內容損壞時使用預設值 */ }
  }
  private slot(path: string) {
    const keys = path.split('.'), last = keys.pop()!;
    return { owner: keys.reduce<Record<string, never>>((o, k) => o[k], this.target as never) as unknown as Record<string, number>, last };
  }
  private raw(path: string) { const { owner, last } = this.slot(path); return owner[last]; }
  private write(path: string, value: number) {
    const i = ALL.get(path)!, { owner, last } = this.slot(path);
    owner[last] = Math.min(i.max / i.scale, Math.max(i.min / i.scale, value));
  }
  /** 顯示用的數值,已換算單位 */
  shown(path: string) { const i = ALL.get(path)!; return Number((this.raw(path) * i.scale).toFixed(3)); }
  changed(path: string) { return Math.abs(this.raw(path) - this.defaults.get(path)!) > 1e-9; }
  get changes() { return [...ALL.keys()].filter((k) => this.changed(k)); }

  set(path: string, shown: number) {
    if (!Number.isFinite(shown)) return;
    this.write(path, shown / ALL.get(path)!.scale);
    this.after(path);
    this.onSet(path);
  }
  reset(path?: string) {
    for (const k of path ? [path] : this.changes) { const { owner, last } = this.slot(k); owner[last] = this.defaults.get(k)!; this.after(k); }
  }
  private after(path: string) {
    if (ALL.get(path)!.soil) this.onSoil();
    try {
      const kept = Object.fromEntries(this.changes.map((k) => [k, this.raw(k)]));
      if (Object.keys(kept).length) this.store?.setItem(KEY, JSON.stringify(kept)); else this.store?.removeItem(KEY);
    } catch { /* 無法儲存時仍可調整 */ }
  }
  /** changed 為調過的項目(顯示單位),params 為完整設定(內部單位:公尺、秒、弧度) */
  export() {
    const changed = Object.fromEntries(this.changes.map((k) => {
      const i = ALL.get(k)!;
      return [k, { label: i.label, value: this.shown(k), default: Number((this.defaults.get(k)! * i.scale).toFixed(3)), unit: i.unit }];
    }));
    return JSON.stringify({ changed, params: this.target }, null, 2);
  }
}
