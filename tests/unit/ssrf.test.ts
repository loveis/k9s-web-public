// SSRF 가드: 링크 로컬·메타데이터는 차단, 사설망·loopback 은 허용(사내 도구), 요청 시점에도 막는다
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { blockedHostReason, isBlockedIp, resolveSafe, safeRequest, SsrfError } from '../../server/src/notify/channels/ssrf.ts';

test('차단 IP: 링크 로컬 v4/v6, 메타데이터, v4-mapped', () => {
  for (const ip of ['169.254.169.254', '169.254.0.1', '169.254.255.255', 'fe80::1', 'fe80::abcd:1', 'febf::1', '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', 'fd00:ec2::254', '100.100.100.200', '[fe80::1]']) {
    assert.ok(isBlockedIp(ip), ip);
  }
});

test('차단 IP: 0.0.0.0/8, NAT64 64:ff9b::/96, IPv4 호환 ::a.b.c.d', () => {
  for (const ip of ['0.0.0.0', '0.1.2.3', '::', '64:ff9b::1', '64:ff9b::a9fe:a9fe', '64:ff9b::8.8.8.8', '::169.254.169.254', '::a9fe:a9fe', '::8.8.8.8']) assert.ok(isBlockedIp(ip), ip);
  assert.ok(!isBlockedIp('::1'), '::1 은 loopback 이라 허용');
  assert.ok(!isBlockedIp('1.0.0.1'));
});

test('허용 IP: 사설망·loopback·공인', () => {
  for (const ip of ['10.0.0.5', '172.16.3.4', '192.168.1.1', '127.0.0.1', '::1', 'fd12:3456::1', '8.8.8.8', '169.253.1.1', '169.255.0.1', 'fec0::1', '::ffff:10.0.0.1', '2606:4700::1111']) {
    assert.ok(!isBlockedIp(ip), ip);
  }
});

test('호스트 이름 차단: 메타데이터 이름과 리터럴', () => {
  assert.ok(blockedHostReason('metadata.google.internal'));
  assert.ok(blockedHostReason('Metadata.Google.Internal.'));
  assert.ok(blockedHostReason('169.254.169.254'));
  assert.ok(blockedHostReason('[fe80::1]'));
  assert.equal(blockedHostReason('hooks.slack.com'), null);
  assert.equal(blockedHostReason('10.1.2.3'), null);
});

test('safeRequest 는 차단 주소를 연결 전에 거절한다', async () => {
  for (const u of ['http://169.254.169.254/latest/meta-data', 'http://[fe80::1]/x', 'http://metadata.google.internal/computeMetadata/v1/', 'ftp://example.com/x']) {
    await assert.rejects(safeRequest(u, { timeoutMs: 2000 }), SsrfError, u);
  }
});

test('DNS 로 풀린 뒤에도 검사한다 (resolveSafe 는 loopback 이름은 통과)', async () => {
  const a = await resolveSafe('localhost');
  assert.ok(!isBlockedIp(a.address));
});

test('사설망·loopback 서버로는 요청이 나가고 리다이렉트는 따라가지 않는다', async () => {
  const srv = createServer((req, res) => {
    if (req.url === '/redir') { res.writeHead(302, { location: 'http://169.254.169.254/' }); return res.end(); }
    res.end('pong');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    assert.deepEqual(await safeRequest(base + '/', { method: 'GET' }), { status: 200, body: 'pong' });
    assert.equal((await safeRequest(base + '/redir', { method: 'GET' })).status, 302);
  } finally { srv.close(); srv.closeAllConnections(); }
});
