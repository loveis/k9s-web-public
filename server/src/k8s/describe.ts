// kubectl describe 와 비슷한 요약 텍스트 (필터된 객체 + 이벤트만 사용, Secret 값은 절대 쓰지 않는다)
import { filterObject, secretKeyInfo } from './yaml-filter.ts';

const kv = (m: Record<string, string> | undefined, max = 140): string[] =>
  Object.entries(m ?? {}).map(([k, v]) => `${k}=${String(v).length > max ? String(v).slice(0, max) + '…' : v}`);
const block = (title: string, lines: string[]): string => `${title}:${lines.length ? '\n' + lines.map((l) => '  ' + l).join('\n') : ' <none>'}`;

export interface EventLite { type: string; reason: string; message: string; count: number; last: number | null; src: string }

export function describe(raw: any, events: EventLite[]): string {
  const o = filterObject(raw);
  const m = o.metadata ?? {}, spec = o.spec ?? {}, st = o.status ?? {};
  const out: string[] = [];
  out.push(`Name:         ${m.name}`);
  if (m.namespace) out.push(`Namespace:    ${m.namespace}`);
  out.push(`Kind:         ${o.kind ?? ''}`);
  out.push(`Created:      ${m.creationTimestamp ?? ''}`);
  out.push(block('Labels', kv(m.labels)));
  out.push(block('Annotations', kv(m.annotations)));
  if (m.ownerReferences?.length) out.push(block('Controlled By', m.ownerReferences.map((r: any) => `${r.kind}/${r.name}`)));

  switch (raw.kind) {
    case 'Pod': {
      out.push(`Status:       ${st.phase ?? ''}`, `Node:         ${spec.nodeName ?? ''}`, `IP:           ${st.podIP ?? ''}`);
      const cs = new Map<string, any>((st.containerStatuses ?? []).map((c: any) => [c.name, c]));
      for (const c of spec.containers ?? []) {
        const s = cs.get(c.name);
        const state: string = s?.state ? Object.keys(s.state)[0] ?? 'unknown' : 'unknown';
        out.push(`Container ${c.name}:`, `  Image:     ${c.image}`, `  State:     ${state}${s?.state?.[state]?.reason ? ` (${s.state[state].reason})` : ''}`,
          `  Ready:     ${s?.ready ?? false}`, `  Restarts:  ${s?.restartCount ?? 0}`);
        if (s?.lastState?.terminated) out.push(`  Last Term: ${s.lastState.terminated.reason ?? ''} exit=${s.lastState.terminated.exitCode}`);
        out.push(`  Requests:  ${kv(c.resources?.requests).join(' ')}`, `  Limits:    ${kv(c.resources?.limits).join(' ')}`);
      }
      break;
    }
    case 'Deployment': case 'StatefulSet': case 'DaemonSet': case 'ReplicaSet':
      out.push(`Replicas:     ${spec.replicas ?? st.desiredNumberScheduled ?? ''} desired | ${st.updatedReplicas ?? ''} updated | ${st.readyReplicas ?? st.numberReady ?? 0} ready`);
      out.push(`Selector:     ${kv(spec.selector?.matchLabels).join(',')}`);
      out.push(`Images:       ${(spec.template?.spec?.containers ?? []).map((c: any) => c.image).join(', ')}`);
      break;
    case 'Job': out.push(`Completions:  ${spec.completions ?? 1}`, `Succeeded:    ${st.succeeded ?? 0}`, `Failed:       ${st.failed ?? 0}`); break;
    case 'CronJob': out.push(`Schedule:     ${spec.schedule}`, `Suspend:      ${!!spec.suspend}`, `Last Schedule: ${st.lastScheduleTime ?? '<none>'}`); break;
    case 'Service':
      out.push(`Type:         ${spec.type}`, `IP:           ${spec.clusterIP}`, `Selector:     ${kv(spec.selector).join(',')}`);
      out.push(block('Ports', (spec.ports ?? []).map((p: any) => `${p.name ?? ''} ${p.port}/${p.protocol} -> ${p.targetPort}`)));
      break;
    case 'Secret':
      out.push(`Type:         ${raw.type ?? 'Opaque'}`, block('Data', secretKeyInfo(raw).map((k) => `${k.name}: ${k.len} bytes`)));
      break;
    case 'ConfigMap': out.push(block('Data keys', Object.keys(raw.data ?? {}))); break;
    case 'PersistentVolumeClaim':
      out.push(`Status:       ${st.phase}`, `Volume:       ${spec.volumeName ?? ''}`, `Capacity:     ${st.capacity?.storage ?? ''}`, `StorageClass: ${spec.storageClassName ?? ''}`);
      break;
    case 'Node': out.push(`Kubelet:      ${st.nodeInfo?.kubeletVersion ?? ''}`, `Unschedulable: ${!!spec.unschedulable}`); break;
    default: break;
  }
  if (st.conditions?.length) out.push(block('Conditions', st.conditions.map((c: any) => `${c.type}=${c.status}${c.reason ? ` (${c.reason})` : ''}`)));
  out.push(block('Events', events.map((e) => `${e.type}  ${e.reason}  x${e.count}  ${e.src}  ${e.message}`)));
  return out.join('\n') + '\n';
}
