// Headless scheduler. Systems register in dependency order, consume seconds and return activity.
export class World {
  constructor({ seed = 1, rate = 60, maxSteps = 4 } = {}) {
    if (!(rate > 0 && Number.isFinite(rate)) || !Number.isInteger(maxSteps) || maxSteps < 1) throw new RangeError('Invalid clock');
    this.dt = 1 / rate;
    this.maxSteps = maxSteps;
    this.systems = new Map();
    this.reset(seed);
  }

  reset(seed) {
    this.seed = seed >>> 0 || 1;
    this.tick = this.remainder = 0;
    this.busy = true;
  }

  random() {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  use(name, step, every = 1) {
    if (this.systems.has(name) || typeof step !== 'function' || !Number.isInteger(every) || every < 1)
      throw new Error('Invalid or duplicate system ' + name);
    this.systems.set(name, { step, every });
    return this;
  }

  advance(elapsed) {
    if (!Number.isFinite(elapsed) || elapsed < 0) return false;
    this.remainder += Math.min(elapsed, this.maxSteps * this.dt);
    let active = false, steps = 0;
    while (this.remainder + 1e-10 >= this.dt && steps < this.maxSteps) {
      this.remainder -= this.dt;
      this.tick++;
      steps++;
      for (const system of this.systems.values()) {
        if (this.tick % system.every === 0)
          active = system.step(this.dt * system.every, this.tick * this.dt) || active;
      }
    }
    if (steps) this.busy = !!active;
    return this.busy;
  }
}

// Definitions are immutable. Runtime state belongs to each spawned instance.
export class Registry {
  constructor() { this.items = new Map(); }
  register(id, spec) {
    if (!id || this.items.has(id)) throw new Error('Duplicate or missing id ' + id);
    const entry = Object.freeze({ ...spec, id });
    this.items.set(id, entry);
    return entry;
  }
  get(id) {
    if (!this.items.has(id)) throw new Error('Unknown id ' + id);
    return this.items.get(id);
  }
}
