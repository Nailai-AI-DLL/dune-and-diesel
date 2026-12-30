import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Devices } from '../src/input/devices';

/** 不需要瀏覽器:用 EventTarget 代替畫布,只測按鍵與點擊的判斷 */
const canvas = () => Object.assign(new EventTarget(), { setPointerCapture() {} });
const fire = (t: EventTarget, type: string, p: object = {}) => t.dispatchEvent(Object.assign(new Event(type), { button: 0, buttons: 0, clientX: 500, clientY: 250, movementX: 0, movementY: 0, pointerId: 1, ctrlKey: false, ...p }));

describe('滑鼠點擊判斷', () => {
  let c: ReturnType<typeof canvas>, d: Devices;
  beforeEach(() => {
    const win = Object.assign(new EventTarget(), {}), doc = Object.assign(new EventTarget(), { hasFocus: () => true, hidden: false });
    vi.stubGlobal('window', win); vi.stubGlobal('document', doc); vi.stubGlobal('innerWidth', 1000); vi.stubGlobal('innerHeight', 500);
    c = canvas(); d = new Devices(c as unknown as HTMLElement);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('點左鍵後在同一幀內移開,仍以按下的位置為準', () => {
    fire(c, 'mousedown', { clientX: 750, clientY: 250 }); fire(c, 'mouseup'); fire(c, 'pointermove', { clientX: 100, clientY: 100 });
    expect(d.takeActions()).toEqual(['leftPress']); expect(d.pressedAt).toEqual({ x: 0.5, y: 0 }); expect(d.pointer!.x).toBeCloseTo(-0.8);
  });
  it('點右鍵算倒土;拖曳轉鏡頭不算', () => {
    fire(c, 'mousedown', { button: 2 }); fire(c, 'pointermove', { buttons: 2, movementX: 2 }); fire(c, 'mouseup', { button: 2 });
    expect(d.takeActions()).toEqual(['rightClick']);
    fire(c, 'mousedown', { button: 2 }); for (let i = 0; i < 4; i++) fire(c, 'pointermove', { buttons: 2, movementX: 3 }); fire(c, 'mouseup', { button: 2 });
    expect(d.takeActions()).toEqual([]);
  });
  it('macOS 的 Ctrl+點擊等於右鍵,不會開挖', () => {
    fire(c, 'mousedown', { ctrlKey: true }); fire(c, 'mouseup', { ctrlKey: true });
    expect(d.takeActions()).toEqual(['rightClick']);
  });
  it('按著左鍵換車或失焦後,要放開再按才算', () => {
    const down = () => fire(c, 'pointerdown', { buttons: 1 }), move = () => fire(c, 'pointermove', { buttons: 1 });
    for (const interrupt of [() => d.letGo(), () => fire(window, 'blur')]) {
      down(); expect(d.work).toBe(true); interrupt(); move(); expect(d.work).toBe(false);
      fire(c, 'pointerup'); down(); move(); expect(d.work).toBe(true); fire(c, 'pointerup');
    }
    fire(c, 'pointerdown', { buttons: 1, ctrlKey: true }); move(); expect(d.work).toBe(false);
  });
  it('轉鏡頭途中按左鍵,只算左鍵', () => {
    fire(c, 'mousedown', { button: 2 }); fire(c, 'pointermove', { buttons: 2, movementX: 30 }); fire(c, 'mousedown', { button: 0 }); fire(c, 'mouseup', { button: 0 }); fire(c, 'mouseup', { button: 2 });
    expect(d.takeActions()).toEqual(['leftPress']);
  });
  it('手把按著 RT 換車,放開再按才算', () => {
    const pad = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) }, rt = pad.buttons[7]; vi.stubGlobal('navigator', { getGamepads: () => [pad] });
    rt.pressed = true; d.poll(); expect(d.pad!.buttons[7]).toBe(true); expect(d.takeActions()).toEqual(['hook']);
    d.letGo(); d.poll(); d.poll(); expect(d.pad!.buttons[7]).toBe(false); expect(d.takeActions()).toEqual([]);
    rt.pressed = false; d.poll(); rt.pressed = true; d.poll(); expect(d.pad!.buttons[7]).toBe(true); expect(d.takeActions()).toEqual(['hook']);
  });
});
