// A friendly "turn me sideways" picture for phones held upright. The sandbox is built for a wide screen, so on a
// small screen in portrait a phone with a little digger inside slowly tips onto its side, with a curved arrow showing
// the way. The play clock waits while it shows. Tablets stay playable either way up.

const CSS = `
.turnme { position: fixed; inset: 0; z-index: 50; display: none; flex-direction: column; align-items: center; justify-content: center;
  background: radial-gradient(circle at 50% 40%, #fff3d6 0%, #f3dca8 60%, #e9cf96 100%); touch-action: none;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); box-sizing: border-box; }
.turnme.on { display: flex; }
.turnme svg { width: min(72vw, 330px); height: auto; overflow: visible; }
.turnme .phone { transform-box: view-box; transform-origin: 160px 150px; animation: tm-tip 3.6s cubic-bezier(.6,0,.3,1) infinite; }
.turnme .arrow { opacity: 0; animation: tm-arrow 3.6s ease-in-out infinite; }
.turnme .beacon { animation: tm-beacon 1.2s ease-in-out infinite; }
.turnme p { margin: 18px 0 0; font: 700 16px ui-rounded, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  color: #6b5a46; opacity: .8; text-align: center; }
@keyframes tm-tip { 0%, 18% { transform: rotate(0deg); } 48%, 82% { transform: rotate(-90deg); } 100% { transform: rotate(0deg); } }
@keyframes tm-arrow { 0%, 8% { opacity: 0; } 18%, 44% { opacity: 1; } 56%, 100% { opacity: 0; } }
@keyframes tm-beacon { 0%, 100% { fill: #ffb21f; } 50% { fill: #ffe27a; } }
@media (prefers-reduced-motion: reduce) {
  .turnme .phone { animation: none; transform: rotate(-90deg); } .turnme .arrow { animation: none; opacity: 1; } .turnme .beacon { animation: none; } }
`;

// a phone standing up (portrait), screen showing sand, sky and a small yellow digger
const SVG = `<svg viewBox="0 0 320 300" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path class="arrow" d="M238 70 A 105 105 0 0 0 112 44" fill="none" stroke="#2a2118" stroke-width="9" stroke-linecap="round"/>
  <path class="arrow" d="M120 26 L100 46 L126 58 Z" fill="#2a2118" stroke="#2a2118" stroke-width="5" stroke-linejoin="round"/>
  <g class="phone">
    <rect x="98" y="40" width="124" height="220" rx="24" fill="#2a2118"/>
    <rect x="108" y="58" width="104" height="184" rx="12" fill="#bfe3f5"/>
    <path d="M108 170 Q 135 158 160 166 T 212 160 V 230 a12 12 0 0 1 -12 12 H 120 a12 12 0 0 1 -12 -12 Z" fill="#e3c286"/>
    <path d="M118 196 q12 -6 24 0" stroke="#c99d5a" stroke-width="4" fill="none" stroke-linecap="round"/>
    <path d="M176 214 q10 -5 20 0" stroke="#c99d5a" stroke-width="4" fill="none" stroke-linecap="round"/>
    <g stroke="#2a2118" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round">
      <rect x="132" y="178" width="40" height="13" rx="6.5" fill="#4a4038"/>
      <circle cx="140" cy="184.5" r="3" fill="#8a7a6a"/><circle cx="164" cy="184.5" r="3" fill="#8a7a6a"/>
      <rect x="136" y="160" width="28" height="19" rx="4" fill="#ffc21a"/>
      <rect x="148" y="150" width="15" height="14" rx="3" fill="#ffc21a"/>
      <rect x="151" y="153" width="9" height="8" rx="1.5" fill="#bfe3f5"/>
      <path d="M163 163 L182 146 L194 166" fill="none"/>
      <path d="M190 162 l10 8 -9 5 z" fill="#8a7a6a"/>
      <circle class="beacon" cx="155" cy="146" r="4.5" fill="#ffb21f"/>
    </g>
    <circle cx="160" cy="49" r="3.5" fill="#5a4c40"/>
  </g>
</svg>`;

export class TurnMe {
  constructor(onChange) {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    // index.html shows its own copy from the first moment (before the game has loaded): take it over if it is there
    let el = document.querySelector ? document.querySelector('.turnme') : null;
    if (!el) { el = document.createElement('div'); el.className = 'turnme'; el.innerHTML = SVG + '<p>Turn sideways to play</p>'; document.body.appendChild(el); }
    el.classList.remove('early');
    this.el = el;
    for (const t of ['pointerdown', 'touchstart', 'wheel']) el.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
    this.on = false;
    const check = () => this.check();
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', () => setTimeout(check, 250));
    // the first check runs before the game loop exists, so it sets the picture without calling back;
    // the caller reads turnMe.on once it is built
    this.check();
    this.onChange = onChange;
  }

  // phones only: a small screen standing taller than it is wide. Tablets (shorter side 600 px or more) play either way.
  // A narrow desktop window with a mouse is left alone.
  static wants(w, h) {
    const touch = typeof matchMedia !== 'function' || matchMedia('(pointer: coarse)').matches;
    return touch && h > w * 1.1 && Math.min(w, h) < 600;
  }

  check() {
    const on = TurnMe.wants(window.innerWidth, window.innerHeight);
    if (on === this.on) return;
    this.on = on;
    this.el.classList.toggle('on', on);
    if (this.onChange) this.onChange(on);
  }
}
