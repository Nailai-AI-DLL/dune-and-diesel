import type { Clod, Happening } from '../sim/site';

export interface Grain {
  x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; size: number; alpha: number;
  /** 土質 0–2,決定顏色 */ mix: number;
  /** 塵土的起始角度與轉速 */ turn: number; spin: number; /** 揚塵泛白的程度;還成團往下掉的細土接近土色 */ pale: number; /** 水霧,不是塵土 */ water?: boolean;
}
/** 地面濕度 0–1 時還會揚起多少塵 */
export const laid = (wet: number) => 1 - 0.95 * Math.min(1, wet * 1.8);
const BREEZE = { x: 0.35, z: 0.15 };

/**
 * 塵土:緩慢飄散變大變淡,順著風走。碎土:掉落、彈一下、沿坡滾落,大塊的停得比較久。
 * 沙塵:一陣風吹過時貼著地面飄過的大片薄塵。全部只為好看,不計入土量。
 */
export class Particles {
  readonly dust: Grain[] = [];
  readonly crumbs: Grain[] = [];
  readonly haze: Grain[] = [];
  readonly maxHaze = 16;
  constructor(private heightAt: (x: number, z: number) => number, readonly maxDust = 260, readonly maxCrumbs = 900, private random = Math.random) {}

  private spread(v: number) { return (this.random() - 0.5) * 2 * v; }
  /** 期望值為 n 的整數個數 */
  private count(n: number) { return Math.floor(n + this.random()); }
  /** 越接近上限產生得越少,大量落土時是變稀而不是突然中斷 */
  private room(list: Grain[], max: number) { return Math.min(1, 1.6 * (1 - list.length / max)); }
  private cloud(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, alpha: number, mix: number): Grain {
    return { x, y, z, vx, vy, vz, age: 0, life, size, alpha, mix, turn: this.random() * 6.3, spin: this.spread(0.35), pale: 0.5 };
  }

  puff(x: number, y: number, z: number, n: number, size: number, alpha: number, rise = 0.5, mix = 0.6) {
    for (let k = this.count(n * this.room(this.dust, this.maxDust)); k > 0 && this.dust.length < this.maxDust; k--)
      this.dust.push(this.cloud(x + this.spread(size * 0.5), y + this.random() * size * 0.4, z + this.spread(size * 0.5),
        0.35 + this.spread(0.7), rise * (0.4 + this.random()), 0.15 + this.spread(0.7), 1.4 + this.random() * 1.8, size * (0.7 + this.random() * 0.6), alpha * (0.6 + this.random() * 0.4), mix));
  }

  /** 水打到地面濺起的薄霧 */
  mist(x: number, y: number, z: number, n: number, size: number, alpha: number) {
    for (let k = this.count(n * this.room(this.dust, this.maxDust)); k > 0 && this.dust.length < this.maxDust; k--) {
      const g = this.cloud(x + this.spread(0.6), y + this.random() * 0.2, z + this.spread(0.6), this.spread(0.5), 0.25 + this.random() * 0.35, this.spread(0.5), 0.7 + this.random() * 0.8, size * (0.7 + this.random() * 0.6), alpha * (0.6 + this.random() * 0.4), 0);
      g.water = true; this.dust.push(g);
    }
  }

  /** 落地時被擠出、貼著地面往四周翻滾的塵 */
  billow(x: number, y: number, z: number, n: number, size: number, alpha: number, speed: number, mix: number) {
    for (let k = this.count(n * this.room(this.dust, this.maxDust)); k > 0 && this.dust.length < this.maxDust; k--) {
      const a = this.random() * Math.PI * 2, v = speed * (0.4 + this.random() * 0.8);
      this.dust.push(this.cloud(x + Math.cos(a) * size * 0.3, y + size * 0.15, z + Math.sin(a) * size * 0.3, Math.cos(a) * v, 0.12 + this.random() * 0.3, Math.sin(a) * v,
        2.2 + this.random() * 2.2, size * (0.6 + this.random() * 0.7), alpha * (0.6 + this.random() * 0.4), mix));
    }
  }

  /** 空中土流帶著的細土,跟著往下掉,讓落土看起來是一整片而不是一顆顆 */
  veil(clods: readonly Clod[], amount: number, dt: number) {
    for (let k = clods.length && this.count(clods.length * 1.9 * amount * dt * this.room(this.dust, this.maxDust)); k > 0 && this.dust.length < this.maxDust; k--) {
      const c = clods[Math.floor(this.random() * clods.length)];
      this.dust.push(this.cloud(c.x + this.spread(0.2), c.y, c.z + this.spread(0.2), c.vx, c.vy * 0.75, c.vz, 0.4 + this.random() * 0.4, 0.42 + this.random() * 0.4, 0.62 * Math.min(1, amount), c.mix));
      this.dust[this.dust.length - 1].pale = 0.05;
    }
  }

  crumble(x: number, y: number, z: number, n: number, speed: number, mix = 1, big = 0) {
    for (let k = this.count(n * this.room(this.crumbs, this.maxCrumbs)); k > 0 && this.crumbs.length < this.maxCrumbs; k--) {
      const large = this.random() < big;
      this.crumbs.push({
        x: x + this.spread(0.35), y: y + 0.05, z: z + this.spread(0.35),
        vx: this.spread(speed), vy: this.random() * speed * (large ? 0.6 : 1), vz: this.spread(speed),
        age: 0, life: large ? 2.2 + this.random() * 2.4 : 0.8 + this.random() * 1.4, size: large ? 0.06 + this.random() ** 2 * 0.07 : 0.02 + this.random() ** 3 * 0.06, alpha: 1,
        mix, turn: this.random() * 6.3, spin: 0, pale: 0,
      });
    }
  }

  /** 依事件產生;dust 為塵土量倍率,wetAt 為該處地面的濕度(濕土不揚塵) */
  react(events: readonly Happening[], dust: number, wetAt: (x: number, z: number) => number = () => 0) {
    for (const { kind, x, y, z, volume: v, mix } of events) {
      const amount = dust * laid(wetAt(x, z));
      if (kind === 'cut') { this.puff(x, y, z, v * 18 * amount, 1, 0.36, 0.3, mix); this.crumble(x, y, z, v * 70, 0.9, mix, 0.12); }
      // 每敲一下噴出石屑;敲碎時冒出一團灰塵與大塊碎石
      else if (kind === 'hit') { const hard = mix / 3; this.puff(x, y, z, (0.35 + 0.35 * hard) * amount, 0.7, 0.3, 0.5, mix); this.crumble(x, y, z, 1.5 + 2.5 * hard, 1.1 + 1.7 * hard, mix, 0.04); }
      else if (kind === 'smash') { this.billow(x, y, z, v * 7 * amount, 1.3, 0.5, 1.7, mix); this.crumble(x, y, z, v * 55, 2, mix, 0.35); }
      else if (kind === 'clank') this.puff(x, this.heightAt(x, z) + 0.1, z, v * 14 * amount, 1.6, 0.4, 0.6, mix);
      // 水泥撞碎:濃而散得開的灰塵與碎塊
      else if (kind === 'crash') { this.billow(x, y, z, v * 10 * dust, 1.5, 0.6, 1.6, mix); this.crumble(x, y, z, v * 26, 2.4, mix, 0.3); }
      else if (kind === 'thud') this.billow(x, y, z, v * 12 * amount, 1.4, 0.5, 2, mix);
      else if (kind === 'land') { this.billow(x, y, z, v * 11 * amount, 1.8, 0.72, 2.3, mix); this.puff(x, y, z, v * 5 * amount, 1.3, 0.55, 0.9, mix); this.crumble(x, y, z, v * 110, 1.6, mix, 0.1); }
      else if (kind === 'press') { this.puff(x, y, z, v * 26 * amount, 1.2, 0.3, 0.35, mix); this.crumble(x, y, z, v * 14, 0.5, mix, 0); }
      else if (kind === 'bed') { this.puff(x, y, z, v * 12 * amount, 1.2, 0.55, 1.1, mix); }
      else { this.puff(x, y, z, v * 3 * amount, 1, 0.14, 0.3, mix); this.crumble(x, y, z, v * 18, 0.6, mix, 0.15); }
    }
  }

  /** 風起時在 (x,z) 周圍的上風處揚起薄塵;gust 為這陣風的強度 */
  drift(x: number, z: number, wind: { x: number; z: number; gust: number }, amount: number, dt: number, wetAt: (x: number, z: number) => number = () => 0) {
    const s = Math.hypot(wind.x, wind.z) || 1;
    for (let k = this.count(4 * wind.gust * Math.min(1, amount) * dt); k > 0 && this.haze.length < this.maxHaze; k--) {
      const up = -6 + this.random() * 34, side = this.spread(32), px = x - (wind.x / s) * up - (wind.z / s) * side, pz = z - (wind.z / s) * up + (wind.x / s) * side, size = 3.5 + this.random() * 3.5;
      this.haze.push(this.cloud(px, this.heightAt(px, pz) + size * 0.16, pz, wind.x, 0.05, wind.z, 5 + this.random() * 4, size, Math.min(2, amount) * laid(wetAt(px, pz)) * (0.18 + this.random() * 0.14), 0.2));
    }
  }

  update(dt: number, wind: { x: number; z: number } = BREEZE) {
    const drag = Math.exp(-0.9 * dt), settle = Math.exp(-0.8 * dt);
    for (const d of this.dust) {
      d.age += dt;
      const floor = this.heightAt(d.x, d.z), high = 0.35 + 0.65 * Math.min(1, Math.max(0, d.y - floor) / 2.5);
      d.vx = wind.x * high + (d.vx - wind.x * high) * drag; d.vz = wind.z * high + (d.vz - wind.z * high) * drag; d.vy *= settle;
      d.x += d.vx * dt; d.z += d.vz * dt;
      d.y = Math.max(d.y + d.vy * dt, floor + d.size * 0.1);
    }
    for (const h of this.haze) {
      h.age += dt;
      const k = 1 - Math.exp(-1.2 * dt);
      h.vx += (wind.x * 1.3 - h.vx) * k; h.vz += (wind.z * 1.3 - h.vz) * k;
      h.x += h.vx * dt; h.z += h.vz * dt;
      h.y += (this.heightAt(h.x, h.z) + h.size * (0.16 + 0.12 * (h.age / h.life)) - h.y) * k;
    }
    for (const c of this.crumbs) {
      c.age += dt;
      c.vy -= 9.8 * dt;
      c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
      const h = this.heightAt(c.x, c.z);
      if (c.y > h) continue;
      c.y = h;
      const e = 0.2, gx = (this.heightAt(c.x + e, c.z) - this.heightAt(c.x - e, c.z)) / (2 * e), gz = (this.heightAt(c.x, c.z + e) - this.heightAt(c.x, c.z - e)) / (2 * e);
      const grip = Math.exp(-5 * dt);
      c.vx = c.vx * grip - Math.max(-1.5, Math.min(1.5, gx)) * 7 * dt; c.vz = c.vz * grip - Math.max(-1.5, Math.min(1.5, gz)) * 7 * dt;
      c.vy = c.vy < -1 ? -c.vy * 0.25 : 0;
    }
    for (const list of [this.dust, this.haze, this.crumbs]) {
      let n = 0;
      for (const g of list) if (g.age < g.life) list[n++] = g;
      list.length = n;
    }
  }
}
