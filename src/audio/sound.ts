import type { Params } from '../config/params';
import type { Feel } from '../feel/feel';
import { mix } from './mix';

/** 聲源相對鏡頭:左右 -1 到 1,音量隨距離遞減 */
export interface Place { pan: number; near: number }
const ENGINES = ['digger', 'truck', 'dozer', 'loader', 'roller', 'grader', 'tanker', 'breaker', 'crane', 'wrecker'] as const;
/** 十台機具的引擎、目前駕駛的機具(液壓、履帶、輪胎),以及切土、落地、滑落的地點 */
export type Places = Record<(typeof ENGINES)[number] | 'clank' | 'crash' | 'active' | 'cut' | 'land' | 'slide', Place>;

function noise(ctx: BaseAudioContext, brown: boolean) {
  const n = ctx.sampleRate * 3, fade = Math.floor(ctx.sampleRate * 0.1), raw = new Float32Array(n + fade);
  let low = 0;
  for (let i = 0; i < raw.length; i++) {
    const w = Math.random() * 2 - 1;
    low = low * 0.985 + w * 0.12;
    raw[i] = brown ? low : w * 0.5;
  }
  // 首尾交疊,循環時沒有接縫聲
  for (let i = 0; i < fade; i++) { const k = i / fade; raw[i] = raw[i] * Math.sqrt(k) + raw[n + i] * Math.sqrt(1 - k); }
  const b = ctx.createBuffer(1, n, ctx.sampleRate);
  b.getChannelData(0).set(raw.subarray(0, n));
  return b;
}

/** 全部即時合成,不使用音檔。ctx 可為離線環境,方便量測。 */
export class SoundGraph {
  readonly master: GainNode;
  private muffle: BiquadFilterNode;
  private sides: Record<keyof Places, { gain: GainNode; pan: StereoPannerNode }>;
  private engines: Record<(typeof ENGINES)[number], { set(pitch: number, level: number, bright: number): void }>;
  private drum: { tone: OscillatorNode; level: GainNode }; private whine: OscillatorNode; private oil: BiquadFilterNode;
  private gains: Record<'hydraulics' | 'dig' | 'grit' | 'land' | 'bed' | 'slide' | 'press' | 'spray' | 'tracks' | 'wheels', GainNode>;
  /** 水泥:沉重的撞擊與碎裂聲 */ private wall: { boom: GainNode; crack: GainNode; rubble: GainNode };
  /** 吊物碰撞:鋼管的餘音與撞到地面的悶響 */ private bump: { bell: GainNode; thud: GainNode };
  /** 破碎錘的三個聲部:撞擊的低音、石頭碎裂的雜音、鋼釺的餘音 */ private hammer: { thump: GainNode; crack: GainNode; ring: GainNode; pitch: OscillatorNode };
  private phase = 0;

  constructor(private ctx: BaseAudioContext) {
    const white = noise(ctx, false), brown = noise(ctx, true);
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14; limiter.ratio.value = 8; limiter.attack.value = 0.004; limiter.release.value = 0.2;
    this.muffle = this.filter('lowpass', 16000, 0.5);
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    // 最後一級柔性限幅:0.7 以下不變,再大也不超過 0.98,音量調滿不破音
    const clip = ctx.createWaveShaper(), half = ctx.createGain(), curve = new Float32Array(4097);
    half.gain.value = 0.25;
    for (let i = 0; i < curve.length; i++) {
      const v = ((i / 2048) - 1) * 4, a = Math.abs(v);
      curve[i] = Math.sign(v) * (a < 0.7 ? a : 0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28));
    }
    clip.curve = curve;
    this.muffle.connect(limiter).connect(this.master).connect(half).connect(clip).connect(ctx.destination);

    const side = () => {
      const gain = ctx.createGain(), pan = ctx.createStereoPanner();
      gain.connect(pan).connect(this.muffle);
      return { gain, pan };
    };
    this.sides = { digger: side(), truck: side(), dozer: side(), loader: side(), roller: side(), grader: side(), tanker: side(), breaker: side(), crane: side(), wrecker: side(), clank: side(), crash: side(), active: side(), cut: side(), land: side(), slide: side() };
    this.engines = Object.fromEntries(ENGINES.map((k) => [k, this.engine(brown, this.sides[k].gain)])) as typeof this.engines;

    const voice = (buffer: AudioBuffer, out: AudioNode, ...filters: BiquadFilterNode[]) => {
      const g = ctx.createGain();
      g.gain.value = 0;
      let node: AudioNode = this.loop(buffer);
      for (const f of filters) node = node.connect(f);
      node.connect(g).connect(out);
      return g;
    };
    const own = this.sides.active.gain, cut = this.sides.cut.gain, t = this.sides.truck.gain;
    this.oil = this.filter('bandpass', 1100, 1.5);
    this.gains = {
      hydraulics: voice(white, own, this.oil),
      dig: voice(brown, cut, this.filter('highpass', 70), this.filter('lowpass', 700)),
      grit: voice(white, cut, this.filter('bandpass', 1900, 0.6), this.filter('lowpass', 4200)),
      land: voice(white, this.sides.land.gain, this.filter('highpass', 140), this.filter('lowpass', 1100)),
      bed: voice(white, t, this.filter('bandpass', 210, 2.5)),
      slide: voice(white, this.sides.slide.gain, this.filter('bandpass', 620, 0.5), this.filter('lowpass', 1500)),
      press: voice(white, this.sides.roller.gain, this.filter('bandpass', 620, 0.5), this.filter('lowpass', 1500)),
      spray: voice(white, this.sides.tanker.gain, this.filter('highpass', 900), this.filter('lowpass', 5200)),
      tracks: voice(white, own, this.filter('bandpass', 850, 3)),
      wheels: voice(brown, own, this.filter('lowpass', 420)),
    };
    // 壓路機:偏心塊每轉一圈敲一下地面,低頻音隨之起伏,並帶一點金屬框架的嗡聲
    const tone = ctx.createOscillator(), level = ctx.createGain(), pulse = ctx.createGain(), depth = ctx.createGain(), thud = this.filter('lowpass', 190, 0.8), rattle = this.filter('bandpass', 330, 1.4), clank = ctx.createGain();
    tone.type = 'sawtooth'; level.gain.value = 0; pulse.gain.value = 0.5; depth.gain.value = 0.5; clank.gain.value = 0.5;
    tone.connect(thud).connect(level); tone.connect(depth).connect(pulse.gain);
    this.loop(white).connect(rattle).connect(pulse).connect(clank).connect(level);
    level.connect(this.sides.roller.gain); tone.start();
    this.drum = { tone, level };
    // 破碎錘:每敲一下各聲部同時響起,再以不同速度消失
    const beat = this.sides.breaker.gain, hush = (node: AudioNode) => { const g = ctx.createGain(); g.gain.value = 0; node.connect(g).connect(beat); return g; };
    const low = ctx.createOscillator(), bell = ctx.createGain(); low.type = 'sine'; low.frequency.value = 70; low.start();
    for (const [f, v] of [[1180, 0.5], [1790, 0.32], [2930, 0.18]]) { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle'; o.frequency.value = f; g.gain.value = v; o.connect(g).connect(bell); o.start(); }
    this.hammer = { thump: hush(low), crack: hush(this.loop(white).connect(this.filter('bandpass', 1700, 0.8))), ring: hush(bell), pitch: low };
    // 吊物碰撞:幾個不成倍數的頻率疊在一起,聽起來是空心的鋼管
    const pipe = ctx.createGain(), own2 = (node: AudioNode) => { const g = ctx.createGain(); g.gain.value = 0; node.connect(g).connect(this.sides.clank.gain); return g; };
    for (const [f, v] of [[312, 0.5], [861, 0.34], [1689, 0.16]]) { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.value = f; g.gain.value = v; o.connect(g).connect(pipe); o.start(); }
    this.bump = { bell: own2(pipe), thud: own2(this.loop(brown).connect(this.filter('lowpass', 240))) };
    const own3 = (node: AudioNode) => { const g = ctx.createGain(); g.gain.value = 0; node.connect(g).connect(this.sides.crash.gain); return g; };
    this.wall = { boom: own3(this.loop(brown).connect(this.filter('lowpass', 150))), crack: own3(this.loop(white).connect(this.filter('bandpass', 1150, 0.7))), rubble: own3(this.loop(white).connect(this.filter('bandpass', 430, 0.6))) };
    this.whine = ctx.createOscillator();
    this.whine.type = 'triangle';
    const quiet = ctx.createGain();
    quiet.gain.value = 0.16;
    this.whine.connect(quiet).connect(this.gains.hydraulics);
    this.whine.start();
  }

  private filter(type: BiquadFilterType, frequency: number, q = 0.7) {
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.value = frequency; f.Q.value = q;
    return f;
  }
  private loop(buffer: AudioBuffer) {
    const s = this.ctx.createBufferSource();
    s.buffer = buffer; s.loop = true;
    s.start(0, Math.random() * 2);
    return s;
  }
  /** 柴油引擎:兩個低頻鋸齒波加上隨爆發節奏起伏的噪音 */
  private engine(rumble: AudioBuffer, out: AudioNode) {
    const ctx = this.ctx, level = ctx.createGain(), low = this.filter('lowpass', 200, 0.9);
    const a = ctx.createOscillator(), b = ctx.createOscillator(), ga = ctx.createGain(), gb = ctx.createGain(), beat = ctx.createGain(), depth = ctx.createGain();
    a.type = b.type = 'sawtooth';
    ga.gain.value = 0.32; gb.gain.value = 0.22; beat.gain.value = 0.45; depth.gain.value = 0.4;
    a.connect(ga).connect(low); b.connect(gb).connect(low);
    a.connect(depth).connect(beat.gain);
    this.loop(rumble).connect(beat).connect(low);
    level.gain.value = 0;
    low.connect(level).connect(out);
    a.start(); b.start();
    return {
      set: (pitch: number, volume: number, bright: number) => {
        this.to(a.frequency, pitch, 0.08); this.to(b.frequency, pitch / 2 + 0.4, 0.08);
        this.to(low.frequency, bright, 0.08); this.to(level.gain, volume, 0.08);
      },
    };
  }
  private to(p: AudioParam, v: number, tau: number) { p.setTargetAtTime(v, this.ctx.currentTime, tau); }

  /** 敲一下;ring 為 0–1,越硬金屬聲越多 */
  private strike(level: number, ring: number) {
    const now = this.ctx.currentTime, hit = (g: GainNode, v: number, tau: number) => { g.gain.cancelScheduledValues(now); g.gain.setTargetAtTime(v, now, 0.0015); g.gain.setTargetAtTime(0, now + 0.007, tau); };
    hit(this.hammer.thump, level * 1.1, 0.032); hit(this.hammer.crack, level * (1.1 - 0.3 * ring), 0.016); hit(this.hammer.ring, level * 0.3 * ring, 0.028);
    const f = this.hammer.pitch.frequency; f.cancelScheduledValues(now); f.setTargetAtTime(130, now, 0.001); f.setTargetAtTime(62, now + 0.005, 0.02);
  }

  /** 每幀呼叫。土聲每次帶一點隨機起伏,聽起來是顆粒而不是持續的沙沙聲。 */
  apply(f: Feel, audio: Params['audio'], where: Places, inside: boolean, dt: number) {
    const m = mix(f, audio), g = this.gains, grain = () => 0.35 + Math.random() * 1.1;
    for (const k of ENGINES) {
      this.engines[k].set(m[k].pitch, m[k].level, m[k].bright);
    }
    for (const k of Object.keys(this.sides) as (keyof Places)[]) {
      this.to(this.sides[k].gain.gain, where[k].near, 0.1);
      this.to(this.sides[k].pan.pan, where[k].pan, 0.1);
    }
    if (f.hits > 0) this.strike(m.strike.level * (0.9 + Math.random() * 0.2), m.strike.ring);
    if (m.clank > 0.01) {
      const now = this.ctx.currentTime;
      for (const [node, v, tau] of [[this.bump.bell, m.clank * 0.7, 0.16], [this.bump.thud, m.clank * 1.6, 0.06]] as const) { node.gain.cancelScheduledValues(now); node.gain.setTargetAtTime(v, now, 0.002); node.gain.setTargetAtTime(0, now + 0.01, tau); }
    }
    if (m.crash > 0.02) {
      const now = this.ctx.currentTime, w = this.wall;
      for (const [node, v, tau] of [[w.boom, m.crash * 2.6, 0.13], [w.crack, m.crash * 0.75, 0.035], [w.rubble, m.crash * 0.6, 0.22]] as const) { node.gain.cancelScheduledValues(now); node.gain.setTargetAtTime(v, now, 0.003); node.gain.setTargetAtTime(0, now + 0.015, tau); }
    }
    this.to(this.drum.tone.frequency, m.buzz.pitch, 0.1);
    this.to(this.drum.level.gain, m.buzz.level, 0.08);
    this.to(this.whine.frequency, m.hydraulics.pitch, 0.06);
    this.to(this.oil.frequency, m.hydraulics.pitch * 2.4, 0.06);
    this.to(g.hydraulics.gain, m.hydraulics.level, 0.04);
    this.to(g.dig.gain, m.dig * grain(), 0.03);
    this.to(g.grit.gain, m.grit * grain() * grain(), 0.015);
    this.to(g.land.gain, m.land * grain(), 0.02);
    this.to(g.bed.gain, m.bed * grain() * 1.4, 0.02);
    this.to(g.slide.gain, m.slide * grain(), 0.05);
    this.to(g.press.gain, m.press * grain(), 0.05);
    this.to(g.spray.gain, m.spray * (0.9 + Math.random() * 0.2), 0.08);
    // 履帶板逐片著地的節奏
    this.phase += (Math.max(f.tracks, f.dozerSpeed, f.breakerSpeed, f.wreckerSpeed) / 0.2) * dt * Math.PI * 2;
    this.to(g.tracks.gain, m.tracks * (0.25 + 0.75 * Math.max(0, Math.sin(this.phase)) ** 3), 0.012);
    this.to(g.wheels.gain, m.wheels, 0.1);
    this.to(this.muffle.frequency, inside ? 2200 : 16000, 0.15);
  }
}

/** 瀏覽器要求使用者先按鍵或點擊才能出聲,所以第一次輸入時才建立。離開視窗時淡出。 */
export class Sound {
  muted = false; /** 選單中壓低的音量,0–1 */ duck = 1;
  private ctx: AudioContext | null = null;
  private graph: SoundGraph | null = null;
  private away = false;

  constructor(private audio: Params['audio']) {
    for (const e of ['keydown', 'pointerdown'] as const) addEventListener(e, () => { this.away = false; this.wake(); });
    addEventListener('blur', () => { this.away = true; this.level(); });
    addEventListener('focus', () => { this.away = false; });
    document.addEventListener('visibilitychange', () => { this.away = document.hidden || !document.hasFocus(); this.level(); });
  }
  wake() {
    if (!this.ctx) { this.ctx = new AudioContext(); this.graph = new SoundGraph(this.ctx); }
    if (this.ctx.state !== 'running') void this.ctx.resume();
  }
  private level() {
    if (this.ctx && this.graph) this.graph.master.gain.setTargetAtTime(this.muted || this.away ? 0 : this.audio.volume * this.duck, this.ctx.currentTime, 0.08);
  }
  toggle() { this.muted = !this.muted; return this.muted; }
  update(...args: Parameters<SoundGraph['apply']>) {
    if (this.ctx?.state !== 'running') return;
    this.level();
    this.graph!.apply(...args);
  }
}
