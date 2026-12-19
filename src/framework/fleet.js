import { Registry } from './world.js';

export const vehicles = new Registry();
const bars = new Set(['cabover','longnose','pickup','snowplow','flatbed','spreader','watertruck','logtruck']);
const leds = new Set(['strata','dumptruck','roller','padfoot','mixer','rockbreaker','driller']);

export function roofFor(kind) {
  return bars.has(kind) ? 'bar' : leds.has(kind) ? 'led' : 'rotor';
}

export function registerVehicle(id, { cls, spec, actions, ...options }) {
  if (typeof cls !== 'function' || !spec || !Array.isArray(actions)) throw new TypeError('Incomplete vehicle ' + id);
  return vehicles.register(id, {
    cls, spec, actions, roof: roofFor(spec.kind || id), mobility: spec.steer || 'fixed',
    ...options
  });
}

export function spawnVehicle(id, context) {
  const recipe = vehicles.get(id);
  const machine = new recipe.cls({ ...context, recipe });
  machine.recipe = recipe;
  return machine;
}

// Soil volume is stored in cell-depth units. The same bucket weighs more full of rock.
export function payload(machine, materials, capacity) {
  if (!(machine.load > 0 && capacity > 0)) return 0;
  const material = materials[machine.loadMat] || materials[0];
  const density = (material.density || 1600) + 300 * (machine.loadMoist || 0);
  return Math.min(1.35, machine.load / capacity * density / 1600);
}
