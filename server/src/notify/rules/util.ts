// 규칙 공통 도우미 (대상 이름 표기, 분 단위 변환)
import type { Row } from '../../k8s/normalize/common.ts';

export const MIN = 60_000;
export const DAY = 86_400_000;

const KIND_LABEL: Record<string, string> = { deploy: 'deployment', sts: 'statefulset', ds: 'daemonset' };
/** 워크로드 행의 대상 표기 (deployment/name) */
export const wlTgt = (r: Row): string => `${KIND_LABEL[r.kind] ?? r.kind}/${r.name}`;
export const minutes = (ms: number): number => Math.max(1, Math.round(ms / MIN));

/** 한 파드의 CPU(m)·메모리(Mi) limit 합. limit 이 없는 컨테이너가 있으면 null (비율을 정할 수 없음). */
export function podLimit(r: Row, key: 'cpu' | 'mem'): number | null {
  let sum = 0;
  for (const c of (r.ctn ?? []) as Row[]) {
    const v = c.lim?.[key];
    if (v == null || v <= 0) return null;
    sum += v;
  }
  return sum > 0 ? sum : null;
}
