/** 風向(單位向量):與卸土區旗幟飄的方向相同 */
const DIR = { x: 0.92, z: 0.39 };
const CALM = 0.45, GUST = 2.6, START = 16;

/** 緩慢起伏、偶爾一陣的微風。只影響塵土與沙紋,不影響模擬。 */
export class Wind {
  /** 從無風的時刻開始,開場風速不會突然跳動 */ private time = START;
  /** 風速(公尺/秒)與這陣風的強度 0–1 */ speed = CALM; gust = 0;
  /** 累計吹過的距離,供地面沙紋移動 */ travel = 0;
  get x() { return DIR.x * this.speed; }
  get z() { return DIR.z * this.speed; }

  update(dt: number) {
    const t = (this.time += dt), wave = Math.sin(t * 0.21) + 0.6 * Math.sin(t * 0.53 + 1) + 0.35 * Math.sin(t * 1.27 + 2);
    const g = Math.min(1, Math.max(0, (wave + 0.3) / 1.7));
    this.gust = g * g * (3 - 2 * g);
    this.speed = CALM + GUST * this.gust;
    this.travel += this.speed * dt;
  }
}
