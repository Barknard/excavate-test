// Row 55: the season. One season for the whole day: it is worked out once when the game loads and never changes during
// play, so nothing shifts under the twins. A grown-up picks it in the parent controls (store.data.season in the saved
// state, 'excavate.v1'): one of the four, or 'calendar' (the default, Eddie: "All four, follow the calendar"), today's
// season where the device is. A new pick shows from the next day (the next load or the day's restart).
//
//   import { season, SEASONS, seasonOf } from './season.js'
//   season.now    'spring' | 'summer' | 'autumn' | 'winter'
//   season.pick   what was picked: 'calendar' or one of the four
//   SEASONS       the picks, for the parent controls' Season row
//   seasonOf(date)  the calendar's season on that date (meteorological: Mar-May spring, Jun-Aug summer, Sep-Nov autumn,
//                   Dec-Feb winter; turned round south of the equator, which the device's summer time tells)
// Tests: ?season=winter in the address wins over the saved pick. Run headless under node (tools/check.mjs and the
// lanes' tests) the calendar is not followed: with no pick in the address it is summer, today's look, so a test does not
// change with the month it is run in.
export const SEASONS = ['calendar', 'spring', 'summer', 'autumn', 'winter'];
const FOUR = ['winter', 'spring', 'summer', 'autumn'];

// south of the equator the summer time (if any) is in January: the clock is then further ahead of UTC than in July
function southern(date) {
  try {
    const y = date.getFullYear(), jan = new Date(y, 0, 1).getTimezoneOffset(), jul = new Date(y, 6, 1).getTimezoneOffset();
    if (jan !== jul) return jan < jul;
    const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || '');
    return /^(Australia|Antarctica|Pacific\/Auckland|America\/(Argentina|Sao_Paulo|Santiago|Montevideo|Asuncion|Lima|La_Paz)|Africa\/(Johannesburg|Maputo|Harare|Windhoek))/.test(tz);
  } catch (e) { return false; }
}

export function seasonOf(date = new Date()) {
  let q = Math.floor(((date.getMonth() + 1) % 12) / 3);   // Dec, Jan, Feb -> 0 (winter) .. Sep, Oct, Nov -> 3 (autumn)
  if (southern(date)) q = (q + 2) % 4;
  return FOUR[q];
}

function readPick() {
  try {
    const s = globalThis.location && globalThis.location.search;
    const m = s && /[?&]season=([a-z]+)/.exec(s);
    if (m && SEASONS.includes(m[1])) return m[1];
  } catch (e) { /* no address */ }
  try {
    const raw = globalThis.localStorage && globalThis.localStorage.getItem('excavate.v1');
    const p = raw && JSON.parse(raw).season;
    if (SEASONS.includes(p)) return p;
  } catch (e) { /* storage off */ }
  return 'calendar';
}

const pick = readPick();
const headless = !!(globalThis.process && globalThis.process.versions && globalThis.process.versions.node);
export const season = { pick, now: pick === 'calendar' ? (headless ? 'summer' : seasonOf()) : pick };
