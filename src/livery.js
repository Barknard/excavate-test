// Steep Ridge's original artwork is the only source for the mark and
// both lines of type. Tiles use the unoccupied half of the vehicle atlas.
// Panel coordinates are local to their parent part, so nothing slides when
// a crane slews, a cab rocks or a trailer pivots.
export const LIVERY_TILES = {
  company:[6,262,146,146],
  ridge:[5,420,102,85], ridgeLight:[119,420,102,85],
  name:[234,426,198,29], nameLight:[234,470,198,29],
  brand:[166,240,336,81], brandLight:[166,332,336,81]
};
const crops = {
  ridge:[218,111,844,704],
  name:[32,874,1216,174],
  bothLines:[30,872,1220,296]
};

let company;
export async function loadLivery() {
  const image=new Image();
  image.src='./media/steep-ridge.jpg';
  try { await image.decode(); company=image; }
  catch { console.warn('Steep Ridge artwork unavailable'); }
}

export function paintLivery(g) {
  for(const [name,[x,y,w,h]] of Object.entries(LIVERY_TILES)) {
    g.clearRect(x,y,w,h);
    if(!company)continue;
    const light=name.endsWith('Light'),type=name.replace('Light','');
    if(type==='company')g.drawImage(company,x,y,w,h);
    else if(type==='brand') {
      g.drawImage(company,...crops.ridge,x+5,y+5,85,71);
      g.drawImage(company,...crops.bothLines,x+102,y+13,228,55);
    } else g.drawImage(company,...crops[type],x,y,w,h);
    // Use pigment coverage rather than the paper. Leave
    // negative space transparent even over a stripe or a rounded panel.
    const pixels=g.getImageData(x,y,w,h),a=pixels.data;
    for(let i=0;i<a.length;i+=4) {
      const rust=a[i]-a[i+1]>20;
      const cover=Math.max(0,Math.min(1,(228-a[i+1])/(rust?167:183)));
      const rgb=light ? (rust?0xffbc65:0xfff6e6) : (rust?0x803717:0x232b34);
      a[i]=rgb>>16;a[i+1]=(rgb>>8)&255;a[i+2]=rgb&255;
      a[i+3]=Math.round(a[i+3]*cover);
    }
    g.putImageData(pixels,x,y);
  }
}
