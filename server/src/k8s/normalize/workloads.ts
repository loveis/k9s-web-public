// deploy/sts/ds/rs/job/cronjob 정규화
import { base, podRefs, selectorOf, ts, type Row } from './common.ts';
import { nextCronRun } from './cron.ts';

const images = (spec: any): string[] => (spec?.containers ?? []).map((c: any) => c.image);

/** deploy/sts/ds 공통. prev 가 있으면 notReadySince 를 이어 계산한다 (store 책임이라 여기서 prev 를 받음). */
function workload(kind: 'deploy' | 'sts' | 'ds', o: any, prev?: Row): Row {
  const r = base(o), spec = o.spec ?? {}, st = o.status ?? {}, tpl = spec.template?.spec;
  const rep = kind === 'ds' ? (st.desiredNumberScheduled ?? 0) : (spec.replicas ?? 1);
  const ready = st.numberReady ?? st.readyReplicas ?? 0;
  const prog = (st.conditions ?? []).find((c: any) => c.type === 'Progressing');
  const notReady = ready < rep;
  return {
    ...r, kind, rep, ready,
    updated: st.updatedReplicas ?? st.updatedNumberScheduled ?? 0,
    available: st.availableReplicas ?? st.numberAvailable ?? 0,
    selector: selectorOf(spec.selector),
    refs: podRefs(tpl),
    images: images(tpl),
    gen: o.metadata?.generation ?? 0, obsGen: st.observedGeneration ?? 0,
    progressing: prog ? { status: prog.status, reason: prog.reason ?? '' } : null,
    notReadySince: notReady ? (prev?.notReadySince ?? Date.now()) : null,
    restartedAt: spec.template?.metadata?.annotations?.['kubectl.kubernetes.io/restartedAt'] ?? null,
    strategy: spec.strategy?.type ?? spec.updateStrategy?.type ?? '',
  };
}

export const normalizeDeploy = (o: any, prev?: Row): Row => workload('deploy', o, prev);
export const normalizeSts = (o: any, prev?: Row): Row => workload('sts', o, prev);
export const normalizeDs = (o: any, prev?: Row): Row => workload('ds', o, prev);

export function normalizeRs(o: any): Row {
  const r = base(o), spec = o.spec ?? {}, st = o.status ?? {};
  return { ...r, selector: selectorOf(spec.selector), rep: spec.replicas ?? 0, ready: st.readyReplicas ?? 0 };
}

export function normalizeJob(o: any): Row {
  const r = base(o), spec = o.spec ?? {}, st = o.status ?? {};
  const c = (st.conditions ?? []).find((x: any) => (x.type === 'Complete' || x.type === 'Failed') && x.status === 'True');
  return {
    ...r, completions: spec.completions ?? 1, succeeded: st.succeeded ?? 0, failed: st.failed ?? 0, active: st.active ?? 0,
    backoffLimit: spec.backoffLimit ?? 6,
    cond: c ? { type: c.type, reason: c.reason ?? '', at: ts(c.lastTransitionTime) } : null,
    start: ts(st.startTime), done: ts(st.completionTime) ?? (c?.type === 'Failed' ? ts(c.lastTransitionTime) : null),
    selector: selectorOf(spec.selector),
    refs: podRefs(spec.template?.spec),
  };
}

export function normalizeCronJob(o: any): Row {
  const r = base(o), spec = o.spec ?? {}, st = o.status ?? {};
  return {
    ...r, schedule: spec.schedule ?? '', timeZone: spec.timeZone ?? null, suspend: !!spec.suspend,
    lastSchedule: ts(st.lastScheduleTime), lastSuccess: ts(st.lastSuccessfulTime),
    active: (st.active ?? []).map((a: any) => a.name),
    startingDeadlineSeconds: spec.startingDeadlineSeconds ?? null,
    nextRun: spec.suspend ? null : nextCronRun(spec.schedule ?? '', Date.now()),
    refs: podRefs(spec.jobTemplate?.spec?.template?.spec),
  };
}
