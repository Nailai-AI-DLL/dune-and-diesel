import type { Site, SiteState } from '../sim/site';
import type { TileSave } from '../sim/terrain';
import { restore, snapshot, type Whole } from './autosave';

/** 檔案格式;內容的版本另記在存檔裡 */
const GAME = 'dune-and-diesel', FORMAT = 1;
/** 壓縮前後的大小上限。整張地圖挖遍也只有約 10 MB,超過的不是遊戲存檔 */
const MOST = { packed: 32e6, open: 64e6 };
const ARRAYS = { f32: Float32Array, u32: Uint32Array } as const;

const toText = (a: Float32Array | Uint32Array) => {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
};
/** 走完整條資料流;超過上限就中止,避免很小的檔案解開後塞滿記憶體 */
async function drain(from: ReadableStream<Uint8Array>, most: number): Promise<Blob> {
  const parts: BlobPart[] = [], reader = from.getReader(); let size = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) return new Blob(parts);
    if ((size += value.length) > most) { void reader.cancel().catch(() => {}); throw new Error('檔案太大'); }
    parts.push(value as BlobPart);
  }
}
const through = (b: Blob, by: CompressionStream | DecompressionStream) => b.stream().pipeThrough(by as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);

/** 檔案裡的數字要在合理範圍,否則會把地形弄壞,下次連存檔都打不開。遊戲自己的存檔不走這裡 */
function sane(site: SiteState): boolean {
  const near = (v: unknown, most: number) => typeof v !== 'number' || Math.abs(v) <= most;
  // 壞掉的土團直接略過,不必為了它整份不收
  if (Array.isArray(site?.clods)) site.clods = site.clods.filter((c) => !!c && [c.x, c.y, c.z, c.vx, c.vy, c.vz].every((v) => near(v, 200)) && c.volume >= 0 && c.volume <= 20 && c.mix >= 0 && c.mix <= 2).slice(0, 5000);
  const machines = Object.values(site?.fleet ?? {}).filter((m) => !!m) as unknown as Record<string, unknown>[];
  return near(site?.dug, 1e12) && near(site?.gone, 1e12) && machines.every((m) => Object.entries(m).every(([k, v]) => near(v, k === 'load' ? 100 : k === 'mix' ? 2 : 1e7) && (k !== 'load' || (v as number) >= 0)))
    && (!Array.isArray(site?.cargo) || site.cargo.every((c) => Object.values(c ?? {}).every((v) => near(v, 1e4))));
}

/** 把整個工地打包成一個壓縮檔 */
export function packSite(whole: Whole): Promise<Blob> {
  const text = JSON.stringify({ game: GAME, format: FORMAT, ...whole }, (_, v: unknown) => (v instanceof Float32Array ? { f32: toText(v) } : v instanceof Uint32Array ? { u32: toText(v) } : v));
  return drain(through(new Blob([text]), new CompressionStream('gzip')), Infinity);
}

/**
 * 讀檔並確認這張地圖能用;不能用就丟出錯誤。檔案可能來自別人,所以先套用到全新的工地 trial,
 * 再由它重新產生要寫入的內容,檔案裡多餘或放錯位置的資料不會進到存檔。
 */
export async function unpackSite(file: Blob, trial: Site): Promise<Whole> {
  if (file.size > MOST.packed) throw new Error('檔案太大');
  const text = await (await drain(through(file, new DecompressionStream('gzip')), MOST.open)).text();
  const all = JSON.parse(text, function (this: unknown, key, v: unknown) {
    if (key === '__proto__') return undefined;
    for (const kind of ['f32', 'u32'] as const) {
      const code = (v as Record<string, unknown> | null)?.[kind];
      if (typeof code === 'string') return new ARRAYS[kind](Uint8Array.from(atob(code), (c) => c.charCodeAt(0)).buffer);
    }
    return v;
  }) as { game?: unknown; format?: unknown; state?: unknown; tiles?: unknown } | null;
  if (all?.game !== GAME || all.format !== FORMAT || !Array.isArray(all.tiles)) throw new Error('不是這個遊戲的存檔');
  if (!sane((all.state as { site: SiteState } | null)?.site as SiteState)) throw new Error('存檔的數值超出範圍');
  const view = restore(trial, all.state, all.tiles as TileSave[]);
  if (!view) throw new Error('存檔與目前的地圖不符或已損壞');
  return snapshot(trial, view);
}
