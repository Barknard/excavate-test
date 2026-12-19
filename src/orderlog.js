// The order log: a small, calm box in the top-right corner that lists each order as it happens, for the grown-up
// watching (the game itself has no words; this is the one place with a few). Each line is the machine's own tool bar
// picture (tbicons.js) and a few words: which machine was sent where or given which job (input.js), the site
// manager's plan and each step it hands out (foreman.js), a machine teamed up to help another (teamup.js), and the
// walkie-talkie calls (radio.js). Newest at the bottom, the last few only.
//
// When nothing new has come in for a few seconds the box fades down to a small chat-bubble button; a tap on the bubble
// opens the box again for a while. The box itself never takes a tap (pointer-events: none), so a finger on it reaches
// the game underneath; only the little bubble is a button, tucked under the full-screen button, out of the way.
// Calm and cheap: the DOM is touched only when a line comes in or the box opens or closes, never per frame, and it never
// asks the picture to keep drawing. Headless (tests): the lines are kept in `orderLog.lines` all the same.
//
// API: logOrder(who, words, { to, act, pics })   the one call every other file makes (one line each)
//        who    the machine the order went to (or that spoke), a machine kind ('pickup'), or null
//        words  a few plain words ('dig here', 'cut this tree', 'your turn')
//        to     a second machine (the one it helps, the one it called) shown after a little arrow
//        pics   machine kinds shown in a row instead of who (the plan's steps)
//      orderLog { lines, open, tick(now), toggle() }   for tests
import { TRAY } from './tbicons.js';

const KEEP = 6;            // lines shown
const STAY_MS = 6000;      // with nothing new for this long, the box fades down to the bubble
const PEEK_MS = 9000;      // a tap on the bubble opens it for this long
const INK = '#2a2118';
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const CSS = `
.order-log { position: fixed; top: calc(env(safe-area-inset-top, 0px) + 78px); right: calc(env(safe-area-inset-right, 0px) + 12px);
  z-index: 8; width: 236px; max-width: 42vw; padding: 6px 8px; box-sizing: border-box; border-radius: 12px; pointer-events: none;
  background: rgba(255, 253, 246, .84); box-shadow: 0 2px 6px rgba(42, 33, 24, .18); color: ${INK};
  font: 600 11px/1.25 system-ui, -apple-system, sans-serif; opacity: 0; transform: translateY(-4px) scale(.96);
  transform-origin: 100% 0; transition: opacity .45s ease-out, transform .45s ease-out; }
.order-log.on { opacity: 1; transform: none; }
.order-log .ln { display: flex; align-items: center; gap: 4px; min-height: 22px; white-space: nowrap; overflow: hidden; }
.order-log .ln img { width: 22px; height: 22px; flex: none; }
.order-log .ln .to { opacity: .6; flex: none; }
.order-log .ln span { overflow: hidden; text-overflow: ellipsis; }
.order-log .ln.old { opacity: .55; }
.order-bubble { all: unset; position: fixed; top: calc(env(safe-area-inset-top, 0px) + 80px); right: calc(env(safe-area-inset-right, 0px) + 14px);
  z-index: 8; width: 34px; height: 30px; cursor: pointer; opacity: 0; pointer-events: none; transition: opacity .45s ease-out;
  -webkit-tap-highlight-color: transparent; filter: drop-shadow(0 1px 2px rgba(42, 33, 24, .25)); }
.order-bubble.on { opacity: .82; pointer-events: auto; }
.order-bubble svg { width: 100%; height: 100%; display: block; }
@media (prefers-reduced-motion: reduce) { .order-log, .order-bubble { transition: none; } }
`;
// the bubble: a small speech bubble with three soft lines in it
const BUBBLE = `<svg viewBox="0 0 34 30" aria-hidden="true"><path d="M7 2 H27 C30 2 32 4 32 7 V18 C32 21 30 23 27 23 H15 L9 28 L10 23 H7
  C4 23 2 21 2 18 V7 C2 4 4 2 7 2 Z" fill="#fffdf6" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>
  <path d="M8 8.5 H26 M8 12.5 H22 M8 16.5 H18" stroke="#9a8a74" stroke-width="2" stroke-linecap="round"/></svg>`;

const pic = new Map();     // machine picture key -> data URL (made once)
function picOf(key) {
  if (!key) return '';
  let u = pic.get(key);
  if (u === undefined) { const svg = TRAY[key]; u = svg ? 'data:image/svg+xml,' + encodeURIComponent(svg) : ''; pic.set(key, u); }
  return u;
}
const keyOf = (m) => (!m ? '' : typeof m === 'string' ? m : (m.tray && TRAY[m.tray] ? m.tray : m.kind) || '');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const img = (k) => { const u = picOf(k); return u ? `<img alt="" src="${u}">` : ''; };

class OrderLog {
  constructor() {
    this.lines = [];          // every line so far (the last 60): { t, who, to, words, pics }
    this.open = false;        // the box is showing
    this.until = 0;           // it fades down at this time (performance.now ms)
    this.box = null; this.bubble = null; this.timer = 0;
  }
  // made on the first line (no box, no bubble before anything has happened)
  dom() {
    if (this.box || typeof document === 'undefined' || !document.body) return !!this.box;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const box = this.box = document.createElement('div');
    box.className = 'order-log'; box.setAttribute('aria-live', 'polite');
    const b = this.bubble = document.createElement('button');
    b.className = 'order-bubble'; b.setAttribute('aria-label', 'Orders'); b.innerHTML = BUBBLE;
    // the bubble is a button of its own: its taps never reach the game (and the game's never reach it)
    const tap = (e) => { e.preventDefault(); e.stopPropagation(); this.toggle(); };
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    b.addEventListener('click', tap);
    document.body.appendChild(box); document.body.appendChild(b);
    return true;
  }
  add(who, words, { to = null, pics = null } = {}) {
    if (!words) return;
    const L = { t: now(), who: keyOf(who), to: keyOf(to), words: String(words), pics: pics ? pics.map(keyOf).filter(Boolean) : null };
    // the same order twice in a row (a child tapping the same spot again and again): one line
    const last = this.lines[this.lines.length - 1];
    if (last && last.who === L.who && last.to === L.to && last.words === L.words && L.t - last.t < 2500) last.t = L.t;
    else { this.lines.push(L); if (this.lines.length > 60) this.lines.shift(); }
    this.show(STAY_MS);
  }
  show(ms) {
    this.open = true; this.until = now() + ms;
    if (this.dom()) { this.box.classList.toggle('history', ms===PEEK_MS); this.draw(); this.box.classList.add('on'); this.bubble.classList.remove('on'); }
    this.schedule();
  }
  hide() {
    this.open = false;
    if (this.box) { this.box.classList.remove('on'); this.bubble.classList.add('on'); }
  }
  toggle() { if (this.open) this.hide(); else if (this.lines.length) this.show(PEEK_MS); }
  // fades down once nothing new has come in for a while (checked when that time comes, not every frame)
  tick(t = now()) { if (this.open && t >= this.until) this.hide(); return this.open; }
  schedule() {
    if (typeof setTimeout !== 'function' || typeof window === 'undefined' || !window.document || !this.box) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (this.open && !this.tick()) return; if (this.open) this.schedule(); }, Math.max(60, this.until - now() + 30));
  }
  draw() {
    const shown = this.lines.slice(-KEEP);
    this.box.innerHTML = shown.map((L, i) => {
      const who = L.pics && L.pics.length ? L.pics.slice(0, 5).map(img).join('') : img(L.who);
      const to = L.to ? `<b class="to">&#8594;</b>${img(L.to)}` : '';
      return `<div class="ln${i < shown.length - 3 ? ' old' : ''}">${who}${to}<span>${esc(L.words)}</span></div>`;
    }).join('');
  }
}

export const orderLog = new OrderLog();
// the one call: a line in the log (see the notes at the top)
export function logOrder(who, words, opts) { try { orderLog.add(who, words, opts); } catch (e) { /* the log never breaks a game order */ } }
