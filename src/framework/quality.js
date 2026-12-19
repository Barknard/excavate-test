// Hysteresis avoids a scene alternating between two costs. Never alter the physics clock.
export class Quality {
  constructor(touch = false) {
    this.level = touch ? 1 : 2;
    this.drop = 0;
    this.reset();
  }
  reset() {
    this.ms = 16;
    this.fast = this.slow = 0;
  }
  sample(dt) {
    if (!Number.isFinite(dt) || dt <= 0 || dt > .15) return false;
    this.ms += (dt * 1000 - this.ms) * .065;
    this.fast = this.ms < 18.5 ? this.fast + dt : 0;
    this.slow = this.ms > 23 ? this.slow + dt : 0;
    if (this.slow > 2) {
      if (this.level > 0) this.level--;
      else if (this.drop < .6) this.drop += .15;
      else return false;
    } else if (this.fast > 10) {
      if (this.drop > 0) this.drop = Math.max(0, this.drop-.15);
      else if (this.level < 2) this.level++;
      else return false;
    } else return false;
    this.reset();
    return true;
  }
}
