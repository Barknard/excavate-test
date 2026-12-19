// The shared actions the fleet is built from. Each verb is written once, as methods on Machine (machine.js: driving,
// routes, reading a painted area, giving way, finding a truck) or on the family base a machine grows from (LoaderBase,
// TruckBase). A machine's RECIPE lists the verbs it does; any one of the methods named below is enough to count.
// check.mjs fails a push when a recipe names a verb its machine has no method for.
export const ACTIONS = {
  trench: {what:'pull a chain cutter through the soil and sidecast the spoil', methods:['cut']},
  transport:{what:'dispatch, secure and deliver equipment',methods:['align']},
  drive: { what: 'drive to a spot, find a way round, give way, park', methods: ['goTo', 'driveStep', 'followRoute'] },
  survey: { what: 'read a painted area and plan the passes or spots to work it', methods: ['planArea'] },
  dig: { what: 'take ground away (bucket, blade cut, scoop)', methods: ['scoopTool', 'scoop', 'armStep', 'pushTool'] },
  carry: { what: 'hold a load while it drives', methods: ['dropLoad', 'placeCargo'] },
  dump: { what: 'put a load down: tip, pour, lay', methods: ['dropLoad', 'pourOut', 'unloadSteps'] },
  push: { what: 'shove loose ground ahead of a blade', methods: ['pushTool', 'plowTool'] },
  grade: { what: 'cut or fill to one level along a stroke', methods: ['gradeTool'] },
  haul: { what: 'take loads from a digger or crane and drive them away', methods: ['canReceive', 'receive', 'placeCargo'] },
  spray: { what: 'water the ground', methods: ['sprayTool'] },
  spread: { what: 'meter aggregate from a hopper', methods: ['applyStrip'] },
  reclaim: { what: 'mill and remix a road', methods: ['applyStrip'] },
  seed: { what: 'seed a meadow', methods: ['rollTool'] },
  pave: { what: 'grade and lay compacted hot mix', methods: ['rollTool'] },
  roll: { what: 'pack the ground firm', methods: ['rollTool'] },
  lift: { what: 'pick things up with a crane arm', methods: ['pickSteps', 'craneSteps'] },
  break: { what: 'hammer rock into smaller pieces', methods: ['breakSteps'] },
  winch: { what: 'pull a stuck machine free, or drag a log or a small rock, on a cable from a front winch (winch.js addWinch)', methods: ['winchSteps'] },
  drill: { what: 'drill a borehole to start a live water spring', methods: ['drillSteps'] },
};
// true when machine class C has a method for verb v
export function canDo(C, v) {
  const a = ACTIONS[v];
  return !!a && a.methods.some((m) => typeof C.prototype[m] === 'function');
}
