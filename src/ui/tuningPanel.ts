import { onLang, t, tuneText, unitText } from '../i18n';
import { TUNABLES, type Tunable, type Tuning } from '../config/tunables';

/** 調參面板:拖動即生效,可匯出 JSON。 */
export class TuningPanel {
  private el = document.createElement('aside');
  private rows: { item: Tunable; refresh(): void }[] = [];
  private foot = document.createElement('footer'); private state = document.createElement('span');

  constructor(parent: HTMLElement, private tuning: Tuning) {
    this.el.className = 'tuning';
    this.el.hidden = true;
    parent.append(this.el);
    this.build();
    onLang(() => this.build());
  }
  private build() {
    const { tuning } = this, head = document.createElement('header'), title = document.createElement('h2'), open = [...this.el.querySelectorAll('details')].map((d) => d.open);
    this.rows = [];
    this.el.setAttribute('aria-label', t('tune.title'));
    title.textContent = t('tune.title');
    head.append(title, this.button(t('tune.export'), () => this.download()), this.button(t('tune.resetAll'), () => { tuning.reset(); this.refresh(); }), this.button(t('tune.close'), () => this.toggle()));
    const body = document.createElement('div');
    TUNABLES.forEach((g, i) => {
      const box = document.createElement('details'), name = document.createElement('summary');
      box.open = open[i] ?? i < 2;
      name.textContent = tuneText(g.name);
      box.append(name, ...g.items.map((item) => this.row(item)));
      body.append(box);
    });
    this.el.replaceChildren(head, body, this.foot);
    this.refresh();
  }
  /** 面板底部的一句狀態與需要按兩次的按鈕 */
  footer(text: string, sure: string, act: () => void) {
    let armed = 0, since = 0;
    // 換語言時可重複呼叫
    const b = this.button(text, () => {
      // 連點兩下不算確認,要看過文字再按
      if (armed && performance.now() - since < 800) return;
      if (armed) { clearTimeout(armed); armed = 0; b.textContent = text; act(); return; }
      b.textContent = sure; since = performance.now();
      armed = window.setTimeout(() => { armed = 0; b.textContent = text; }, 4000);
    });
    this.foot.replaceChildren(this.state, b);
  }
  status(text: string) { this.state.textContent = text; }
  private button(text: string, act: () => void) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = text;
    // 操作後交還焦點,避免空白鍵重複觸發按鈕
    b.addEventListener('click', () => { act(); b.blur(); });
    return b;
  }
  private row(item: Tunable) {
    const row = document.createElement('div'), label = document.createElement('label'), slider = document.createElement('input'), out = document.createElement('output');
    row.className = 'row';
    slider.type = 'range';
    slider.id = `tune-${item.path}`;
    label.htmlFor = slider.id;
    label.textContent = tuneText(item.path);
    Object.assign(slider, { min: String(item.min), max: String(item.max), step: String(item.step) });
    const undo = this.button(t('tune.reset'), () => { this.tuning.reset(item.path); this.refresh(); });
    undo.setAttribute('aria-label', `${t('tune.reset')} ${tuneText(item.path)}`);
    const refresh = () => {
      const v = this.tuning.shown(item.path);
      slider.value = String(v);
      out.textContent = `${Number(v.toFixed(3))} ${unitText(item.unit)}`.trim();
      undo.style.visibility = this.tuning.changed(item.path) ? '' : 'hidden';
    };
    slider.addEventListener('input', () => { this.tuning.set(item.path, Number(slider.value)); refresh(); });
    this.rows.push({ item, refresh });
    row.append(label, out, undo, slider);
    return row;
  }
  private refresh() { for (const r of this.rows) r.refresh(); }
  private download() {
    const url = URL.createObjectURL(new Blob([this.tuning.export()], { type: 'application/json' })), a = document.createElement('a');
    a.href = url; a.download = 'excavator-tuning.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  hide() { this.el.hidden = true; }
  toggle() { this.el.hidden = !this.el.hidden; if (!this.el.hidden) this.refresh(); }
}
