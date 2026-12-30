import { isLang, type Lang } from '../i18n';

/** 解析度相對「高」的比例;「高」為螢幕原生,最多 2 倍 */
export const QUALITY = { high: 1, medium: 0.8, low: 0.6 } as const;
export type Quality = keyof typeof QUALITY;
/** 時段:只影響畫面,不影響操作 */
export const TIMES = ['day', 'dusk', 'night'] as const;
export type Time = (typeof TIMES)[number];
export const isTime = (v: unknown): v is Time => TIMES.includes(v as Time);
export interface Settings { lang: Lang; /** 滑鼠簡易模式 */ simple: boolean; /** 顯示按鍵提示 */ hints: boolean; /** 靜音 */ muted: boolean; quality: Quality; time: Time }

const KEY = 'excavator-settings';
/** 玩家的偏好。調參數值另由 Tuning 保存。內容損壞或不認得的項目一律用預設值。 */
export class Preferences {
  readonly now: Settings = { lang: 'en', simple: false, hints: true, muted: false, quality: 'high', time: 'day' };
  constructor(private store: Pick<Storage, 'getItem' | 'setItem'> | null) {
    try {
      const v = JSON.parse(store?.getItem(KEY) ?? '{}') as Partial<Settings> | null;
      if (isLang(v?.lang)) this.now.lang = v.lang;
      if (typeof v?.simple === 'boolean') this.now.simple = v.simple;
      if (typeof v?.hints === 'boolean') this.now.hints = v.hints;
      if (typeof v?.muted === 'boolean') this.now.muted = v.muted;
      if (typeof v?.quality === 'string' && Object.hasOwn(QUALITY, v.quality)) this.now.quality = v.quality;
      if (isTime(v?.time)) this.now.time = v.time;
    } catch { /* 用預設值 */ }
  }
  set(change: Partial<Settings>) {
    Object.assign(this.now, change);
    try { this.store?.setItem(KEY, JSON.stringify(this.now)); } catch { /* 無法儲存時這次仍有效 */ }
  }
}
