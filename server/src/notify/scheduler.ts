// 주기 작업 실행기: 이름 붙은 작업을 간격마다 돌리고, 이전 실행이 끝나기 전에는 겹쳐 실행하지 않는다
export class Scheduler {
  private timers: ReturnType<typeof setInterval>[] = [];
  private running = new Set<string>();
  private stopped = false;

  /** immediate 이면 등록 즉시 한 번 실행한다. */
  every(name: string, ms: number, fn: () => Promise<void> | void, o: { immediate?: boolean } = {}): void {
    const run = (): void => {
      if (this.stopped || this.running.has(name)) return;
      this.running.add(name);
      Promise.resolve().then(fn).catch(() => undefined).finally(() => this.running.delete(name));
    };
    const t = setInterval(run, ms);
    t.unref();
    this.timers.push(t);
    if (o.immediate) run();
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }
}
