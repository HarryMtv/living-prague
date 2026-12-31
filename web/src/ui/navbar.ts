import { h, svg } from './dom.ts';
import { getLang, navDist, navPhrase, navTime, onLang, t as tr } from './i18n.ts';
import type { Nav } from '../live/nav.ts';

/** Arrow for a manoeuvre: one shape, turned. */
const ARROW = 'M12 20V6M6.5 11.5L12 6l5.5 5.5',
  PIN = 'M12 21c-4-5-6-8-6-11a6 6 0 1 1 12 0c0 3-2 6-6 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
  UTURN = 'M8 20V10a4 4 0 0 1 8 0v4M12.5 11l3.5 3.5L19.500 11';
const TURN: Record<string, number> = {
  straight: 0,
  'slight right': 40,
  right: 90,
  'sharp right': 135,
  'slight left': -40,
  left: -90,
  'sharp left': -135,
};

/**
 * The bar at the foot of the screen for a walk: what is happening (finding you, planning), the route's length before setting
 * out, and while walking the next turn, how far to it, and how much is left. Everything it says goes through i18n.ts.
 */
export class NavBar {
  el = h('div', { id: 'navbar', role: 'region', 'aria-label': tr('Walking') });
  private last = '';
  private guideDom: {
    iconWrap: HTMLElement;
    iconKey: string;
    dist: HTMLElement;
    turn: HTMLElement;
    street: HTMLElement;
    left: Text;
    note: HTMLElement;
    acts: HTMLElement;
  } | null = null;
  constructor(private nav: Nav) {
    nav.onChange.push(() => this.render());
    onLang(() => {
      this.el.setAttribute('aria-label', tr('Walking'));
      this.last = '';
      this.guideDom = null;
      this.render();
    });
    this.el.hidden = true;
    document.body.append(this.el);
  }

  /** The "Walk here" button for a card, or null where walking makes no sense. */
  button(x: number, z: number, name: string): HTMLElement | null {
    if (!this.nav.supported) return null;
    return h(
      'button',
      { class: 'walk', onclick: () => void this.nav.to({ x, z, name }) },
      svg(ARROW, 15, 'r45'),
      tr('Walk here'),
    );
  }

  private render() {
    const n = this.nav,
      g = n.g,
      r = n.route,
      cs = getLang() === 'cs';
    const key = [
      n.phase,
      n.msg,
      n.note,
      n.following,
      n.canPreview,
      n.fromCentre,
      n.dest?.name,
      r?.dist,
      g ? `${g.next}|${Math.round(g.toNext / 5)}|${Math.round(g.left / 10)}` : '',
    ].join('¦');
    if (key === this.last) return;
    this.last = key;
    this.el.hidden = n.phase === 'idle';
    document.body.classList.toggle('walking', n.phase === 'guiding');
    const close = () =>
      h(
        'button',
        { class: 'x', 'aria-label': tr('End route'), title: tr('End route'), onclick: () => n.stop() },
        svg('M6 6l12 12M18 6L6 18', 16),
      );
    const btn = (label: string, fn: () => void, pri = false) =>
      h('button', { class: pri ? 'pri' : '', onclick: fn }, tr(label));
    if (n.phase === 'guiding') {
      if (!this.guideDom) {
        const iconWrap = h('i'),
          dist = h('p', { class: 'big' }),
          turn = h('p', { class: 'turn', 'aria-live': 'polite' }),
          street = h('p', { class: 'street' });
        const left = document.createTextNode(''),
          note = h('em', { 'aria-live': 'polite' }),
          acts = h(
            'div',
            { class: 'acts' },
            btn('Back to me', () => n.recenter(), true),
          );
        this.el.replaceChildren(
          close(),
          h('div', { class: 'step' }, iconWrap, h('div', {}, dist, turn, street)),
          h('p', { class: 'left' }, left, note),
          acts,
        );
        this.guideDom = { iconWrap, iconKey: '', dist, turn, street, left, note, acts };
      }
      const d = this.guideDom,
        s = r!.steps[g!.next],
        kind = s?.kind ?? 'arrive',
        arrive = kind === 'arrive' || g!.next >= r!.steps.length - 1;
      const iconKey = arrive ? 'pin' : s?.mod === 'uturn' ? 'uturn' : `arr:${s?.mod ?? ''}`;
      if (iconKey !== d.iconKey) {
        d.iconKey = iconKey;
        const icon = arrive ? svg(PIN, 30) : s?.mod === 'uturn' ? svg(UTURN, 30) : svg(ARROW, 30);
        if (!arrive && s?.mod && TURN[s.mod] != null) icon.style.transform = `rotate(${TURN[s.mod]}deg)`;
        d.iconWrap.replaceChildren(icon);
      }
      d.dist.textContent = navDist(g!.toNext);
      const phrase = navPhrase(arrive ? 'arrive' : kind, s?.mod, s?.exit, s?.brg);
      if (d.turn.textContent !== phrase) d.turn.textContent = phrase;
      const st = s?.name && !arrive ? s.name : arrive ? (n.dest?.name ?? '') : '';
      d.street.textContent = st;
      d.street.hidden = !st;
      d.left.nodeValue = `${navDist(g!.left)} ${tr('to go')} · ${navTime(g!.eta)}`;
      const noteText = n.note ? ' · ' + tr(n.note) : '';
      if (d.note.textContent !== noteText) d.note.textContent = noteText;
      d.note.hidden = !n.note;
      d.acts.hidden = n.following;
      this.el.className = 'p-' + n.phase + (cs ? ' cs' : '');
      return;
    }
    this.guideDom = null;
    const to = n.dest ? h('p', { class: 'to' }, svg(PIN, 13), n.dest.name) : null;
    let body: (Node | null)[] = [];
    switch (n.phase) {
      case 'locating':
        body = [to, h('p', { class: 'big', 'aria-live': 'polite' }, tr('Finding you…'))];
        break;
      case 'planning':
        body = [to, h('p', { class: 'big', 'aria-live': 'polite' }, tr('Planning the walk…'))];
        break;
      case 'error':
        body = [
          to,
          h('p', { class: 'msg', 'aria-live': 'polite' }, tr(n.msg)),
          h(
            'div',
            { class: 'acts' },
            n.dest && !n.msg.includes('outside') ? btn('Try again', () => void n.to(n.dest!), true) : null,
            n.canPreview ? btn('From the map centre', () => void n.previewFromCentre()) : null,
          ),
        ];
        break;
      case 'preview':
        body = [
          to,
          h('p', { class: 'big' }, `${navDist(r!.dist)} · ${navTime(r!.dur)}`, h('em', {}, tr('Walking'))),
          n.fromCentre
            ? h('p', { class: 'quiet' }, tr('Preview only: your location is not used.'))
            : h('p', { class: 'quiet' }, tr('Not for navigation in traffic: look up, not at the screen.')),
          h('div', { class: 'acts' }, n.fromCentre ? null : btn('Start walking', () => n.start(), true)),
          h('p', { class: 'by' }, r!.by),
        ];
        break;
      case 'arrived':
        body = [h('p', { class: 'big', 'aria-live': 'polite' }, tr('You have arrived')), to];
        break;
    }
    this.el.replaceChildren(close(), ...(body.filter(Boolean) as Node[]));
    this.el.className = 'p-' + n.phase + (cs ? ' cs' : '');
  }
}
