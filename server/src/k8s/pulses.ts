// Pulses(클러스터 개요) 집계: store 행에서 종류별 상태 개수·재시작·이벤트·사용량을 모은다. metrics 가 없으면 사용량은 null
import { podChip } from '../../../shared/status.js';
import type { Row } from './normalize/common.ts';

type Rows = Row[] | null | undefined;
export interface PulsesData { pods?: Rows; deploy?: Rows; sts?: Rows; ds?: Rows; jobs?: Rows; pvc?: Rows; nodes?: Rows; events?: Rows; ns?: Rows }

export const PULSES_KINDS = ['pods', 'deploy', 'sts', 'ds', 'jobs', 'pvc', 'nodes', 'events', 'ns'];

const tally = (xs: string[]): Record<string, number> => { const o: Record<string, number> = {}; for (const x of xs) o[x] = (o[x] ?? 0) + 1; return o; };
const podLite = (p: Row) => ({ ns: p.ns, name: p.name, node: p.node || '<none>', restarts: p.restarts, status: p.status, born: p.born });
const sum = (xs: (number | null | undefined)[]): number => xs.reduce<number>((a, x) => a + (x ?? 0), 0);

export function buildPulses(d: PulsesData, ns: string, metrics: boolean | null, now = Date.now()) {
  const inNs = (r: Row): boolean => ns === 'all' || r.ns === ns;
  const pods = (d.pods ?? []).filter(inNs);
  const wl = [...(d.deploy ?? []), ...(d.sts ?? []), ...(d.ds ?? [])].filter(inNs);
  const nodes = d.nodes ?? [];
  const events = (d.events ?? []).filter(inNs);
  const warn = events.filter((e) => e.type === 'Warning').sort((a, b) => b.last - a.last);
  const chip = (p: Row): string => podChip(p.status);
  const live = (p: Row): boolean => !['Completed', 'Error'].includes(p.status);

  const have = metrics === true && (d.pods ?? []).some((p) => p.cpu != null);
  const usage = (key: 'cpu' | 'mem') => {
    if (!have || !nodes.length) return null;
    const cap = sum(nodes.map((n) => n.cap?.[key]));
    return cap ? { used: sum((d.pods ?? []).filter(live).map((p) => p[key])), req: sum((d.pods ?? []).filter(live).flatMap((p) => (p.ctn ?? []).map((c: any) => c.req?.[key]))), cap } : null;
  };
  const reqOnly = (key: 'cpu' | 'mem') => ({ req: sum((d.pods ?? []).filter(live).flatMap((p) => (p.ctn ?? []).map((c: any) => c.req?.[key]))), cap: sum(nodes.map((n) => n.cap?.[key])) });

  return {
    ns, metrics: have,
    nodes: {
      total: nodes.length, ready: nodes.filter((n) => n.ready?.status === 'True').length,
      list: nodes.map((n) => {
        const ps = (d.pods ?? []).filter((p) => p.node === n.name && live(p));
        const pct = (key: 'cpu' | 'mem'): number | null => (have && n.cap?.[key] ? Math.round(sum(ps.map((p) => p[key])) / n.cap[key] * 100) : null);
        return { name: n.name, unsched: !!n.unsched, ready: n.ready?.status === 'True', cpuPct: pct('cpu'), memPct: pct('mem'), pods: ps.length };
      }),
    },
    pods: {
      total: pods.length, running: pods.filter((p) => p.status === 'Running').length,
      byStatus: tally(pods.map((p) => p.status)), restarts: sum(pods.map((p) => p.restarts)),
      bad: pods.filter((p) => chip(p) === 'bad').map(podLite), warn: pods.filter((p) => chip(p) === 'warn').map(podLite),
    },
    workloads: { total: wl.length, ready: wl.filter((w) => w.ready >= w.rep).length, byKind: { deploy: tally((d.deploy ?? []).filter(inNs).map((w) => (w.ready >= w.rep ? 'ready' : 'notReady'))), sts: tally((d.sts ?? []).filter(inNs).map((w) => (w.ready >= w.rep ? 'ready' : 'notReady'))), ds: tally((d.ds ?? []).filter(inNs).map((w) => (w.ready >= w.rep ? 'ready' : 'notReady'))) } },
    jobs: tally((d.jobs ?? []).filter(inNs).map((j) => j.cond?.type ?? 'Running')),
    pvc: tally((d.pvc ?? []).filter(inNs).map((v) => v.phase)),
    events: {
      byType: tally(events.map((e) => e.type)), warn1h: warn.filter((e) => now - e.last < 3600_000).length,
      recent: warn.slice(0, 5).map((e) => ({ type: e.type, reason: e.reason, kind: e.inv?.kind ?? '', ns: e.ns, name: e.inv?.name ?? '', msg: e.message, count: e.count, last: e.last })),
    },
    usage: { cpu: usage('cpu'), mem: usage('mem'), req: { cpu: reqOnly('cpu').req, mem: reqOnly('mem').req }, cap: { cpu: reqOnly('cpu').cap, mem: reqOnly('mem').cap } },
    namespaces: [...(d.ns ?? [])].map((n) => n.name).filter((n) => ns === 'all' || n === ns).sort().map((n) => {
      const ps = (d.pods ?? []).filter((p) => p.ns === n);
      return { n, t: ps.length, ok: ps.filter((p) => p.status === 'Running').length, w: ps.filter((p) => ['warn', 'run'].includes(chip(p))).length, b: ps.filter((p) => chip(p) === 'bad').length, c: ps.filter((p) => p.status === 'Completed').length };
    }),
  };
}
export type Pulses = ReturnType<typeof buildPulses>;
