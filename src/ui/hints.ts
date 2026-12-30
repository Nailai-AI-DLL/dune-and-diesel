import { onLang, t, type Key } from '../i18n';
import { hasArm, type VehicleName } from '../sim/collide';

type Four = readonly [Key | '', Key | '', Key | '', Key | ''];
/** 各機具兩手的動作,依 W A S D 與 I J K L 的順序 */
export const LAYOUT: Record<VehicleName, { left: Four; right: Four }> = {
  excavator: { left: ['key.stickOut', 'key.swingLeft', 'key.stickIn', 'key.swingRight'], right: ['key.boomDown', 'key.curl', 'key.boomUp', 'key.dump'] },
  breaker: { left: ['key.stickOut', 'key.swingLeft', 'key.stickIn', 'key.swingRight'], right: ['key.boomDown', 'key.hammerIn', 'key.boomUp', 'key.hammerOut'] },
  crane: { left: ['key.extendOut', 'key.swingLeft', 'key.extendIn', 'key.swingRight'], right: ['key.hookDown', 'key.jibUp', 'key.hookUp', 'key.jibDown'] },
  wrecker: { left: ['', 'key.swingLeft', 'key.ballPull', 'key.swingRight'], right: ['key.ballDown', 'key.jibUp', 'key.ballUp', 'key.jibDown'] },
  dozer: { left: ['key.forward', 'key.left', 'key.back', 'key.right'], right: ['key.bladeDown', '', 'key.bladeUp', ''] },
  loader: { left: ['key.forward', 'key.left', 'key.reverse', 'key.right'], right: ['key.armDown', 'key.tiltBack', 'key.armUp', 'key.tiltOut'] },
  roller: { left: ['key.forward', 'key.left', 'key.reverse', 'key.right'], right: ['key.shakeOn', '', 'key.shakeOff', ''] },
  grader: { left: ['key.forward', 'key.left', 'key.reverse', 'key.right'], right: ['key.moldDown', 'key.castLeft', 'key.moldUp', 'key.castRight'] },
  tanker: { left: ['key.forward', 'key.left', 'key.reverse', 'key.right'], right: ['key.sprayOn', '', 'key.sprayOff', ''] },
  truck: { left: ['key.forward', 'key.left', 'key.reverse', 'key.right'], right: ['key.bedDown', '', 'key.bedUp', ''] },
};
const DRIVE: Four = ['key.forward', 'key.left', 'key.back', 'key.right'];
/** 按住 Shift 時吊車的右手 */
export const TURN: Four = ['key.hookDown', 'key.loadLeft', 'key.hookUp', 'key.loadRight'];
/** 滑鼠模式左鍵、右鍵(或空白鍵)的作用 */
const WORK: Partial<Record<VehicleName, Key>> = { excavator: 'work.excavator', dozer: 'work.dozer', loader: 'work.loader', roller: 'work.roller', grader: 'work.grader', tanker: 'work.tanker', breaker: 'work.breaker', crane: 'work.crane', wrecker: 'work.wrecker' };
const DUMP: Partial<Record<VehicleName, Key>> = { excavator: 'dump.excavator', truck: 'dump.truck', loader: 'dump.loader', grader: 'dump.grader', crane: 'dump.crane' };
const CODES = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyI', 'KeyJ', 'KeyK', 'KeyL'];

export interface HintState {
  vehicle: VehicleName; /** 滑鼠簡易模式 */ simple: boolean; /** 是否正在工作、倒土 */ work: boolean; dump: boolean; /** 挖土機左手目前改為行走 */ driving: boolean;
  /** 依 W A S D I J K L 順序,該方向是否有輸入 */ on: boolean[];
  /** 長按拉回的進度 0–1 */ hold: number;
}

/** 按鍵提示:兩支搖桿的排列,按下時亮起;內容隨機具與 Shift 切換。 */
export class Hints {
  private el = document.createElement('section');
  private caps: { cell: HTMLElement; cap: HTMLElement; text: HTMLElement }[] = [];
  private title: HTMLElement;
  /** 滑鼠模式的左右鍵;破碎錘與吊車在雙搖桿模式也用來顯示空白鍵 */ private mouse = document.createElement('div');
  private foot = document.createElement('p');
  private note = document.createElement('p');
  private alert = document.createElement('p');
  private shown = '';
  private mode = '';
  private noteTimer = 0;
  private wanted = true; private playing = true;

  constructor(parent: HTMLElement) {
    this.el.className = 'hints';
    const row = document.createElement('div');
    row.className = 'sticks';
    const left = this.stick('WASD'), right = this.stick('IJKL');
    this.title = left.querySelector('h2')!;
    this.mouse.className = 'mouse';
    right.append(this.mouse);
    row.append(left, right);
    this.el.append(row, this.foot);
    this.note.className = 'note';
    this.note.setAttribute('role', 'status');
    this.note.hidden = true;
    this.alert.className = 'alert'; this.alert.hidden = true;
    this.alert.setAttribute('role', 'status');
    parent.append(this.el, this.alert, this.note);
    onLang(() => { this.shown = this.mode = ''; });
  }

  private stick(keys: string) {
    const box = document.createElement('div');
    box.className = 'stick';
    const h = document.createElement('h2');
    box.append(h);
    [...keys].forEach((k, i) => {
      const cell = document.createElement('div'), cap = document.createElement('kbd'), text = document.createElement('span');
      cell.className = `cell p${i}`;
      cap.textContent = k;
      cell.append(cap, text);
      box.append(cell);
      this.caps.push({ cell, cap, text });
    });
    return box;
  }

  /** 一直顯示在上方的提醒;空字串為收起 */
  warn(text: string) { this.alert.textContent = text; this.alert.hidden = !text; }

  toggle() { this.wanted = !this.wanted; this.el.hidden = !(this.wanted && this.playing); return this.wanted; }
  /** 只在操作機具時顯示 */
  show(playing: boolean) { this.playing = playing; this.el.hidden = !(this.wanted && playing); if (!playing) this.note.hidden = true; }
  get on() { return this.wanted; }

  /** 短暫顯示一句訊息 */
  say(message: string) {
    this.note.textContent = message;
    this.note.hidden = false;
    clearTimeout(this.noteTimer);
    this.noteTimer = window.setTimeout(() => { this.note.hidden = true; }, 2500);
  }

  update(keys: ReadonlySet<string>, s: HintState) {
    const { vehicle, simple, driving } = s, layout = LAYOUT[vehicle], id = `${vehicle}${driving}${simple}`, mode = `${vehicle}${simple}`;
    if (id !== this.shown) {
      this.shown = id;
      this.el.setAttribute('aria-label', t('hints.label'));
      this.title.textContent = t(simple || !hasArm(vehicle) || driving ? 'hand.leftDrive' : 'hand.left');
      [...(driving || simple ? DRIVE : layout.left), ...(vehicle === 'crane' && driving ? TURN : layout.right)].forEach((key, i) => {
        this.caps[i].text.textContent = key && t(key);
        this.caps[i].cell.style.visibility = key ? '' : 'hidden';
      });
      this.el.classList.toggle('simple', simple);
      this.el.classList.toggle('extra', !simple && (vehicle === 'breaker' || vehicle === 'crane' || vehicle === 'wrecker'));
      this.el.querySelector<HTMLElement>('.stick:last-child h2')!.textContent = t(simple ? 'hand.mouse' : 'hand.right');
      const work = WORK[vehicle], dump = DUMP[vehicle];
      this.mouse.innerHTML = [['work', simple ? 'hand.lmb' : 'hand.space', work], ['dump', 'hand.rmb', simple || vehicle !== 'crane' ? dump : undefined]].map(([kind, key, act]) => act ? `<span><kbd data-kind="${kind}">${t(key as Key)}</kbd> ${t(act as Key)}</span>` : '').join('');
      // 滑鼠模式中點擊用來工作,不能換車;挖土機固定用外部視角
      const shared: Key[] = [simple ? 'share.switchEasy' : 'share.switch', 'share.look', 'share.zoom', ...(simple && hasArm(vehicle) ? [] : ['share.cab'] as const), 'share.recover', 'share.mute', 'share.tune', 'share.mode', 'share.hide', 'share.menu'];
      const tips: Key[] = simple ? [`easy.${vehicle}`] : hasArm(vehicle) ? [`tip.${vehicle}`, 'tip.shift'] : [`tip.${vehicle}`];
      if (mode !== this.mode) this.foot.innerHTML = [...tips, ...shared].map((k) => `<span>${t(k)}</span>`).join('');
      this.mode = mode;
      this.foot.querySelector('.shift')?.classList.toggle('on', driving);
    }
    this.caps.forEach(({ cap }, i) => cap.classList.toggle('on', s.on[i] || keys.has(CODES[i])));
    for (const k of this.mouse.querySelectorAll<HTMLElement>('kbd')) k.classList.toggle('on', k.dataset.kind === 'work' ? s.work : s.dump);
    this.foot.querySelector<HTMLElement>('.hold')!.style.setProperty('--hold', `${Math.round(s.hold * 100)}%`);
  }
}
