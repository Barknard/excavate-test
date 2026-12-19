// Toy-box pictures for the tool tray: a side view of each machine (each one different, so little ones can point
// at "the roller" or "the mixer"), and bright hand tools. Drawn in a 64 x 64 box with a chunky dark outline,
// like a picture book. The cursors (cursors.js) stay small and simple; these are only for the buttons.

const O = '#2a2118';
const Y = '#f6b616', YD = '#d48a06', YL = '#ffd863';
const GLASS = '#a8dcf7', TYRE = '#34383e', HUB = '#c3cad1', STEEL = '#8f989f', SAND = '#e8c58a', SANDD = '#c99d5a';

const wrap = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><g stroke="${O}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">${body}</g></svg>`;
const wheel = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${TYRE}"/><circle cx="${x}" cy="${y}" r="${(r * 0.48).toFixed(1)}" fill="${HUB}"/>`
  + `<circle cx="${x}" cy="${y}" r="${(r * 0.14).toFixed(1)}" fill="${O}" stroke="none"/>`;
const beacon = (x, y) => `<rect x="${x - 3}" y="${y - 5}" width="6" height="5" rx="2" fill="#ff8f1f"/><path d="M${x - 1.2} ${y - 3.6} L${x - 1.2} ${y - 1.6}" stroke="#ffe3b0" stroke-width="1.2"/>`;
// a window with a little shine
const glass = (d) => `<path d="${d}" fill="${GLASS}"/>`;
const shine = (x1, y1, x2, y2) => `<path d="M${x1} ${y1} L${x2} ${y2}" stroke="#ffffff" stroke-width="1.8" opacity=".9"/>`;
const track = (x0, x1, y0, y1) => {
  const r = (y1 - y0) / 2;
  let s = `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="${r}" fill="${TYRE}"/>`;
  for (let x = x0 + r; x <= x1 - r + 0.1; x += (x1 - x0 - 2 * r) / 3) s += `<circle cx="${x.toFixed(1)}" cy="${(y0 + r).toFixed(1)}" r="${(r * 0.5).toFixed(1)}" fill="${HUB}" stroke-width="1.6"/>`;
  return s;
};

// the dump truck, its bed in the given paint (four trucks, four bed colours: see the painted trays below TRAY)
const dumpIcon = (bed, bedDk) => wrap(`
    <path d="M2 16 L36 20 L36 38 L6 38 Q3 32 2 16 Z" fill="${bed}"/>
    <path d="M8 22 L8 34 M15 22.5 L15 35 M22 23 L22 35.5 M29 23.5 L29 36" stroke="${bedDk}" stroke-width="1.6"/>
    <path d="M3 17 Q12 6 20 11 Q28 6 35 19 Z" fill="${SAND}" stroke="${SANDD}" stroke-width="1.8"/>
    <circle cx="12" cy="13.5" r="1.2" fill="${SANDD}" stroke="none"/><circle cx="25" cy="13" r="1.2" fill="${SANDD}" stroke="none"/>
    <path d="M36 20 L36 12 L40 12 L40 20" fill="${bed}"/>
    <path d="M39 42 L39 19 Q39 16 42 16 L52 16 Q56 16 58 22 L61 30 L61 42 Z" fill="${Y}"/>
    ${glass('M43 19.5 L51.5 19.5 Q54 19.5 55 22 L57 29 L43 29 Z')}${shine(46, 21.5, 44.5, 27)}
    ${beacon(48, 16)}
    <rect x="57" y="35" width="5" height="3" rx="1" fill="#fff1a8"/>
    <path d="M2 40 L62 40" stroke-width="3.2"/>
    ${wheel(13, 47, 8)}${wheel(30, 47, 8)}${wheel(51, 47, 8)}`);

export const TRAY = {
  // ---------------------------------------------------------------- machines
  excavator: wrap(`
    ${track(5, 41, 45, 57)}
    <path d="M7 45 L9 38 L37 38 L39 45 Z" fill="${YD}"/>
    <rect x="6" y="27" width="31" height="12" rx="3" fill="${Y}"/>
    <path d="M6 30 L6 38 L12 38 L12 27 Q7 27 6 30 Z" fill="${YD}"/>
    <path d="M19 27 L19 13 Q19 11 21 11 L32 11 Q35 11 36 14 L37 27 Z" fill="${Y}"/>
    ${glass('M22 14 L31.5 14 Q33.5 14 34 16 L34.6 25 L22 25 Z')}${shine(25, 16, 23.5, 22)}
    ${beacon(26, 11)}
    <path d="M33 31 L46 10 L52 13 L39 34 Z" fill="${Y}"/><path d="M36 30 L47 12.5" stroke="${YL}" stroke-width="1.6"/>
    <path d="M47 10 L57 28 L53.5 30 L44.5 15 Z" fill="${Y}"/>
    <path d="M40 22 L48 16" stroke="${STEEL}" stroke-width="3"/><path d="M40 22 L48 16" stroke="${O}" stroke-width="1"/>
    <path d="M50 28 Q62 27 60 41 L51 45 Q46 38 50 28 Z" fill="${Y}"/>
    <path d="M51 45 L49 49 M54.5 43.5 L54 48 M58 42 L59 46" stroke-width="2.6"/>
    <circle cx="35.5" cy="32.5" r="2" fill="${HUB}"/>`),

  bulldozer: wrap(`
    ${track(4, 42, 44, 57)}
    <rect x="8" y="30" width="30" height="14" rx="3" fill="${Y}"/>
    <path d="M10 30 L10 13 Q10 11 12 11 L26 11 Q28 11 28 13 L28 30 Z" fill="${Y}"/>
    ${glass('M13 14 L25 14 L25 27 L13 27 Z')}${shine(16, 16, 14.5, 24)}
    <path d="M8 13 L30 13" stroke-width="3"/>${beacon(19, 11)}
    <rect x="31" y="20" width="3.5" height="11" rx="1.2" fill="${STEEL}"/>
    <path d="M31 21 Q33 17 35 20" fill="none" stroke="${O}" stroke-width="1.4"/>
    <path d="M38 36 L48 33 M38 42 L48 44" stroke="${STEEL}" stroke-width="4"/><path d="M38 36 L48 33 M38 42 L48 44" stroke="${O}" stroke-width="1"/>
    <path d="M47 24 Q56 26 55 40 Q55 52 59 57 L45 57 Q49 46 47 24 Z" fill="${Y}"/>
    <path d="M50 28 Q53 36 51 50" fill="none" stroke="${YL}" stroke-width="1.6"/>
    <path d="M45 57 L59 57" stroke="${STEEL}" stroke-width="3"/>
    <path d="M58 57 Q62 52 61 47 Q64 52 62 57 Z" fill="${SAND}" stroke="${SANDD}" stroke-width="1.4"/>`),

  loader: wrap(`
    <path d="M5 44 L5 30 Q5 27 8 27 L32 27 L35 44 Z" fill="${Y}"/>
    <path d="M5 30 L11 30 L11 42 L5 42 Z" fill="${YD}"/>
    <path d="M13 27 L13 11 Q13 9 15 9 L27 9 Q29 9 29 11 L30 27 Z" fill="${Y}"/>
    ${glass('M16 12 L26.5 12 L27 24 L16 24 Z')}${shine(19, 14, 17.5, 21)}
    ${beacon(21, 9)}
    <path d="M30 32 L44 22 L48 27 L34 37 Z" fill="${Y}"/><path d="M32 33 L44 24.5" stroke="${YL}" stroke-width="1.6"/>
    <path d="M44 15 L61 16 Q62 28 58 38 L42 37 Q40 26 44 15 Z" fill="${Y}"/>
    <path d="M46 18 L58 19" stroke="${YL}" stroke-width="1.6"/>
    <path d="M42 37 L58 38 L61 41 L40 40 Z" fill="${STEEL}"/>
    <path d="M45 16 Q52 10 59 16" fill="${SAND}" stroke="${SANDD}" stroke-width="1.6"/>
    ${wheel(15, 47, 10)}${wheel(43, 47, 10)}`),

  backhoe: wrap(`
    <path d="M14 42 L14 31 Q14 28 17 28 L46 28 L50 42 Z" fill="${Y}"/>
    <path d="M18 28 L18 12 Q18 10 20 10 L33 10 Q35 10 35 12 L36 28 Z" fill="${Y}"/>
    ${glass('M21 13 L32.5 13 L33 25 L21 25 Z')}${shine(24, 15, 22.5, 22)}
    ${beacon(27, 10)}
    <path d="M48 32 L55 29 L57 33 L50 36 Z" fill="${Y}"/>
    <path d="M53 25 L63 26 Q63 34 60 39 L52 38 Q51 31 53 25 Z" fill="${Y}"/>
    <path d="M52 38 L60 39" stroke="${STEEL}" stroke-width="2.6"/>
    <path d="M16 32 L8 10 L3 13 L11 34 Z" fill="${Y}"/><path d="M13 31 L7 13" stroke="${YL}" stroke-width="1.6"/>
    <path d="M8 10 L4 30 L8 31 L11 13 Z" fill="${Y}"/>
    <path d="M2 28 Q0 38 7 40 L11 34 Q8 30 2 28 Z" fill="${Y}"/>
    <path d="M3 39 L2 43 M6 40 L6 44" stroke-width="2.4"/>
    <path d="M12 42 L9 53 L15 53" fill="none" stroke="${STEEL}" stroke-width="3"/>
    ${wheel(26, 46, 11)}${wheel(48, 49, 8)}`),

  skidsteer: wrap(`
    <path d="M12 46 L12 22 Q12 18 16 18 L34 18 Q38 18 38 22 L40 46 Z" fill="${Y}"/>
    ${glass('M17 22 L32 22 Q34 22 34 24 L34.5 37 L17 37 Z')}
    <path d="M17 26 L34 26 M17 30 L34 30 M17 34 L34.5 34" stroke="${O}" stroke-width="1.1"/>${shine(20, 24, 19, 35)}
    <path d="M12 18 L38 18" stroke-width="3"/>${beacon(25, 18)}
    <path d="M14 39 L36 30 L48 34 L46 39 L36 36 L16 44 Z" fill="${YD}"/>
    <path d="M44 28 L59 29 Q61 38 57 46 L43 45 Q41 36 44 28 Z" fill="${Y}"/>
    <path d="M43 45 L57 46 L60 49 L41 48 Z" fill="${STEEL}"/>
    <path d="M45 29 Q51 24 57 29.5" fill="${SAND}" stroke="${SANDD}" stroke-width="1.6"/>
    ${wheel(18, 50, 7.5)}${wheel(34, 50, 7.5)}`),

  grader: wrap(`
    <path d="M3 42 L3 30 Q3 27 6 27 L22 27 L24 42 Z" fill="${Y}"/>
    <path d="M5 30 L5 39 M8.5 30 L8.5 39 M12 30 L12 39" stroke="${YD}" stroke-width="1.6"/>
    <path d="M14 27 L14 11 Q14 9 16 9 L26 9 Q28 9 28 11 L29 27 Z" fill="${Y}"/>
    ${glass('M17 12 L25.5 12 L26 24 L17 24 Z')}${shine(19.5, 14, 18.5, 21)}
    ${beacon(21, 9)}
    <path d="M24 29 L58 25 L59 31 L26 35 Z" fill="${Y}"/><path d="M28 31 L56 27.5" stroke="${YL}" stroke-width="1.6"/>
    <path d="M56 30 L56 40" stroke="${STEEL}" stroke-width="3"/>
    <path d="M36 34 L38 42 M46 32.5 L45 42" stroke="${STEEL}" stroke-width="2.6"/>
    <path d="M30 41 Q40 45 50 41 L50 46 Q40 50 30 46 Z" fill="${STEEL}"/>
    <path d="M28 52 Q40 47 52 52" fill="${SAND}" stroke="${SANDD}" stroke-width="1.4"/>
    ${wheel(8, 48, 7)}${wheel(22, 48, 7)}${wheel(55, 48, 7)}`),

  dumptruck: dumpIcon(Y, YD),

  // the flatbed: a long plank deck with a headboard, a round grey rock and a stick riding on it
  flatbed: wrap(`
    <path d="M2 33 L37 33 L37 39 L2 39 Z" fill="#ee7a22"/>
    <path d="M3 33 L36 33" stroke="#b98250" stroke-width="2.2"/>
    <path d="M32 33 L32 20 L36 20 L36 33" fill="#ee7a22"/><path d="M33 23 L35 23 M33 27 L35 27" stroke-width="1.4"/>
    <path d="M7 33 Q7 22 15 22 Q23 22 23 33 Z" fill="#a3a7ab"/><path d="M11 26 Q13 24 16 24" fill="none" stroke="#e6e8ea" stroke-width="1.8"/>
    <path d="M24 31 L31 26" stroke="#7d5230" stroke-width="3.2"/><path d="M28 28 L30 24" stroke="#7d5230" stroke-width="2"/>
    <circle cx="30.5" cy="23" r="1.8" fill="#72c04c" stroke-width="1.4"/>
    <path d="M39 42 L39 19 Q39 16 42 16 L52 16 Q56 16 58 22 L61 30 L61 42 Z" fill="${Y}"/>
    ${glass('M43 19.5 L51.5 19.5 Q54 19.5 55 22 L57 29 L43 29 Z')}${shine(46, 21.5, 44.5, 27)}
    ${beacon(48, 16)}
    <rect x="57" y="35" width="5" height="3" rx="1" fill="#fff1a8"/>
    <path d="M2 40 L62 40" stroke-width="3.2"/>
    ${wheel(13, 47, 8)}${wheel(30, 47, 8)}${wheel(51, 47, 8)}`),

  mixer: wrap(`
    <path d="M5 40 L5 37 L37 37 L37 40 Z" fill="${STEEL}"/>
    <path d="M4 31 Q3 17 17 13 L33 16 Q41 22 37 34 L22 37 Q7 38 4 31 Z" fill="#f08a2a"/>
    <path d="M10 15.5 Q18 26 16 37 M22 13.8 Q30 24 28 36 M32 16 Q38 23 36 32" fill="none" stroke="#fff4e4" stroke-width="3.4"/>
    <path d="M10 15.5 Q18 26 16 37 M22 13.8 Q30 24 28 36 M32 16 Q38 23 36 32" fill="none" stroke="${O}" stroke-width="1" opacity=".35"/>
    <path d="M4 22 L1 34 L5 35" fill="none" stroke="${STEEL}" stroke-width="3"/>
    <path d="M39 42 L39 19 Q39 16 42 16 L52 16 Q56 16 58 22 L61 30 L61 42 Z" fill="${Y}"/>
    ${glass('M43 19.5 L51.5 19.5 Q54 19.5 55 22 L57 29 L43 29 Z')}${shine(46, 21.5, 44.5, 27)}
    ${beacon(48, 16)}
    <rect x="57" y="35" width="5" height="3" rx="1" fill="#fff1a8"/>
    <path d="M2 40 L62 40" stroke-width="3.2"/>
    ${wheel(13, 47, 8)}${wheel(30, 47, 8)}${wheel(51, 47, 8)}`),

  watertruck: wrap(`
    <rect x="3" y="17" width="34" height="21" rx="9" fill="#3d8fd1"/>
    <path d="M8 21 Q20 19 32 21" fill="none" stroke="#9fd3f5" stroke-width="2"/>
    <path d="M19 24 Q15 29.5 15.5 32 Q16.5 35 19 35 Q21.5 35 22.5 32 Q23 29.5 19 24 Z" fill="#e4f4ff" stroke-width="1.6"/>
    <path d="M15 14 L23 14 L23 17 L15 17 Z" fill="${STEEL}"/>
    <path d="M4 40 L2 44" stroke="${STEEL}" stroke-width="2.6"/>
    <circle cx="2.5" cy="49" r="1.6" fill="#7cc4f2" stroke="none"/><circle cx="6" cy="52" r="1.4" fill="#7cc4f2" stroke="none"/><circle cx="1.5" cy="55" r="1.3" fill="#7cc4f2" stroke="none"/>
    <path d="M39 42 L39 19 Q39 16 42 16 L52 16 Q56 16 58 22 L61 30 L61 42 Z" fill="${Y}"/>
    ${glass('M43 19.5 L51.5 19.5 Q54 19.5 55 22 L57 29 L43 29 Z')}${shine(46, 21.5, 44.5, 27)}
    ${beacon(48, 16)}
    <rect x="57" y="35" width="5" height="3" rx="1" fill="#fff1a8"/>
    <path d="M2 40 L62 40" stroke-width="3.2"/>
    ${wheel(13, 47, 8)}${wheel(30, 47, 8)}${wheel(51, 47, 8)}`),

  padfoot: wrap(`<path fill="#e78722" d="M5 44V28H34V44ZM12 27V10H32V27Z"/><path fill="#a5dcee" d="M15 26V13H29V26Z"/>
    <circle cx="45" cy="42" r="14" fill="#686d70" stroke-width="6" stroke-dasharray="5 4"/><circle cx="45" cy="42" r="6" fill="#ffd049"/>${wheel(15,48,9)}`),
  reclaimer: wrap(`<path fill="#ef852f" d="M4 42V23H30V9H49V24H60V42Z"/><path fill="#b7e2ec" d="M33 22V12H46V22Z"/>
    <circle cx="32" cy="48" r="9" fill="#868b90" stroke-dasharray="3 2" stroke-width="5"/>${wheel(12,47,9)}${wheel(53,47,9)}`),
  mobilecrane: wrap(`<path d="M2 39h45V26h10l6 8v10H2Z" fill="#e89816"/><path fill="#a1dbec" d="M50 29h6l4 6H50Z"/><path d="M5 39V27h22v12" fill="#e24d2a"/><path d="M16 28L51 8" stroke="#222831" stroke-width="10"/><path d="M16 28L51 8" stroke="#ffbf22" stroke-width="7"/><path d="M40 14l11-6" stroke="white" stroke-width="5"/><path d="M52 8v12q0 6-4 2" stroke-width="2.4" fill="none"/>${[7,14,21,28,35,42,49,56].map(x=>wheel(x,45,3.7)).join('')}`),
  cabover: wrap(`<path fill="#078587" d="M3 38h38V17h17l4 10v17H3Z"/><path d="M46 20h10l3 10H46z" fill="#bde4fb"/><path d="M4 35h34M5 39h32" stroke="#eca537"/>${beacon(50,16)}${wheel(10,45,5)}${wheel(21,45,5)}${wheel(36,45,5)}${wheel(55,45,6)}`),
  longnose: wrap(`<path fill="#bd3b21" d="M3 37h31V18h14v11l13 3v12H3Z"/><path d="M38 21h7v9h-7z" fill="#bde4fb"/><path d="M30 34V14" stroke-width="4"/><path d="M4 35h23" stroke="#eca537"/>${beacon(40,17)}${wheel(10,45,5)}${wheel(21,45,5)}${wheel(33,45,5)}${wheel(54,45,6)}`),
  bramble: wrap(`<path d="M6 52L12 31L25 41M58 52L52 31L39 41M16 58L23 40M48 58L41 40" fill="none" stroke-width="7" stroke-linecap="round"/>
    <path d="M14 33A18 22 0 0 1 50 33Z" fill="#a5f4e7"/>
    <path d="M32 32Q14 26 22 17Q31 16 32 32Q32 12 44 15Q43 28 32 32" fill="#80c529"/>
    <rect x="10" y="30" width="44" height="16" rx="8" fill="#ff8724"/>
    <rect x="22" y="37" width="20" height="13" rx="6" fill="#293337"/>
    <path d="M27 42h2m6 0h2" stroke="#94fada" stroke-width="4"/>`),
  strata: wrap(`<path d="M5 44H59V51H5Z" fill="#ffab32"/><path d="M16 43L9 29L24 33H41L55 29L48 43Z" fill="#783dc7"/>
    <path d="M32 6L42 16L37 29H26L21 16Z" fill="#ff9226"/><ellipse cx="32" cy="19" rx="21" ry="8" transform="rotate(-27 32 19)" stroke="#149eaa" stroke-width="3" fill="none"/>
    <ellipse cx="13" cy="36" rx="10" ry="6" fill="#4dfff3"/><ellipse cx="51" cy="36" rx="10" ry="6" fill="#4dfff3"/><path d="M8 55Q31 61 56 55" stroke="#823dcc" fill="none" stroke-width="3"/>`),
  spreader: wrap(`<path fill="#159b92" d="M4 43V26H9V10H28V25H32L39 37H53V43Z"/><path fill="#b7e2ec" d="M12 23V13H25V23Z"/>
    <path fill="#8e8a7a" d="M33 20L42 12L54 15L60 21Z"/><path fill="#36bcaa" d="M30 20H61L54 36H38Z"/>${wheel(13,47,10)}${wheel(48,47,8)}`),
  roller: wrap(`
    <path d="M7 42 L7 31 Q7 28 10 28 L40 28 L42 42 Z" fill="${Y}"/>
    <path d="M10 31 L10 39 M14 31 L14 39" stroke="${YD}" stroke-width="1.6"/>
    <path d="M15 28 L15 11 M33 28 L33 11" stroke-width="3"/><path d="M15 28 L15 11 M33 28 L33 11" stroke="${STEEL}" stroke-width="1.2"/>
    <path d="M11 11 Q24 5 37 11 L37 13 L11 13 Z" fill="${Y}"/>${beacon(24, 8)}
    <rect x="19" y="20" width="9" height="8" rx="2" fill="#3a3e45"/>
    <path d="M40 32 L48 32" stroke="${STEEL}" stroke-width="4"/>
    <circle cx="47" cy="45" r="13" fill="#d5dbe1"/><circle cx="47" cy="45" r="8.5" fill="#bcc4cc" stroke-width="1.6"/>
    <circle cx="47" cy="45" r="3" fill="${Y}" stroke-width="1.6"/>
    <path d="M38 38 Q42 34 47 33" fill="none" stroke="#ffffff" stroke-width="2" opacity=".85"/>
    ${wheel(15, 49, 8)}`),

  // the site manager's pickup: white with a yellow stripe, an amber light on the roof, two cones in the bed
  pickup: wrap(`
    <path d="M8 33 L13 22 L18 33 Z M16 33 L20.5 23 L25 33 Z" fill="#ff8a1f"/>
    <path d="M12 28.5 H14.5 M19.5 28.5 H22" stroke="#ffffff" stroke-width="1.8"/>
    <path d="M3 44 L3 33 L33 33 L33 22 Q33 19 36 19 L46 19 Q49 19 51 22 L55 30 L60 32 Q62 33 62 36 L62 44 Z" fill="#f7f6f1"/>
    ${glass('M37 22.5 L45.5 22.5 Q47.5 22.5 48.6 24.5 L51.5 30 L37 30 Z')}${shine(40, 24.5, 38.6, 28.5)}
    <path d="M3 37.5 L62 37.5" stroke="${Y}" stroke-width="3.4"/><path d="M3 37.5 L62 37.5" stroke="${O}" stroke-width="0.9" opacity=".4"/>
    <path d="M33 33 L33 44" stroke-width="1.6"/>
    <rect x="35.5" y="15" width="12" height="4" rx="1.5" fill="#3a3e45"/>${beacon(41.5, 15.5)}
    <rect x="58" y="34" width="4.5" height="3" rx="1" fill="#fff1a8"/><rect x="1.5" y="34" width="3" height="3" rx="1" fill="#e0553b"/>
    <path d="M2 44 L62 44" stroke-width="3.2"/>
    ${wheel(14, 47, 7.5)}${wheel(49, 47, 7.5)}`),

  crane: wrap(`
    <rect x="9" y="54" width="22" height="6" rx="1.5" fill="#c3beb3"/>
    <rect x="16" y="19" width="8" height="35" fill="${Y}"/>
    <path d="M16 24 L24 30 L16 36 L24 42 L16 48 L24 54" fill="none" stroke-width="1.6"/>
    <path d="M20 19 L20 7 M20 7 L58 15 M20 7 L4 15" fill="none" stroke-width="1.4"/>
    <path d="M14 15 L60 15 L60 19 L14 19 Z" fill="${Y}"/>
    <path d="M26 15 L29 19 L32 15 L35 19 L38 15 L41 19 L44 15 L47 19 L50 15 L53 19 L56 15 L59 19" fill="none" stroke-width="1.3"/>
    <path d="M3 15 L16 15 L16 19 L3 19 Z" fill="${YD}"/>
    <rect x="3" y="19" width="7" height="8" rx="1" fill="#a39e94"/>
    <rect x="24" y="19" width="7" height="7" rx="1.5" fill="${Y}"/>${glass('M26 21 L30 21 L30 25 L26 25 Z')}
    ${beacon(20, 7)}
    <rect x="44" y="19" width="6" height="3" fill="${STEEL}"/>
    <path d="M47 22 L47 35" stroke-width="1.6"/>
    <rect x="43" y="35" width="8" height="7" rx="1.2" fill="#d8402f"/><path d="M43.6 38.5 L50.4 38.5" stroke="#ffffff" stroke-width="1.8"/>
    <path d="M47 42 L47 45 Q47 50 51 50 Q54 50 54 46" fill="none" stroke="${STEEL}" stroke-width="3.4"/>
    <path d="M47 42 L47 45 Q47 50 51 50 Q54 50 54 46" fill="none" stroke="${O}" stroke-width="1"/>
    <path d="M47 44.5 L53.5 46" stroke="#ffc21a" stroke-width="1.6"/>`),

  // the log truck: a green cab, a little folded crane behind it and three logs on a bunk with tall orange stakes
  logtruck: wrap(`
    <path d="M3 21 L3 37 M24 21 L24 37" stroke-width="3.6"/><path d="M3 21 L3 37 M24 21 L24 37" stroke="#ee7a22" stroke-width="2"/>
    <rect x="2" y="37" width="35" height="4" fill="#3a3e45"/>
    <rect x="5" y="30" width="18" height="7" rx="3.5" fill="#b07a46"/><rect x="8" y="23" width="15" height="7" rx="3.5" fill="#c08a50"/>
    <rect x="23" y="30" width="11" height="7" rx="3.5" fill="#a06a3c"/>
    <circle cx="8.5" cy="33.5" r="2.2" fill="#e8c58a" stroke-width="1.3"/><circle cx="11.5" cy="26.5" r="2.2" fill="#e8c58a" stroke-width="1.3"/>
    <path d="M33 37 L33 22" stroke-width="5"/><path d="M33 37 L33 22" stroke="#4e9b47" stroke-width="3"/>
    <path d="M33 22 L22 12 L12 17" fill="none" stroke-width="5"/><path d="M33 22 L22 12 L12 17" fill="none" stroke="#4e9b47" stroke-width="3"/>
    <path d="M12 17 L12 21 M9 21 Q8 25 11 26 M15 21 Q16 25 13 26" fill="none" stroke-width="2"/>
    <path d="M39 42 L39 19 Q39 16 42 16 L52 16 Q56 16 58 22 L61 30 L61 42 Z" fill="#4e9b47"/>
    ${glass('M43 19.5 L51.5 19.5 Q54 19.5 55 22 L57 29 L43 29 Z')}${shine(46, 21.5, 44.5, 27)}
    ${beacon(48, 16)}
    <rect x="57" y="35" width="5" height="3" rx="1" fill="#fff1a8"/>
    <path d="M2 41 L62 41" stroke-width="3.2"/>
    ${wheel(13, 48, 8)}${wheel(30, 48, 8)}${wheel(51, 48, 8)}`),

  // the feller buncher: a tracked yellow machine with a guarded cab, its long boom holding the felling head round a
  // green tree's trunk (the round saw under the head)
  feller: wrap(`
    ${track(2, 32, 49, 60)}
    <path d="M4 49 L6 44 L28 44 L30 49 Z" fill="${YD}"/>
    <rect x="2" y="33" width="28" height="12" rx="3" fill="${Y}"/>
    <path d="M12 33 L12 17 Q12 15 14 15 L24 15 Q27 15 28 18 L29 33 Z" fill="${Y}"/>
    ${glass('M15 18 L24 18 Q26 18 26.4 20 L27 29 L15 29 Z')}${shine(18, 20, 16.5, 26)}
    <path d="M19 18 L19 29 M23 18 L23 29" stroke="#3a3e45" stroke-width="1.4"/>
    ${beacon(19, 15)}
    <path d="M26 36 L39 13 L45 16 L32 39 Z" fill="${Y}"/><path d="M29 35 L40 15" stroke="${YL}" stroke-width="1.6"/>
    <path d="M40 13 L50 21 L47 24 L38 18 Z" fill="${Y}"/>
    <path d="M57 58 L57 30" stroke-width="6"/><path d="M57 58 L57 30" stroke="#a8743f" stroke-width="3"/>
    <path d="M57 4 L64 22 L59 22 L64 32 L50 32 L55 22 L50 22 Z" fill="#5ea53f"/>
    <rect x="44" y="24" width="9" height="24" rx="2" fill="${Y}"/><path d="M44 30 L53 30" stroke="#c8452f" stroke-width="2.2"/>
    <path d="M53 34 Q61 34 60 38 M53 42 Q61 42 60 46" fill="none" stroke-width="2.6"/>
    <path d="M42 51 L58 51" stroke-width="3.4"/><path d="M42 51 L58 51" stroke="${HUB}" stroke-width="1.6"/>`),

  // the rock breaker: a little tracked digger with a black hammer on its arm, tapping a grey rock
  rockbreaker: wrap(`
    ${track(3, 35, 47, 58)}
    <path d="M5 47 L7 41 L33 41 L35 47 Z" fill="${YD}"/>
    <rect x="3" y="31" width="29" height="11" rx="3" fill="${Y}"/>
    <path d="M14 31 L14 16 Q14 14 16 14 L26 14 Q29 14 30 17 L31 31 Z" fill="${Y}"/>
    ${glass('M17 17 L26 17 Q28 17 28.4 19 L29 28 L17 28 Z')}${shine(20, 19, 18.5, 25)}
    ${beacon(21, 14)}
    <path d="M28 34 L41 14 L47 17 L34 37 Z" fill="${Y}"/><path d="M31 33 L42 16" stroke="${YL}" stroke-width="1.6"/>
    <path d="M42 14 L52 25 L48.5 28 L40 19 Z" fill="${Y}"/>
    <rect x="46" y="25" width="9" height="15" rx="2" fill="#3a3e45"/><path d="M46 29 L55 29" stroke="#c8452f" stroke-width="2.4"/>
    <path d="M50.5 40 L50.5 46" stroke-width="4"/><path d="M50.5 40 L50.5 46" stroke="${STEEL}" stroke-width="2"/>
    <path d="M40 58 Q39 48 46 47 L56 47 Q63 48 62 58 Z" fill="#a3a7ab"/><path d="M50.5 47 L49 51 L52 54 L50.5 58" fill="none" stroke-width="1.6"/>
    <path d="M44 43 L42 41 M57 43 L59 41" stroke="#c9a877" stroke-width="1.8"/>`),

  // the snowplow: an orange cab with a big angled yellow blade in front and a salt hopper behind
  snowplow: wrap(`
    <path d="M3 24 L27 24 L21 37 L9 37 Z" fill="${STEEL}"/><path d="M4 24 L26 24" stroke-width="3"/>
    <path d="M6 22 Q15 19 24 22 L24 24 L6 24 Z" fill="#f4f8fb"/>
    <rect x="13" y="37" width="4" height="3" fill="#3a3e45"/><ellipse cx="15" cy="42" rx="6" ry="1.6" fill="#3a3e45"/>
    <circle cx="9" cy="45" r="1.2" fill="#ffffff" stroke-width="1"/><circle cx="21" cy="46" r="1.2" fill="#ffffff" stroke-width="1"/>
    <path d="M30 42 L30 19 Q30 16 33 16 L43 16 Q47 16 49 22 L51 30 L51 42 Z" fill="#ee7a22"/>
    ${glass('M34 19.5 L42.5 19.5 Q45 19.5 46 22 L48 29 L34 29 Z')}${shine(37, 21.5, 35.5, 27)}
    ${beacon(39, 16)}
    <path d="M51 36 L54 36" stroke-width="3"/>
    <path d="M53 51 Q59 45 56 27 L62 25 Q64 40 60 52 Z" fill="${Y}"/><path d="M54 51 L61 52" stroke="${STEEL}" stroke-width="2.4"/>
    <path d="M56.5 31 L60 30" stroke="${YD}" stroke-width="1.4"/>
    <path d="M58 25 L58 13" stroke-width="1.4"/><circle cx="58" cy="12" r="1.8" fill="#ee7a22" stroke-width="1.2"/>
    <path d="M2 41 L52 41" stroke-width="3.2"/>
    ${wheel(13, 48, 8)}${wheel(26, 48, 8)}${wheel(44, 48, 8)}`),

  trencher: wrap(`
    <path d="M2 56H62" stroke="#965323" stroke-width="5"/>
    ${track(3,35,39,52)}
    <path fill="#e46b21" d="M4 23H32L40 33V37H4Z"/>
    <path fill="#95d5ec" d="M12 23V8H27L32 23Z"/>
    <path d="M10 7H29M18 8V22M7 23V14" stroke="#322b25" stroke-width="4"/>
    <path d="M34 27L56 50" stroke="#292e32" stroke-width="12" stroke-linecap="round"/>
    <path d="M34 27L56 50" stroke="#ffa527" stroke-width="6" stroke-linecap="round"/>
    <path d="M37 22L61 47M29 32L51 56" stroke="#454b50" stroke-width="4" stroke-dasharray="3 4"/>
    <circle cx="34" cy="27" r="4" fill="#d7dde1"/>`),
  // the well driller: a yellow tracked drill rig with upright mast, spiral auger, and blue water splash
  driller: wrap(`
    ${track(3, 35, 48, 58)}
    <path d="M5 48 L7 42 L33 42 L35 48 Z" fill="${YD}"/>
    <rect x="4" y="31" width="32" height="11" rx="2.5" fill="${Y}"/>
    <rect x="6" y="21" width="12" height="10" rx="2" fill="${YD}"/>
    <rect x="8" y="14" width="3" height="7" rx="1" fill="${STEEL}"/>
    <path d="M19 31 L19 16 Q19 14 21 14 L30 14 Q33 14 34 17 L35 31 Z" fill="${Y}"/>
    ${glass('M22 17 L29.5 17 Q31.5 17 32 19 L32.5 28 L22 28 Z')}${shine(25, 19, 23.5, 25)}
    ${beacon(26, 14)}
    <path d="M36 42 L36 57 M33 57 L39 57" stroke="${STEEL}" stroke-width="2.6"/>
    <rect x="43" y="5" width="7" height="39" rx="1.5" fill="${Y}"/>
    <path d="M43 12 L50 16 M50 20 L43 24 M43 28 L50 32" stroke-width="1.6"/>
    <rect x="41" y="17" width="11" height="8" rx="1.5" fill="#3a3e45"/><path d="M41 20 L52 20" stroke="#c8452f" stroke-width="2"/>
    <path d="M46.5 25 L46.5 54" stroke-width="3.6"/><path d="M46.5 25 L46.5 54" stroke="${STEEL}" stroke-width="1.6"/>
    <path d="M43.5 29 L49.5 32 M43.5 35 L49.5 38 M43.5 41 L49.5 44 M43.5 47 L49.5 50" stroke-width="1.8"/>
    <path d="M40 58 Q46.5 52 53 58 Z" fill="#3d8fd1"/>
    <path d="M39 52 Q35 47 38 43 M54 52 Q58 47 55 43" fill="none" stroke="#7cc4f2" stroke-width="2.2"/>
    <circle cx="37" cy="40" r="1.5" fill="#e4f4ff" stroke-width="1.2"/><circle cx="56" cy="40" r="1.5" fill="#e4f4ff" stroke-width="1.2"/>`),

  // ---------------------------------------------------------------- hand tools
  // remove dirt (subtractor): downward steel blade carving earth away with a red-orange minus badge
  shovel: wrap(`
    <path d="M3 57 Q11 45 20 49 L25 58 L39 58 L44 49 Q53 45 61 57 L61 61 L3 61 Z" fill="${SAND}" stroke="${SANDD}" stroke-width="1.8"/>
    <path d="M22 50 L26 57 L38 57 L42 50" fill="none" stroke="${SANDD}" stroke-width="2"/>
    <path d="M16 14 L25 27" stroke-width="6.4"/><path d="M16 14 L25 27" stroke="#c98d4f" stroke-width="3.6"/>
    <path d="M11 8 Q15 4 20 8 Q22 12 18 15 L14 14 Z" fill="${Y}"/>
    <path d="M21 28 L31 21 L40 37 Q41 47 33 53 Q23 48 20 38 Z" fill="#b9c3cc"/>
    <path d="M28 29 L34 45" stroke="#eef2f5" stroke-width="2.2"/>
    <path d="M15 41 L12 35 M44 42 L48 36" stroke="#d96b38" stroke-width="2.2"/>
    <circle cx="48" cy="16" r="11" fill="#e8573c"/>
    <path d="M42.5 16 H53.5" stroke="#ffffff" stroke-width="3.6"/>`),

  // the hand: lifting a grey rock off the sand, its soft shadow on the ground below
  push: wrap(`
    <path d="M2 62 Q12 52 24 58 Q34 52 44 58 Q54 52 62 60 L62 64 L2 64 Z" fill="${SAND}" stroke="${SANDD}" stroke-width="1.8"/>
    <ellipse cx="31" cy="58" rx="14" ry="3" fill="${O}" opacity=".22" stroke="none"/>
    <path d="M17 42 Q16 32 27 30 Q39 29 44 37 Q47 45 39 47 L23 47 Q17 47 17 42 Z" fill="#a3a7ab"/>
    <path d="M23 36 Q26 33 30 33" fill="none" stroke="#e6e8ea" stroke-width="2.2"/>
    <path d="M14 26 Q12 12 24 8 L40 6 Q53 6 53 19 L53 29 Q52 35 47.5 34 L47 28 Q45.5 34 41 33.5 L41 27 Q39.5 33 35 32.5 L35 26.5 Q33.5 32 29 31.5 L29 25 Q22 27 20.5 32 Q16 34 14 26 Z" fill="#ffd2a6"/>
    <path d="M29 12 L29 20 M35 11 L35 19 M41 10.5 L41 18.5 M47 11 L47 19" stroke="#d99a6c" stroke-width="1.6"/>`),

  bucket: wrap(`
    <path d="M12 22 Q32 -2 52 22" fill="none" stroke-width="3.4"/><path d="M12 22 Q32 -2 52 22" fill="none" stroke="${STEEL}" stroke-width="1.4"/>
    <path d="M10 24 L54 24 L48 58 L16 58 Z" fill="#e8473c"/>
    <path d="M13 32 L51 32" stroke="#ffffff" stroke-width="3.2"/><path d="M13 32 L51 32" stroke="#ff8a7a" stroke-width="1.2"/>
    <path d="M17 52 L22 30" stroke="#ff7a6a" stroke-width="2.2" opacity=".8"/>
    <ellipse cx="32" cy="24" rx="22" ry="5.5" fill="#b5322a"/>
    <path d="M14 23 Q20 13 28 17 Q34 10 42 15 Q49 14 50 23 Q32 28 14 23 Z" fill="${SAND}" stroke="${SANDD}" stroke-width="1.8"/>
    <path d="M46 4 L38 20" stroke-width="5"/><path d="M46 4 L38 20" stroke="#3fae5c" stroke-width="2.6"/>
    <circle cx="24" cy="17" r="1.4" fill="${SANDD}" stroke="none"/><circle cx="34" cy="15" r="1.2" fill="${SANDD}" stroke="none"/>`),

  water: wrap(`
    <path d="M30 46 L52 21" stroke-width="7.5"/><path d="M30 46 L52 21" stroke="#3d8fd1" stroke-width="4.2"/>
    <path d="M48 19 L56 13 L61 19 L54 26 Z" fill="#7cc4f2"/>
    <circle cx="56" cy="17" r="0.9" fill="${O}" stroke="none"/><circle cx="58.5" cy="20" r="0.9" fill="${O}" stroke="none"/>
    <path d="M6 30 Q6 26 10 26 L34 26 Q38 26 38 30 L38 54 Q38 58 34 58 L10 58 Q6 58 6 54 Z" fill="#3d8fd1"/>
    <path d="M10 26 Q22 8 34 26" fill="none" stroke-width="4.4"/><path d="M10 26 Q22 8 34 26" fill="none" stroke="#7cc4f2" stroke-width="1.8"/>
    <path d="M10 33 L34 33" stroke="#7cc4f2" stroke-width="2.2"/>
    <path d="M12 52 L15 38" stroke="#bfe5fb" stroke-width="2.4"/>
    <path d="M60 30 Q57.5 34 58 36 Q59 37.6 60.5 37.2 Q62 36.5 61.5 34.5 Z" fill="#9fd3f5" stroke-width="1.4"/>
    <path d="M55 33 Q52.5 37 53 39 Q54 40.6 55.5 40.2 Q57 39.5 56.5 37.5 Z" fill="#9fd3f5" stroke-width="1.4"/>
    <path d="M59 42 Q56.5 46 57 48 Q58 49.6 59.5 49.2 Q61 48.5 60.5 46.5 Z" fill="#9fd3f5" stroke-width="1.4"/>`),

  // row 81: a road going away into the distance, its layers showing at the near edge (dirt, clay, sand, gravel, asphalt)
  road: wrap(`
    <path d="M1 58 L21.5 10 L42.5 10 L63 58 Z" fill="#9a7350"/>
    <path d="M5.5 58 L23.5 11.5 L40.5 11.5 L58.5 58 Z" fill="#b8684a"/>
    <path d="M10 58 L25.5 12.5 L38.5 12.5 L54 58 Z" fill="#e2c48a"/>
    <path d="M14.5 58 L27.5 13.5 L36.5 13.5 L49.5 58 Z" fill="#a9a9a4"/>
    <path d="M19 58 L29.5 14.5 L34.5 14.5 L45 58 Z" fill="#3c3f44"/>
    <path d="M32 18 L32 23 M32 29 L32 36 M32 43 L32 53" stroke="${Y}" stroke-width="2.4"/>`),

  reset: wrap(`
    <path d="M48 32 A16 16 0 1 1 41.2 18.9" fill="none" stroke-width="10"/>
    <path d="M48 32 A16 16 0 1 1 41.2 18.9" fill="none" stroke="#3fae5c" stroke-width="5.6"/>
    <path d="M36.6 25.5 L45.8 12.4 L50 25.6 Z" fill="#3fae5c" stroke-width="2.4"/>
    <path d="M32 24.5 L34.2 29.6 L39.6 30.1 L35.5 33.7 L36.8 39 L32 36.2 L27.2 39 L28.5 33.7 L24.4 30.1 L29.8 29.6 Z" fill="${Y}" stroke-width="1.8"/>`),
};

// the four dump trucks' buttons, one per bed colour (yellow, red, blue, green), each also tinted with its colour so two
// little ones can tell "the blue truck" from "the green truck" at a glance. Keys: the truck's spec.tray (dumptruck.js).
for (const [name, bed, bedDk] of [['yellow', '#f9cf2e', '#d49a0a'], ['red', '#e0553b', '#a8361f'], ['blue', '#3d8fd6', '#255f96'], ['green', '#4caf55', '#2c7a35']]) {
  TRAY['dumptruck-' + name] = name==='blue'||name==='green'
    ?wrap(`<path fill="${bed}" d="M2 15h37l-3 22H5Z"/><path d="M9 19v14m7-14v14m7-14v14m7-14v14" stroke="${bedDk}"/><path fill="#e9e4d9" d="M4 38h37V19h13l7 12v12H4Z"/><path d="M45 23h7l4 8H45Z" fill="#90d8f4"/>${wheel(9,44,5)}${wheel(20,44,5)}${wheel(36,44,5)}${wheel(54,44,6)}`)
    :dumpIcon(bed, bedDk);
}
// button colours for a machine picture that has its own (face, shadow edge); toolbar.js uses them while not picked
export const TRAY_TINT = {
  'dumptruck-yellow': ['#ffe58f', '#d9a21a'], 'dumptruck-red': ['#ffc1b3', '#d65a4a'],
  'dumptruck-blue': ['#b9defa', '#3f8fc4'], 'dumptruck-green': ['#c2ebb0', '#4f9a3a'],
};

// ---------------------------------------------------------------- kinds of ground
// The ground picker shows a heap of the kind the bucket pours (0 sand, 1 soil, 2 gravel, 3 clay, 6 rock: indices into
// GROUND in sim.js), with a little dot for each kind underneath, the chosen one big, so it reads as "one of five" even
// before anyone can read. Colours, heaps and icons are keyed by the kind; GROUND_PICK is the order a tap steps through.
import { GROUND as soils } from './materials.js';
export const GROUND_PICK = [0, 12, 1, 11, 13, 5, 3, 10, 4, 8, 2, 14, 6, 7, 15, 16, 9, 19, 17, 18];
export const GROUND_COLORS = Object.fromEntries(GROUND_PICK.map(k => [k,soils[k].col]));
const HEAP = 'M4 52 Q10 33 22 29 Q32 24 42 29 Q54 33 60 52 Z';

const HEAPS = {
  // sand: a smooth soft heap with a few grains
  0: `<path d="${HEAP}" fill="#e8c58a"/><path d="M14 40 Q20 33 28 31" fill="none" stroke="#fff3d6" stroke-width="2.4"/>
   <circle cx="30" cy="40" r="1.4" fill="#c99d5a" stroke="none"/><circle cx="42" cy="44" r="1.2" fill="#c99d5a" stroke="none"/><circle cx="21" cy="47" r="1.2" fill="#c99d5a" stroke="none"/>`,
  // soil: dark crumbly earth with clods and a little sprout
  1: `<path d="M32 28 Q32 20 33 14" fill="none" stroke="#3f8a2c" stroke-width="2.6"/>
   <path d="M33 18 Q40 10 46 14 Q41 21 33 18 Z" fill="#6cc04a" stroke-width="1.8"/><path d="M32 21 Q25 14 20 18 Q25 24 32 21 Z" fill="#6cc04a" stroke-width="1.8"/>
   <path d="${HEAP}" fill="#8a5a3a"/>
   <circle cx="20" cy="43" r="3.2" fill="#6b4329" stroke-width="1.4"/><circle cx="36" cy="38" r="2.8" fill="#6b4329" stroke-width="1.4"/>
   <circle cx="46" cy="46" r="3" fill="#6b4329" stroke-width="1.4"/><circle cx="29" cy="48" r="2" fill="#a87a55" stroke="none"/><circle cx="41" cy="33" r="1.5" fill="#a87a55" stroke="none"/>`,
  // gravel: a pile of round grey pebbles
  2: `<path d="${HEAP}" fill="#9a958d"/>
   <ellipse cx="13" cy="47" rx="5.5" ry="4.2" fill="#c9c4ba" stroke-width="1.8"/><ellipse cx="25" cy="47" rx="6" ry="4.6" fill="#a9a49b" stroke-width="1.8"/>
   <ellipse cx="38" cy="47.5" rx="5.6" ry="4.3" fill="#d4cfc5" stroke-width="1.8"/><ellipse cx="51" cy="47" rx="5.4" ry="4.2" fill="#b3aea4" stroke-width="1.8"/>
   <ellipse cx="19" cy="38" rx="5.4" ry="4.2" fill="#b8b3aa" stroke-width="1.8"/><ellipse cx="32" cy="38.5" rx="6" ry="4.5" fill="#cdc8be" stroke-width="1.8"/>
   <ellipse cx="45" cy="38" rx="5.4" ry="4.2" fill="#a29d94" stroke-width="1.8"/><ellipse cx="26" cy="30" rx="5" ry="3.9" fill="#d8d3c9" stroke-width="1.8"/>
   <ellipse cx="38" cy="30" rx="5" ry="3.9" fill="#aaa59c" stroke-width="1.8"/>
   <path d="M30 36.5 L33 36" stroke="#ffffff" stroke-width="1.4"/><path d="M17 36 L20 35.5" stroke="#ffffff" stroke-width="1.4"/>`,
  // clay: a smooth, shiny orange lump with a finger poke
  3: `<path d="${HEAP}" fill="#e08a55"/><path d="M13 42 Q19 32 29 30" fill="none" stroke="#f8c29a" stroke-width="3"/>
   <ellipse cx="38" cy="40" rx="4.2" ry="2.6" fill="#b0582e" stroke-width="1.6"/>
   <path d="M20 48 Q32 45 46 48" fill="none" stroke="#c46a3c" stroke-width="1.6"/>`,
  // rock: a pile of big chunky grey blocks with sharp corners, one with a crack
  6: `<path d="${HEAP}" fill="#7c7873"/>
   <path d="M6 51 L10 41 L20 39 L24 50 Z" fill="#a19d97" stroke-width="1.8"/><path d="M23 51 L26 38 L38 36 L42 49 L34 52 Z" fill="#c2beb8" stroke-width="1.8"/>
   <path d="M41 50 L44 40 L54 41 L58 51 Z" fill="#96928b" stroke-width="1.8"/><path d="M15 39 L21 29 L31 28 L33 37 L24 39 Z" fill="#b3afa9" stroke-width="1.8"/>
   <path d="M33 36 L37 26 L46 29 L48 39 L41 40 Z" fill="#8b8781" stroke-width="1.8"/>
   <path d="M30 40 L33 44 L31 48" fill="none" stroke-width="1.5"/><path d="M27 39 L31 38" stroke="#ffffff" stroke-width="1.4"/><path d="M18 31 L22 30" stroke="#ffffff" stroke-width="1.4"/>`,
};
function pileIcon(k) {
  if(k===8) return wrap('<path fill="#815232" d="M6 36L39 27L58 36V45L25 55L6 47Z"/><path fill="#76a844" d="M6 36L16 25L26 29L42 20L58 36L25 46Z"/>');
  if(k===19) return wrap('<ellipse cx="32" cy="49" rx="28" ry="8" fill="#483932"/><path fill="#392b27" d="M32 6Q5 44 32 44Q59 44 32 6Z"/><path d="M26 27L24 33" stroke="white"/>');
  const [light,mid,dark] = soils[k].col;
  const chips = Array.from({length:9}, (_,i) => {
    const x = 14 + (i*13)%36, y = 46 - Math.sin((x-9)/46*Math.PI)*(3+(i*7)%16);
    return '<circle cx="'+x+'" cy="'+y+'" r="'+Math.min(4,1.2*soils[k].grain)+'" fill="'+dark+'" stroke="none"/>';
  });
  return wrap('<path d="M4 51Q12 38 23 23Q31 12 42 27L60 51Z" fill="'+light+'"/><path d="M34 21L59 50H22Z" fill="'+mid+'" stroke="none"/>'+chips.join(''));
}
export const GROUND_ICONS = Object.fromEntries(GROUND_PICK.map(k => [k,HEAPS[k] ? wrap(HEAPS[k]) : pileIcon(k)]));
// the bucket full of the chosen kind
export const bucketIcon = (k) => { const [c, d] = GROUND_COLORS[k] || GROUND_COLORS[0]; return TRAY.bucket.split(SAND).join(c).split(SANDD).join(d); };

// a toolbox with a chevron, for the hide-away handle
export const HANDLE = wrap(`
  <path d="M22 16 L22 11 Q22 8 25 8 L39 8 Q42 8 42 11 L42 16" fill="none" stroke-width="3.4"/>
  <rect x="6" y="16" width="52" height="34" rx="6" fill="#e8473c"/>
  <path d="M6 26 L58 26" stroke-width="2.6"/>
  <rect x="27" y="22" width="10" height="8" rx="2" fill="${Y}"/>
  <path d="M10 20 L54 20" stroke="#ff8a7a" stroke-width="1.8"/>
  <path d="M22 36 L32 44 L42 36" fill="none" stroke="#ffffff" stroke-width="4.6"/>`);
// the same box with the arrow pointing up: the tray is tucked away, tap to bring it back
export const HANDLE_UP = HANDLE.replace('M22 36 L32 44 L42 36', 'M22 43 L32 35 L42 43');

// ---------------------------------------------------------------- quick build
// the tray button: a little hill with a tree and a pond, and a sparkle (something appears)
const star = (x, y, r, c = '#ffd84d') => `<path d="M${x} ${y - r} Q${x + r * 0.2} ${y - r * 0.2} ${x + r} ${y} Q${x + r * 0.2} ${y + r * 0.2} ${x} ${y + r} Q${x - r * 0.2} ${y + r * 0.2} ${x - r} ${y} Q${x - r * 0.2} ${y - r * 0.2} ${x} ${y - r} Z" fill="${c}" stroke-width="1.8"/>`;
export const BUILD_ICON = wrap(`
  <path d="M3 56 Q12 30 28 27 Q42 25 50 40 Q55 48 61 56 Z" fill="#8a5a3a"/>
  <path d="M15 40 Q24 33 33 33" fill="none" stroke="#b98a5f" stroke-width="2.4"/>
  <path d="M24 52 Q34 46 46 50 Q50 55 44 57 L22 57 Q18 55 24 52 Z" fill="#5fb8f0" stroke-width="2"/>
  <path d="M28 52 L36 50.5" stroke="#d8f0ff" stroke-width="1.6"/>
  <path d="M42 34 L42 24" stroke-width="3.2"/><path d="M42 34 L42 24" stroke="#8b5a2b" stroke-width="1.4"/>
  <circle cx="42" cy="19" r="7.5" fill="#67b350"/><circle cx="38" cy="16" r="2" fill="#9ad67e" stroke="none"/>
  <path d="M3 57 L61 57" stroke-width="2.6"/>
  ${star(14, 14, 9)}${star(55, 8, 4.5, '#fff3c4')}`);

// the scene cards in the picker: little pictures of what each one grows
const card = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 90"><rect x="0" y="0" width="120" height="90" fill="#cfeaf6"/><g stroke="${O}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">${body}</g></svg>`;
const ground = (c) => `<path d="M-2 34 Q30 28 60 31 Q90 34 122 29 L122 92 L-2 92 Z" fill="${c}"/>`;
const rock = (x, y, s = 1, c = '#a3a7ab') => `<ellipse cx="${x}" cy="${y}" rx="${6 * s}" ry="${4.2 * s}" fill="${c}" stroke-width="1.8"/>`;
const tree = (x, y, s = 1) => `<path d="M${x} ${y} L${x} ${y - 13 * s}" stroke-width="${3.4 * s}"/><path d="M${x} ${y} L${x} ${y - 13 * s}" stroke="#8b5a2b" stroke-width="${1.5 * s}"/>`
  + `<circle cx="${x}" cy="${y - 19 * s}" r="${9 * s}" fill="#4f9a42"/><circle cx="${x + 5 * s}" cy="${y - 15 * s}" r="${5.5 * s}" fill="#67b350"/>`;
export const SCENE_CARDS = {
  lake: card(`${ground('#efd59c')}
    <ellipse cx="60" cy="60" rx="44" ry="21" fill="#e3c487"/>
    <ellipse cx="60" cy="60" rx="36" ry="15" fill="#4fa6e0"/>
    <path d="M38 58 Q50 53 64 55 M58 66 Q70 63 80 65" fill="none" stroke="#bfe5fb" stroke-width="2"/>
    ${rock(18, 66, 1.1)}${rock(103, 52, 0.8, '#c9b38f')}
    <path d="M86 77 L104 72" stroke-width="7"/><path d="M86 77 L104 72" stroke="#7d5230" stroke-width="4.4"/>
    <circle cx="104" cy="72" r="3.4" fill="#e0c08a" stroke-width="1.6"/>`),
  road: card(`${ground('#9a7150')}
    <path d="M-4 70 Q28 44 60 58 Q92 72 124 46" fill="none" stroke="${O}" stroke-width="22"/>
    <path d="M-4 70 Q28 44 60 58 Q92 72 124 46" fill="none" stroke="#b3aea4" stroke-width="17"/>
    <path d="M-4 70 Q28 44 60 58 Q92 72 124 46" fill="none" stroke="#e9e5dc" stroke-width="2.4" stroke-dasharray="7 8"/>
    <circle cx="20" cy="78" r="1.6" fill="#76543a" stroke="none"/><circle cx="74" cy="44" r="1.6" fill="#76543a" stroke="none"/><circle cx="100" cy="78" r="1.6" fill="#76543a" stroke="none"/>`),
  hill: card(`${ground('#e3c487')}
    <path d="M8 76 Q30 22 60 20 Q90 22 112 76 Z" fill="#8a5a3a"/>
    <path d="M18 70 Q60 82 98 62 Q72 50 34 54 Q54 42 82 42 Q66 32 52 30" fill="none" stroke="${O}" stroke-width="7.5"/>
    <path d="M18 70 Q60 82 98 62 Q72 50 34 54 Q54 42 82 42 Q66 32 52 30" fill="none" stroke="#b3aea4" stroke-width="4.4"/>
    <path d="M40 28 Q50 23 60 23" fill="none" stroke="#b98a5f" stroke-width="2.2"/>`),
  nature: card(`${ground('#7fae55')}
    <path d="M112 36 Q90 42 96 52 Q102 62 72 62 Q52 62 46 70" fill="none" stroke="${O}" stroke-width="8"/>
    <path d="M112 36 Q90 42 96 52 Q102 62 72 62 Q52 62 46 70" fill="none" stroke="#4fa6e0" stroke-width="4.6"/>
    <ellipse cx="34" cy="74" rx="26" ry="11" fill="#e3c487"/><ellipse cx="34" cy="74" rx="20" ry="7.5" fill="#4fa6e0"/>
    <path d="M24 73 Q32 70 40 72" fill="none" stroke="#bfe5fb" stroke-width="1.8"/>
    ${tree(78, 46)}${tree(18, 48, 0.8)}
    <circle cx="104" cy="74" r="5.5" fill="#5e9e48"/><circle cx="110" cy="76" r="4" fill="#76b85a"/>
    ${rock(64, 76, 0.7)}`),
  castle: card(`${ground('#efd59c')}
    <ellipse cx="60" cy="68" rx="52" ry="16" fill="#4fa6e0"/><ellipse cx="60" cy="66" rx="40" ry="11" fill="#e3c487"/>
    <path d="M52 84 L68 84 L66 68 L54 68 Z" fill="#c29c62"/>
    <path d="M36 64 L36 40 L84 40 L84 64 Z" fill="#e8c58a"/>
    <path d="M36 40 L36 35 L42 35 L42 40 M48 40 L48 35 L54 35 L54 40 M60 40 L60 35 L66 35 L66 40 M72 40 L72 35 L78 35 L78 40" fill="#e8c58a"/>
    <path d="M28 64 L28 30 L42 30 L42 64 Z M78 64 L78 30 L92 30 L92 64 Z" fill="#dcb57a"/>
    <path d="M28 30 L28 25 L32 25 L32 30 M38 30 L38 25 L42 25 L42 30 M78 30 L78 25 L82 25 L82 30 M88 30 L88 25 L92 25 L92 30" fill="#dcb57a"/>
    <path d="M54 64 L54 54 Q60 47 66 54 L66 64 Z" fill="#6a4c2c"/>
    <path d="M85 25 L85 10" stroke-width="2"/><path d="M85 10 L97 14 L85 18 Z" fill="#e94b3c" stroke-width="1.8"/>`),
  quarry: card(`${ground('#9a7150')}
    <ellipse cx="54" cy="62" rx="46" ry="22" fill="#b3aea4"/>
    <ellipse cx="54" cy="64" rx="34" ry="15" fill="#94908a"/>
    <ellipse cx="54" cy="66" rx="22" ry="9" fill="#dc9566"/>
    <ellipse cx="54" cy="67" rx="10" ry="3.6" fill="#4fa6e0" stroke-width="1.6"/>
    <path d="M100 58 L74 68" stroke="${O}" stroke-width="9"/><path d="M100 58 L74 68" stroke="#b3aea4" stroke-width="6"/>
    <path d="M86 40 Q98 20 112 40 Z" fill="#a7a298"/>
    <circle cx="94" cy="36" r="2" fill="#d4cfc5" stroke-width="1.2"/><circle cx="103" cy="33" r="2" fill="#8a867f" stroke-width="1.2"/>
    ${rock(36, 68, 0.6, '#858b91')}`),
};

// "follow me" (the preserve's convoy button): a big yellow truck in front and two little machines close behind it
// on a dirt track, a dotted line from each to the one ahead
const minitruck = (x, y, s, body, cab) => {
  const w = 22 * s, h = 13 * s, cw = 8.5 * s, ch = 9 * s, r = 4 * s, f = (v) => v.toFixed(1);
  const x0 = x - w / 2, x1 = x + w / 2, top = y - r * 0.55 - h;
  return `<rect x="${f(x0)}" y="${f(top)}" width="${f(w - cw + 1)}" height="${f(h)}" rx="${f(1.6 * s)}" fill="${body}"/>`
    + `<path d="M${f(x1 - cw)} ${f(y - r * 0.55)} L${f(x1 - cw)} ${f(top - ch * 0.5)} L${f(x1 - 2.6 * s)} ${f(top - ch * 0.5)} L${f(x1)} ${f(top + h * 0.4)} L${f(x1)} ${f(y - r * 0.55)} Z" fill="${cab}"/>`
    + `<path d="M${f(x1 - cw + 2 * s)} ${f(top - ch * 0.2)} L${f(x1 - 3.2 * s)} ${f(top - ch * 0.2)} L${f(x1 - 1.6 * s)} ${f(top + h * 0.3)} L${f(x1 - cw + 2 * s)} ${f(top + h * 0.3)} Z" fill="${GLASS}" stroke-width="1.4"/>`
    + wheel(+f(x0 + r + 0.6), +f(y), +f(r)) + wheel(+f(x1 - r - 0.6), +f(y), +f(r));
};
export const CONVOY_ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 18 64 46"><g stroke="${O}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">
    <path d="M0 57 Q32 52 64 57 L64 64 L0 64 Z" fill="${SAND}" stroke="none"/>
    <path d="M16 49 L17 49 M35.6 48 L38.4 48" stroke="${O}" stroke-width="2.4" stroke-dasharray="0.3 2.6" fill="none"/>
    ${minitruck(8.2, 56, 0.6, '#ff8f1f', '#ffb45c')}
    ${minitruck(26.2, 56, 0.78, '#3aa0e6', '#7cc4f2')}
    ${minitruck(51.4, 56, 1.08, Y, Y)}
    ${beacon(56.2, 35)}</g></svg>`;
