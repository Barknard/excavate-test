// A little picture by the mouse pointer that shows how deep the picked machine's next painted patch digs, or how high
// it builds up (input.js sets it with the mouse wheel). No words or numbers: a slice of ground seen from the side,
// with a hole cut into it (digging) or a heap on top of it (building), an arrow pointing down or up, and a bar of
// five little blocks, as many filled as the level. Level 1 is what a painted job always did.
//   new DepthGauge()   .show(kind, level, x, y, lit)   kind: 'dig' or 'build', level 1..LEVELS, x, y: the pointer
//   .hide()
// Plain DOM over the game (pointer-events none), touched only when the picture or the place changes.
export const LEVELS = 5;

const O = '#2a2118', SAND = '#e8c58a', SANDD = '#c99d5a', SOIL = '#9b7646', SKY = '#fff8ec';
const CSS = `
.depth-gauge{position:fixed;left:0;top:0;width:60px;height:60px;z-index:9;pointer-events:none;opacity:.8;transition:opacity .25s}
.depth-gauge[hidden]{display:none}
.depth-gauge.lit{opacity:1}
.depth-gauge img{width:60px;height:60px;display:block}
`;

// the picture for a level: kind 'dig' cuts a hole into the ground band, 'build' puts a heap on it
export function gaugeSvg(kind, level) {
  const L = Math.max(1, Math.min(LEVELS, level | 0));
  const top = 34;                                  // the ground's surface in the picture
  let ground, arrow;
  if (kind === 'build') {
    const h = 3 + L * 3.4;                         // the heap: taller each level (up to about 20 of the 34 above ground)
    ground = `<rect x="3" y="${top}" width="42" height="22" rx="3" fill="${SOIL}"/>
      <rect x="3" y="${top}" width="42" height="6" fill="${SAND}"/>
      <path d="M13 ${top + 0.5} Q28 ${top - h * 2} 43 ${top + 0.5} Z" fill="${SAND}" stroke="${SANDD}"/>`;
    // an arrow pointing up, top left
    arrow = `<path d="M9 27 L9 13" stroke-width="4"/><path d="M9 27 L9 13" stroke="#5ea53f" stroke-width="2"/>
      <path d="M3.5 15 L9 7 L14.5 15 Z" fill="#5ea53f"/>`;
  } else {
    const d = 2 + L * 3.6;                         // the hole: deeper each level (up to 20 of the 22 below ground)
    ground = `<rect x="3" y="${top}" width="42" height="23" rx="3" fill="${SOIL}"/>
      <rect x="3" y="${top}" width="42" height="6" fill="${SAND}"/>
      <path d="M14 ${top} Q15 ${top + d} 28 ${top + d} Q41 ${top + d} 42 ${top} Z" fill="${SKY}" stroke="${O}"/>`;
    // an arrow pointing down, top left
    arrow = `<path d="M9 7 L9 21" stroke-width="4"/><path d="M9 7 L9 21" stroke="#d9822a" stroke-width="2"/>
      <path d="M3.5 19 L9 27 L14.5 19 Z" fill="#d9822a"/>`;
  }
  // the bar: five blocks, bottom to top (digging fills them top down, like going down into the ground)
  let bar = '';
  for (let k = 0; k < LEVELS; k++) {
    const y = kind === 'build' ? 52 - (k + 1) * 9 : 7 + k * 9;
    const on = k < L;
    bar += `<rect x="49" y="${y}" width="9" height="7.5" rx="1.6" fill="${on ? (kind === 'build' ? '#5ea53f' : '#d9822a') : '#fff8ec'}" stroke-width="1.4"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 60"><g stroke="${O}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">
    <rect x="1" y="1" width="58" height="58" rx="12" fill="#fffdf7" opacity=".85" stroke="none"/>${ground}${arrow}${bar}</g></svg>`;
}

export class DepthGauge {
  constructor() {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    this.el = document.createElement('div'); this.el.className = 'depth-gauge'; this.el.hidden = true;
    this.img = document.createElement('img'); this.img.alt = '';
    this.el.appendChild(this.img);
    document.body.appendChild(this.el);
    this.key = ''; this.x = -1; this.y = -1; this.lit = false; this.litT = 0;
  }
  show(kind, level, x, y, lit = false) {
    const key = kind + level;
    if (key !== this.key) { this.key = key; this.img.src = 'data:image/svg+xml,' + encodeURIComponent(gaugeSvg(kind, level)); }
    // just below and right of the pointer's picture, so it never hides where the click goes
    const gx = Math.round(x + 30), gy = Math.round(y + 26);
    if (gx !== this.x || gy !== this.y) { this.x = gx; this.y = gy; this.el.style.transform = `translate(${gx}px, ${gy}px)`; }
    if (this.el.hidden) this.el.hidden = false;
    // brighter for a moment after the wheel turned
    if (lit) { clearTimeout(this.litT); this.litT = setTimeout(() => this.setLit(false), 900); }
    this.setLit(lit || this.lit);
  }
  setLit(v) { if (v !== this.lit) { this.lit = v; if (this.el.classList) this.el.classList.toggle('lit', v); } }
  hide() { if (!this.el.hidden) this.el.hidden = true; }
  get visible() { return !this.el.hidden; }
}
