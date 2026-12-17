// The happy "time to stop" picture that fades in once the sun has set: a smiling, sleepy moon with a few soft stars
// and a little digger tucked up asleep, with z's drifting up. No words (the twins can't read yet), nothing flashing,
// and it never catches a finger, so the parent corner still works underneath.

const CSS = `
.goodnight { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; z-index: 11;
  pointer-events: none; opacity: 0; transition: opacity 2.4s ease; }
.goodnight.on { opacity: 1; }
.goodnight[hidden] { display: none; }
.goodnight .glow { position: absolute; width: min(70vmin, 520px); height: min(70vmin, 520px); border-radius: 50%;
  background: radial-gradient(circle, rgba(255,236,170,.38) 0%, rgba(255,214,140,.16) 45%, rgba(255,214,140,0) 70%); }
.goodnight svg { position: relative; width: min(52vmin, 380px); height: auto; overflow: visible;
  filter: drop-shadow(0 6px 10px rgba(20,20,60,.35)); }
.goodnight .bob { animation: gn-bob 5s ease-in-out infinite; transform-origin: 50% 50%; }
.goodnight .star { animation: gn-twinkle 3.2s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
.goodnight .star.b { animation-delay: -1.1s; } .goodnight .star.c { animation-delay: -2.2s; }
.goodnight .z { opacity: 0; animation: gn-z 4.5s ease-in-out infinite; }
.goodnight .z.b { animation-delay: -1.5s; } .goodnight .z.c { animation-delay: -3s; }
@keyframes gn-bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
@keyframes gn-twinkle { 0%, 100% { opacity: .55; transform: scale(.85); } 50% { opacity: 1; transform: scale(1.05); } }
@keyframes gn-z { 0% { opacity: 0; transform: translate(0, 0); } 20% { opacity: .95; } 100% { opacity: 0; transform: translate(14px, -46px); } }
@media (prefers-reduced-motion: reduce) { .goodnight .bob, .goodnight .star, .goodnight .z { animation: none; opacity: 1; } }
`;

const SVG = `<svg viewBox="0 0 300 300" aria-hidden="true">
  <g class="stars">
    <path class="star" d="M48 58 l5 11 12 2 -9 8 2 12 -10 -6 -10 6 2 -12 -9 -8 12 -2z" fill="#fff3b0"/>
    <path class="star b" d="M250 40 l4 8 9 1.5 -6.5 6 1.5 9 -8 -4.5 -8 4.5 1.5 -9 -6.5 -6 9 -1.5z" fill="#fff3b0"/>
    <path class="star c" d="M262 150 l3.5 7 8 1.2 -5.8 5.3 1.4 8 -7.1 -4 -7.1 4 1.4 -8 -5.8 -5.3 8 -1.2z" fill="#fff3b0"/>
  </g>
  <defs><mask id="gn-crescent"><rect width="300" height="300" fill="#fff"/><circle cx="168" cy="92" r="66" fill="#000"/></mask></defs>
  <g class="bob">
    <!-- a smiling crescent moon, eyes closed, rosy cheek -->
    <g mask="url(#gn-crescent)">
      <circle cx="128" cy="120" r="80" fill="#e8a92e"/>
      <circle cx="128" cy="120" r="75" fill="#ffd95a"/>
    </g>
    <path d="M66 118 q9 8 18 1" fill="none" stroke="#7a4a12" stroke-width="5" stroke-linecap="round"/>
    <path d="M78 160 q14 12 30 4" fill="none" stroke="#7a4a12" stroke-width="5.5" stroke-linecap="round"/>
    <ellipse cx="72" cy="140" rx="9" ry="6" fill="#ff9e8a" opacity=".8"/>
  </g>
  <!-- a little digger fast asleep: boom folded down, bucket resting on the ground -->
  <g transform="translate(92 214)">
    <ellipse cx="58" cy="62" rx="74" ry="8" fill="#2a2440" opacity=".35"/>
    <rect x="4" y="40" width="96" height="20" rx="10" fill="#3a3e45"/>
    <circle cx="16" cy="50" r="6" fill="#6b717b"/><circle cx="52" cy="50" r="6" fill="#6b717b"/><circle cx="88" cy="50" r="6" fill="#6b717b"/>
    <rect x="14" y="16" width="70" height="26" rx="6" fill="#f2b705" stroke="#c98d00" stroke-width="3"/>
    <rect x="52" y="0" width="30" height="28" rx="5" fill="#f2b705" stroke="#c98d00" stroke-width="3"/>
    <rect x="58" y="5" width="19" height="13" rx="3" fill="#bfe2f2"/>
    <path d="M62 13 q4 3 8 0" fill="none" stroke="#33404d" stroke-width="2.5" stroke-linecap="round"/>
    <path d="M18 22 L-22 34 L-34 58" fill="none" stroke="#f2b705" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M18 22 L-22 34 L-34 58" fill="none" stroke="#c98d00" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity=".6"/>
    <path d="M-48 52 q14 -12 28 0 l-3 10 h-22z" fill="#3a3e45"/>
    <rect x="66" y="-8" width="9" height="9" rx="2" fill="#f5a531" opacity=".55"/>
  </g>
  <text class="z" x="190" y="206" font-family="Arial Rounded MT Bold, Arial, sans-serif" font-weight="800" font-size="24" fill="#fff">z</text>
  <text class="z b" x="200" y="200" font-family="Arial Rounded MT Bold, Arial, sans-serif" font-weight="800" font-size="30" fill="#fff">z</text>
  <text class="z c" x="212" y="194" font-family="Arial Rounded MT Bold, Arial, sans-serif" font-weight="800" font-size="36" fill="#fff">z</text>
</svg>`;

export class Goodnight {
  constructor() {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const el = this.el = document.createElement('div');
    el.className = 'goodnight'; el.hidden = true;
    el.setAttribute('role', 'img'); el.setAttribute('aria-label', 'All done for today. Time to stop.');
    el.innerHTML = '<div class="glow"></div>' + SVG;
    document.body.appendChild(el);
    this.timer = null;
  }
  // fades in a moment after the last light goes, so the sunset itself is seen first
  show(delay = 1500) {
    clearTimeout(this.timer);
    this.el.hidden = false;
    this.timer = setTimeout(() => this.el.classList.add('on'), delay);
  }
  hide() {
    clearTimeout(this.timer);
    this.el.classList.remove('on');
    this.timer = setTimeout(() => { this.el.hidden = true; }, 2500);
  }
}
