// Audio time in seconds, specific to the recorded Bill takes. With spelling
// off play only the full action sentence, bounded by pauses in that take.
const clickLetters = {
  bucket:[3.06,3.54,3.94,4.34,4.81,5.14], sand:[1.06,1.54,1.96,2.26],
  shovel:[2.83,3.3,3.87,4.18,4.66,5.03], water:[1.75,2.26,2.75,3.14,3.53],
  pour:[.96,1.46,1.86,2.18], truck:[1.83,2.34,2.82,3.22,3.54], move:[.9,1.39,1.7,2.1]
};
const actionOnly = {
  bucket:[0,2.85], shovel:[0,2.67], sand:[3.08,2.96], dig:[2.64,2.64],
  water:[4.22,4.15], pour:[2.9,2.9], truck:[4.22,4.22], move:[2.86,2.8]
};
export function narration(key,mouse,spell) {
  const click=mouse && (key==='hello' || !!clickLetters[key]);
  const range=!spell && actionOnly[key];
  const trimEnd=range && range[0]===0;
  return {
    file:'./sounds/bill-'+(click?'click-':'')+key+'.mp3',
    offset:range&&!trimEnd ? range[Number(click)] : 0,
    duration:trimEnd ? range[1] : undefined,
    letters:spell && click ? clickLetters[key] : null
  };
}
export function instruction(text,mouse){
  if (!mouse) return text;
  return text.startsWith('Hold ') ? 'Click and hold over your ditch. Release to stop.' : text.replace(/^Tap /,'Click ');
}
export function invitationChoice(t) {
  // The green check and X phrases begin at 2.96 and 5.36 in both recordings.
  return t>=2.96 && t<5 ? 'yes' : t>=5.36 && t<7 ? 'no' : '';
}
