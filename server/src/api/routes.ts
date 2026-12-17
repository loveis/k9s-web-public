// 메트릭·로그 라벨에 쓰는 알려진 라우트 표 (여기에 없는 경로는 모두 'unmatched' — 라벨 폭증·주입 방지)
const EXACT = new Set([
  '/healthz', '/readyz', '/api/auth/login', '/api/auth/logout', '/api/me', '/api/me/password',
  '/api/clusters', '/api/clusters/test', '/api/kubeconfig/contexts', '/api/users',
  '/api/notify', '/api/notify/channels', '/api/notify/policy', '/api/notify/test', '/api/notify/channels/telegram/getme', '/api/inbox', '/api/inbox/read-all', '/api/me/mute', '/api/audit', '/api/audit.csv',
]);

const PATTERNS: [RegExp, string][] = [
  [/^\/api\/clusters\/[A-Za-z0-9_-]+$/, '/api/clusters/:id'],
  [/^\/api\/clusters\/[A-Za-z0-9_-]+\/(?:test|switch)$/, '/api/clusters/:id/:action'],
  [/^\/api\/users\/[^/]+$/, '/api/users/:id'],
  [/^\/api\/notify\/rules\/[a-z]+$/, '/api/notify/rules/:id'],
  [/^\/api\/notify\/channels\/[a-z]+$/, '/api/notify/channels/:type'],
  [/^\/api\/notify\/channels\/[a-z]+\/test$/, '/api/notify/channels/:type/test'],
  [/^\/api\/inbox\/\d+\/(?:read|resolve)$/, '/api/inbox/:id/:action'],
  [/^\/api\/users\/[^/]+\/reset$/, '/api/users/:id/reset'],
  [/^\/api\/users\/[^/]+\/grants\/[A-Za-z0-9_-]+$/, '/api/users/:id/grants/:cid'],
  [/^\/api\/c\/[A-Za-z0-9_-]+\/(?:xray|pulses)$/, '/api/c/:cid/:view'],
  [/^\/api\/c\/[A-Za-z0-9_-]+\/pf-command$/, '/api/c/:cid/pf-command'],
  [/^\/api\/c\/[A-Za-z0-9_-]+\/r\/[a-z]+$/, '/api/c/:cid/r/:kind'],
  [/^\/api\/c\/[A-Za-z0-9_-]+\/r\/nodes\/[^/]+\/cordon$/, '/api/c/:cid/r/nodes/:name/cordon'],
  [/^\/api\/c\/[A-Za-z0-9_-]+\/r\/[a-z]+\/[^/]+\/[^/]+$/, '/api/c/:cid/r/:kind/:ns/:name'],
  [/^\/api\/c\/[A-Za-z0-9_-]+\/r\/[a-z]+\/[^/]+\/[^/]+\/(?:yaml|scale|restart|trigger|suspend|cordon|decode)$/, '/api/c/:cid/r/:kind/:ns/:name/:action'],
  [/^\/api\/audit\/\d+$/, '/api/audit/:id'],
];

export function routeLabel(path: string): string {
  if (EXACT.has(path)) return path;
  for (const [re, label] of PATTERNS) if (re.test(path)) return label;
  return 'unmatched';
}
