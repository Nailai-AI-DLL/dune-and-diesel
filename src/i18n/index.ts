import { TEXT, TUNE_TEXT } from './text';

export const TITLE = 'Dune & Diesel';
export const LANGS = [['en', 'English'], ['zh-Hant', '繁體中文'], ['zh-Hans', '简体中文'], ['ja', '日本語'], ['ko', '한국어']] as const;
export type Lang = (typeof LANGS)[number][0];
export type Key = keyof typeof TEXT;

/** 畫布文字用的字型;各語言的漢字寫法不同,不能共用 */
const FONTS: Record<Lang, string> = {
  en: 'system-ui,sans-serif', 'zh-Hant': '"PingFang TC","Microsoft JhengHei","Noto Sans TC",sans-serif', 'zh-Hans': '"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif',
  ja: '"Hiragino Sans","Yu Gothic","Noto Sans JP",sans-serif', ko: '"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif',
};
let now: Lang = 'en', column = 0;
const listeners = new Set<() => void>();

export const lang = () => now;
export const font = () => FONTS[now];
export const isLang = (v: unknown): v is Lang => LANGS.some(([k]) => k === v);
export function setLang(v: Lang) {
  now = v; column = LANGS.findIndex(([k]) => k === v);
  for (const f of listeners) f();
}
/** 換語言時呼叫 */
export const onLang = (f: () => void) => { listeners.add(f); };
export function t(key: Key, vars: Record<string, string | number> = {}): string {
  let s: string = TEXT[key][column];
  for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, String(v));
  return s;
}
/** 調參面板的項目名稱與單位 */
export const tuneText = (id: string) => TUNE_TEXT[id]?.[column] ?? id;
export const unitText = (unit: string) => unit.replace('秒', t('unit.s')).replace('分鐘', t('unit.min')).replace('噸', t('unit.t'));
