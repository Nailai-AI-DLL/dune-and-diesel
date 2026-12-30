import { afterEach, describe, expect, it, vi } from 'vitest';
import { Preferences } from '../src/config/settings';
import { TUNABLES } from '../src/config/tunables';
import { isLang, lang, LANGS, onLang, setLang, t, tuneText, unitText } from '../src/i18n';
import { TEXT, TUNE_TEXT } from '../src/i18n/text';
import { VEHICLES } from '../src/sim/collide';

const rows = [...Object.entries(TEXT), ...Object.entries(TUNE_TEXT)] as [string, readonly string[]][];
afterEach(() => setLang('en'));

describe('多語系', () => {
  it('換車提示涵蓋每一台的數字鍵', () => {
    const last = VEHICLES.length >= 10 ? ['1', '9', '0'] : ['1', String(VEHICLES.length)];
    for (const key of ['share.switch', 'share.switchEasy'] as const) for (const text of TEXT[key]) for (const k of last) expect(text).toContain(`<kbd>${k}</kbd>`);
  });
  it('每一句都有五種語言,標籤、按鍵與代入的位置一致', () => {
    for (const [key, row] of rows) {
      expect(row, key).toHaveLength(LANGS.length);
      const marks = (s: string) => [...(s.match(/<[^>]+>|\{\w+\}/g) ?? [])].sort().join(), keys = (s: string) => [...new Set(s.match(/<kbd[^>]*>[^<]+/g) ?? [])].sort().join();
      for (const s of row) { expect(s.trim(), key).toBe(s); expect(s.length, key).toBeGreaterThan(0); expect(marks(s), key).toBe(marks(row[0])); expect(keys(s), key).toBe(keys(row[0])); }
    }
  });
  it('沒有混用語言:英文沒有漢字,簡體沒有常見繁體字,繁體沒有常見簡體字,韓文與日文用自己的文字', () => {
    for (const [key, [en, hant, hans, ja, ko]] of rows) {
      expect(en, key).not.toMatch(/[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/);
      expect(hans, key).not.toMatch(/[機鏟鬆後車離開運輸關閉換轉選擇設說專業畫質動點擊壓們這裡還處請頁]/);
      expect(hant, key).not.toMatch(/[机铲后车离开运输关闭换转选择设说专业画质动点击压们这还处请页]/);
      // 中日文句子用全形標點
      for (const cjk of [hant, hans, ja]) expect(cjk, key).not.toMatch(/[\u3040-\u30ff\u4e00-\u9fff][,;:?!]|[,;:?!][\u3040-\u30ff\u4e00-\u9fff]/);
      expect(ko, key).not.toMatch(/[\u3040-\u30ff\u4e00-\u9fff]/);
      expect(ja, key).not.toMatch(/[\uac00-\ud7af]/);
    }
  });
  it('調參面板的每一項與分組都有翻譯', () => {
    setLang('en');
    for (const g of TUNABLES) for (const id of [g.name, ...g.items.map((i) => i.path)]) { expect(TUNE_TEXT[id], id).toBeDefined(); expect(tuneText(id)).toBe(TUNE_TEXT[id][0]); }
    for (const g of TUNABLES) for (const i of g.items) expect(unitText(i.unit), i.path).not.toMatch(/[\u4e00-\u9fff]/);
  });
  it('預設英文;切換後立即生效並通知,可代入數字', () => {
    expect(lang()).toBe('en'); expect(t('menu.moved', { n: 12 })).toBe('12 m³ of earth dug so far');
    const f = vi.fn(); onLang(f); setLang('ko'); expect(f).toHaveBeenCalledTimes(1); expect(t('menu.settings')).toBe('설정');
    expect(isLang('zh-Hans')).toBe(true); expect(isLang('fr')).toBe(false); expect(isLang(null)).toBe(false);
  });
});

describe('玩家偏好', () => {
  const box = (text: string | null) => { let v = text; return { getItem: () => v, setItem: (_k: string, s: string) => { v = s; } }; };
  it('沒有紀錄時是英文與雙搖桿;改過的下次仍在', () => {
    const store = box(null), a = new Preferences(store);
    expect(a.now).toEqual({ lang: 'en', simple: false, hints: true, muted: false, quality: 'high', time: 'day' });
    a.set({ lang: 'ja', simple: true, quality: 'low' });
    expect(new Preferences(store).now).toEqual({ lang: 'ja', simple: true, hints: true, muted: false, quality: 'low', time: 'day' });
  });
  it('損壞或不認得的內容用預設值,不能儲存時不出錯', () => {
    for (const bad of ['{', 'null', '5', '{"lang":"xx","simple":"yes","hints":1,"quality":"toString"}']) expect(new Preferences(box(bad)).now).toEqual({ lang: 'en', simple: false, hints: true, muted: false, quality: 'high', time: 'day' });
    const p = new Preferences({ getItem: () => { throw new Error(); }, setItem: () => { throw new Error(); } }); p.set({ lang: 'ko' }); expect(p.now.lang).toBe('ko');
    expect(new Preferences(null).now.lang).toBe('en');
  });
});
