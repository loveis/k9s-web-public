// CronJob 실행 놓침: 예정 시각(마지막 정규화 때 계산한 nextRun)에서 {min}분 지나도 lastScheduleTime 이 따라오지 않음
import type { Finding, Params, StateCtx } from '../types.ts';
import { MIN } from './util.ts';

export const id = 'cron';
export const needs = ['cronjobs'];

export function evaluate(ctx: StateCtx, p: Params, now: number): Finding[] {
  const out: Finding[] = [];
  for (const r of ctx.rows('cronjobs') ?? []) {
    if (r.deleting || r.suspend || r.nextRun == null) continue;
    const due: number = r.nextRun;
    if (now - due < (p.min ?? 15) * MIN || (r.lastSchedule ?? 0) >= due) continue;
    out.push({ rule: id, cl: ctx.cluster.id, tgt: `cronjob/${r.name}`, ns: r.ns, body: `cronjob/${r.name} ${new Date(due).toISOString().slice(0, 16).replace('T', ' ')}(UTC) 실행을 놓침` });
  }
  return out;
}
