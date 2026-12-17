// 서버·브라우저가 함께 쓰는 상태 판정 (kubectl 식 Pod STATUS, 칩 색, 잡 상태) — STATUS 로직의 단일 출처
/** kubectl get pods 의 STATUS 열과 같은 규칙으로 raw Pod 의 상태 문자열을 만든다. */
export function podStatus(pod) {
  const meta = pod.metadata ?? {}, st = pod.status ?? {}, spec = pod.spec ?? {};
  let reason = st.phase ?? 'Unknown';
  if (st.reason) reason = st.reason;
  let initing = false;
  const inits = st.initContainerStatuses ?? [];
  for (let i = 0; i < inits.length; i++) {
    const c = inits[i], s = c.state ?? {};
    if (s.terminated && s.terminated.exitCode === 0) continue;
    if (s.terminated) {
      reason = s.terminated.reason ? 'Init:' + s.terminated.reason : s.terminated.signal ? `Init:Signal:${s.terminated.signal}` : `Init:ExitCode:${s.terminated.exitCode}`;
    } else if (s.waiting && s.waiting.reason && s.waiting.reason !== 'PodInitializing') {
      reason = 'Init:' + s.waiting.reason;
    } else {
      reason = `Init:${i}/${spec.initContainers?.length ?? inits.length}`;
    }
    initing = true;
    break;
  }
  if (!initing) {
    let hasRunning = false;
    const cs = st.containerStatuses ?? [];
    for (let i = cs.length - 1; i >= 0; i--) {
      const s = cs[i].state ?? {};
      if (s.waiting && s.waiting.reason) reason = s.waiting.reason;
      else if (s.terminated && s.terminated.reason) reason = s.terminated.reason;
      else if (s.terminated) reason = s.terminated.signal ? `Signal:${s.terminated.signal}` : `ExitCode:${s.terminated.exitCode}`;
      else if (s.running && cs[i].ready) hasRunning = true;
    }
    if (reason === 'Completed' && hasRunning) reason = 'Running';
  }
  if (meta.deletionTimestamp) reason = st.reason === 'NodeLost' ? 'Unknown' : 'Terminating';
  if (reason === 'Failed' ) reason = 'Error';
  if (reason === 'Succeeded') reason = 'Completed';
  if (reason === 'Pending' && !initing) {
    const cs = st.containerStatuses ?? [];
    if (cs.length || st.conditions?.some((c) => c.type === 'PodScheduled' && c.status === 'True')) reason = cs.length ? 'ContainerCreating' : 'Pending';
  }
  return reason;
}

/** 디자인 podSt: 상태 문자열 → 칩 색. 'ok' | 'wait' | 'warn' | 'run' | 'bad' */
export function podChip(status) {
  const m = { Running: 'ok', Completed: 'wait', Pending: 'warn', ContainerCreating: 'run', Terminating: 'warn' };
  if (status in m) return m[status];
  return status.startsWith('Init:') && /^Init:\d+\/\d+$/.test(status) ? 'run' : 'bad';
}

/** 잡 행(job 정규화 결과) → 'Complete' | 'Failed' | 'Running' */
export function jobStatus(j) {
  if (j.cond?.type === 'Complete') return 'Complete';
  if (j.cond?.type === 'Failed') return 'Failed';
  return 'Running';
}

/** 워크로드(deploy/sts/ds) 정상 여부: 준비된 수가 원하는 수와 같은가 */
export const workloadOk = (w) => w.ready >= w.rep;
