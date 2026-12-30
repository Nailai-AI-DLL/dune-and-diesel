import type { Params } from '../config/params';
import type { Feel } from '../feel/feel';

/** 各聲部此刻的目標值。頻率為 Hz,音量 0–1。 */
export interface Mix {
  digger: { pitch: number; level: number; bright: number };
  truck: { pitch: number; level: number; bright: number };
  dozer: Mix['digger']; loader: Mix['digger']; roller: Mix['digger']; grader: Mix['digger']; tanker: Mix['digger']; breaker: Mix['digger']; crane: Mix['digger']; wrecker: Mix['digger'];
  /** 破碎錘敲一下的聲音:音量,與金屬聲的比例(越硬越響亮) */ strike: { level: number; ring: number };
  /** 吊物碰到地面或別的東西 */ clank: number; /** 水泥受撞、斷裂與落地 */ crash: number;
  /** 鋼輪的振動聲 */ buzz: { level: number; pitch: number };
  hydraulics: { level: number; pitch: number };
  dig: number; /** 沙沙的顆粒聲,碎石最明顯 */ grit: number; land: number; bed: number; slide: number; /** 鋼輪壓過鬆土,聲音在壓路機處 */ press: number; /** 水柱噴出與落地的沙沙聲,在灑水車處 */ spray: number; tracks: number; wheels: number;
}
/** 由操作強度決定聲音。純函式,方便測試。 */
export function mix(f: Feel, a: Params['audio']): Mix {
  const top = Math.min(1, f.truckSpeed / 8.5);
  return {
    digger: { pitch: 43 + 26 * f.load, level: a.engine * (0.3 + 0.35 * f.load), bright: 170 + 330 * f.load },
    truck: { pitch: 36 + 20 * f.throttle + 26 * top, level: a.engine * (0.22 + 0.4 * f.throttle + 0.1 * top), bright: 150 + 300 * f.throttle + 150 * top },
    // 新機具停著時怠速較小聲,十台同時運轉才不會吵
    dozer: { pitch: 34 + 22 * f.dozerLoad, level: a.engine * (0.12 + 0.5 * f.dozerLoad), bright: 140 + 320 * f.dozerLoad },
    loader: { pitch: 40 + 34 * f.loaderThrottle, level: a.engine * (0.12 + 0.45 * f.loaderThrottle), bright: 150 + 380 * f.loaderThrottle },
    roller: { pitch: 38 + 26 * f.rollerThrottle, level: a.engine * (0.12 + 0.42 * f.rollerThrottle), bright: 145 + 330 * f.rollerThrottle },
    grader: { pitch: 37 + 27 * f.graderThrottle, level: a.engine * (0.12 + 0.46 * f.graderThrottle), bright: 145 + 340 * f.graderThrottle },
    tanker: { pitch: 36 + 25 * f.tankerThrottle, level: a.engine * (0.12 + 0.44 * f.tankerThrottle), bright: 145 + 330 * f.tankerThrottle },
    breaker: { pitch: 43 + 26 * f.breakerLoad, level: a.engine * (0.12 + 0.48 * f.breakerLoad), bright: 160 + 330 * f.breakerLoad },
    crane: { pitch: 39 + 28 * f.craneLoad, level: a.engine * (0.12 + 0.46 * f.craneLoad), bright: 150 + 330 * f.craneLoad },
    strike: { level: a.engine * 0.55 * f.hammer, ring: 0.25 + 0.75 * f.stone },
    wrecker: { pitch: 35 + 25 * f.wreckerLoad, level: a.engine * (0.12 + 0.46 * f.wreckerLoad), bright: 145 + 320 * f.wreckerLoad },
    clank: a.engine * 0.5 * f.clank, crash: a.engine * 0.9 * f.crash,
    buzz: { level: a.engine * 0.5 * f.buzz, pitch: 24 + 6 * f.buzz },
    hydraulics: { level: a.hydraulics * 0.16 * Math.max(f.hydraulics, 0.8 * f.ram, 0.9 * f.tool), pitch: 420 + 240 * Math.max(f.hydraulics, 0.7 * f.tool) - 130 * f.load },
    dig: a.soil * (0.75 + 0.15 * f.coarse) * f.dig,
    grit: a.soil * 0.27 * (0.4 + 0.6 * f.coarse ** 1.5) * f.dig,
    land: a.soil * 2.2 * f.land,
    bed: a.soil * 5 * f.bed * (0.35 + 0.65 * f.hollow),
    slide: a.soil * 1.3 * f.slide,
    press: a.soil * 0.35 * f.press,
    spray: a.soil * 0.3 * f.spray,
    tracks: a.engine * 0.22 * Math.min(1, Math.max(f.tracks, f.dozerSpeed, f.breakerSpeed, f.wreckerSpeed) / 1.4),
    wheels: a.engine * 0.25 * Math.max(top, Math.min(1, f.loaderSpeed / 8.5), Math.min(1, f.graderSpeed / 8.5), Math.min(1, f.tankerSpeed / 8.5), Math.min(1, f.craneSpeed / 8.5), 0.6 * Math.min(1, f.rollerSpeed / 2.8)),
  };
}
