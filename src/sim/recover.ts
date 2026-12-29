import type { Params } from '../config/params';
import { support } from './chassis';
import type { DeformableTerrain } from './terrain';

/**
 * 找出該機具能開往大片土地的地面,避免拉回後仍困在坑底、孤島或太窄的通道內。
 * 判斷偏保守:坡度留餘裕,陡處周圍一個車寬內都不算可走。
 */
function connectedGround(terrain: DeformableTerrain, p: Params, f: Footprint) {
  const { grid, slopeReserve } = p.recover, half = p.world.size / 2, n = Math.floor(p.world.size / grid);
  const raw = new Float64Array(n * n), steep = new Uint8Array(n * n), blocked = new Uint8Array(n * n), group = new Int32Array(n * n).fill(-1);
  const at = (i: number) => (i + 0.5) * grid - half, inside = (v: number) => Math.min(n - 1, Math.max(0, v));
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) raw[z * n + x] = terrain.heightAt(at(x), at(z));
  const limit = Math.tan(f.maxSlope - slopeReserve) * 2 * grid, reach = Math.ceil((f.halfWidth + 0.3) / grid);
  const h = (x: number, z: number) => raw[inside(z) * n + inside(x)];
  // 三格平均,忽略輪子壓得過的小起伏
  const slopeX = (x: number, z: number) => (h(x + 1, z - 1) + h(x + 1, z) + h(x + 1, z + 1) - h(x - 1, z - 1) - h(x - 1, z) - h(x - 1, z + 1)) / 3;
  const slopeZ = (x: number, z: number) => (h(x - 1, z + 1) + h(x, z + 1) + h(x + 1, z + 1) - h(x - 1, z - 1) - h(x, z - 1) - h(x + 1, z - 1)) / 3;
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) steep[z * n + x] = Math.hypot(slopeX(x, z), slopeZ(x, z)) > limit ? 1 : 0;
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    if (!steep[z * n + x]) continue;
    for (let b = -reach; b <= reach; b++) for (let a = -reach; a <= reach; a++)
      if (a * a + b * b <= reach * reach && x + a >= 0 && z + b >= 0 && x + a < n && z + b < n) blocked[(z + b) * n + x + a] = 1;
  }
  const area: number[] = [];
  for (let start = 0; start < n * n; start++) {
    if (group[start] >= 0 || blocked[start]) continue;
    const id = area.length, stack = [start];
    let count = 0;
    group[start] = id;
    while (stack.length) {
      const i = stack.pop()!, x = i % n, z = (i - x) / n;
      count++;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = x + dx, b = z + dz, j = b * n + a;
        if (a < 0 || b < 0 || a >= n || b >= n || group[j] >= 0 || blocked[j]) continue;
        group[j] = id; stack.push(j);
      }
    }
    area.push(count);
  }
  const largest = area.reduce((a, b) => Math.max(a, b), 0);
  return (x: number, z: number, share: number) => {
    const cx = Math.floor((x + half) / grid), cz = Math.floor((z + half) / grid);
    if (cx < 0 || cz < 0 || cx >= n || cz >= n) return false;
    const id = group[cz * n + cx];
    return id >= 0 && area[id] >= share * largest;
  };
}

export interface Footprint { halfLength: number; halfWidth: number; edgeMargin: number; /** 該機具的爬坡上限 */ maxSlope: number }

/**
 * 離 (x,z) 最近、平坦且能開往大片地面的位置。找不到回傳 null。
 * 原地就符合時改找至少 minMove 外的位置:玩家長按代表覺得出不去,留在原地沒有幫助。
 * clear 由呼叫端判斷該處是否會撞到其他機具。
 */
export function findFlatSpot(
  terrain: DeformableTerrain, p: Params, x: number, z: number, heading: number, f: Footprint,
  clear: (x: number, z: number) => boolean,
): { x: number; z: number } | null {
  const reachable = connectedGround(terrain, p, f), limit = p.world.size / 2 - f.edgeMargin;
  const fx = Math.sin(heading), fz = Math.cos(heading);
  const fits = (px: number, pz: number, share: number) => {
    if (Math.max(Math.abs(px), Math.abs(pz)) > limit) return false;
    for (const r of [-1, -0.5, 0, 0.5, 1]) for (const w of [-1, 0, 1]) {
      const a = r * f.halfLength, b = w * f.halfWidth;
      if (!reachable(px + fx * a + fz * b, pz + fz * a - fx * b, share)) return false;
    }
    const s = support(px, pz, heading, f.halfLength, f.halfWidth, terrain);
    return s.slope < p.recover.maxSlope && s.rough < p.recover.maxRough && clear(px, pz);
  };
  const away = fits(x, z, p.recover.minShare) ? p.recover.minMove : 0;
  const spots: { x: number; z: number; d: number }[] = [];
  for (let a = -limit; a <= limit; a++) for (let b = -limit; b <= limit; b++) spots.push({ x: a, z: b, d: Math.hypot(a - x, b - z) });
  spots.sort((a, b) => a.d - b.d);
  // 地形挖得很破碎時,逐步接受較小的土地,總比拉不回來好
  for (const share of [p.recover.minShare, p.recover.minShare / 5, 0]) {
    const spot = spots.find((s) => s.d >= away && fits(s.x, s.z, share));
    if (spot) return spot;
  }
  return null;
}
