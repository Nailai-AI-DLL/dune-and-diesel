/** 土質:0 鬆沙、1 硬土、2 碎石。鬆土以 0–2 的連續值記錄混合比例。 */
export const SAND = 0, SOIL = 1, GRAVEL = 2;
/** 開場地形。sand、gravel 為鬆沙底部與碎石頂部離原地面的深度(公尺)。 */
export interface Land { height(x: number, z: number): number; sand(x: number, z: number): number; gravel(x: number, z: number): number }

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** 固定種子的平滑雜訊,0–1 */
function noise(x: number, z: number, seed: number) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const at = (a: number, b: number) => { const v = Math.sin((ix + a) * 127.1 + (iz + b) * 311.7 + seed * 74.7) * 43758.5453; return v - Math.floor(v); };
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  return (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v;
}

/**
 * 沙漠邊緣的固定地圖:中央起步區、卸土區與兩者間的通道是平地,四周為沙丘與土丘。
 * zone 為卸土區。
 */
export function desertLand(size: number, zone: { x: number; z: number; half: number }): Land {
  const mound = (x: number, z: number, cx: number, cz: number, h: number, rx: number, rz: number) => {
    const d = Math.hypot((x - cx) / rx, (z - cz) / rz);
    return d >= 1 ? 0 : h * (0.5 + 0.5 * Math.cos(d * Math.PI));
  };
  const height = (x: number, z: number) => {
    // 平地範圍:離起步區、通道、卸土區越遠起伏越完整
    const len = Math.hypot(zone.x, zone.z), t = clamp01((x * zone.x + z * zone.z) / len ** 2);
    const lane = Math.hypot(x - zone.x * t, z - zone.z * t) - 7;
    const pad = Math.max(Math.abs(x - zone.x), Math.abs(z - zone.z)) - zone.half - 2, start = Math.hypot(x, z) - 20;
    const open = smooth(0, 16, Math.min(lane, pad, start));
    const rim = smooth(1, 14, size / 2 - Math.max(Math.abs(x), Math.abs(z)));
    const rolling = 4.2 * noise(x / 26 + 5, z / 26 + 9, 1) + 1.1 * noise(x / 11, z / 11, 2);
    // 兩座明顯的土丘與一道沙脊
    const big = mound(x, z, 36, -34, 5.5, 21, 21) + mound(x, z, 40, 26, 3.5, 17, 20) + mound(x, z, -28, -42, 4, 32, 13);
    return open * rim * (rolling + big);
  };
  const sand = (x: number, z: number) => 0.45 + 0.7 * noise(x / 18, z / 18, 3) + 0.2 * Math.min(5, height(x, z));
  return { height, sand, gravel: (x, z) => sand(x, z) + 1.6 + 1.6 * noise(x / 22, z / 22, 4) };
}
