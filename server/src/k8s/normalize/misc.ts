// svc/ing/cm/secret/pvc/node/ns/event 정규화 (Secret 은 키 이름과 길이만 남긴다)
import { X509Certificate } from 'node:crypto';
import { base, cpuM, memMi, ts, type Row } from './common.ts';

export function normalizeSvc(o: any): Row {
  const r = base(o), spec = o.spec ?? {}, st = o.status ?? {};
  const lb = (st.loadBalancer?.ingress ?? []).map((i: any) => i.ip ?? i.hostname).filter(Boolean);
  return {
    ...r, type: spec.type ?? 'ClusterIP', cip: spec.clusterIP ?? '',
    eip: lb.join(',') || (spec.externalIPs ?? []).join(',') || (spec.type === 'LoadBalancer' ? '<pending>' : ''),
    ports: (spec.ports ?? []).map((p: any) => ({ name: p.name ?? '', port: p.port, target: p.targetPort, nodePort: p.nodePort ?? null, protocol: p.protocol ?? 'TCP' })),
    selector: spec.selector ?? {},
  };
}

export function normalizeIng(o: any): Row {
  const r = base(o), spec = o.spec ?? {};
  const backends: { svc: string; port: unknown }[] = [];
  const add = (b: any): void => { if (b?.service?.name) backends.push({ svc: b.service.name, port: b.service.port?.number ?? b.service.port?.name ?? null }); };
  add(spec.defaultBackend);
  for (const rule of spec.rules ?? []) for (const p of rule.http?.paths ?? []) add(p.backend);
  return {
    ...r, class: spec.ingressClassName ?? o.metadata?.annotations?.['kubernetes.io/ingress.class'] ?? '',
    hosts: (spec.rules ?? []).map((x: any) => x.host).filter(Boolean),
    tls: (spec.tls ?? []).map((t: any) => ({ secretName: t.secretName ?? '', hosts: t.hosts ?? [] })),
    backends,
    addr: (o.status?.loadBalancer?.ingress ?? []).map((i: any) => i.ip ?? i.hostname).filter(Boolean).join(','),
  };
}

export function normalizeCm(o: any): Row {
  return { ...base(o), keys: [...Object.keys(o.data ?? {}), ...Object.keys(o.binaryData ?? {})] };
}

/** data 값은 길이만 계산하고 버린다. kubernetes.io/tls 는 인증서 만료 시각만 파싱해 둔다. */
export function normalizeSecret(o: any): Row {
  const r = base(o);
  const data: Record<string, string> = o.data ?? {};
  const keys = Object.entries(data).map(([name, v]) => ({ name, len: Buffer.from(String(v), 'base64').length }));
  let tlsNotAfter: number | null = null;
  if (o.type === 'kubernetes.io/tls' && data['tls.crt']) {
    try { tlsNotAfter = Date.parse(new X509Certificate(Buffer.from(data['tls.crt'], 'base64')).validTo); } catch { tlsNotAfter = null; }
  }
  return { ...r, type: o.type ?? 'Opaque', keys, tlsNotAfter };
}

export function normalizePvc(o: any): Row {
  const r = base(o), spec = o.spec ?? {}, st = o.status ?? {};
  return {
    ...r, phase: st.phase ?? 'Pending', cap: st.capacity?.storage ?? '', req: spec.resources?.requests?.storage ?? '',
    modes: spec.accessModes ?? [], sc: spec.storageClassName ?? '', vol: spec.volumeName ?? '', usage: null,
  };
}

export function normalizeNode(o: any): Row {
  const r = base(o), spec = o.spec ?? {}, st = o.status ?? {};
  const cond = (t: string): any => (st.conditions ?? []).find((c: any) => c.type === t);
  const rd = cond('Ready');
  const roles = Object.keys(r.labels).filter((k) => k.startsWith('node-role.kubernetes.io/')).map((k) => k.split('/')[1]).join(',') || '<none>';
  return {
    ...r, roles,
    ready: { status: rd?.status ?? 'Unknown', since: ts(rd?.lastTransitionTime), heartbeat: ts(rd?.lastHeartbeatTime) },
    pressure: { mem: cond('MemoryPressure')?.status === 'True', disk: cond('DiskPressure')?.status === 'True', pid: cond('PIDPressure')?.status === 'True' },
    unsched: !!spec.unschedulable,
    cap: { cpu: cpuM(st.capacity?.cpu), mem: memMi(st.capacity?.memory) },
    alloc: { cpu: cpuM(st.allocatable?.cpu), mem: memMi(st.allocatable?.memory) },
    ver: st.nodeInfo?.kubeletVersion ?? '',
    ip: (st.addresses ?? []).find((a: any) => a.type === 'InternalIP')?.address ?? '',
    cpu: null, mem: null,
  };
}

export const normalizeNs = (o: any): Row => ({ ...base(o), ns: o.metadata?.name ?? '', phase: o.status?.phase ?? 'Active' });

export function normalizeEvent(o: any): Row {
  const r = base(o), inv = o.involvedObject ?? {};
  const last = ts(o.lastTimestamp) ?? ts(o.eventTime) ?? ts(o.series?.lastObservedTime) ?? r.born;
  return {
    ...r, inv: { kind: inv.kind ?? '', name: inv.name ?? '', uid: inv.uid ?? '' },
    type: o.type ?? 'Normal', reason: o.reason ?? '', message: o.message ?? '',
    count: o.count ?? o.series?.count ?? 1, first: ts(o.firstTimestamp) ?? r.born, last,
    src: o.source?.component ?? o.reportingComponent ?? '',
  };
}
