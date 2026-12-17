// The plan as picture cards: a calm row along the top of the screen, one card per step of the site manager's plan
// (foreman.js), in order, left to right. No words: each card is the machine's own tool bar picture (tbicons.js) and a
// small picture of what it does (dig a hole, haul, grade flat, wet, roll, break a rock, fell a tree, ...). The step
// under way is lit (a warm border, a little lifted), the steps done get a green tick, the steps left out are faint.
// Little arrows between the cards say "then". When the whole plan is done the row slides up and away.
// A tap on a card picks that card's machine (onPick), like its button on the tool bar.
//
// Calm and cheap: nothing blinks; the DOM is only touched when a card's state changes (a few times a build), never per
// frame, and it never asks the picture to keep drawing.
//
// API: new SiteCards({ fleet, onPick(machine) })   show(cards)   update(cards)   tuck()   .shown (for tests)
//   cards: [{ m: machine kind, act: a key of ACTS, state: 'wait' | 'run' | 'done' | 'skip', who: machine or null }]
import { TRAY } from './tbicons.js';

const O = '#2a2118';
const wrap = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" aria-hidden="true"><g stroke="${O}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round">${body}</g></svg>`;
const SAND = '#e8c58a', SANDD = '#c99d5a', DIRT = '#8a5a3a', WATER = '#5aaee8', WATERL = '#bfe3fb', STONE = '#a7a29b', GREEN = '#5fae4a', BLUE = '#3b7fd0';
const arrow = (d) => `<path d="${d}" fill="none" stroke="${BLUE}" stroke-width="5"/>`;

// what each step does, as a small picture
export const ACTS = {
  // the survey: a clipboard and a magnifying glass
  survey: wrap(`<rect x="10" y="8" width="34" height="46" rx="4" fill="#b98250"/><rect x="14" y="14" width="26" height="36" rx="2" fill="#fffdf6"/>
    <rect x="20" y="5" width="14" height="8" rx="2" fill="#7b8590"/>
    <path d="M19 22 L23 26 L29 18 M19 34 H33 M19 41 H29" fill="none" stroke-width="2.6"/>
    <circle cx="43" cy="38" r="10" fill="${WATERL}" stroke-width="3.2"/><path d="M50 45 L58 54" stroke-width="5.5"/>`),
  // plow: a white snow heap pushed aside, an arrow
  plow: wrap(`<path d="M6 50 C12 36 22 32 30 34 C38 30 46 38 50 50 Z" fill="#f4f8fc"/><path d="M14 44 l3 -3 M26 40 l3 -3 M38 43 l3 -3" stroke="#a9c8e6" stroke-width="2"/>
    ${arrow('M8 22 H44 M36 14 L45 22 L36 30')}`),
  // fell: a tree leaning over, its stump left
  fell: wrap(`<path d="M8 54 H56" stroke="${SANDD}" stroke-width="3"/><rect x="12" y="46" width="8" height="8" fill="#8a5a3a"/>
    <path d="M22 46 L44 22" stroke="#8a5a3a" stroke-width="6"/><circle cx="47" cy="18" r="11" fill="${GREEN}"/><circle cx="38" cy="26" r="7" fill="${GREEN}"/>
    ${arrow('M30 12 Q42 4 52 10')}`),
  // break: a grey rock with a zigzag crack and chips flying
  break: wrap(`<path d="M8 52 L14 30 L30 18 L48 24 L56 44 L52 52 Z" fill="${STONE}"/>
    <path d="M32 18 L28 30 L36 36 L30 46 L34 52" fill="none" stroke-width="3"/>
    <path d="M10 14 l5 4 M52 10 l-4 5 M58 22 l-6 1" stroke-width="3"/>`),
  // dig: a hole in the ground and an arrow going down
  dig: wrap(`<path d="M4 40 H60" stroke="${SANDD}" stroke-width="3"/><ellipse cx="32" cy="46" rx="22" ry="9" fill="${DIRT}"/>
    ${arrow('M32 6 V30 M23 22 L32 31 L41 22')}`),
  // haul: a heap going off to the side
  haul: wrap(`<path d="M6 52 C12 36 20 32 26 32 C32 32 40 36 46 52 Z" fill="${SAND}"/>${arrow('M30 18 H56 M48 10 L57 18 L48 26')}`),
  // fill: a heap with an arrow going up
  fill: wrap(`<path d="M8 54 C16 32 26 28 32 28 C38 28 48 32 56 54 Z" fill="${SAND}"/><circle cx="24" cy="44" r="1.8" fill="${SANDD}" stroke="none"/><circle cx="38" cy="40" r="1.8" fill="${SANDD}" stroke="none"/>
    ${arrow('M32 24 V4 M23 12 L32 3 L41 12')}`),
  // push: a blade pushing a heap along
  push: wrap(`<path d="M30 52 C34 38 42 34 48 34 C54 36 58 44 60 52 Z" fill="${SAND}"/><path d="M14 22 Q24 36 18 52 L26 52 Q32 36 22 22 Z" fill="#f2b705"/>
    ${arrow('M2 36 H14')}<path d="M4 54 H62" stroke="${SANDD}" stroke-width="3"/>`),
  // grade: bumpy ground made flat (a bump, an arrow, a level line)
  grade: wrap(`<path d="M4 26 Q10 16 16 26 T28 26" fill="none" stroke="${DIRT}" stroke-width="4"/>${arrow('M32 26 H44 M38 20 L45 26 L38 32')}
    <path d="M48 26 H60" stroke="${DIRT}" stroke-width="4"/><path d="M4 48 H60" stroke="${DIRT}" stroke-width="5"/><rect x="18" y="40" width="28" height="6" rx="3" fill="#f2b705"/>`),
  // water: a pond filling, a big drop over it
  water: wrap(`<ellipse cx="32" cy="48" rx="26" ry="10" fill="${WATER}"/><path d="M16 48 Q24 44 32 48 T48 48" fill="none" stroke="${WATERL}" stroke-width="2.4"/>
    <path d="M32 6 C26 16 22 22 22 28 C22 34 27 38 32 38 C37 38 42 34 42 28 C42 22 38 16 32 6 Z" fill="${WATERL}"/>`),
  // wet: drops falling on the ground
  wet: wrap(`<path d="M4 52 H60" stroke="${SANDD}" stroke-width="4"/><rect x="6" y="46" width="52" height="5" rx="2" fill="${SAND}" stroke="none"/>
    ${[14, 32, 50].map((x, i) => `<path d="M${x} ${10 + i % 2 * 10} c-5 8 -7 11 -7 14 c0 4 3 7 7 7 c4 0 7 -3 7 -7 c0 -3 -2 -6 -7 -14 Z" fill="${WATER}"/>`).join('')}`),
  // roll: a steel drum on smooth packed ground, its lines behind it
  roll: wrap(`<path d="M4 54 H60" stroke="${O}" stroke-width="3"/><rect x="4" y="46" width="56" height="7" fill="#b7bdc4" stroke="none"/>
    <circle cx="40" cy="30" r="16" fill="#d5dbe1"/><circle cx="40" cy="30" r="6" fill="#f2b705"/>${arrow('M20 30 H6 M13 23 L5 30 L13 37')}`),
  // pour: a little sand tower going up
  pour: wrap(`<path d="M18 54 V26 H22 V20 H28 V26 H36 V20 H42 V26 H46 V54 Z" fill="${SAND}"/><rect x="28" y="38" width="8" height="16" rx="4" fill="${SANDD}"/>
    ${arrow('M54 44 V10 M47 17 L54 9 L61 17')}`),
  // props: a rock hanging from a crane hook
  props: wrap(`<path d="M32 2 V16" stroke-width="3"/><path d="M32 16 V22 C32 28 40 28 40 22" fill="none" stroke="#7b8590" stroke-width="4"/>
    <path d="M14 56 L18 40 L32 30 L46 36 L52 52 L46 58 Z" fill="${STONE}"/><path d="M24 34 L32 26 L40 30" fill="none" stroke-width="2"/>`),
  // trees: a little tree growing, a green arrow up
  trees: wrap(`<path d="M4 56 H60" stroke="${SANDD}" stroke-width="3"/><rect x="28" y="38" width="8" height="18" fill="#8a5a3a"/>
    <circle cx="32" cy="26" r="16" fill="${GREEN}"/><circle cx="22" cy="34" r="9" fill="${GREEN}"/><circle cx="42" cy="34" r="9" fill="${GREEN}"/>`),
  // spring: water welling up
  spring: wrap(`<ellipse cx="32" cy="52" rx="24" ry="8" fill="${WATER}"/><path d="M32 46 V20 M24 28 L32 18 L40 28" fill="none" stroke="${WATER}" stroke-width="6"/>
    <circle cx="20" cy="18" r="3" fill="${WATERL}"/><circle cx="44" cy="14" r="3" fill="${WATERL}"/>`),
  // logs: a little stack of logs
  logs: wrap(`${[[20, 46], [44, 46], [32, 26]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="11" fill="#c08a52"/><circle cx="${x}" cy="${y}" r="5" fill="#e6c08c"/>`).join('')}`),
};
const TICK = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.5" fill="#46b552" stroke="#fff" stroke-width="2.2"/>
  <path d="M7 12.5 L10.5 16 L17 8.5" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const THEN = `<svg viewBox="0 0 12 24" aria-hidden="true"><path d="M3 6 L9 12 L3 18" fill="none" stroke="#fffdf6" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M3 6 L9 12 L3 18" fill="none" stroke="${O}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" opacity=".55"/></svg>`;

const CSS = `
.site-cards { position: fixed; left: 50%; top: calc(env(safe-area-inset-top, 0px) + 10px); z-index: 7; display: flex; align-items: center;
  gap: 2px; max-width: calc(100vw - 430px); transform: translate(-50%, 0); transition: transform .6s ease-in, opacity .6s ease-in;
  pointer-events: none; -webkit-user-select: none; user-select: none; }
.site-cards.tucked { transform: translate(-50%, -140%); opacity: 0; }
.site-cards[hidden] { display: none; }
.site-card { all: unset; position: relative; flex: 0 1 auto; width: 70px; min-width: 38px; aspect-ratio: 70 / 62; box-sizing: border-box; border-radius: 14px;
  background: rgba(255, 253, 246, .9); border: 3px solid #d9cdb4; box-shadow: 0 2px 5px rgba(0,0,0,.18); pointer-events: auto; cursor: pointer;
  touch-action: none; -webkit-tap-highlight-color: transparent; transition: transform .35s ease-out, border-color .35s, opacity .4s, box-shadow .35s; }
.site-card .mach { position: absolute; left: 3%; top: 3%; width: 66%; height: 74%; }
.site-card .act { position: absolute; right: -4%; bottom: -6%; width: 46%; aspect-ratio: 1; border-radius: 50%; background: #fffdf6;
  border: 2px solid #d9cdb4; box-sizing: border-box; padding: 4%; }
.site-card svg { width: 100%; height: 100%; display: block; pointer-events: none; }
.site-card .tick { position: absolute; right: -8%; top: -10%; width: 36%; aspect-ratio: 1; opacity: 0; transform: scale(.4); transition: opacity .3s, transform .3s; }
.site-card.run { border-color: #ff9d2e; box-shadow: 0 0 0 3px rgba(255, 190, 80, .45), 0 4px 9px rgba(0,0,0,.25); transform: translateY(3px) scale(1.08); }
.site-card.done .tick { opacity: 1; transform: scale(1); }
.site-card.done { opacity: .82; }
.site-card.skip { opacity: .32; filter: grayscale(.9); }
.site-then { flex: 0 0 9px; height: 20px; opacity: .8; }
.site-then svg { width: 100%; height: 100%; display: block; }
@media (max-width: 760px) { .site-cards { top: calc(env(safe-area-inset-top, 0px) + 66px); max-width: 96vw; } }
@media (prefers-reduced-motion: reduce) { .site-cards, .site-card, .site-card .tick { transition: none; } }
`;

export class SiteCards {
  constructor({ fleet = [], onPick = null } = {}) {
    this.fleet = fleet; this.onPick = onPick;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const el = this.el = document.createElement('div');
    el.className = 'site-cards';
    el.hidden = true;
    el.setAttribute('aria-label', 'The plan');
    document.body.appendChild(el);
    this.items = [];    // [{ el, card, key }]
    this.shown = false;
    this.hideT = 0;
  }
  // the picture key for a card's machine: the machine doing it (a dump truck shows its own bed colour) or its kind
  mkey(c) { const w = c.who; return (w && (TRAY[w.tray] ? w.tray : w.kind)) || c.m || ''; }
  show(cards) {
    clearTimeout(this.hideT);
    const el = this.el;
    el.innerHTML = '';
    this.items = [];
    cards.forEach((c, i) => {
      if (i) { const t = document.createElement('div'); t.className = 'site-then'; t.innerHTML = THEN; el.appendChild(t); }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'site-card';
      b.setAttribute('aria-label', `step ${i + 1}`);
      const it = { el: b, card: c, key: '' };
      this.paint(it);
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.pick(it.card); });
      for (const t of ['pointerup', 'click', 'contextmenu']) b.addEventListener(t, (e) => { e.preventDefault(); e.stopPropagation(); });
      el.appendChild(b);
      this.items.push(it);
    });
    el.hidden = false;
    el.classList.remove('tucked');
    this.shown = true;
  }
  paint(it) {
    const c = it.card, mk = this.mkey(c), key = mk + '|' + c.act;
    if (key !== it.key) {
      it.key = key;
      const mach = TRAY[mk] || '';
      it.el.innerHTML = (mach ? `<span class="mach">${mach}</span>` : '') + `<span class="act"${mach ? '' : ' style="width:80%;right:10%;bottom:8%"'}>${ACTS[c.act] || ACTS.survey}</span><span class="tick">${TICK}</span>`;
    }
    for (const s of ['wait', 'run', 'done', 'skip']) it.el.classList.toggle(s, c.state === s);
  }
  update(cards) {
    if (cards.length !== this.items.length) { this.show(cards); return; }
    this.items.forEach((it, i) => { it.card = cards[i]; this.paint(it); });
  }
  // the plan is done (or stopped): the row slides up and away
  tuck() {
    if (!this.shown) return;
    this.shown = false;
    this.el.classList.add('tucked');
    clearTimeout(this.hideT);
    this.hideT = setTimeout(() => { if (!this.shown) this.el.hidden = true; }, 700);
  }
  pick(c) {
    let m = c.who && !c.who.parked ? c.who : null;
    if (!m && c.m) m = this.fleet.find((q) => q.kind === c.m && !q.parked) || null;
    if (m && this.onPick) this.onPick(m);
  }
}
