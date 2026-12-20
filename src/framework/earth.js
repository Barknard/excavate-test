// Each ground type inherits a texture family and an independently tunable physics profile.
// Registry order is part of the serialized world format. Append entries only.
export function registerGround(table, name, parent, overrides) {
  if (table.length >= 32) throw new RangeError('Expand the 5-bit terrain palette before adding more materials');
  if (!table[parent] || table.some(item => item.name === name)) throw new Error('Invalid material ' + name);
  const item = { ...table[parent], texture: table[parent].texture ?? parent, ...overrides, name };
  item.gcol = overrides.gcol || item.col;
  [item.firm,,item.wetFirm]=item.firmK;
  [item.grip,,item.wetGrip]=item.gripK;
  return table.push(item) - 1;
}

export function extendGround(table) {
  const densities = [1600,1350,1750,1830,290,1640,2520,2390,1150,2280,1920];
  table.forEach((g,i) => { g.density = densities[i]; g.texture = i; });
  registerGround(table,'silt',1,{
    density:1320, phi:[30,35,16], hc:[.012,.14,.015], grain:0.52, vc:0.48, erode:1.65, settle:0.16, soak:0.004,
    firmK:[.49,.56,.13], gripK:[.71,.68,.23], packWet:[.56,1.3,.12], drain:.00028, dryRate:.46, angSlurry:10, sink:[0.08,0.11,0.28], seep:0.28, loose:[30,39,12], col:['#b9a991','#807569','#615344']
  });
  registerGround(table,'coarse sand',0,{
    density:1700, erode:.73, seep:1.55, angSlurry:24, phi:[34,39,30], grain:1.42, vc:1.28, roll:0.18, settle:1.7, drain:0.0022,
    soak:0.021, loose:[35,43,23], col:['#ce9956','#aa733b','#784c2a']
  });
  registerGround(table,'peat',1,{
    density:660, settle:.085, vc:.86, erode:.79, seep:.17, angSlurry:17, loose:[34,43,21], phi:[28,34,17], hc:[.09,.31,.04], packWet:[.33,.54,.14], hold:0.24, soak:0.022, drain:0.00012, dryRate:0.35, lump:1.3,
    sink:[0.15,0.22,0.34], firmK:[0.28,0.21,0.08], gripK:[0.61,0.39,0.19],
    col:['#65452d','#442e22','#291e19']
  });
  registerGround(table,'cobbles',2,{
    density:1940, vc:6.2, firmK:[.73,.76,.72], gripK:[.69,.66,.54], angSlurry:28, phi:[33,34,31], packWet:[.25,.29,.26], grain:2.4, roll:0.78, lump:1.58, settle:5, seep:1.5, erode:0.06,
    loose:[31,33,29], col:['#a99984','#797264','#585249']
  });
  registerGround(table,'crushed stone',2,{
    density:1830, vc:3.65, angSlurry:36, erode:.086, grain:1.35, roll:0.11, lump:1.12, settle:3, loose:[43,46,38],
    packWet:[0.92,1.55,0.95], gripK:[0.9,0.94,0.83], col:['#989ea4','#747e86','#525f6f']
  });
  registerGround(table,'road base',2,{
    density:2050, vc:2.32, erode:.26, settle:1.05, angSlurry:26, firmK:[.73,.94,.52], gripK:[.83,.9,.57], grain:0.78, roll:0.03, seep:0.25, soak:0.005, drain:0.00042,
    packWet:[1.2,2.2,0.78], sink:[0.04,0.015,0.08], loose:[37,48,30],
    col:['#b59979','#927859','#65503e']
  });
  registerGround(table,'concrete',10,{
    density:2360, angSlurry:5, firmK:[.34,.22,.11], gripK:[.51,.38,.23], sink:[.09,.16,.22], packWet:[.08,.05,.02], grain:0.52, loose:[8,7,6], phi:[9,8,7], hc:[0,0,0],
    settle:2, seep:0.002, hold:0.018, erode:0.015, drain:0, soak:0.00004, dryRate:0.2,
    col:['#c5c3b9','#979892','#707773']
  });
  registerGround(table,'rubble',6,{
    density:1650, vc:4.8, settle:3.8, firmK:[.71,.78,.67], sink:[.07,.04,.09], packWet:[.45,.69,.36], angSlurry:35, phi:[39,42,36], hc:[0,0,0], erode:.09, grain:2, lump:1.75, roll:0.22, seep:1.25, soak:0.014, drain:0.007,
    loose:[44,45,39], gripK:[0.64,0.59,0.45], col:['#bd8b70','#9e6b56','#764939']
  });
  registerGround(table,'asphalt emulsion',9,{
    density:1020, angSlurry:1, packWet:[0,0,0], seep:0, firmK:[.35,.3,.2], gripK:[.38,.27,.15], grain:.06,
    col:['#40352e','#392921','#281e18'], soak:0, erode:.001
  });
}

// Elapsed simulation time follows the world cell even as the preserve window shifts.
export class Layers {
  constructor(sand) {
    this.sand = sand;
    this.buried = new Map();
    this.deep=new Map();this.toe=new Map();this.failures=0;
    this.mixes=new Map();this.armour=new Map();
    this.pours = new Map();
    this.films = new Map();
    this.seconds = 0;
    this.lastUpdate = 0;
  }
  key(k) {
    const s = this.sand;
    return ((Math.round((s.oz || 0)/s.dx) - s.n/2) + Math.floor(k/s.n)) * 1048576 + (Math.round((s.ox || 0)/s.dx) - s.n/2) + k%s.n;
  }
  bury(k) {
    const s = this.sand;
    if (s.mat[k] === s.under[k]) return;
    const key = this.key(k);
    this.buried.set(key, { kind:s.under[k], depth:s.top[k], below:this.buried.get(key) });
  }
  expose(k, excess) {
    if (!this.buried.size) return;
    const key = this.key(k), s = this.sand;
    let next = this.buried.get(key);
    while (next) {
      s.under[k] = next.kind;
      s.top[k] = Math.max(0, next.depth - excess);
      excess -= next.depth;
      next = next.below;
      if (s.top[k] > 0) break;
      s.mat[k] = s.under[k];
    }
    if (next) this.buried.set(key,next);
    else this.buried.delete(key);
  }
  pour(k) {
    this.pours.set(this.key(k), this.seconds);
  }
  cure(k) {
    const age = this.seconds - (this.pours.get(this.key(k)) ?? this.seconds);
    return Math.min(1, Math.max(0, age/150));
  }
  update(dt, concrete, temperature = 1) {
    this.seconds += dt;
    if (!this.pours.size) { this.lastUpdate = this.seconds; return; }
    if (this.sand.frame % 30) return;
    const span = this.seconds-this.lastUpdate;
    this.lastUpdate = this.seconds;
    const s = this.sand;
    const ox = (Math.round((s.ox || 0)/s.dx) - s.n/2), oz = (Math.round((s.oz || 0)/s.dx) - s.n/2);
    for (const [key,start] of this.pours) {
      if (start < 0) continue;
      const z = Math.round(key / 1048576), i = key - z*1048576 - ox, j = z - oz;
      if (i<0 || j<0 || i>=s.n || j>=s.n) continue;
      const k = j*s.n+i;
      if (s.mat[k] !== concrete) continue;
      // Curing follows equivalent moist, warm seconds. A new pour carries
      // mixing water of its own. Severe drying and cold slow the reaction.
      const dry = s.w[k] < .002 && s.m[k] < .08 && this.seconds-start > 15;
      const rate = temperature * (dry ? .84 : 1);
      if (rate < 1) this.pours.set(key,start + span * (1-rate));
      const cure = this.cure(k);
      s.pack[k] = Math.round(24+231*cure);
      s.m[k] = Math.min(s.m[k], 0.85-0.72*cure);
      s.markDirtyCells(i,j,i,j);
      if (cure === 1) this.pours.set(key,-151);
    }
  }
}
