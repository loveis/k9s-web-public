// 출력 쪽 버퍼가 차면 입력 쪽을 잠시 멈췄다가 비면 다시 여는 도우미 (로그·exec 중계용)
const HIGH = 1 << 20, LOW = 1 << 18, POLL_MS = 25;

export interface Pausable { pause(): unknown; resume(): unknown }

export function backpressure(sink: { bufferedAmount: number }, src: Pausable): { check(): void; dispose(): void } {
  let timer: ReturnType<typeof setInterval> | null = null;
  const dispose = (): void => { if (timer) { clearInterval(timer); timer = null; } };
  return {
    check() {
      if (timer || sink.bufferedAmount < HIGH) return;
      src.pause();
      timer = setInterval(() => { if (sink.bufferedAmount < LOW) { dispose(); src.resume(); } }, POLL_MS);
    },
    dispose,
  };
}
