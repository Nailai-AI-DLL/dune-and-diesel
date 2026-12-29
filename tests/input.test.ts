import { describe, expect, it } from 'vitest';
import { deadzone, excavatorCommand, HoldTimer, PAD, truckCommand } from '../src/input/mapping';
import { idleCommand, idleTruckCommand } from '../src/sim/command';

const keys = (...k: string[]) => new Set(k.map((c) => (c.length === 1 ? `Key${c}` : c)));
const run = (...k: string[]) => excavatorCommand(keys(...k), null, 0.15);
const pad = (axes: number[], ...down: number[]) =>
  excavatorCommand(new Set(), { axes, buttons: Array.from({ length: 17 }, (_, i) => down.includes(i)) }, 0.15);

describe('規劃書第 3 節:挖土機按鍵', () => {
  it.each([
    ['W', { stick: 1 }], ['S', { stick: -1 }], ['A', { swing: 1 }], ['D', { swing: -1 }],
    ['I', { boom: -1 }], ['K', { boom: 1 }], ['J', { bucket: 1 }], ['L', { bucket: -1 }],
  ])('%s', (k, want) => expect(run(k)).toEqual({ ...idleCommand(), ...want }));

  it('四個動作同時進行', () => expect(run('W', 'A', 'K', 'J')).toEqual({ ...idleCommand(), stick: 1, swing: 1, boom: 1, bucket: 1 }));
  it.each(['ShiftLeft', 'ShiftRight'])('%s 讓左手改為行走,右手照常', (s) =>
    expect(run(s, 'W', 'D', 'I', 'L')).toEqual({ ...idleCommand(), drive: 1, turn: -1, boom: -1, bucket: -1 }));
  it('相反鍵互相抵銷', () => expect(run('W', 'S', 'J', 'L')).toEqual(idleCommand()));
});

describe('手把', () => {
  it.each([
    [[0, -1, 0, 0], { stick: 1 }], [[-1, 0, 0, 0], { swing: 1 }],
    [[0, 0, 0, -1], { boom: -1 }], [[0, 0, -1, 0], { bucket: 1 }],
  ])('搖桿 %j', (axes, want) => expect(pad(axes)).toEqual({ ...idleCommand(), ...want }));
  it('LB 改為行走', () => expect(pad([-1, -1, 0, 1], PAD.LB)).toEqual({ ...idleCommand(), drive: 1, turn: 1, boom: 1 }));
  it('死區內為零,滿舵為一', () => { expect(deadzone(0.1, 0.15)).toBe(0); expect(deadzone(-1, 0.15)).toBe(-1); });
});

describe('規劃書第 3 節:卡車按鍵', () => {
  const t = (...k: string[]) => truckCommand(keys(...k), null, 0.15);
  it.each([
    ['W', { drive: 1 }], ['S', { drive: -1 }], ['A', { steer: 1 }], ['D', { steer: -1 }], ['K', { bed: 1 }], ['I', { bed: -1 }],
  ])('%s', (k, want) => expect(t(k)).toEqual({ ...idleTruckCommand(), ...want }));
  it('手把:左搖桿開車,右搖桿往下升斗', () =>
    expect(truckCommand(new Set(), { axes: [-1, -1, 0, 1], buttons: [] }, 0.15)).toEqual({ drive: 1, steer: 1, bed: 1 }));
});

describe('長按拉回', () => {
  it('按滿 1 秒觸發一次,放開後才能再觸發;短按不觸發', () => {
    const h = new HoldTimer(1), press = (sec: number) => { let n = 0; for (let i = 0; i < sec * 60; i++) if (h.update(true, 1 / 60)) n++; return n; };
    expect(press(0.9)).toBe(0); h.update(false, 1 / 60);
    expect(press(3)).toBe(1); h.update(false, 1 / 60);
    expect(press(1.1)).toBe(1);
  });
});
