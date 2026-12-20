// Motion data only. SI, +Z forward, heading about +Y. Keep the established
// load units until both soil grids have migrated to conserved cubic metres.
export const profileSchema=1;
export const carrier=Object.freeze({
  pin:-1.12,height:1.17,length:16.2,tail:16.84,bogie:14.64,
  ramp:5.3,places:3,capacityKg:36500
});
function truck(id,tareKg,speed,turnR,short,ratio,slew,launch,shift,tub){
  const a=tub||carrier;
  return Object.freeze({id,tareKg,speed,turnR,short,frontZ:short?1.35:2.18,pin:carrier.pin,
    bogie:a.bogie,tail:a.tail,axles:tub&&short?2:3,spacing:tub?1.04:.95,
    backing:Object.freeze({ratio,slew,launch,shift}),
    capacityKg:tub?0:carrier.capacityKg,capacity:tub?.capacity||0,tub});
}
function body(length,offset,capacity){
  const tail=length+.85;
  return Object.freeze({length,tail,bogie:tail-offset,width:2.44,height:.84,capacity});
}
export const motionProfiles=Object.freeze({
  cabover:truck('cabover',16600,3.55,5.35,true,.58,.51,1.15,.44),
  longnose:truck('longnose',18100,3.25,6.55,false,.52,.42,.93,.59),
  tandem:truck('end-dump-tandem',16900,2.68,5.48,true,.61,.54,.98,.52,body(7.6,1.61,485)),
  tridem:truck('end-dump-tridem',18600,2.49,6.2,false,.56,.46,.84,.62,body(8.65,1.99,555)),
  bulldozer:Object.freeze({id:'bulldozer',tareKg:14500,speed:1.45,turnRate:1.25,halfGauge:.8,
    footLength:1,rollerRadius:.26,bladeZ:1.75,bladeWidth:2.3,cut:.4,heap:.62})
});

export function validateProfiles(list=Object.values(motionProfiles)){
  const ids=new Set();
  for(const p of list){
    const require=(cond,k)=>{if(!cond)throw Error('Invalid motion profile '+p.id+' / '+k);};
    require(typeof p.id==='string' && /^[a-z][a-z0-9-]+$/.test(p.id) && !ids.has(p.id),'id');
    ids.add(p.id);
    const positive=(n,limit=100)=>Number.isFinite(n)&&n>0&&n<=limit;
    require(positive(p.tareKg,250000)&&positive(p.speed,50),'mass or speed');
    if(p.turnRate!=null){
      for(const k of ['turnRate','halfGauge','footLength','rollerRadius','bladeZ','bladeWidth','cut','heap'])
        require(positive(p[k],10),k);
      continue;
    }
    require(positive(p.turnR)&&positive(p.frontZ)&&p.pin<0&&Number.isFinite(p.pin),'wheelbase');
    require(Number.isInteger(p.axles)&&p.axles>=2&&p.axles<=6&&positive(p.spacing),'axles');
    const group=p.spacing*(p.axles-1)/2;
    require(positive(p.bogie)&&positive(p.tail)&&p.bogie>group&&p.bogie+group<p.tail,'bogie');
    for(const k of ['ratio','slew','launch','shift'])require(positive(p.backing?.[k],k==='ratio'?1:10),k);
    if(p.tub){
      require(positive(p.capacity,5000)&&positive(p.tub.width)&&positive(p.tub.height)&&positive(p.tub.length),'bed');
    }else require(positive(p.capacityKg,150000),'deck');
  }
  return ids.size;
}
