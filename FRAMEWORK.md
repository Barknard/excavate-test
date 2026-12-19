# Building on ExcavATE

Read [Realism and design sources](REALISM.md) for physical assumptions, visual references and the three passes. The modules under `src/framework` have no DOM, audio or WebGL dependency. Serve the project root over HTTP to play. Run `node --test tests/framework.mjs` with Node 24 to check the simulation.

## Run a small world

```js
import {World} from './src/framework/world.js';
import {Sand} from './src/sim.js';
import {KIND} from './src/materials.js';

const land = new Sand(128,16);
land.fill(2.6,123,true);
const world = new World({seed:123});
world.use('soil',dt => land.step(dt));
world.use('rain',dt => land.addWater(1,1,1.4,dt*3),6);
land.addMound(1,1,.8,22,.25,KIND.silt,true);
for (let i=0;i<600;i++) world.advance(1/60);
```

The clock uses seconds. Systems run in registration order, with a multiple of the fixed interval for slower systems. Long frames are capped at four physics steps. Register cosmetic updates outside the simulation. Return a truthy value when rendering needs to stay awake. The clock provides a seeded random stream. Legacy effects, terrain and machine decisions also use their own randomness, so a seed alone does not guarantee identical playback.

## Ground and water

World positions use metres. Material volumes in the current solver are summed cell depths. Multiply by `land.dx ** 2` to convert to cubic metres. A bucket removes material via `cutBelow`. `spillEdges` returns only the retained amount. Deposit that amount with `addMound`. For soil conservation, account for height, suspended grains, active particles, payload and exported sediment. The `fine` array is included in `sed`.

Add profiles at the end of `extendGround` in `src/framework/earth.js` before importing the solver. The base index selects a shared texture and default physics. For example

```js
registerGround(table,'loam',1,{
  density:1450, hold:.13, soak:.009, settle:.27,
  col:['#98714d','#624832','#422e24']
});
```

Keep IDs stable. The current edge encoding supports 32 profiles. Add the new ID to `GROUND_PICK`, define the contact sound alias and adjust the material test count. The terrain skin and deeper layers are separate. The Preserve retains sparse strata and cure age within the session. Suspended mass settles before a streamed chunk leaves. Saved sand alone does not contain the complete live world.

## Vehicles

The constructor gets services in its context, including the recipe. A plain object is enough to test a new behavior without Three.js.

```js
import {registerVehicle,spawnVehicle} from './src/framework/fleet.js';

class Cart {
  constructor({sand,recipe}) { this.sand=sand; this.kind=recipe.spec.kind; }
  update(dt) { return false; }
}
registerVehicle('cart',{cls:Cart,spec:{kind:'cart',steer:'wheel'},actions:['drive'],roof:'led'});
const cart=spawnVehicle('cart',{sand:land});
world.use('cart',dt=>cart.update(dt));
```

A playable machine should extend `Machine`, define its dimensions, implement the appropriate actions, provide its rig and home, and be added to the fleet roster and tray. The driller is a working example. `machines/kit.js` builds wheels, glass cabins, hydraulics and light attachment points. Roof types are `rotor`, `led` and `bar`. Use a `beaconAt` or `lightBar` marker. Set a lamp footprint to keep light outside the machine. Keep rendering optional in new simulation systems.

## Performance and release

Auto quality steps down after sustained slow frames and recovers more slowly. It controls pixel budget, shadows, terrain normals and projected light count. Manual modes live in the grown-up panel. Test a dig with water at the same seed, viewport and zoom. Inspect both game modes, both cameras, the material dialog, dusk and reduced flashing. Run real-device checks separately from desktop touch emulation. Keep new module and asset URLs in `sw.js` and increment the cache and build marker together.
