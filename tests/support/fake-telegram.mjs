// 가짜 Telegram Bot API: /bot<token>/sendMessage, /bot<token>/getMe. 포트는 FAKE_TELEGRAM_PORT (기본 18083)
import { startSink } from './sink-lib.mjs';

startSink('fake-telegram', Number(process.env.FAKE_TELEGRAM_PORT ?? 18083), (req, body) => {
  const m = /^\/bot([^/]+)\/(\w+)$/.exec(req.url);
  if (!m) return { status: 404, body: '{"ok":false,"description":"Not Found"}' };
  if (m[2] === 'getMe') return { body: JSON.stringify({ ok: true, result: { id: 123456789, is_bot: true, first_name: 'k9s fake', username: 'k9s_fake_bot' } }) };
  if (m[2] === 'sendMessage') {
    let j = {};
    try { j = JSON.parse(body); } catch { /* 형식 오류 */ }
    if (!j.chat_id || !j.text) return { status: 400, body: '{"ok":false,"error_code":400,"description":"Bad Request: chat_id and text are required"}' };
    return { body: JSON.stringify({ ok: true, result: { message_id: 1, chat: { id: j.chat_id }, text: j.text } }) };
  }
  return { status: 404, body: '{"ok":false,"description":"Not Found"}' };
});
