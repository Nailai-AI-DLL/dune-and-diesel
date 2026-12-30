import type { Params } from '../config/params';
import { clamp, type Contacts, type Vec3 } from './chassis';
import type { BreakerCommand } from './command';
import { armPose, createExcavator, stepCarrier, toWorld, type ExcavatorState } from './excavator';
import { GRAVEL, ROCK, SAND } from './land';
import type { DeformableTerrain, Terrain } from './terrain';

type Cfg = Params['breaker'];
/** 裝上液壓破碎錘的挖土機。bucket 指破碎錘相對小臂的角度;load、mix 用不到。 */
export interface BreakerState extends ExcavatorState {
  /** 敲擊力道 0–1,按下後很快升起 */ power: number;
  /** 至今敲了幾下(含小數),供動畫與聲音使用 */ strokes: number;
  /** 眼前這一處敲碎的進度 0–1,與開始敲的位置 */ crack: number; spotX: number; spotZ: number;
  /** 鋼釺頂著地面 */ touching: boolean;
}

export function createBreaker(cfg: Cfg): BreakerState {
  return { ...createExcavator(cfg, cfg.start.x, cfg.start.z, cfg.start.heading), power: 0, strokes: 0, crack: 0, spotX: 0, spotZ: 0, touching: false };
}

/** 破碎錘外形取樣點:u 沿鋼釺方向,v 朝背面。首點為釺尖。 */
export const hammerProfile = [{ u: 2.2, v: 0 }, { u: 1.9, v: 0 }, { u: 1.5, v: 0.24 }, { u: 1.5, v: -0.24 }, { u: 0.8, v: 0.26 }, { u: 0.8, v: -0.26 }, { u: 0.2, v: 0.4 }] as const;
/** 可略微壓入硬土的深度,小凸起才不會卡住 */
const SLACK = 0.12;

function* contacts(s: ExcavatorState, cfg: Cfg): Generator<Vec3> {
  const { bucketPivot: o, bucketAngle: a } = armPose(s, cfg), c = Math.cos(a), n = Math.sin(a);
  for (let i = 0; i < hammerProfile.length; i++) {
    const { u, v } = hammerProfile[i], r = o.r + c * u - n * v, y = o.y + n * u + c * v;
    // 鋼釺很細,只取中線
    if (i < 2) { yield toWorld(s, 0, y, r); continue; }
    yield toWorld(s, 0.4 * cfg.bucketWidth, y, r); yield toWorld(s, -0.4 * cfg.bucketWidth, y, r);
  }
}
/** 釺尖的世界位置 */
export function chiselTip(s: ExcavatorState, cfg: Cfg): Vec3 { const { tip } = armPose(s, cfg); return toWorld(s, 0, tip.y, tip.r); }
/** 沿鋼釺方向的幾個圓心,用於避開其他機具與自己車身 */
export function hammerCenters(s: ExcavatorState, cfg: Cfg): Vec3[] {
  const { bucketPivot: o, bucketAngle: a } = armPose(s, cfg);
  return [0.4, 1.1, 1.8].map((u) => toWorld(s, 0, o.y + Math.sin(a) * u, o.r + Math.cos(a) * u));
}
/** (x, z) 處水泥塊的頂面,只看不高於 limit 的;沒有就是 -Infinity */
export type Tops = (x: number, z: number, limit: number) => number;
const none: Tops = () => -Infinity;
/** 釺尖低於水泥塊頂面這麼多以內,算是頂在上面;更低就是在旁邊 */
const ONTO = 0.35;

/** 破碎錘陷入硬土、岩石的最大深度;鋼釺也會頂在水泥塊上 */
export function groundDepth(s: ExcavatorState, cfg: Cfg, terrain: Terrain, tops = none): number {
  let worst = -Infinity, i = 0;
  for (const q of contacts(s, cfg)) worst = Math.max(worst, terrain.hardAt(q.x, q.z) - q.y, i++ < 2 ? tops(q.x, q.z, q.y + ONTO) - q.y : -Infinity);
  return worst;
}
/** 侵入自己車身的深度 */
export function bodyDepth(s: ExcavatorState, cfg: Cfg): number {
  const { bucketPivot: o, bucketAngle: a } = armPose(s, cfg);
  // 與挖土機相同:單一圓對方框,跨住直角時才不會每個方向都被擋;取離車身最近的一點
  let worst = -Infinity;
  for (const u of [0.4, 1.1, 1.8]) {
    const dr = o.r + Math.cos(a) * u - cfg.bodyRadius, y = o.y + Math.sin(a) * u, dy = Math.max(y - cfg.bodyHeight, -y);
    worst = Math.max(worst, 0.35 - (Math.hypot(Math.max(dr, 0), Math.max(dy, 0)) + Math.min(Math.max(dr, dy), 0)));
  }
  return worst;
}

/** 敲碎這一種地面要幾秒 */
const seconds = (h: Cfg['hammer'], kind: number) => (kind === ROCK ? h.rock : kind === GRAVEL ? h.gravel : kind === SAND ? h.sand : h.soil);

/**
 * 一步。strike 在每敲一下時呼叫,broke 為這一下敲碎了眼前這一處。
 * 隱形輔助:按著敲擊且鋼釺離地不遠時,大臂自動往下壓住;鋼釺壓得太深時自動微抬。
 */
export function stepBreaker(s: BreakerState, cmd: BreakerCommand, p: Params, terrain: DeformableTerrain, dt: number, near: Contacts, strike: (at: Vec3, broke: boolean, concrete: boolean) => void, tops = none): void {
  const cfg = p.breaker, { hammer } = cfg, on = cmd.hit > 0.5;
  const gap = () => { const t = chiselTip(s, cfg); const hard = terrain.hardAt(t.x, t.z), top = tops(t.x, t.z, t.y + ONTO); return { t, up: t.y - Math.max(hard, top), concrete: top > hard }; };
  const upright = () => { const { bucketAngle } = armPose(s, cfg), a = toWorld(s, 0, 0, 0), b = toWorld(s, 0, Math.sin(bucketAngle), Math.cos(bucketAngle)); return a.y - b.y > Math.cos(hammer.lean); };
  const press = on && cmd.boom <= 0 && gap().up < hammer.follow && upright();
  const move = (set: (f: number) => void, stop: () => void) => {
    const boom = s.boom, g0 = Math.max(SLACK, groundDepth(s, cfg, terrain, tops)) + 1e-6, b0 = Math.max(0, bodyDepth(s, cfg)) + 1e-6, n0 = near().map((v) => Math.max(0, v) + 1e-6);
    // 大臂往上抬時不受洞壁阻擋:手臂走弧線,否則敲出深洞後會永遠卡在裡面
    const blocked = () => (s.boom <= boom && groundDepth(s, cfg, terrain, tops) > g0) || bodyDepth(s, cfg) > b0 || near().some((v, i) => v > n0[i]);
    set(1);
    if (!blocked()) return;
    let lo = 0, hi = 1;
    for (let i = 0; i < 10; i++) { const mid = (lo + hi) / 2; set(mid); if (blocked()) hi = mid; else lo = mid; }
    set(lo); stop();
  };
  stepCarrier(s, press ? { ...cmd, boom: Math.min(cmd.boom, -0.5) } : cmd, cfg, p, terrain, dt, move);
  lift(s, p, terrain, dt, near, tops);

  s.power = clamp(s.power + (on ? dt : -dt) / hammer.spin, 0, 1);
  const { t, up, concrete } = gap();
  s.touching = up < hammer.touch && upright() && (concrete || terrain.diggable(t.x, t.z));
  if (!s.touching || Math.hypot(t.x - s.spotX, t.z - s.spotZ) > hammer.radius * 0.5) { s.crack = 0; s.spotX = t.x; s.spotZ = t.z; }
  if (!on) return;
  const before = Math.floor(s.strokes);
  s.strokes += hammer.rate * s.power * dt;
  if (Math.floor(s.strokes) === before || !s.touching) return;
  // 已經敲到最深,再敲也沒有進展
  if (!concrete && terrain.hardAt(t.x, t.z) <= -p.soil.deepest + 0.01) { strike(t, false, false); return; }
  s.crack += 1 / Math.max(1, hammer.rate * (concrete ? hammer.concrete : seconds(hammer, terrain.groundAt(t.x, t.z))));
  const broke = s.crack > 0.999;
  if (broke) s.crack = 0;
  strike(t, broke, concrete);
}

/** 壓進地面太深(例如車身下沉、橫移遇到凸起)時大臂自動微抬 */
function lift(s: BreakerState, p: Params, terrain: Terrain, dt: number, near: Contacts, tops: Tops): void {
  const cfg = p.breaker, start = s.boom, deep = groundDepth(s, cfg, terrain, tops);
  if (deep <= 0.04) return;
  const body = Math.max(0, bodyDepth(s, cfg)) + 1e-6, n0 = near().map((v) => Math.max(0, v) + 1e-6), max = Math.min(cfg.limits.boom.max - start, cfg.speed.boom * dt);
  let lo = 0, hi = 1;
  for (let i = 0; i < 8; i++) { const mid = (lo + hi) / 2; s.boom = start + max * mid; if (groundDepth(s, cfg, terrain, tops) > 0.04) lo = mid; else hi = mid; }
  s.boom = start + max * hi;
  if (bodyDepth(s, cfg) > body || near().some((v, i) => v > n0[i]) || groundDepth(s, cfg, terrain, tops) > deep) s.boom = start;
}
