// 웹훅 수신 sink: 받은 요청(헤더·원문 본문)을 기록한다. 포트는 WEBHOOK_SINK_PORT (기본 18081)
import { startSink } from './sink-lib.mjs';

startSink('webhook-sink', Number(process.env.WEBHOOK_SINK_PORT ?? 18081), () => ({ body: '{"ok":true}' }));
