// XRay 관계 트리 빌더: 정규화 행(ownerRefs·selector·refs·backends)만으로 노드 트리를 만든다. Secret 은 이름만 쓴다.
import { podChip } from '../../../shared/status.js';
import type { Row } from './normalize/common.ts';

export type XSt = 'ok' | 'bad' | 'warn' | 'run' | 'wait';
/** 디자인 xn() 과 같은 노드 모양. meta 는 이스케이프된 HTML 조각이다. ref 는 브라우저가 store 행을 찾는 열쇠 */
export interface XNode {
  id: string; kind: string; name: string; st: XSt; chip: string; meta: string; children: XNode[];
  ns?: string; ref?: { kind: string; ns: string; name: string; ctn?: number; tab?: string };
}
type Rows = Row[] | null | undefined;
/** null/undefined = 그 종류를 읽지 못함(권한·미기동). 없는 참조를 "없음" 으로 단정하지 않는다 */
export interface XData { pods?: Rows; deploy?: Rows; sts?: Rows; ds?: Rows; rs?: Rows; jobs?: Rows; cronjobs?: Rows; svc?: Rows; ing?: Rows; cm?: Rows; secrets?: Rows; pvc?: Rows }

export const XRAY_ROOTS = ['deploy', 'sts', 'ds', 'svc', 'cronjobs'] as const;

/** 루트별로 읽어야 할 종류 (svc·ing 은 워크로드 밑에도 붙으므로 항상 읽는다) */
export function xrayKinds(root: string): string[] {
  const base = ['pods', 'svc', 'ing', 'cm', 'secrets', 'pvc'];
  if (root === 'deploy') return [...base, 'deploy', 'rs'];
  if (root === 'cronjobs') return [...base, 'cronjobs', 'jobs'];
  return root === 'sts' || root === 'ds' ? [...base, root] : base;
}

const esc = (s: unknown): string => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const ageOf = (ms: number, now: number): string => {
  const m = Math.max(0, now - ms) / 60000;
  return m < 1 ? Math.max(1, Math.round(m * 60)) + 's' : m < 60 ? Math.floor(m) + 'm' : m < 1440 ? Math.floor(m / 60) + 'h' + (m < 600 ? Math.floor(m % 60) + 'm' : '') : Math.floor(m / 1440) + 'd';
};
const ACC: Record<string, string> = { ReadWriteOnce: 'RWO', ReadOnlyMany: 'ROX', ReadWriteMany: 'RWX', ReadWriteOncePod: 'RWOP' };
const xn = (id: string, kind: string, name: string, st: XSt, o: Partial<XNode> = {}): XNode => ({ id, kind, name, st, chip: '', meta: '', children: [], ...o });

/** child 의 ownerRefs 가 owner 를 가리키는가 (uid 가 있으면 uid, 없으면 kind+name) */
const ownedBy = (child: Row, owner: Row, kind: string): boolean =>
  child.ns === owner.ns && (child.ownerRefs ?? []).some((r: any) => (r.uid ? r.uid === owner.uid : r.kind === kind && r.name === owner.name));

/** 셀렉터가 비어 있지 않고 모든 키가 labels 에 있는가 */
const selects = (sel: Record<string, string> | undefined, labels: Record<string, string> | undefined): boolean => {
  const e = Object.entries(sel ?? {});
  return e.length > 0 && e.every(([k, v]) => labels?.[k] === v);
};

export function buildXray(d: XData, root: string, now = Date.now()): XNode[] {
  const pods = d.pods ?? [], rsAll = d.rs ?? [], svcs = d.svc ?? [], ings = d.ing ?? [], jobs = d.jobs ?? [];
  const idx = (rows: Rows): Map<string, Row> | null => (rows ? new Map(rows.map((r) => [`${r.ns}/${r.name}`, r])) : null);
  const cm = idx(d.cm), sec = idx(d.secrets), pvc = idx(d.pvc);
  const ref = (kind: string, r: Row, extra: Partial<NonNullable<XNode['ref']>> = {}) => ({ kind, ns: r.ns, name: r.name, ...extra });

  function missing(id: string, kind: string, name: string): XNode {
    return xn(id, kind, name, 'bad', { chip: '없음', meta: '참조되지만 존재하지 않습니다' });
  }

  function podNode(p: Row, pid: string): XNode {
    const id = pid + '/po:' + p.name, ps = podChip(p.status) as XSt;
    const ch: XNode[] = (p.ctn ?? []).map((c: any, i: number) => {
      const bad = i === 0 && ps === 'bad';
      return xn(id + '/c:' + c.name, 'container', c.name, bad ? 'bad' : p.status === 'Completed' ? 'wait' : ps === 'ok' || i > 0 ? 'ok' : ps,
        { chip: bad ? p.status : '', meta: `<span class="m">${esc(c.image)}</span>${i === 0 && p.restarts ? ` · 재시작 ${p.restarts}` : ''}`, ref: ref('pods', p, { ctn: i, tab: 'logs' }) });
    });
    const refs = p.refs ?? { cm: [], secret: [], pvc: [], pullSecret: [] };
    for (const n of refs.cm as string[]) {
      if (n === 'kube-root-ca.crt') continue;
      const r = cm?.get(`${p.ns}/${n}`);
      ch.push(cm && !r ? missing(id + '/cm:' + n, 'cm', n) : xn(id + '/cm:' + n, 'cm', n, 'ok', { meta: r ? `data ${r.keys.length} · env 로 주입` : '', ref: r ? ref('cm', r) : undefined }));
    }
    const pull = new Set<string>(refs.pullSecret ?? []);
    for (const n of new Set<string>([...refs.secret, ...pull])) {
      const r = sec?.get(`${p.ns}/${n}`);
      ch.push(sec && !r ? missing(id + '/sec:' + n, 'secrets', n)
        : xn(id + '/sec:' + n, 'secrets', n, 'ok', { meta: pull.has(n) && !refs.secret.includes(n) ? 'imagePullSecrets' : r?.type ?? '', ref: r ? ref('secrets', r) : undefined }));
    }
    for (const n of refs.pvc as string[]) {
      const r = pvc?.get(`${p.ns}/${n}`);
      if (pvc && !r) { ch.push(missing(id + '/pvc:' + n, 'pvc', n)); continue; }
      const bound = !r || r.phase === 'Bound';
      ch.push(xn(id + '/pvc:' + n, 'pvc', n, bound ? 'ok' : 'warn', { chip: bound ? '' : r!.phase, meta: r ? `${r.cap} · ${(r.modes ?? []).map((m: string) => ACC[m] ?? m).join(',')} · ${r.sc}` : '', ref: r ? ref('pvc', r) : undefined }));
    }
    ch.push(xn(id + '/sa', 'sa', p.sa || 'default', 'ok', { meta: '토큰 자동 마운트' }));
    const rd = p.ready ?? [0, (p.ctn ?? []).length];
    return xn(id, 'pods', p.name, ps === 'run' ? 'run' : ps, { chip: p.status, meta: `${rd[0]}/${rd[1]} ready · <span class="m">${esc(p.node || '<none>')}</span> · ${ageOf(p.born, now)}`, ref: ref('pods', p), children: ch });
  }

  function svcNode(s: Row, pid: string, withPods: boolean): XNode {
    const id = (pid ? pid + '/' : '') + 'svc:' + s.ns + '/' + s.name;
    const hasSel = Object.keys(s.selector ?? {}).length > 0;
    const mine = hasSel ? pods.filter((p) => p.ns === s.ns && selects(s.selector, p.labels)) : [];
    const eps = mine.filter((p) => p.status === 'Running').length;
    const ch: XNode[] = [];
    for (const i of ings) {
      const b = (i.backends ?? []).find((x: any) => x.svc === s.name);
      if (i.ns === s.ns && b) ch.push(xn(id + '/ing:' + i.name, 'ing', (i.hosts ?? []).join(',') || i.name, 'ok',
        { meta: `${(i.tls ?? []).length ? 'https' : 'http'} · ${esc(i.addr || '')} → ${esc(s.name)}:${esc(b.port ?? '')}`, ref: ref('ing', i) }));
    }
    if (withPods) ch.unshift(...mine.map((p) => podNode(p, id)));
    const ports = (s.ports ?? []).map((p: any) => `${p.port}${p.nodePort ? ':' + p.nodePort : ''}/${p.protocol}`).join(',');
    return xn(id, 'svc', s.name, hasSel && !eps ? 'bad' : 'ok', {
      ns: s.ns, chip: s.type, meta: `<span class="m">${esc(s.cip)} · ${esc(ports)}</span>${hasSel ? ` · endpoints ${eps}` : ' · 셀렉터 없음'}`, ref: ref('svc', s), children: ch,
    });
  }

  function workload(w: Row, kind: 'deploy' | 'sts' | 'ds'): XNode {
    const id = kind + ':' + w.ns + '/' + w.name;
    const own = kind === 'deploy' ? [] : pods.filter((p) => ownedBy(p, w, kind === 'sts' ? 'StatefulSet' : 'DaemonSet'));
    let ch: XNode[];
    let allPods: Row[] = own;
    if (kind === 'deploy') {
      const rss = rsAll.filter((r) => ownedBy(r, w, 'Deployment')).map((r) => ({ r, ps: pods.filter((p) => ownedBy(p, r, 'ReplicaSet')) }))
        .filter((x) => x.r.rep > 0 || x.ps.length).sort((a, b) => b.r.born - a.r.born);
      allPods = rss.flatMap((x) => x.ps);
      ch = rss.map(({ r, ps }) => xn(id + '/rs:' + r.name, 'rs', r.name, r.ready < r.rep ? 'bad' : 'ok',
        { chip: `${r.ready}/${r.rep}`, meta: r.rep > 0 ? `revision ${w.gen} · 현재 레플리카셋` : '이전 레플리카셋', children: ps.map((p) => podNode(p, id)) }));
    } else ch = own.map((p) => podNode(p, id));
    const mlabels = w.selector?.matchLabels ?? {};
    for (const s of svcs) {
      const sel = Object.entries(s.selector ?? {});
      if (s.ns === w.ns && sel.length && (allPods.some((p) => selects(s.selector, p.labels)) || sel.every(([k, v]) => mlabels[k] === v))) ch.push(svcNode(s, id, false));
    }
    return xn(id, kind, w.name, w.ready < w.rep ? 'bad' : 'ok', { ns: w.ns, chip: `${w.ready}/${w.rep}`, meta: `<span class="m">${esc((w.images ?? [])[0] ?? '')}</span>`, ref: ref(kind, w), children: ch });
  }

  function cron(c: Row): XNode {
    const id = 'cj:' + c.ns + '/' + c.name;
    const js = jobs.filter((j) => ownedBy(j, c, 'CronJob')).sort((a, b) => b.born - a.born).map((j) => {
      const jid = id + '/job:' + j.name, status = j.cond?.type === 'Complete' ? 'Complete' : j.cond?.type === 'Failed' ? 'Failed' : 'Running';
      return xn(jid, 'jobs', j.name, ({ Complete: 'ok', Failed: 'bad', Running: 'run' } as const)[status], {
        chip: status, meta: `${ageOf(j.born, now)} 전 시작`, ref: ref('jobs', j), children: pods.filter((p) => ownedBy(p, j, 'Job')).map((p) => podNode(p, jid)),
      });
    });
    return xn(id, 'cronjobs', c.name, c.suspend ? 'wait' : 'ok', {
      ns: c.ns, chip: c.suspend ? 'Suspended' : '', meta: `<span class="m">${esc(c.schedule)}</span> · ${c.lastSchedule ? `마지막 실행 ${ageOf(c.lastSchedule, now)} 전` : '아직 실행 안 됨'}`, ref: ref('cronjobs', c), children: js,
    });
  }

  switch (root) {
    case 'deploy': return (d.deploy ?? []).map((w) => workload(w, 'deploy'));
    case 'sts': return (d.sts ?? []).map((w) => workload(w, 'sts'));
    case 'ds': return (d.ds ?? []).map((w) => workload(w, 'ds'));
    case 'svc': return svcs.map((s) => svcNode(s, '', true));
    case 'cronjobs': return (d.cronjobs ?? []).map(cron);
    default: return [];
  }
}
