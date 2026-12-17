// Little picture cursors, so the mouse pointer shows what will happen where you click:
// a hand tool (shovel, the hand that picks things up, bucket, watering can) or the job of the selected machine.
// Also used as the icons on the tool bar.

const O = '#2a2118';
// cursors are drawn at CUR px (about twice the usual size, so they are easy to spot); browsers allow up to 128
const CUR = 64;
const svg = (body, hx, hy) => {
  const g = `<g stroke="${O}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">${body}</g>`;
  const s = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">${g}</svg>`;
  const big = `<svg xmlns="http://www.w3.org/2000/svg" width="${CUR}" height="${CUR}" viewBox="0 0 32 32">${g}</svg>`;
  const k = CUR / 32;
  return { url: 'data:image/svg+xml,' + encodeURIComponent(big), hx: Math.min(CUR - 1, Math.round(hx * k)), hy: Math.min(CUR - 1, Math.round(hy * k)), svg: s };
};

export const ICONS = {
  // hand tools
  shovel: svg(`<path d="M29 3 L13.5 18.5" stroke-width="5"/><path d="M29 3 L13.5 18.5" stroke="#c08a50" stroke-width="2.6"/>
    <rect x="25.5" y="1" width="6" height="4" rx="1.5" transform="rotate(45 28.5 3)" fill="#f5b335"/>
    <path d="M14.5 13.8 L18.2 17.5 L11 26.5 Q6 31 2 30 Q1 26 5.5 21 Z" fill="#9aa3ab"/>
    <path d="M12.5 19.5 L6.5 25.5" stroke="#d7dde2" stroke-width="1.4"/>`, 2, 30),
  // the hand: open, ready to pick something up (the palm's middle is the hot spot)
  push: svg(`<path d="M7 27 Q3 21 6 15 L8.5 10 Q10 8 11.5 10 L12 15 L12.5 5.5 Q14 3.5 15.5 5.5 L16 14 L16.8 4 Q18.3 2 19.8 4 L20 14 L21.5 6.5 Q23 4.8 24.5 6.8 L24 17 Q26.5 13.5 28.8 14.5 Q30.2 16 28.3 19 L23.5 26.5 Q20.5 30.5 15 30.5 Q10 30.5 7 27 Z" fill="#ffd9b0"/>
    <path d="M12 15 L12 18 M16 14 L16 17.5 M20 14 L20 17.5" stroke="#d99a6c" stroke-width="1.2"/>`, 16, 20),
  // the hand holding something: a closed fist with a grey pebble in its grip (the pebble is the hot spot)
  grab: svg(`<path d="M8.5 30 Q8 23 16 22.5 Q24 23 23.5 30 Z" fill="#a3a7ab"/><path d="M12 26 Q13.5 24.5 15.5 24.5" fill="none" stroke="#e6e8ea" stroke-width="1.2"/>
    <path d="M6 13 Q6 7 11.5 7 L22 7 Q27.5 7 27.5 12.5 L27.5 19 Q27.5 24.5 22 24.5 L11.5 24.5 Q6 24.5 6 19 Z" fill="#ffd9b0"/>
    <path d="M11.5 7.5 L11.5 13 M16.5 7.5 L16.5 13 M21.8 7.5 L21.8 13" stroke="#d99a6c" stroke-width="1.3"/>
    <path d="M6.5 15 Q2.5 16 4 20.5 Q7 23.5 12.5 21" fill="#ffd9b0"/>`, 16, 27),
  bucket: svg(`<path d="M7 11 L25 11 L22.5 29 L9.5 29 Z" fill="#f5b335"/><path d="M8 15 L24 15" stroke="#d99a00" stroke-width="1.2"/>
    <path d="M7 11 Q16 -2 25 11" fill="none"/><ellipse cx="16" cy="11" rx="9" ry="2.6" fill="#e3c286"/>
    <circle cx="11" cy="7" r="1.6" fill="#e3c286"/><circle cx="20" cy="5.5" r="1.2" fill="#e3c286"/>`, 16, 30),
  water: svg(`<path d="M5 14 L19 14 L18 28 L6 28 Z" fill="#5aa9e6"/><path d="M19 17 L28 8" stroke-width="3"/><path d="M19 17 L28 8" stroke="#5aa9e6" stroke-width="1.4"/>
    <path d="M7 14 Q12 6 17 14" fill="none"/><circle cx="29" cy="12" r="1.3" fill="#9fd3f5"/><circle cx="27.5" cy="16" r="1.3" fill="#9fd3f5"/><circle cx="30.5" cy="17" r="1.1" fill="#9fd3f5"/>`, 29, 15),
  // machine jobs
  dig: svg(`<path d="M3 5 L17 5 L20 9" fill="none" stroke-width="3"/><path d="M3 5 L17 5 L20 9" fill="none" stroke="#f2b705" stroke-width="1.6"/>
    <path d="M14 9 Q26 8 28 18 L22 24 L16 24 Q12 18 14 9 Z" fill="#f2b705"/><path d="M16 24 L15 28 M19 24 L18.5 28.5 M22 24 L22 28" stroke-width="2"/>`, 18, 29),
  push2: svg(`<path d="M3 8 Q8 16 3 26 L22 26 Q17 16 22 8 Z" fill="#f2b705"/><path d="M22 17 L30 17" stroke-width="3"/>
    <path d="M1 29 Q7 24 13 29 Q19 24 25 29" fill="#e3c286"/>`, 3, 27),
  grade: svg(`<path d="M2 24 L26 16 L28 20 L4 28 Z" fill="#f2b705"/><path d="M15 20 L18 8 L28 8" fill="none" stroke-width="2.6"/>
    <path d="M1 31 L31 31" stroke="#c9a877" stroke-width="2"/>`, 4, 28),
  scoop: svg(`<path d="M3 12 L22 12 Q30 14 29 26 L8 26 Q3 22 3 12 Z" fill="#f2b705"/><path d="M8 26 L5 30 L28 30 L29 26" fill="#9aa3ab"/>
    <ellipse cx="15" cy="12" rx="10" ry="3" fill="#e3c286"/>`, 16, 30),
  haul: svg(`<path d="M2 8 L20 8 L22 20 L2 20 Z" fill="#f2b705"/><path d="M22 12 L28 12 L30 18 L30 20 L22 20 Z" fill="#f2b705"/>
    <ellipse cx="11" cy="8" rx="8" ry="3" fill="#e3c286"/><circle cx="7" cy="23" r="3.4" fill="#3a3e45"/><circle cx="25" cy="23" r="3.4" fill="#3a3e45"/>
    <path d="M4 30 L28 30" stroke="#c9a877" stroke-width="2"/>`, 16, 30),
  pour: svg(`<path d="M4 6 L20 3 L24 17 L8 20 Z" fill="#ee7a22"/><path d="M6 9 L21 7 M7 14 L23 11" stroke="#f1efe8" stroke-width="1.4"/>
    <path d="M22 16 L26 24" stroke-width="3"/><path d="M24 25 Q25 29 27 30" fill="none" stroke="#a08a66" stroke-width="3"/>`, 27, 30),
  roll: svg(`<rect x="2" y="12" width="20" height="14" rx="7" fill="#d7dce3"/><path d="M22 19 L29 13 L29 26" fill="none" stroke-width="2.6"/>
    <path d="M1 30 L31 30" stroke="#c9a877" stroke-width="2"/>`, 12, 29),
  spray: svg(`<rect x="3" y="6" width="18" height="12" rx="5" fill="#3d86c6"/><path d="M21 12 L26 12" stroke-width="2.4"/>
    <circle cx="26" cy="19" r="1.6" fill="#9fd3f5"/><circle cx="22" cy="23" r="1.6" fill="#9fd3f5"/><circle cx="28" cy="25" r="1.6" fill="#9fd3f5"/><circle cx="24" cy="28.5" r="1.4" fill="#9fd3f5"/>`, 25, 30),
  // the crane's hook: a striped hook block on its cable, the hook's point is the hot spot
  lift: svg(`<path d="M16 1 L16 9" stroke-width="2"/><rect x="11" y="9" width="10" height="8" rx="1.5" fill="#d8402f"/>
    <path d="M11.6 13 L20.4 13" stroke="#ffffff" stroke-width="2"/>
    <path d="M16 17 L16 21 Q16 28 21.5 28 Q26 28 26 22.5" fill="none" stroke-width="4.6"/>
    <path d="M16 17 L16 21 Q16 28 21.5 28 Q26 28 26 22.5" fill="none" stroke="#c9d0d6" stroke-width="2.4"/>
    <path d="M16.5 20.5 L25.5 22.5" stroke="#ffc21a" stroke-width="1.6"/>`, 21, 29),
  // the flatbed: a flat orange deck carrying a grey rock, the deck's back corner is the hot spot
  carry: svg(`<path d="M2 18 L22 18 L22 22 L2 22 Z" fill="#ee7a22"/><path d="M20 18 L20 9 L22.5 9 L22.5 18" fill="#ee7a22"/>
    <path d="M5 18 Q5 10 11 10 Q17 10 17 18 Z" fill="#a3a7ab"/><path d="M8 13.5 Q9.5 12 11.5 12" fill="none" stroke="#e6e8ea" stroke-width="1.3"/>
    <circle cx="7" cy="25" r="3.2" fill="#3a3e45"/><circle cx="18" cy="25" r="3.2" fill="#3a3e45"/>
    <path d="M22.5 14 L29 14 L30 22 L22.5 22 Z" fill="#f2b705"/><path d="M4 30 L28 30" stroke="#c9a877" stroke-width="2"/>`, 3, 29),
  // the log truck: two logs on a bunk between orange stakes, the bunk's corner is the hot spot
  logs: svg(`<path d="M4 9 L4 25 M28 9 L28 25" stroke-width="3.4"/><path d="M4 9 L4 25 M28 9 L28 25" stroke="#ee7a22" stroke-width="1.8"/>
    <rect x="5" y="17" width="22" height="7" rx="3.5" fill="#b07a46"/><rect x="7" y="10" width="18" height="7" rx="3.5" fill="#c08a50"/>
    <circle cx="8.5" cy="20.5" r="2.2" fill="#e8c58a" stroke-width="1.2"/><circle cx="10.5" cy="13.5" r="2.2" fill="#e8c58a" stroke-width="1.2"/>
    <path d="M2 26 L30 26" stroke-width="2.6"/><path d="M4 30 L28 30" stroke="#c9a877" stroke-width="2"/>`, 3, 29),
  // the rock breaker: the black hammer's chisel tapping a cracked grey rock (the chisel's tip is the hot spot)
  break: svg(`<rect x="11" y="1.5" width="9" height="13" rx="2" fill="#3a3e45"/><path d="M11 5 L20 5" stroke="#c8452f" stroke-width="2"/>
    <path d="M15.5 14.5 L15.5 20" stroke-width="3.6"/><path d="M15.5 14.5 L15.5 20" stroke="#d7dce3" stroke-width="1.8"/>
    <path d="M3 30 Q2 22 9 21 L22 21 Q30 22 29 30 Z" fill="#a3a7ab"/><path d="M15.5 21 L14 25 L17 27 L15.5 30" fill="none" stroke-width="1.4"/>
    <path d="M9 18 L7 16 M22 18 L24 16 M12 17 L11 14.5" stroke="#c9a877" stroke-width="1.4"/>`, 15, 21),
  // the snowplow: a big angled blade rolling a ridge of snow (or sand) off its end; the blade's edge is the hot spot
  plow: svg(`<path d="M3 26 Q9 21 7 9 L19 4 Q21 16 15 25 Z" fill="#f2b705"/><path d="M5 26 L16 25" stroke="#d7dce3" stroke-width="2.2"/>
    <path d="M10 12 L14 10.5" stroke="#d99a00" stroke-width="1.4"/>
    <path d="M17 29 Q19 20 24 20 Q30 21 30 29 Z" fill="#f4f8fb"/><path d="M21 23 Q23 21.5 25 22" fill="none" stroke="#c5d6e2" stroke-width="1.2"/>
    <path d="M3 30 L29 30" stroke="#c9a877" stroke-width="2"/>`, 5, 27),
  // over a machine: a hard hat inside the orange pick-me corners of the selection box (the hot spot is the middle)
  pick: svg(`<path d="M2 9 L2 2 L9 2 M23 2 L30 2 L30 9 M30 23 L30 30 L23 30 M9 30 L2 30 L2 23" fill="none" stroke-width="4.4"/>
    <path d="M2 9 L2 2 L9 2 M23 2 L30 2 L30 9 M30 23 L30 30 L23 30 M9 30 L2 30 L2 23" fill="none" stroke="#ff9a1f" stroke-width="2.4"/>
    <path d="M7.5 20 Q7.5 9.5 16 9.5 Q24.5 9.5 24.5 20 Z" fill="#ffc21a"/><path d="M14 9.8 L14 19.5 M18 9.8 L18 19.5" stroke="#d99a00" stroke-width="1.3"/>
    <path d="M5.5 20 L26.5 20 Q27.5 23 26 23.2 L6 23.2 Q4.5 23 5.5 20 Z" fill="#ffd34d"/>
    <path d="M11 13.5 Q12 11.8 13.5 11.5" fill="none" stroke="#fff6cf" stroke-width="1.4"/>`, 16, 16),
};
ICONS.push_machine = ICONS.push2;
// "not here": the picked machine can't work this ground (the feller buncher away from trees, the rock breaker away
// from rock). A round red sign with a bar across it, the middle is the hot spot.
ICONS.no = svg(`<circle cx="16" cy="16" r="12.5" fill="#ffffff" stroke-width="2"/>
  <circle cx="16" cy="16" r="10.2" fill="none" stroke="#d8402f" stroke-width="3.6"/>
  <path d="M9 23 L23 9" stroke="#d8402f" stroke-width="3.6"/>`, 16, 16);
// the tower crane, over something its hook can pick up (Eddie: "change icon from the 'no' to a crane icon if it can
// hook up"): a yellow lattice mast and jib, the trolley's cable down to a red hook over a grey rock; the hook is the hot spot
ICONS.crane = svg(`<path d="M7 30 L7 6 M11 30 L11 6" stroke-width="2.4"/><path d="M7 30 L7 6 M11 30 L11 6" stroke="#f2b705" stroke-width="1.2"/>
  <path d="M7 26 L11 22 L7 18 L11 14 L7 10 L11 6" fill="none" stroke="#d99a00" stroke-width="1"/>
  <path d="M2 6 L30 6 L30 9 L2 9 Z" fill="#f2b705"/><path d="M9 6 L9 2 L13 6" fill="none" stroke-width="1.4"/>
  <rect x="2" y="9" width="4" height="4" fill="#7b8088"/><rect x="21" y="9" width="4" height="2.4" fill="#3a3e45"/>
  <path d="M23 11.4 L23 19" stroke-width="1.2"/><rect x="21" y="18.5" width="4" height="3.4" rx="0.8" fill="#d8402f"/>
  <path d="M23 22 L23 23.5 Q23 26 25.2 26 Q27 26 27 24" fill="none" stroke-width="2.2"/>
  <path d="M18 31 Q18 26.5 23.5 26.5 Q29 26.5 29 31 Z" fill="#a3a7ab"/>`, 23, 25);
// placing a quick-build scene (buildjob.js): its own picture, no words. A see-through green plan tile seen from the
// game's angle with a little hill and pond on it, and four arrows out of its corners for "move me about"; the
// middle of the tile is the hot spot, the same spot the plan follows
ICONS.place = svg(`<path d="M16 7.5 L28.5 16 L16 24.5 L3.5 16 Z" fill="#8fd16a" fill-opacity="0.6" stroke-dasharray="2.6 1.8"/>
  <path d="M8.5 17 Q12 11.5 15.5 17 Z" fill="#c9965a" stroke-width="1.2"/>
  <ellipse cx="19.5" cy="17.6" rx="4" ry="2" fill="#5fb3e6" stroke-width="1.2"/>
  <path d="M16 0.8 L13.6 3.6 L18.4 3.6 Z M16 31.2 L13.6 28.4 L18.4 28.4 Z M0.8 16 L3.6 13.6 L3.6 18.4 Z M31.2 16 L28.4 13.6 L28.4 18.4 Z"
    fill="#ffffff" stroke-width="1.3"/>`, 16, 16);
// job ring jobs (jobring.js): bring sand and drop it here, tip the load here, put the sand in a truck
ICONS.fill = svg(`<path d="M3 30 Q9 19 16 19 Q23 19 29 30 Z" fill="#e3c286"/><path d="M16 2 L16 12" stroke-width="4.2"/>
  <path d="M16 2 L16 12" stroke="#5ea53f" stroke-width="2.2"/><path d="M10.5 10 L16 16.5 L21.5 10 Z" fill="#5ea53f"/>
  <circle cx="9" cy="15" r="1.3" fill="#e3c286"/><circle cx="23.5" cy="14" r="1.3" fill="#e3c286"/>`, 16, 29);
ICONS.dump = svg(`<path d="M4 4 L22 10 L19 22 L3 16 Z" fill="#c8452f"/><path d="M19 22 L24 27" stroke-width="2.4"/>
  <path d="M14 30 Q18 21 23 21 Q28 21 31 30 Z" fill="#e3c286"/><circle cx="21" cy="17" r="1.4" fill="#e3c286"/><circle cx="24" cy="19" r="1.2" fill="#e3c286"/>`, 22, 29);
ICONS.load = svg(`<path d="M4 18 L28 18 L26 28 L6 28 Z" fill="#c8452f"/><ellipse cx="16" cy="18" rx="10" ry="2.6" fill="#e3c286"/>
  <path d="M9 3 L22 3 Q25 8 21 12 L11 12 Q7 8 9 3 Z" fill="#f2b705"/>
  <circle cx="14" cy="15" r="1.3" fill="#e3c286"/><circle cx="18" cy="14.5" r="1.2" fill="#e3c286"/>`, 16, 29);

export function cursorFor(id) {
  const c = ICONS[id] || ICONS.shovel;
  return `url("${c.url}") ${c.hx} ${c.hy}, crosshair`;
}

// which cursor a machine's job uses
export function machineCursorId(action) {
  return { dig: 'dig', push: 'push2', grade: 'grade', scoop: 'scoop', haul: 'haul', pour: 'pour', roll: 'roll', spray: 'spray', lift: 'lift', carry: 'carry', logs: 'logs', fell: 'logs', break: 'break', plow: 'plow' }[action] || 'dig';
}
