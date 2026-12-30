import type { SiteState } from '../sim/site';
import type { TileSave } from '../sim/terrain';

/** 工地之外也要記住的:開哪一台、是否坐在駕駛艙 */
export interface Saved { version: number; active: string; cab: boolean; site: SiteState }
/** 工地存檔的存放處。讀不到時會丟出錯誤,呼叫端不可接著覆寫。 */
export interface SiteStore {
  /** 沒有存檔時 state 為 undefined;內容未經檢查 */ read(): Promise<{ state: unknown; tiles: unknown[] }>;
  /** 一次寫入狀態與有變動的地塊,不會只寫一半 */ write(state: Saved, tiles: readonly TileSave[]): Promise<void>;
  /** 把目前的存檔移到備份位置,之後視為沒有存檔 */ setAside(): Promise<void>;
  /** 把目前的存檔移到備份位置並換成這一份,不會只換一半 */ replace(state: Saved, tiles: readonly TileSave[]): Promise<void>;
}

const STATE = 'state';
/**
 * 瀏覽器資料庫。每筆資料都要小(數十 KB 內):大筆資料會改走較慢的路徑,
 * 在離開頁面時才寫會來不及完成。所以地形分塊存放,每次只寫有變動的塊。
 */
export function browserStore(name = 'excavator-site'): SiteStore {
  const open = new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('now'); r.result.createObjectStore('old'); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  open.catch(() => { /* 由使用時回報 */ });
  const run = async (tables: string[], mode: IDBTransactionMode, act: (t: IDBTransaction) => void) => {
    const db = await open;
    return new Promise<void>((resolve, reject) => {
      const t = db.transaction(tables, mode);
      t.oncomplete = () => resolve();
      t.onabort = t.onerror = () => reject(t.error);
      act(t);
    });
  };
  /** 依序走訪目前存檔的每一筆 */
  const each = (t: IDBTransaction, visit: (key: IDBValidKey, value: unknown) => void, end = () => {}) => {
    const r = t.objectStore('now').openCursor();
    r.onsuccess = () => { const c = r.result; if (!c) return end(); visit(c.key, c.value); c.continue(); };
  };
  const aside = (t: IDBTransaction, then = (_now: IDBObjectStore) => {}) => {
    const old = t.objectStore('old'), now = t.objectStore('now');
    old.clear();
    each(t, (key, value) => old.put(value, key), () => { now.clear(); then(now); });
  };
  return {
    async read() {
      const out: { state: unknown; tiles: unknown[] } = { state: undefined, tiles: [] };
      await run(['now'], 'readonly', (t) => each(t, (key, value) => { if (key === STATE) out.state = value; else out.tiles.push(value); }));
      // 全新瀏覽器的第一次寫入較慢,先寫一筆空資料暖身。寫不進去也不影響讀到的內容
      run(['old'], 'readwrite', (t) => { t.objectStore('old').put(0, 'warm'); }).catch(() => {});
      return out;
    },
    write: (state, tiles) => run(['now'], 'readwrite', (t) => {
      const now = t.objectStore('now');
      for (const tile of tiles) now.put(tile, tile.key);
      now.put(state, STATE);
      t.commit();
    }),
    setAside: () => run(['now', 'old'], 'readwrite', (t) => aside(t)),
    replace: (state, tiles) => run(['now', 'old'], 'readwrite', (t) => aside(t, (now) => { for (const tile of tiles) now.put(tile, tile.key); now.put(state, STATE); })),
  };
}

/**
 * 請瀏覽器在空間不足時不要自動清掉存檔。回傳是否已同意;不支援時為 false。
 * 只能擋自動清除,擋不住玩家自己清除網站資料。Firefox 會跳出詢問,所以開始玩之後才申請。
 */
export async function keepStorage(ask: boolean): Promise<boolean> {
  try { const s = navigator.storage; return await s.persisted() || (ask && await s.persist()); } catch { return false; }
}

/** 超過時限視為失敗;瀏覽器資料庫偶爾會完全不回應 */
export function within<T>(work: Promise<T>, ms = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('逾時')), ms);
    work.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

/**
 * 同時開兩個分頁時只有先開的可以存檔。重新整理時舊頁面可能還沒放手,稍等一下。
 * 回傳 false 代表另一個分頁正在使用;瀏覽器不支援或故障時無從判斷,視為可以存。
 */
export async function claimSaving(wait = 1500): Promise<boolean> {
  if (!navigator.locks) return true;
  const stop = new AbortController();
  const claim = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => stop.abort(), wait);
    // 拿到後一直握著,直到分頁關閉
    navigator.locks.request('excavator-site', { signal: stop.signal }, () => { clearTimeout(timer); resolve(true); return new Promise(() => {}); })
      .catch(() => { clearTimeout(timer); resolve(!stop.signal.aborted); });
  });
  return within(claim, wait + 500).catch(() => true);
}
