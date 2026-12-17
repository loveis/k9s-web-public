// ListWatch 단위 테스트: 410 relist+diff, stall watchdog, 주기 relist, 네임스페이스 fallback, forbidden
import test from 'node:test';
import assert from 'node:assert/strict';
import { K8sError, type KubeApi, type WatchEvent } from '../../server/src/k8s/client.ts';
import { KINDS } from '../../server/src/k8s/kinds.ts';
import { ListWatch, type LwEvent } from '../../server/src/k8s/listwatch.ts';

const cm = (name: string, rv: string, ns = 'a') => ({ metadata: { uid: `u-${name}`, name, namespace: ns, resourceVersion: rv, creationTimestamp: '2026-12-16T00:00:00Z' }, data: { k: 'v' } });

/** 가짜 API: list 응답 큐와 watch 동작을 테스트가 정한다 */
class Fake implements KubeApi {
  lists: ((path: string) => any)[] = [];
  watches: ((q: Record<string, string>, emit: (e: WatchEvent) => void, signal: AbortSignal) => Promise<void>)[] = [];
  listPaths: string[] = []; watchQueries: Record<string, string>[] = [];
  async getJson(path: string): Promise<any> {
    this.listPaths.push(path);
    const f = this.lists.length > 1 ? this.lists.shift()! : this.lists[0]!;
    const r = f(path); if (r instanceof Error) throw r; return r;
  }
  async watch(_p: string, q: Record<string, string>, on: (e: WatchEvent) => void, signal: AbortSignal): Promise<void> {
    this.watchQueries.push(q);
    const f = this.watches.length > 1 ? this.watches.shift()! : this.watches[0]!;
    return f(q, on, signal);
  }
}
const hang = (_q: any, _e: any, signal: AbortSignal) => new Promise<void>((res) => signal.addEventListener('abort', () => res(), { once: true }));
const list = (items: any[], rv: string) => () => ({ items, metadata: { resourceVersion: rv } });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => boolean, ms = 3000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout'); await wait(5); } };

test('list 후 watch: ADDED/MODIFIED/DELETED 가 행과 이벤트로 반영되고 raw 객체는 남지 않는다', async () => {
  const f = new Fake(); f.lists = [list([cm('x', '1')], '10')];
  let emit!: (e: WatchEvent) => void;
  f.watches = [(_q, e, s) => { emit = e; return hang(_q, e, s); }];
  const lw = new ListWatch(f, KINDS.cm!, { retryMs: 10 });
  const evs: LwEvent[] = []; lw.on((e) => evs.push(e));
  lw.start();
  assert.equal(await lw.whenSettled(), 'ready');
  assert.deepEqual([...lw.rows.values()].map((r) => r.name), ['x']);
  assert.deepEqual(lw.rows.get('u-x')!.keys, ['k']);
  await until(() => !!emit);
  assert.equal(f.watchQueries[0]!.resourceVersion, '10'); assert.equal(f.watchQueries[0]!.allowWatchBookmarks, 'true');
  emit({ type: 'ADDED', object: cm('y', '11') });
  emit({ type: 'BOOKMARK', object: { metadata: { resourceVersion: '12' } } });
  emit({ type: 'DELETED', object: cm('x', '13') });
  assert.deepEqual([...lw.rows.values()].map((r) => r.name), ['y']);
  assert.deepEqual(evs.filter((e) => e.type !== 'state').map((e) => e.type + ':' + (e as any).row.name), ['up:y', 'del:x']);
  lw.stop();
});

test('410 Gone: relist 하고 diff 로 up/del 만 보낸다', async () => {
  const f = new Fake();
  f.lists = [list([cm('a1', '1'), cm('a2', '1')], '10'), list([cm('a2', '1'), cm('a3', '5')], '20')];
  f.watches = [async (_q, emit) => { emit({ type: 'ERROR', object: { code: 410, message: 'too old' } }); }, hang];
  const lw = new ListWatch(f, KINDS.cm!, { retryMs: 10 });
  const evs: string[] = []; lw.on((e) => { if (e.type !== 'state') evs.push(e.type + ':' + e.row.name); });
  lw.start();
  await until(() => lw.relists.gone === 1 && f.watchQueries.length >= 2);
  assert.deepEqual([...lw.rows.values()].map((r) => r.name).sort(), ['a2', 'a3']);
  assert.deepEqual(evs.sort(), ['del:a1', 'up:a3']);
  assert.equal(f.watchQueries[1]!.resourceVersion, '20');
  lw.stop();
});

test('stall watchdog: 이벤트가 끊기면 같은 resourceVersion 으로 watch 를 다시 건다', async () => {
  const f = new Fake(); f.lists = [list([cm('x', '1')], '10')]; f.watches = [hang];
  const lw = new ListWatch(f, KINDS.cm!, { stallMs: 60, relistMs: 60_000, retryMs: 10 });
  lw.start();
  await until(() => f.watchQueries.length >= 3);
  assert.ok(f.watchQueries.every((q) => q.resourceVersion === '10'));
  assert.ok((lw.relists['stall-rewatch'] ?? 0) >= 2);
  assert.equal(f.listPaths.length, 1, 'stall 은 relist 가 아니라 re-watch');
  lw.stop();
});

test('주기 relist: relistMs 가 지나면 list 를 다시 한다', async () => {
  const f = new Fake(); f.lists = [list([cm('x', '1')], '10'), list([cm('x', '1'), cm('z', '2')], '11')]; f.watches = [hang];
  const lw = new ListWatch(f, KINDS.cm!, { stallMs: 60_000, relistMs: 80, retryMs: 10 });
  lw.start();
  await until(() => lw.rows.size === 2);
  assert.ok((lw.relists.periodic ?? 0) >= 1);
  lw.stop();
});

test('lastEventAgeSeconds: 이벤트가 오면 0 근처로 돌아간다', async () => {
  let t = 1000; const f = new Fake(); f.lists = [list([], '1')]; f.watches = [hang];
  const lw = new ListWatch(f, KINDS.cm!, { now: () => t, stallMs: 1e9, relistMs: 1e9 });
  lw.start(); await lw.whenSettled();
  t += 7000;
  assert.equal(lw.lastEventAgeSeconds(), 7);
  lw.stop();
});

test('클러스터 범위 list 가 403 이면 context 네임스페이스 범위로 fallback', async () => {
  const f = new Fake();
  f.lists = [(p) => (p === '/api/v1/configmaps' ? new K8sError(403, 'forbidden') : { items: [cm('only', '1', 'team-a')], metadata: { resourceVersion: '3' } })];
  f.watches = [hang];
  const lw = new ListWatch(f, KINDS.cm!, { defaultNs: 'team-a', retryMs: 10 });
  lw.start();
  assert.equal(await lw.whenSettled(), 'ready');
  assert.equal(lw.scope, 'team-a');
  assert.deepEqual(f.listPaths, ['/api/v1/configmaps', '/api/v1/namespaces/team-a/configmaps']);
  lw.stop();
});

test('네임스페이스 범위도 403 이면 forbidden 상태 (규칙 평가에서 제외)', async () => {
  const f = new Fake(); f.lists = [() => new K8sError(403, 'forbidden')]; f.watches = [hang];
  const lw = new ListWatch(f, KINDS.cm!, { retryMs: 10 });
  lw.start();
  assert.equal(await lw.whenSettled(), 'forbidden');
  assert.equal(lw.snapshot().length, 0);
  lw.stop();
  const nodes = new ListWatch(f, KINDS.nodes!, { retryMs: 10 });
  nodes.start(); assert.equal(await nodes.whenSettled(), 'forbidden'); nodes.stop();
});

test('events 는 1시간 지난 항목을 버린다', async () => {
  const now = Date.parse('2026-12-16T10:00:00Z');
  const ev = (n: string, last: string) => ({ metadata: { uid: n, name: n, namespace: 'a', resourceVersion: '1', creationTimestamp: last }, involvedObject: {}, lastTimestamp: last });
  const f = new Fake(); f.lists = [list([ev('old', '2026-12-16T08:00:00Z'), ev('new', '2026-12-16T09:50:00Z')], '5')]; f.watches = [hang];
  const lw = new ListWatch(f, KINDS.events!, { now: () => now });
  lw.start(); await lw.whenSettled();
  assert.deepEqual([...lw.rows.values()].map((r) => r.name), ['new']);
  lw.stop();
});
