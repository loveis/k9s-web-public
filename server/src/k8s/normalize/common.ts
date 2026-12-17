// 정규화 공통 도우미: 기본 필드, 수량 파싱, pod template 참조 수집
export type Row = Record<string, any> & { uid: string; ns: string; name: string };

export function base(o: any): Row {
  const m = o.metadata ?? {};
  return {
    uid: m.uid ?? `${m.namespace ?? ''}/${m.name}`,
    ns: m.namespace ?? '',
    name: m.name ?? '',
    labels: m.labels ?? {},
    born: m.creationTimestamp ? Date.parse(m.creationTimestamp) : 0,
    deleting: !!m.deletionTimestamp,
    ownerRefs: (m.ownerReferences ?? []).map((r: any) => ({ kind: r.kind, name: r.name, uid: r.uid, controller: !!r.controller })),
  };
}

/** "100m" "1" "500u" "2k" → millicores (소수 첫째 자리까지) */
export function cpuM(q: unknown): number | null {
  if (q == null || q === '') return null;
  const m = /^([0-9.]+)([a-zA-Z]*)$/.exec(String(q));
  if (!m) return null;
  const n = Number(m[1]);
  const mult: Record<string, number> = { '': 1000, n: 1e-6, u: 1e-3, m: 1, k: 1e6, M: 1e9 };
  const f = mult[m[2]!];
  return f === undefined ? null : Math.round(n * f * 10) / 10;
}

/** "128Mi" "1Gi" "1000000" "1G" → MiB (정수 반올림) */
export function memMi(q: unknown): number | null {
  if (q == null || q === '') return null;
  const m = /^([0-9.]+)([a-zA-Z]*)$/.exec(String(q));
  if (!m) return null;
  const n = Number(m[1]);
  const mult: Record<string, number> = {
    '': 1, k: 1e3, M: 1e6, G: 1e9, T: 1e12, Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4,
  };
  const f = mult[m[2]!];
  return f === undefined ? null : Math.round((n * f) / 1024 ** 2);
}

export const ts = (s: unknown): number | null => (typeof s === 'string' && s ? Date.parse(s) : null);

/** pod spec 의 volumes·projected·envFrom·env.valueFrom·imagePullSecrets 가 가리키는 cm/secret/pvc 이름 */
export function podRefs(spec: any): { cm: string[]; secret: string[]; pvc: string[]; pullSecret: string[] } {
  const cm = new Set<string>(), secret = new Set<string>(), pvc = new Set<string>(), pull = new Set<string>();
  for (const v of spec?.volumes ?? []) {
    if (v.configMap?.name) cm.add(v.configMap.name);
    if (v.secret?.secretName) secret.add(v.secret.secretName);
    if (v.persistentVolumeClaim?.claimName) pvc.add(v.persistentVolumeClaim.claimName);
    for (const s of v.projected?.sources ?? []) {
      if (s.configMap?.name) cm.add(s.configMap.name);
      if (s.secret?.name) secret.add(s.secret.name);
    }
  }
  for (const c of [...(spec?.containers ?? []), ...(spec?.initContainers ?? [])]) {
    for (const e of c.envFrom ?? []) {
      if (e.configMapRef?.name) cm.add(e.configMapRef.name);
      if (e.secretRef?.name) secret.add(e.secretRef.name);
    }
    for (const e of c.env ?? []) {
      if (e.valueFrom?.configMapKeyRef?.name) cm.add(e.valueFrom.configMapKeyRef.name);
      if (e.valueFrom?.secretKeyRef?.name) secret.add(e.valueFrom.secretKeyRef.name);
    }
  }
  for (const s of spec?.imagePullSecrets ?? []) if (s.name) pull.add(s.name);
  return { cm: [...cm], secret: [...secret], pvc: [...pvc], pullSecret: [...pull] };
}

export const selectorOf = (s: any): { matchLabels: Record<string, string>; matchExpressions: unknown[] } =>
  ({ matchLabels: s?.matchLabels ?? {}, matchExpressions: s?.matchExpressions ?? [] });
