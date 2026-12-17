// 가짜 Slack incoming webhook: POST /services/* 에 "ok" 로 답한다. 포트는 FAKE_SLACK_PORT (기본 18082)
import { startSink } from './sink-lib.mjs';

startSink('fake-slack', Number(process.env.FAKE_SLACK_PORT ?? 18082), (req) =>
  req.url.startsWith('/services/') ? { body: 'ok', headers: { 'content-type': 'text/plain' } } : { status: 404, body: 'no_service' });
