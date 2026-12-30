// 檢查測試會不會只在這台電腦過。用法:JIT=3 npx vitest run --config scripts/jitter.config.mjs cycle(JIT 換不同數字多跑幾次)
// 同樣輸入得到同樣結果,只在最末位偏一點,模擬另一種電腦
const seed = Number(process.env.JIT ?? 1), buf = new Float64Array(1), bits = new Uint32Array(buf.buffer);
const nudge = (v: number) => { buf[0] = v; const k = (Math.imul(bits[0] ^ seed, 2654435761) >>> 30); return k === 0 ? v * (1 + 2.3e-16) : k === 1 ? v * (1 - 1.2e-16) : v; };
const { sin, cos, atan2 } = Math; Math.sin = (a) => nudge(sin(a)); Math.cos = (a) => nudge(cos(a)); Math.atan2 = (a, b) => nudge(atan2(a, b));
