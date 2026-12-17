// Pod 정규화: kubectl 식 상태, 컨테이너별 req/lim·lastTerm, 소유 체인, 볼륨·env 참조
import { podStatus } from '../../../../shared/status.js';
import { base, cpuM, memMi, podRefs, ts, type Row } from './common.ts';

const term = (t: any): { reason: string; exitCode: number; at: number | null } | null =>
  t ? { reason: t.reason ?? (t.signal ? `Signal:${t.signal}` : `ExitCode:${t.exitCode}`), exitCode: t.exitCode ?? 0, at: ts(t.finishedAt) } : null;

function ctnRow(spec: any, st: any | undefined): Record<string, any> {
  const s = st?.state ?? {};
  const state = s.running ? 'running' : s.terminated ? 'terminated' : s.waiting ? 'waiting' : 'unknown';
  const res = spec.resources ?? {};
  return {
    name: spec.name, image: spec.image, ready: !!st?.ready, restarts: st?.restartCount ?? 0, state,
    reason: s.waiting?.reason ?? s.terminated?.reason ?? '',
    ports: (spec.ports ?? []).map((p: any) => ({ name: p.name ?? '', port: p.containerPort, protocol: p.protocol ?? 'TCP' })),
    req: { cpu: cpuM(res.requests?.cpu), mem: memMi(res.requests?.memory) },
    lim: { cpu: cpuM(res.limits?.cpu), mem: memMi(res.limits?.memory) },
    lastTerm: term(st?.lastState?.terminated),
  };
}

/** 최상위 소유자: ReplicaSet 은 이름의 해시 접미사를 떼어 deploy 로 본다 (정확한 체인은 rs 행으로 XRay 가 풀이). */
export function topOwner(refs: { kind: string; name: string; controller: boolean }[]): { kind: string; name: string } | null {
  const r = refs.find((x) => x.controller) ?? refs[0];
  if (!r) return null;
  switch (r.kind) {
    case 'ReplicaSet': return { kind: 'deploy', name: r.name.replace(/-[a-z0-9]+$/, '') };
    case 'StatefulSet': return { kind: 'sts', name: r.name };
    case 'DaemonSet': return { kind: 'ds', name: r.name };
    case 'Job': return { kind: 'job', name: r.name };
    default: return { kind: r.kind, name: r.name };
  }
}

export function normalizePod(o: any): Row {
  const r = base(o);
  const spec = o.spec ?? {}, st = o.status ?? {};
  const byName = (list: any[] | undefined) => new Map<string, any>((list ?? []).map((c) => [c.name, c]));
  const cs = byName(st.containerStatuses), is = byName(st.initContainerStatuses);
  const ctn = (spec.containers ?? []).map((c: any) => ctnRow(c, cs.get(c.name)));
  const init = (spec.initContainers ?? []).map((c: any) => ctnRow(c, is.get(c.name)));
  const status = podStatus(o);
  const last = ctn.map((c: Record<string, any>) => c.lastTerm).filter(Boolean).sort((a: any, b: any) => (b.at ?? 0) - (a.at ?? 0))[0] ?? null;
  const sched = (st.conditions ?? []).find((c: any) => c.type === 'PodScheduled' && c.status === 'False');
  return {
    ...r,
    phase: st.phase ?? 'Unknown', status,
    ready: [ctn.filter((c: Record<string, any>) => c.ready).length, ctn.length],
    restarts: ctn.reduce((a: number, c: Row) => a + c.restarts, 0),
    lastTerm: last,
    ctn, init,
    node: spec.nodeName ?? '', ip: st.podIP ?? '', qos: st.qosClass ?? '', sa: spec.serviceAccountName ?? 'default',
    w: topOwner(r.ownerRefs),
    refs: podRefs(spec),
    sched: sched ? { reason: sched.reason ?? '', message: sched.message ?? '', since: ts(sched.lastTransitionTime) } : null,
    pendingSince: st.phase === 'Pending' ? (ts(st.startTime) ?? r.born) : null,
    cpu: null, mem: null,
  };
}
