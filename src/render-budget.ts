/** 센서·물리 갱신과 별개로 화면 표시 횟수를 제한합니다. */
export class RenderBudget {
  private dirty = true;
  private animated = false;
  private lastMaxFps = 0;
  private nextAt = 0;

  invalidate(): void { this.dirty = true; }

  shouldRender(now: number, animated: boolean, maxFps = 0): boolean {
    const changed = animated !== this.animated || maxFps !== this.lastMaxFps;
    this.animated = animated;
    this.lastMaxFps = maxFps;
    if (!this.dirty && !changed && !animated) return false;
    const interval = maxFps > 0 ? 1000 / maxFps : 0;
    const tolerance = interval > 0 ? Math.min(2.5, interval * 0.15) : 0;
    if (!changed && animated && interval > 0 && now + tolerance < this.nextAt) return false;
    this.nextAt = this.dirty || changed || interval === 0 || now - this.nextAt > interval
      ? now + interval : this.nextAt + interval;
    this.dirty = false;
    return true;
  }
}
