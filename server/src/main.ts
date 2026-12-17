// 서버 진입점. DB 열기 → 마이그레이션 → 마스터 키 검증 → 초기 admin → 클러스터 레지스트리 → HTTP/WS/metrics 기동
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname } from 'node:path';
import { createApp } from './app.ts';
import { metricSources, startMetricsServer } from './api/health.ts';
import { ensureInitialAdmin } from './bootstrap.ts';
import { ClusterRegistry } from './clusters/registry.ts';
import { loadConfig } from './config.ts';
import { dummyVerify } from './crypto/password.ts';
import { secretboxFromEnv, verifyKeyCanary } from './crypto/secretbox.ts';
import { openDb } from './db/db.ts';
import { migrate } from './db/migrate.ts';
import { log } from './log.ts';
import { createInboxHandler } from './api/inbox.ts';
import { createNotifyHandler } from './api/notify.ts';
import { NotifyEngine, seedNotify } from './notify/engine.ts';
import { channelsApi } from './api/channels.ts';
import { handleXray } from './api/xray.ts';
import { createChannels } from './notify/channels/index.ts';
import { startDigest } from './notify/digest.ts';
import { startRetention } from './retention.ts';
import { WsHub } from './ws/hub.ts';

async function main(): Promise<void> {
  const config = loadConfig();
  const box = secretboxFromEnv(config.masterKeyB64, config.masterKeyId);
  mkdirSync(dirname(config.dbPath), { recursive: true });
  const db = openDb(config.dbPath);
  const applied = migrate(db);
  if (applied.length) log('info', '마이그레이션 적용', { versions: applied });
  const k = verifyKeyCanary(db, box);
  if (!k.ok) log('error', `master key mismatch (kid=${box.kid}): ${k.reason} — /readyz 는 503 을 반환합니다.`);
  await ensureInitialAdmin(db, config.initialAdminPw);
  await dummyVerify(''); // 더미 해시를 기동 시 미리 만든다 (첫 로그인 타이밍 차이 방지)

  const registry = new ClusterRegistry(db, box, { alwaysOn: true }); // 알림 엔진이 쓰는 종류는 구독자가 없어도 항상 켠다
  const hub = new WsHub(db, config, registry);
  metricSources.push(() => registry.metricLines());
  seedNotify(db);
  const channels = createChannels(db, { box, publicOrigin: config.publicOrigin });
  const engine = new NotifyEngine({ db, registry, hub, deliver: channels.deliver, publicOrigin: config.publicOrigin });
  const stopRetention = startRetention(db); // 매일 03:00(TZ) 감사 보존 정리
  let stopDigest = (): void => {};
  if (k.ok) { registry.startHealth(); engine.start(); channels.resume(); stopDigest = startDigest(db, box, channels); }
  // 알림 설정 API 가 외부 채널(slack·telegram·email·webhook) 요청을 넘기는 어댑터
  const extChannels = { put: channelsApi.put, test: channelsApi.test, telegramGetMe: channelsApi.getMe };

  const server = createServer(createApp({ db, box, config, registry, hub, handlers: [createNotifyHandler(engine, extChannels), channelsApi.handle, createInboxHandler(engine), handleXray] }));
  server.on('upgrade', (req, socket, head) => hub.handleUpgrade(req, socket, head));
  server.listen(config.port, config.host, () => log('info', 'listening', { port: config.port, metricsPort: config.metricsPort }));
  const metrics = startMetricsServer(config.metricsPort, config.host);

  const shutdown = (): void => {
    server.close(); metrics.close(); engine.stop(); stopDigest(); stopRetention(); channels.close(); hub.close(); registry.stop();
    try { db.close(); } catch { /* 이미 닫힘 */ }
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((e: unknown) => {
  log('error', '기동 실패', { err: e instanceof Error ? e.message : String(e) });
  process.exit(1);
});
