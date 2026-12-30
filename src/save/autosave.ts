import { VEHICLES, type VehicleName } from '../sim/collide';
import type { Site } from '../sim/site';
import type { TileSave } from '../sim/terrain';
import { within, type Saved, type SiteStore } from './siteStore';

const VERSION = 2, EVERY = 2;
/** none 沒有存檔;loaded 已接續;unfit 存檔與目前的地圖不符或損壞,已移到備份 */
export type Opened = { result: 'none' | 'loaded' | 'unfit' } & View;
export interface View { active: VehicleName; cab: boolean }
/** 整個工地:狀態與全部變動過的地塊 */
export interface Whole { state: Saved; tiles: TileSave[] }

/** 套用存檔到剛建立的工地;不能用時不做任何改變並回傳 null */
export function restore(site: Site, state: unknown, tiles: readonly unknown[]): View | null {
  const s = state as Partial<Saved> | null | undefined;
  return s?.version === VERSION && site.load(s.site, tiles) ? { active: VEHICLES.find((v) => v === s.active) ?? 'excavator', cab: s.cab === true } : null;
}
/** 此刻的整個工地,不影響自動保存的進度 */
export const snapshot = (site: Site, view: View): Whole => ({ state: { version: VERSION, active: view.active, cab: view.cab, site: site.save() }, tiles: site.terrain.changedTiles() });

/** 開場時讀取存檔。讀取失敗或逾時會丟出錯誤,此時整場不可存檔,否則會蓋掉讀不到的進度。 */
export async function openSave(site: Site, store: SiteStore, limit?: number): Promise<Opened> {
  const none: Opened = { result: 'none', active: 'excavator', cab: false }, { state, tiles } = await within<Awaited<ReturnType<SiteStore['read']>>>(store.read(), limit);
  if (state === undefined && !tiles.length) return none;
  const view = restore(site, state, tiles);
  if (view) return { result: 'loaded', ...view };
  await within(store.setAside(), limit);
  return { ...none, result: 'unfit' };
}

/** 有變動時每 2 秒存一次,只寫有變動的地塊;離開頁面前由 flush 再存一次。 */
export class AutoSave {
  private wait = 0; private saved: string; private off = false; private failing = false;
  /** onState 在存檔由正常變失敗、或恢復正常時呼叫 */
  constructor(private site: Site, private store: SiteStore, private view: () => View, private onState: (ok: boolean) => void) { this.saved = this.mark(); }
  /** 工地目前狀態的簡短記號,沒變就不必存。地面還濕著時,乾了一點也算有變 */
  private mark() {
    const { site } = this, { active, cab } = this.view(), t = site.terrain, fleet = VEHICLES.map((v) => Object.values(site[v]).map((x) => (typeof x === 'number' ? Math.round(x * 1000) : 0)).join());
    return `${active} ${cab} ${t.changes} ${t.damp ? Math.floor(t.dried * 50) : 'dry'} ${site.clods.length} ${site.yard.items.map((c) => [c.x, c.y, c.z, c.heading, c.slope].map((n) => Math.round(n * 1000)).join()).join(' ')} ${site.wall.pieces.map((b) => [b.x, b.y, b.z, b.qx, b.qz, b.wear].map((n) => Math.round(n * 1000)).join()).join(' ')} ${fleet.join(' ')}`;
  }
  update(dt: number) { if ((this.wait += dt) >= EVERY) void this.flush(); }
  async flush(): Promise<void> {
    this.wait = 0;
    const mark = this.mark();
    if (this.off || mark === this.saved) return;
    this.saved = mark;
    const tiles = this.site.terrain.takeUnsaved();
    try {
      await this.store.write({ version: VERSION, ...this.view(), site: this.site.save() }, tiles);
      if (this.failing) this.onState(true);
      this.failing = false;
    } catch {
      // 沒寫成的地塊留到下次
      for (const t of tiles) this.site.terrain.unsaved.add(t.key);
      this.saved = '';
      if (!this.failing) this.onState(false);
      this.failing = true;
    }
  }
  /** 清掉存檔(留一份備份),之後不再存;重新載入頁面就是原始地形 */
  restart(): Promise<void> { return this.last(() => within(this.store.setAside())); }
  /** 換成另一個工地(留一份備份),之後不再存;重新載入頁面就是新的 */
  replace({ state, tiles }: Whole): Promise<void> { return this.last(() => within(this.store.replace(state, tiles), 10000)); }
  private async last(work: () => Promise<void>): Promise<void> {
    this.off = true;
    try { await work(); } catch (e) {
      // 逾時的寫入可能稍後才完成,之後要整張重寫,避免新舊混在一起
      const all = () => { this.saved = ''; this.site.terrain.resave(); };
      this.off = false; all();
      // 選單中不會定時存,所以立刻補寫;排在遲到的寫入之後,留下的仍是目前的工地
      void this.flush().then(all);
      throw e;
    }
  }
}
