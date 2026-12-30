import { QUALITY, TIMES, type Quality, type Settings } from '../config/settings';
import type { Tuning } from '../config/tunables';
import { lang, LANGS, onLang, setLang, t, TITLE, type Key } from '../i18n';
import type { PadSnapshot } from '../input/mapping';
import { hasArm, VEHICLES, type VehicleName } from '../sim/collide';
import { LAYOUT } from './hints';

export type Screen = 'home' | 'select' | 'settings' | 'how' | 'fresh' | 'pause' | 'photo' | 'save' | 'swap';
export interface MenuHost {
  readonly settings: Readonly<Settings>; readonly tuning: Tuning;
  change(s: Partial<Settings>): void;
  active(): VehicleName; /** 有沒有可以接著玩的工地 */ hasSite(): boolean; dug(): number;
  /** 開始或繼續操作;給了機具就換到那一台 */ play(v?: VehicleName): void;
  home(): void; fresh(): void; savePhoto(): void;
  /** 存檔有沒有自動保存,以及瀏覽器是否答應不自動清除 */ kept(): 'kept' | 'loose' | 'off';
  exportSite(): void; /** 選檔案;可用而且會蓋掉現有工地時,開啟 swap 畫面確認 */ importSite(): void; /** 檔案裡的工地挖過多少土 */ incoming(): number; /** 原本的存檔讀不到,換掉就救不回來 */ unread(): boolean; /** 換成檔案裡的工地 */ swap(): void;
}
const PAD_KEYS = { A: 0, B: 1, MENU: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 } as const;

/** 首頁、選機具、設定、操作說明與暫停。只管畫面與流程,遊戲本身由 host 執行。 */
export class Menu {
  /** 目前的畫面;null 為操作機具中 */ screen: Screen | null = null;
  /** 選機具畫面正在看的那一台 */ looking: VehicleName = 'excavator';
  private el = document.createElement('div'); private button = document.createElement('button');
  /** 子畫面返回時要回到哪裡 */ private from: 'home' | 'pause' = 'home';
  private held: readonly boolean[] = [];

  constructor(parent: HTMLElement, private host: MenuHost) {
    this.button.type = 'button'; this.button.className = 'open-menu'; this.button.hidden = true;
    this.button.addEventListener('click', () => { this.button.blur(); this.open('pause'); });
    parent.append(this.button, this.el);
    addEventListener('keydown', (e) => this.key(e));
    addEventListener('fullscreenchange', () => { if (this.screen === 'settings') this.draw(); });
    onLang(() => this.draw());
  }

  open(screen: Screen) {
    if (screen === 'home' || screen === 'pause') this.from = screen;
    if ((screen === 'select' || screen === 'how') && this.screen !== screen) this.looking = this.host.active();
    this.screen = screen;
    this.draw();
    this.el.querySelector<HTMLElement>('[data-first]')?.focus({ preventScroll: true });
  }
  close() { this.screen = null; this.draw(); }
  /** 回上一層;首頁沒有上一層 */
  back() {
    if (this.screen === 'pause') this.host.play();
    else if (this.screen && this.screen !== 'home') this.open(this.from);
  }

  private key(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
    if (e.code === 'Escape') {
      if (e.repeat) return;
      e.preventDefault();
      if (this.screen) this.back(); else this.open('pause');
      return;
    }
    if (!this.screen) return;
    // 按住 Enter 不能一路穿過好幾個畫面
    if (e.repeat && (e.code === 'Enter' || e.code === 'NumpadEnter')) { e.preventDefault(); return; }
    const range = e.target instanceof HTMLInputElement;
    if (e.code === 'ArrowDown' || e.code === 'ArrowUp') { e.preventDefault(); this.move(e.code === 'ArrowDown' ? 1 : -1); }
    else if (this.screen === 'select' && !range && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) { e.preventDefault(); this.turn(e.code === 'ArrowRight' ? 1 : -1); }
  }
  /** 手把:十字鍵移動、A 確定、B 返回。每幀呼叫 */
  poll(pad: PadSnapshot | null) {
    // 失去焦點時讀不到手把,不能當成放開按鍵
    if (!pad) { this.held = []; return; }
    const now = pad.buttons, pressed = (k: number) => now[k] && !this.held[k];
    if (this.screen) {
      if (pressed(PAD_KEYS.DOWN)) this.move(1);
      if (pressed(PAD_KEYS.UP)) this.move(-1);
      const side = (pressed(PAD_KEYS.RIGHT) ? 1 : 0) - (pressed(PAD_KEYS.LEFT) ? 1 : 0), at = document.activeElement;
      if (side && at instanceof HTMLInputElement) { if (side > 0) at.stepUp(2); else at.stepDown(2); at.dispatchEvent(new Event('input')); }
      else if (side && this.screen === 'select') this.turn(side);
      if (pressed(PAD_KEYS.A) && at instanceof HTMLElement && this.el.contains(at)) at.click();
      // 選單鈕放開時才算,和遊戲中開選單一致,不會同一下又打開
      else if (pressed(PAD_KEYS.B) || (this.screen === 'pause' && this.held[PAD_KEYS.MENU] && !now[PAD_KEYS.MENU])) this.back();
    }
    this.held = now;
  }
  private items() { return [...this.el.querySelectorAll<HTMLElement>('button, input')]; }
  private move(by: number) {
    const list = this.items(), at = list.indexOf(document.activeElement as HTMLElement);
    list[at < 0 ? 0 : (at + by + list.length) % list.length]?.focus();
  }
  private turn(by: number) { this.look(VEHICLES[(VEHICLES.indexOf(this.looking) + by + VEHICLES.length) % VEHICLES.length]); }
  private look(v: VehicleName) { this.looking = v; this.draw(); }

  // ---- 畫面 ----
  private draw() {
    const { screen, el } = this, at = this.items().indexOf(document.activeElement as HTMLElement);
    this.button.innerHTML = `${t('menu.open')} <kbd>Esc</kbd>`; this.button.hidden = screen !== null;
    el.className = screen ? `menu ${screen}` : 'menu'; el.hidden = !screen;
    el.replaceChildren(...(screen ? this[screen]() : []));
    if (screen) { el.setAttribute('role', screen === 'photo' ? 'toolbar' : 'dialog'); el.setAttribute('aria-label', screen === 'home' ? TITLE : t(HEAD[screen])); }
    // 重畫後留在同一個按鈕上
    if (at >= 0) this.items()[at]?.focus({ preventScroll: true });
  }
  private act(key: Key, run: () => void, kind = '') {
    const b = node('button', kind, t(key)); b.type = 'button'; b.addEventListener('click', run); return b;
  }
  private list(...items: HTMLButtonElement[]) { const nav = node('nav'); nav.append(...items); items[0].dataset.first = ''; return nav; }
  private backButton() { return this.act('menu.back', () => this.back(), 'quiet'); }
  /** 並排的選項,只能選一個 */
  private choice<T extends string>(label: string, options: readonly (readonly [T, string])[], now: T, pick: (v: T) => void) {
    const box = node('div', 'choice'); box.setAttribute('role', 'group'); box.setAttribute('aria-label', label);
    for (const [v, text] of options) { const b = node('button', '', text); b.type = 'button'; b.setAttribute('aria-pressed', String(v === now)); if (LANGS.some(([k]) => k === (v as string))) b.lang = v; b.addEventListener('click', () => { pick(v); this.draw(); }); box.append(b); }
    return box;
  }
  private controls() { return this.choice(t('set.controls'), [['sticks', t('controls.sticks')], ['mouse', t('controls.mouse')]], this.host.settings.simple ? 'mouse' : 'sticks', (v) => this.host.change({ simple: v === 'mouse' })); }
  private languages() { return this.choice(t('set.language'), LANGS, lang(), (v) => { this.host.change({ lang: v }); setLang(v); }); }
  private times() { return this.choice(t('set.time'), TIMES.map((v) => [v, t(`set.${v}`)] as const), this.host.settings.time, (time) => { if (time !== this.host.settings.time) this.host.change({ time }); }); }
  private machines() { return this.choice(t('menu.machines'), VEHICLES.map((v) => [v, t(`machine.${v}`)] as const), this.looking, (v) => { this.looking = v; }); }

  private home() {
    const { host } = this, has = host.hasSite(), foot = node('footer');
    foot.append(this.languages());
    const picks = [this.act('menu.machines', () => this.open('select')), this.act('menu.settings', () => this.open('settings')), this.act('menu.how', () => this.open('how')), this.act('menu.save', () => this.open('save'))];
    return [node('h1', '', TITLE), node('p', 'lead', t('home.tagline')),
      has ? this.list(this.act('menu.continue', () => host.play()), picks[0], this.act('menu.fresh', () => this.open('fresh')), picks[2], picks[1], picks[3]) : this.list(this.act('menu.start', () => this.open('select')), picks[2], picks[1], picks[3]), foot];
  }
  private select() {
    const v = this.looking, go = this.act('select.start', () => this.host.play(v), 'main'), row = node('div', 'row'), name = node('h2', '', t(`machine.${v}`));
    name.setAttribute('aria-live', 'polite'); go.dataset.first = '';
    row.append(go, this.backButton());
    return [node('p', 'step', t('menu.machines')), name, node('p', 'lead', t(`about.${v}`)), this.machines(), this.controls(), node('p', 'fine', t(this.host.settings.simple ? 'controls.mouseNote' : 'controls.sticksNote')), row];
  }
  private pause() {
    const { host } = this;
    return [node('h2', '', t('menu.pause')), node('p', 'lead', t('menu.moved', { n: Math.round(host.dug()).toLocaleString(lang()) })),
      this.list(this.act('menu.resume', () => host.play()), this.act('menu.machines', () => this.open('select')), this.act('menu.photo', () => this.open('photo')), this.act('menu.how', () => this.open('how')), this.act('menu.settings', () => this.open('settings')), this.act('menu.save', () => this.open('save')), this.act('menu.home', () => host.home())), this.times()];
  }
  private fresh() {
    return [node('h2', '', t('fresh.title')), node('p', 'lead', t('fresh.body')), this.list(this.act('fresh.no', () => this.back()), this.act('fresh.yes', () => this.host.fresh(), 'danger'))];
  }
  private save() {
    const { host } = this, back = this.backButton(), acts = [this.act('save.import', () => host.importSite())];
    if (host.hasSite()) acts.unshift(this.act('save.export', () => host.exportSite()));
    return [node('h2', '', t('menu.save')), node('p', 'lead', t('save.body')), this.list(...acts), node('p', 'fine', t(({ kept: 'save.kept', loose: 'save.loose', off: 'say.notSaving' } as const)[host.kept()])), back];
  }
  private swap() {
    const { host } = this;
    return [node('h2', '', t('swap.title')), node('p', 'lead', t(host.unread() ? 'swap.unread' : 'swap.body', { n: Math.round(host.incoming()).toLocaleString(lang()) })), this.list(this.act('fresh.no', () => this.open('save')), this.act('swap.yes', () => host.swap(), 'danger'))];
  }
  /** 目前的畫面有內容變了 */ refresh(screen: Screen) { if (this.screen === screen) this.draw(); }
  private photo() { const save = this.act('photo.save', () => this.host.savePhoto(), 'main'); save.dataset.first = ''; return [node('span', '', t('photo.help')), this.times(), save, this.backButton()]; }
  private how() {
    const v = this.looking, simple = this.host.settings.simple, keys = node('dl', 'keys'), notes = node('ul');
    const add = (key: string, text: string) => { const d = node('div'); d.append(node('dt', '', key), node('dd', '', text)); keys.append(d); };
    const { left, right } = LAYOUT[v], show = (codes: string, acts: readonly (Key | '')[]) => acts.forEach((k, i) => { if (k) add(codes[i], t(k)); });
    if (simple) {
      show('WASD', LAYOUT.dozer.left);
      if (v !== 'truck') add(t('hand.lmb'), t(`work.${v}`));
      if (v !== 'dozer' && v !== 'roller' && v !== 'tanker' && v !== 'breaker' && v !== 'wrecker') add(t('hand.rmb'), t(`dump.${v}`));
    } else {
      show('WASD', left); show('IJKL', right);
      if (v === 'breaker' || v === 'crane' || v === 'wrecker') add(t('hand.space'), t(`work.${v}`));
    }
    const tip = node('p', 'tip'); tip.innerHTML = t(simple ? `easy.${v}` : `tip.${v}`) + (!simple && hasArm(v) ? `<br>${t('tip.shift')}` : '');
    for (const k of ['how.site', 'how.dump', 'how.stuck'] as const) notes.append(node('li', '', t(k)));
    const back = this.backButton(); back.dataset.first = '';
    return [node('h2', '', t('menu.how')), this.machines(), this.controls(), keys, tip, notes, back];
  }
  private settings() {
    const { host } = this, box = node('div', 'fields'), full = document.fullscreenElement !== null;
    const field = (key: Key, control: HTMLElement) => { const d = node('div'); d.append(node('span', '', t(key)), control); box.append(d); };
    const toggle = (key: Key, on: boolean, set: (on: boolean) => void) => field(key, this.choice(t(key), [['on', t('set.on')], ['off', t('set.off')]], on ? 'on' : 'off', (v) => set(v === 'on')));
    const slider = (key: Key, path: string, max: number, done?: () => void) => {
      const s = node('input'), out = node('output'), wrap = node('div', 'slide');
      Object.assign(s, { type: 'range', min: '0', max: String(max), step: '5', value: String(host.tuning.shown(path)) }); s.setAttribute('aria-label', t(key));
      const show = () => { out.textContent = `${Math.round(host.tuning.shown(path))}%`; };
      s.addEventListener('input', () => { host.tuning.set(path, Number(s.value)); show(); done?.(); });
      show(); wrap.append(s, out); field(key, wrap);
    };
    field('set.language', this.languages()); field('set.controls', this.controls());
    toggle('set.sound', !host.settings.muted, (on) => host.change({ muted: !on }));
    // 調音量會解除靜音;只改按鈕狀態,重畫會打斷拖曳
    const sound = box.lastElementChild!.querySelectorAll('button');
    slider('set.volume', 'audio.volume', 100, () => sound.forEach((b, i) => b.setAttribute('aria-pressed', String((i === 1) === host.settings.muted)))); slider('set.shake', 'feel.shake', 200); slider('set.dust', 'feel.dust', 200);
    field('set.time', this.times());
    field('set.quality', this.choice(t('set.quality'), (Object.keys(QUALITY) as Quality[]).map((q) => [q, t(`set.${q}`)] as const), host.settings.quality, (quality) => host.change({ quality })));
    toggle('set.hints', host.settings.hints, (hints) => host.change({ hints }));
    if (document.fullscreenEnabled) toggle('set.full', full, (on) => { void (on ? document.documentElement.requestFullscreen() : document.exitFullscreen()).catch(() => {}); });
    const back = this.backButton(); back.dataset.first = '';
    return [node('h2', '', t('menu.settings')), box, back];
  }
}
const HEAD: Record<Exclude<Screen, 'home'>, Key> = { select: 'menu.machines', settings: 'menu.settings', how: 'menu.how', fresh: 'fresh.title', pause: 'menu.pause', photo: 'menu.photo', save: 'menu.save', swap: 'swap.title' };
function node<K extends keyof HTMLElementTagNameMap>(tag: K, kind = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag); if (kind) e.className = kind; if (text) e.textContent = text; return e;
}
