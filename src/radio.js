// Walkie-talkie chatter: the machines (and the crew's radio man) talk to each other while they work. Each exchange is
// two short lines of cute babble, never real words: the first machine says something (a click, a squelch, a burst of
// chipmunk syllables, a click off), the other answers with a short "roger" in its own voice. A little speech bubble
// with radio squiggles and a tiny picture (a pile of sand, a truck, a hook) floats over whoever is talking.
//
// What they talk about is what is really happening (team.js and the machines' own state):
//   call   one machine calls a free friend over to help (team.js greet): "bring sand?" / "roger"
//   bye    a helper is let go (team.js letGo): a little wave / "roger"
//   load   a digger tips a scoop into a truck or the mixer: "here you go" / "roger"
//   full   a truck's bed is full and it heads off: "full, off I go" / "roger"
//   dump   a dump truck tips its bed where the load goes
//   hook   the tower crane hooks something on, drop: it lets it down (the radio man on the ground answers when near)
//   check  nobody has said anything for a while and two machines are busy: an ambient check-in
// and the foreman's calls (foreman.js), each tied to a real moment of the crew's work:
//   backin the digger calls the first truck in line to back in beside it      turn   "your turn": the next truck in
//   wait   a machine is about to drive into a swinging excavator's reach        line, or the next phase's machine
//   clear  the digger has stopped swinging: "all clear", go on through
// and the road's manners (contact.js askAside):
//   aside  a machine on its way is stopped by one standing about (idle, asleep or parked): "scoot over, please" /
//          "roger"; the other wakes if it has to, drives clear of the way, and dozes off again there
// Each bubble shows a tiny picture and a short word or two under it (for the grown-ups; the picture is for the
// child), and the machine that answers gives a little nod (a jiggle and a rev) as it says "roger".
//
// Calm by design: at most one exchange every 4 to 8 s across the whole site, quieter than the machines, nothing while
// the day has not started, after sunset, with the sound off, the phone upright, or when nobody is working, and only
// when one of the two is on screen. An event that comes while the radio is busy waits a few seconds at most, then
// lapses. Costs nothing per frame when quiet: a check a few times a second, and two small DOM bubbles moved only while
// shown. It never asks the picture to keep drawing.
//
// API: new Radio({ audio, camera, canvas, fleet, crew, playing })   fleet.radio = radio (team.js calls event)
//   event(kind, a, b) a speaks first, b answers    update(dt)    stats (counts, for tests)
import * as THREE from 'three';
import { logOrder } from './orderlog.js';   // (row 47) each call goes into the grown-up's order log

// voice pitch by kind: little machines squeak, big ones are lower (all still chipmunks)
const VOICE = {
  excavator: 1.0, crane: 0.92, bulldozer: 0.8, grader: 1.06, loader: 0.9, skidsteer: 1.38, backhoe: 1.16,
  dumptruck: 0.76, mixer: 0.86, watertruck: 1.0, roller: 1.24, worker: 1.3,
  logtruck: 0.82, rockbreaker: 1.2, snowplow: 0.9, feller: 0.95, driller: 0.95,
  pickup: 1.1,   // HOOK (row 28, foreman.js): the site manager's pickup, a brisk bright voice of its own
};
const GAP = [4, 8];           // seconds of quiet after an exchange, across the whole site
const AMBIENT = [9, 15];      // a check-in when nobody has said anything for this long
const WAIT = 5;               // how long an event may wait for the radio to be free (a call for help: longer,
const WAIT_CALL = 10;         // the friend is still on its way over)
const HAULERS = ['dumptruck', 'mixer'];
const DIGGERS = ['excavator', 'loader', 'skidsteer', 'backhoe'];
const rnd = (a, b) => a + Math.random() * (b - a);
const asleep = (m) => m.state === 'asleep' || m.state === 'sleeping';
const up = (m) => !!m && (m.kind === 'worker' || (!m.parked && !asleep(m)));
// working: awake and actually doing something this moment
const working = (m) => up(m) && m.kind !== 'worker' && !!m.root.userData.busy &&
  (m.state === 'working' || m.state === 'driving' || !!m.target || !!(m.orders && m.orders.length));

// what each kind of talk sounds like: [speaker icon, tone, syllables min, max], the answer is always a short "roger"
// the fifth entry: the short words under the picture ('' for none)
const TALK = {
  call: ['sand', 'ask', 5, 7, 'come help'], bye: ['wave', 'tell', 4, 5, 'thanks'], load: ['scoop', 'tell', 3, 5, ''],
  full: ['truck', 'tell', 5, 7, 'loaded'], dump: ['pile', 'tell', 4, 6, 'dumping'], hook: ['hook', 'tell', 4, 6, 'hooked'],
  drop: ['down', 'tell', 4, 5, 'lowering'], check: ['ask', 'ask', 4, 6, ''], go: ['truck', 'tell', 3, 5, 'on my way'],
  backin: ['backin', 'tell', 3, 5, 'back in'], turn: ['turn', 'tell', 3, 4, 'your turn'],
  wait: ['stop', 'tell', 2, 3, 'wait'], clear: ['clear', 'tell', 3, 4, 'all clear'],
  aside: ['aside', 'ask', 3, 5, 'scoot over'],
  // HOOK (row 28, foreman.js): the site manager's pickup tells the crew the plan, then hands each step out
  plan: ['plan', 'tell', 5, 7, 'the plan'], step: ['plan', 'tell', 3, 5, 'your job'],
};
// which talk wins the waiting slot when two come close together
const RANK = { plan: 6, step: 6, wait: 7, aside: 6, backin: 6, turn: 6, call: 5, clear: 5, full: 4, hook: 3, drop: 3, dump: 3, bye: 2, go: 2, load: 1, check: 0 };
// what the one who answers says back: a check mark, or a little hand up for "I'll wait"
const ANSWER = { wait: 'hold', aside: 'aside' };
// talk left out of the order log (orderlog.js): a scoop tipped into a truck, the idle check-ins
const QUIET = ['load', 'check'];

// ------------------------------------------------------------------ the bubble
const CSS = `
.radio-bubble { position: fixed; left: 0; top: 0; width: 66px; height: 50px; margin: -50px 0 0 -33px; pointer-events: none;
  z-index: 11; opacity: 0; transform-origin: 50% 100%; transition: opacity .18s ease-out; filter: drop-shadow(0 2px 2px rgba(0,0,0,.25)); }
.radio-bubble.on { opacity: 1; }
.radio-bubble.cap { width: 80px; height: 62px; margin: -62px 0 0 -40px; }
.radio-bubble svg { width: 100%; height: 100%; display: block; transform: scale(.7); transition: transform .2s ease-out; }
.radio-bubble.on svg { transform: scale(1); }
.radio-bubble .sq { opacity: .35; animation: radio-sq 0.9s ease-in-out infinite; }
.radio-bubble .sq.b { animation-delay: .15s; } .radio-bubble .sq.c { animation-delay: .3s; }
@keyframes radio-sq { 0%, 100% { opacity: .35; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .radio-bubble .sq { animation: none; opacity: .8; } }
`;
const INK = '#2a2118';
// tiny pictures, drawn in a 24 x 24 box
const ICON = {
  sand: `<path d="M2 19 C6 9 10 6 12 6 C14 6 18 9 22 19 Z" fill="#e8c27a" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>
    <circle cx="9" cy="14" r="1" fill="#b98b45"/><circle cx="14" cy="11" r="1" fill="#b98b45"/><circle cx="16" cy="15" r="1" fill="#b98b45"/>`,
  pile: `<path d="M3 20 C7 13 10 11 12 11 C14 11 17 13 21 20 Z" fill="#e8c27a" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M12 2 V8 M9 5.5 L12 8.5 L15 5.5" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
  truck: `<path d="M2 8 H14 L15 15 H2 Z" fill="#f2b705" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
    <path d="M3 8 C5 4 10 4 12 8" fill="#e8c27a" stroke="${INK}" stroke-width="1.3"/>
    <path d="M15 10 H19 L22 13 V15 H15 Z" fill="#f2b705" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
    <circle cx="6" cy="17" r="2.4" fill="${INK}"/><circle cx="18" cy="17" r="2.4" fill="${INK}"/>`,
  scoop: `<path d="M4 8 H18 L20 12 C18 17 9 18 5 16 Z" fill="#f2b705" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
    <path d="M6 8 C8 4 13 4 16 8" fill="#e8c27a" stroke="${INK}" stroke-width="1.3"/>
    <path d="M20 12 L23 10" stroke="${INK}" stroke-width="1.6" stroke-linecap="round"/>`,
  hook: `<path d="M12 1 V9" stroke="${INK}" stroke-width="1.6"/><rect x="8" y="7" width="8" height="5" rx="1" fill="#f2b705" stroke="${INK}" stroke-width="1.4"/>
    <path d="M12 12 V16 C12 21 18 21 18 16" fill="none" stroke="#7b8590" stroke-width="2.6" stroke-linecap="round"/>`,
  down: `<path d="M12 1 V7" stroke="${INK}" stroke-width="1.4"/><rect x="7" y="7" width="10" height="7" rx="3" fill="#a3a7ab" stroke="${INK}" stroke-width="1.4"/>
    <path d="M12 15 V21 M9 18.5 L12 21.5 L15 18.5" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
  wave: `<path d="M8 21 C5 18 5 14 6 11 L6 7 C6 5.6 8 5.6 8 7 V11 V4.5 C8 3 10 3 10 4.5 V11 V3.5 C10 2 12 2 12 3.5 V11 V5 C12 3.6 14 3.6 14 5 V13
    C15 11 17 10.5 18 11.5 C16 14 15 18 13 21 Z" fill="#f1c19a" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>`,
  ask: `<path d="M8 8 C8 4.5 16 4 16 8.5 C16 11.5 12 11.5 12 15" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="12" cy="19.5" r="1.7" fill="${INK}"/>`,
  // the foreman's calls: a truck backing (arrow behind it), a pointing arrow for "your turn", a red stop hand, a
  // green "all clear" check with a little road
  backin: `<path d="M8 8 H20 L21 15 H8 Z" fill="#f2b705" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"/>
    <path d="M9 8 C11 5 16 5 18 8" fill="#e8c27a" stroke="${INK}" stroke-width="1.2"/>
    <circle cx="11" cy="17" r="2.2" fill="${INK}"/><circle cx="18" cy="17" r="2.2" fill="${INK}"/>
    <path d="M6.5 11.5 H1.5 M4 9 L1.5 11.5 L4 14" fill="none" stroke="#3b7fd0" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
  turn: `<path d="M3 12 H17 M12 6 L18 12 L12 18" fill="none" stroke="#3b7fd0" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="21" cy="12" r="1.8" fill="${INK}"/>`,
  stop: `<path d="M8 21 C5 18 5 14 6 11 L6 7 C6 5.6 8 5.6 8 7 V11 V4.5 C8 3 10 3 10 4.5 V11 V3.5 C10 2 12 2 12 3.5 V11 V5 C12 3.6 14 3.6 14 5 V13
    C15 11 17 10.5 18 11.5 C16 14 15 18 13 21 Z" fill="#e8574a" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>`,
  hold: `<path d="M8 21 C5 18 5 14 6 11 L6 7 C6 5.6 8 5.6 8 7 V11 V4.5 C8 3 10 3 10 4.5 V11 V3.5 C10 2 12 2 12 3.5 V11 V5 C12 3.6 14 3.6 14 5 V13
    C15 11 17 10.5 18 11.5 C16 14 15 18 13 21 Z" fill="#f1c19a" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>`,
  clear: `<path d="M2 19 L8 9 H16 L22 19 Z" fill="#b7bdc4" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
    <path d="M12 11 V12.5 M12 14.5 V16.5" stroke="#fff" stroke-width="1.4" stroke-linecap="round"/>
    <circle cx="17" cy="7" r="5.6" fill="#7bc95a" stroke="${INK}" stroke-width="1.3"/>
    <path d="M14.3 7.2 L16.3 9 L19.6 5.4" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>`,
  // "scoot over": a little truck with a blue arrow bending off to the side of the road
  aside: `<path d="M1 21 H23" stroke="#c9a877" stroke-width="1.8" stroke-linecap="round"/>
    <path d="M3 11 H12 L13 17 H3 Z" fill="#f2b705" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>
    <path d="M13 13 H16 L18 15.5 V17 H13 Z" fill="#f2b705" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
    <circle cx="6" cy="18.5" r="1.9" fill="${INK}"/><circle cx="15" cy="18.5" r="1.9" fill="${INK}"/>
    <path d="M9 9 C9 4 14 3 19 3 M16.5 0.8 L19.5 3 L16.5 5.4" fill="none" stroke="#3b7fd0" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
  // the site manager's plan: a clipboard with ticks (row 28)
  plan: `<rect x="4" y="3" width="16" height="20" rx="2" fill="#b98250" stroke="${INK}" stroke-width="1.4"/><rect x="6.5" y="6" width="11" height="15" rx="1" fill="#fffdf6"/>
    <rect x="9" y="1.5" width="6" height="3.5" rx="1" fill="#7b8590" stroke="${INK}" stroke-width="1.1"/>
    <path d="M8.5 10 L10 11.5 L12.5 8.5 M8.5 16 L10 17.5 L12.5 14.5" fill="none" stroke="#46b552" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M14 10.5 H16 M14 16.5 H16" stroke="${INK}" stroke-width="1.3" stroke-linecap="round"/>`,
  ok: `<circle cx="12" cy="12" r="9" fill="#7bc95a" stroke="${INK}" stroke-width="1.5"/>
    <path d="M7.5 12.5 L10.8 15.5 L16.5 9" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
};
function bubbleSVG(icon, cap = '') {
  // with words: a taller bubble, the picture and squiggles on top and the words underneath
  if (cap) return `<svg viewBox="0 0 80 62" aria-hidden="true">
  <path d="M10 3 H70 C75 3 77 5 77 10 V42 C77 47 75 49 70 49 H46 L40 58 L34 49 H10 C5 49 3 47 3 42 V10 C3 5 5 3 10 3 Z"
    fill="#fffdf6" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>
  <g fill="none" stroke="#3b7fd0" stroke-width="2.4" stroke-linecap="round">
    <path class="sq" d="M20 13 Q17 18 20 23"/><path class="sq b" d="M25 10 Q20.5 18 25 26"/><path class="sq c" d="M30 7 Q24 18 30 29"/>
  </g>
  <g transform="translate(37 5) scale(1.0)">${ICON[icon] || ICON.ok}</g>
  <text x="40" y="43" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="700" fill="${INK}">${cap}</text>
</svg>`;
  // a round white bubble with a tail at the bottom middle, radio squiggles on the left, the picture on the right
  return `<svg viewBox="0 0 66 50" aria-hidden="true">
  <path d="M10 3 H56 C61 3 63 5 63 10 V30 C63 35 61 37 56 37 H39 L33 46 L27 37 H10 C5 37 3 35 3 30 V10 C3 5 5 3 10 3 Z"
    fill="#fffdf6" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>
  <g fill="none" stroke="#3b7fd0" stroke-width="2.4" stroke-linecap="round">
    <path class="sq" d="M15 15 Q12 20 15 25"/><path class="sq b" d="M20 12 Q15.5 20 20 28"/><path class="sq c" d="M25 9 Q19 20 25 31"/>
  </g>
  <g transform="translate(32 8) scale(1.05)">${ICON[icon] || ICON.ok}</g>
</svg>`;
}

class Bubble {
  constructor() {
    const el = this.el = document.createElement('div');
    el.className = 'radio-bubble';
    el.setAttribute('aria-hidden', 'true');
    el.style.display = 'none';
    document.body.appendChild(el);
    this.who = null; this.icon = ''; this.on = false; this.x = -1e4; this.y = -1e4; this.hideT = 0;
  }
  show(who, icon, cap = '') {
    const key = icon + '|' + cap;
    if (this.icon !== key) { this.el.innerHTML = bubbleSVG(icon, cap); this.icon = key; this.el.classList.toggle('cap', !!cap); }
    this.who = who; this.hideT = 0;
    this.x = this.y = -1e4;
    this.el.style.display = '';
    void this.el.offsetWidth;   // lay it out hidden first, so it fades and grows in rather than popping
    this.el.classList.add('on');
    this.on = true;
  }
  hide() {
    if (!this.on) return;
    this.on = false; this.el.classList.remove('on'); this.hideT = 0.3;
  }
}

// ------------------------------------------------------------------ the radio
export class Radio {
  constructor({ audio, camera, canvas, fleet, crew = null, playing = () => true }) {
    this.audio = audio; this.camera = camera; this.canvas = canvas; this.fleet = fleet; this.crew = crew; this.playing = playing;
    this.time = 0;
    this.next = 1;                       // the first exchange can come as soon as there is something to say
    this.quietSince = 0; this.ambient = rnd(...AMBIENT);
    this.pending = null;
    this.talk = null;                    // the exchange under way
    this.pollT = 0;
    this.seen = new Map();               // per machine: load, tilt, what the crane holds (to notice changes)
    this.stats = { exchanges: 0, lines: 0, dropped: 0, byKind: {}, starts: [], log: [] };
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    this.bubbles = [new Bubble(), new Bubble()];
    this.v = new THREE.Vector3();
  }

  // something worth a word happened: a speaks first, b answers
  event(kind, a, b) {
    if (!TALK[kind] || !a || !b || a === b) return;
    if (this.pending && this.pending.until > this.time && (RANK[this.pending.kind] || 0) > (RANK[kind] || 0)) { this.stats.dropped++; return; }
    if (this.pending) this.stats.dropped++;
    this.pending = { kind, a, b, until: this.time + (kind === 'call' ? WAIT_CALL : WAIT) };
  }

  // the radio may speak at all just now
  canTalk() {
    const A = this.audio;
    return !!A && A.ready && !A.muted && A.volume > 0.01 && this.playing() && !(typeof document !== 'undefined' && document.hidden);
  }

  update(dt) {
    this.time += dt;
    const ok = this.canTalk();
    if (!ok) { this.pending = null; if (this.talk) this.stop(); }
    else {
      if ((this.pollT -= dt) <= 0) { this.pollT = 0.25; this.poll(); }
      if (this.talk) this.step(dt);
      else if (this.time >= this.next) this.begin();
    }
    this.place(dt);
    return false;   // the bubbles are DOM: they never keep the picture drawing
  }

  // ---- watching the site a few times a second ----
  poll() {
    const crane = this.fleet.find((m) => m.kind === 'crane');
    for (const m of this.fleet) {
      let s = this.seen.get(m);
      const load = m.load || 0, tilt = m.tilt || 0, held = m.held || null;
      const job = m.kind !== 'worker' && up(m) && (!!m.target || !!(m.orders && m.orders.length));
      if (!s) { s = { load, tilt, held, job }; this.seen.set(m, s); continue; }
      if (job && !s.job && m.root.userData.busy) { const b = this.partnerFor(m); if (b) this.event('go', m, b); }   // just got a job: "on my way"
      s.job = job;
      if (HAULERS.includes(m.kind) && m.capacity && up(m)) {
        const cap = m.capacity, giver = this.giverFor(m);
        if (giver && load >= cap * 0.85 && s.load < cap * 0.85 && m.kind === 'dumptruck') this.event('full', m, giver);
        else if (giver && load - s.load > cap * 0.05) this.event('load', giver, m);
        if (m.kind === 'dumptruck' && tilt > 0.3 && s.tilt <= 0.3) { const b = this.partnerFor(m); if (b) this.event('dump', m, b); }
      }
      if (m === crane && held !== s.held && up(m)) {
        const b = this.partnerFor(m);
        if (b) this.event(held ? 'hook' : 'drop', m, b);
      }
      s.load = load; s.tilt = tilt; s.held = held;
    }
    // nobody has said anything for a while: two busy machines check in with each other
    if (!this.talk && !this.pending && this.time - this.quietSince > this.ambient && this.time >= this.next) {
      this.ambient = rnd(...AMBIENT);
      this.quietSince = this.time;
      // any busy machine will do, one on screen first; it checks in with the radio man or whoever is nearest
      const busy = this.fleet.filter((m) => working(m));
      const seen = busy.filter((m) => this.onScreen(m));
      const pool = seen.length ? seen : busy;
      const w = this.crew && this.crew.walkie ? this.crew.walkie() : null;
      if (pool.length) {
        const a = pool[(Math.random() * pool.length) | 0];
        if (w && Math.random() < 0.45) this.event('check', w, a);
        else {
          let b = null, bd = Infinity;
          for (const m of this.fleet) {
            if (m === a || !up(m) || m.kind === 'worker') continue;
            const d = a.root.position.distanceTo(m.root.position);
            if (d < bd) { bd = d; b = m; }
          }
          if (b && bd < 45) this.event('check', a, b);
          else if (w) this.event('check', w, a);
        }
      }
    }
  }
  // who fills this hauler: its teammate, a machine helping it, or a digger right beside it
  giverFor(h) {
    if (h.job && h.job.mate) return h.job.mate;
    let best = null, bd = 7;
    for (const m of this.fleet) {
      if (m === h || !DIGGERS.includes(m.kind) || !up(m)) continue;
      if (m.helping === h || h.haulMate === m || m.haulMate === h) return m;
      const d = m.root.position.distanceTo(h.root.position);
      if (d < bd && m.root.userData.busy) { bd = d; best = m; }
    }
    return best;
  }
  // who answers a machine with no teammate: its teammate if any, the radio man nearby, or the nearest busy machine
  partnerFor(a) {
    if (a.job && a.job.mate && up(a.job.mate)) return a.job.mate;
    const w = this.crew && this.crew.walkie ? this.crew.walkie() : null;
    const p = a.root.position;
    if (w && (a.kind === 'crane' || w.root.position.distanceTo(p) < 22)) return w;
    let best = null, bd = 30;
    for (const m of this.fleet) {
      if (m === a || !working(m)) continue;
      const d = m.root.position.distanceTo(p);
      if (d < bd) { bd = d; best = m; }
    }
    return best;
  }

  // ---- an exchange ----
  begin() {
    const P = this.pending;
    if (!P) return;
    this.pending = null;
    if (P.until < this.time || !up(P.a) || !P.b || P.b.parked || !(this.onScreen(P.a) || this.onScreen(P.b))) { this.stats.dropped++; return; }
    const [icon, tone, s0, s1, cap] = TALK[P.kind];
    const ic = P.kind === 'call' && (DIGGERS.includes(P.a.kind) || P.a.kind === 'feller') ? 'truck' : P.kind === 'call' && P.a.kind === 'mixer' ? 'scoop' : icon;
    this.talk = { kind: P.kind, lines: [
      { who: P.a, icon: ic, tone, syl: Math.round(rnd(s0, s1 + 0.49)), cap },
      { who: P.b, icon: ANSWER[P.kind] || 'ok', tone: 'ok', syl: 2, cap: P.kind === 'wait' ? 'ok, waiting' : P.kind === 'aside' ? 'ok, moving' : '', nod: true },
    ], i: -1, t: 0.01 };
    this.stats.log.push(`${this.time.toFixed(1)} ${P.kind} ${P.a.kind}>${P.b.kind}`);
    // the grown-up's order log (orderlog.js): the calls that are orders or news, not the scoop-by-scoop chatter
    if (!QUIET.includes(P.kind)) logOrder(P.a, 'radio: ' + (cap || P.kind), { to: P.b });
    if (this.stats.log.length > 80) this.stats.log.shift();
    this.stats.exchanges++;
    this.stats.byKind[P.kind] = (this.stats.byKind[P.kind] || 0) + 1;
    this.stats.starts.push(+this.time.toFixed(2));
  }
  step(dt) {
    const T = this.talk;
    if ((T.t -= dt) > 0) return;
    if (T.i >= 0) this.bubbles[T.i].hide();
    if (T.i === 0 && T.gap === undefined) { T.gap = true; T.t = rnd(0.25, 0.45); return; }   // a breath before the answer
    T.i++;
    const L = T.lines[T.i];
    if (!L || !up(L.who)) { this.finish(); return; }
    const dur = this.audio.radioTalk({ pitch: VOICE[L.who.kind] || 1, syl: L.syl, tone: L.tone, gain: 1 });
    if (!dur) { this.finish(); return; }
    this.stats.lines++;
    this.bubbles[T.i].show(L.who, L.icon, L.cap);
    // the one who answers nods: a little jiggle on its springs and a rev (the radio man just lifts his walkie-talkie)
    if (L.nod && L.who.kind !== 'worker') { L.who.shake = Math.max(L.who.shake || 0, 0.3); if (L.who.voice && L.who.voice.rev) L.who.voice.rev(); }
    T.t = dur;
    if (this.crew && this.crew.heard) { const p = L.who.root.position; this.crew.heard(p.x, p.z, dur, L.who); }
  }
  finish() {
    for (const b of this.bubbles) b.hide();
    this.talk = null;
    this.next = this.time + rnd(...GAP);
    this.quietSince = this.time;
  }
  stop() { for (const b of this.bubbles) b.hide(); this.talk = null; this.next = Math.max(this.next, this.time + rnd(...GAP)); }

  // ---- screen ----
  topOf(m, out) {
    const p = m.root.position;
    let y = (m.halfSize ? m.halfSize.y : 2) + 0.5;
    if (m.kind === 'crane') y = 8.6;          // the operator's cab, not the top of the tower
    else if (m.kind === 'worker') y = 1.55;
    return out.set(p.x, p.y + y, p.z);
  }
  onScreen(m) {
    if (!m || !this.camera) return false;
    const v = this.topOf(m, this.v).project(this.camera);
    return Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
  }
  place(dt) {
    let R = null;   // the canvas box, read only when a bubble is shown
    let S;          // the stop sign's box (null: not showing), read only when a bubble is shown
    for (const b of this.bubbles) {
      if (!b.on) {
        if (b.hideT > 0 && (b.hideT -= dt) <= 0) { b.el.style.display = 'none'; b.who = null; }
        if (!b.who) continue;
      }
      const v = this.topOf(b.who, this.v).project(this.camera);
      if (!R) R = this.canvas.getBoundingClientRect();
      const x = R.left + (v.x + 1) / 2 * R.width, y = R.top + (1 - v.y) / 2 * R.height;
      const out = Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1;
      const cx = Math.max(R.left + 36, Math.min(R.right - 36, x));
      let cy = Math.max(R.top + 54, Math.min(R.bottom - 8, y));
      // the picked machine wears the stop sign just where its bubble would go (and the sign sits on top): the bubble
      // floats above the sign instead, so a child who picked the digger still sees what it says
      if (S === undefined) {
        if (!this.stopEl || !this.stopEl.isConnected) this.stopEl = document.querySelector('.stop-sign');
        S = this.stopEl && !this.stopEl.hidden ? this.stopEl.getBoundingClientRect() : null;
      }
      if (S && S.width && Math.abs(cx - (S.left + S.right) / 2) < 56 && cy > S.top && cy - 62 < S.bottom) cy = Math.max(R.top + 54, S.top + 4);
      if (Math.abs(cx - b.x) > 0.3 || Math.abs(cy - b.y) > 0.3) {
        b.x = cx; b.y = cy;
        b.el.style.transform = `translate(${cx.toFixed(1)}px, ${cy.toFixed(1)}px)`;
      }
      if (out !== b.out) { b.out = out; b.el.style.visibility = out ? 'hidden' : ''; }
    }
  }
}
