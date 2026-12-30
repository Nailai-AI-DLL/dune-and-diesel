import { GAME_KEYS, PAD, type PadSnapshot } from './mapping';

export type Action = 'toggleView' | 'toggleHints' | 'switchVehicle' | 'vehicle1' | 'vehicle2' | 'vehicle3' | 'vehicle4' | 'vehicle5' | 'vehicle6' | 'vehicle7' | 'vehicle8' | 'vehicle9' | 'vehicle0' | 'hook' | 'toggleSound' | 'toggleTuning' | 'toggleSimple' | 'leftPress' | 'rightClick' | 'space' | 'menu';

/** 收集鍵盤、滑鼠、手把的原始狀態。失焦時全部歸零。 */
export class Devices {
  readonly keys = new Set<string>();
  pad: PadSnapshot | null = null;
  /** 選單開著時不收操作,放開的鍵仍會處理 */ private asleep = false;
  /** 手把選單鍵按住的時間 */ private menuHeld = 0;
  private focused = document.hasFocus();
  private drag = { x: 0, y: 0 };
  private wheel = 0;
  /** 游標在畫面上的位置,-1 到 1;還沒移動過時為 null */ pointer: { x: number; y: number } | null = null;
  /** 左鍵是否按住 */ work = false;
  /** 換車或失焦後,要放開左鍵再按才算 */ private workBlocked = false;
  /** 最近一次按下左鍵或點右鍵時的游標位置;動作以這裡為準,之後移開不影響 */ pressedAt: { x: number; y: number } | null = null;
  private dragging: number | null = null;
  /** 右鍵按下後移動的距離;小於門檻算點擊,否則是轉鏡頭 */ private travel = Infinity;
  private rightButton = 2;
  private prevButtons: readonly boolean[] = [];
  private actions: Action[] = [];
  /** 左鍵點擊的位置,-1 到 1 */ private click: { x: number; y: number } | null = null;
  /** 換車後等搖桿回中才繼續讀取 */ private waitNeutral = false;
  private waitRelease = false;

  constructor(canvas: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      // macOS 按住 Cmd 時其他鍵不會送出 keyup,直接放開全部以免卡鍵
      if (e.metaKey || e.ctrlKey || e.altKey) { this.keys.clear(); return; }
      if (this.asleep || !GAME_KEYS.has(e.code)) return;
      // 焦點在面板按鈕上時,空白鍵仍用來按按鈕
      if (e.code === 'Space' && e.target instanceof Element && e.target.closest('button, summary, input')) return;
      e.preventDefault();
      this.focused = true;
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'KeyC') this.actions.push('toggleView');
      if (e.code === 'KeyH') this.actions.push('toggleHints');
      if (e.code === 'KeyM') this.actions.push('toggleSound');
      if (e.code === 'KeyP') this.actions.push('toggleTuning');
      if (e.code === 'Space') { this.pressedAt = this.pointer; this.actions.push('space'); }
      if (e.code === 'KeyT') this.actions.push('toggleSimple');
      if (e.code === 'KeyE') this.actions.push('switchVehicle');
      if (e.code.startsWith('Digit')) this.actions.push(`vehicle${e.code[5]}` as Action);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      // 同時按左右 Shift 時,部分系統只送出一次 keyup
      if (!e.shiftKey) { this.keys.delete('ShiftLeft'); this.keys.delete('ShiftRight'); }
    });
    window.addEventListener('blur', () => this.release());
    window.addEventListener('focus', () => { this.focused = true; });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.release(); else this.focused = document.hasFocus();
    });

    canvas.addEventListener('click', (e) => { this.click = { x: (e.clientX / innerWidth) * 2 - 1, y: 1 - (e.clientY / innerHeight) * 2 }; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    // 用 mouse 事件:左右鍵同時按時,pointer 事件只會送出第一個
    canvas.addEventListener('mousedown', (e) => {
      this.pointer = { x: (e.clientX / innerWidth) * 2 - 1, y: 1 - (e.clientY / innerHeight) * 2 };
      if (e.button === 0 && !e.ctrlKey) { this.pressedAt = this.pointer; this.actions.push('leftPress'); }
      // macOS 的 Ctrl+點擊等於右鍵
      if (e.button === 2 || (e.button === 0 && e.ctrlKey)) { this.travel = 0; this.rightButton = e.button; }
    });
    canvas.addEventListener('mouseup', (e) => {
      if (e.button !== this.rightButton) return;
      if (this.travel < 6) { this.pressedAt = { x: (e.clientX / innerWidth) * 2 - 1, y: 1 - (e.clientY / innerHeight) * 2 }; this.actions.push('rightClick'); }
      this.travel = Infinity;
    });
    canvas.addEventListener('pointerdown', (e) => {
      this.focused = true;
      if (e.button === 0) { this.workBlocked = e.ctrlKey; this.work = !e.ctrlKey; canvas.setPointerCapture(e.pointerId); }
      if (e.button !== 2) return;
      this.dragging = e.pointerId;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      this.pointer = { x: (e.clientX / innerWidth) * 2 - 1, y: 1 - (e.clientY / innerHeight) * 2 };
      // 同時按著兩鍵時,放開其中一個不會有 pointerup
      if (!(e.buttons & 1)) this.workBlocked = false;
      this.work = (e.buttons & 1) !== 0 && !this.workBlocked;
      this.travel += Math.hypot(e.movementX, e.movementY);
      if (!(e.buttons & 2)) this.dragging = null;
      if (this.dragging !== e.pointerId) return;
      this.drag.x += e.movementX; this.drag.y += e.movementY;
    });
    const stop = (e: PointerEvent) => { if (!(e.buttons & 1)) this.work = this.workBlocked = false; if (this.dragging === e.pointerId) this.dragging = null; };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.wheel += e.deltaY * (e.deltaMode === 1 ? 16 : 1);
    }, { passive: false });
  }

  private release() {
    this.focused = false;
    this.keys.clear();
    this.pad = null;
    this.work = false;
    this.workBlocked = true;
    this.travel = Infinity;
    this.dragging = null;
    this.drag = { x: 0, y: 0 };
    this.wheel = 0;
  }

  /** 開關選單時呼叫 */
  sleep(on: boolean) { this.asleep = on; this.letGo(); this.actions = []; this.click = null; this.drag = { x: 0, y: 0 }; this.wheel = 0; }

  /** 每幀呼叫一次,讀取手把。 */
  poll() {
    const raw = this.focused
      ? Array.from(navigator.getGamepads?.() ?? []).find((g) => g?.connected && g.mapping === 'standard')
      : null;
    this.pad = raw ? { axes: [...raw.axes], buttons: raw.buttons.map((b) => b.pressed) } : null;
    if (this.waitNeutral && this.pad) {
      if (this.pad.axes.slice(0, 4).some((v) => Math.abs(v) > 0.3)) this.pad = { ...this.pad, axes: this.pad.axes.map(() => 0) };
      else this.waitNeutral = false;
    }
    // 換車前就按著的工作鍵,放開過才算
    if (this.waitRelease && this.pad) { if (this.pad.buttons[PAD.RT]) this.pad = { ...this.pad, buttons: this.pad.buttons.map((b, i) => b && i !== PAD.RT) }; else this.waitRelease = false; }
    const now = this.pad?.buttons ?? [];
    if (now[PAD.Y] && !this.prevButtons[PAD.Y]) this.actions.push('switchVehicle');
    if (now[PAD.RT] && !this.prevButtons[PAD.RT]) this.actions.push('hook');
    if (now[PAD.R3] && !this.prevButtons[PAD.R3]) this.actions.push('toggleView');
    if (now[PAD.VIEW] && !this.prevButtons[PAD.VIEW]) this.actions.push('toggleHints');
    // 短按開選單,長按是拉回平地
    if (now[PAD.MENU]) this.menuHeld ||= performance.now();
    else { if (this.menuHeld && performance.now() - this.menuHeld < 400) this.actions.push('menu'); this.menuHeld = 0; }
    this.prevButtons = now;
  }

  /** 換車時放開所有操作,避免按著的鍵直接作用在另一台車上 */
  letGo() { this.keys.clear(); this.work = false; this.workBlocked = true; this.waitNeutral = true; this.waitRelease = true; }
  takeClick() { const c = this.click; this.click = null; return c; }
  takeActions(): Action[] { return this.actions.splice(0); }

  takeCamera() {
    const b = this.pad?.buttons;
    const out = {
      dx: this.drag.x, dy: this.drag.y, wheel: this.wheel,
      padYaw: (b?.[PAD.LEFT] ? 1 : 0) - (b?.[PAD.RIGHT] ? 1 : 0),
      padZoom: (b?.[PAD.DOWN] ? 1 : 0) - (b?.[PAD.UP] ? 1 : 0),
    };
    this.drag = { x: 0, y: 0 };
    this.wheel = 0;
    return out;
  }
}
