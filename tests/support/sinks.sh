#!/usr/bin/env bash
# 통합 테스트용 sink 를 호스트에 띄우고 내린다. 사용법: sinks.sh up|down
#   MailHog 컨테이너(SMTP 1025, API 8025), webhook-sink 18081, fake-slack 18082, fake-telegram 18083
set -u
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
state="${TMPDIR:-/tmp}/k9sweb-sinks"
mkdir -p "$state"
WEBHOOK_SINK_PORT="${WEBHOOK_SINK_PORT:-18081}"; FAKE_SLACK_PORT="${FAKE_SLACK_PORT:-18082}"; FAKE_TELEGRAM_PORT="${FAKE_TELEGRAM_PORT:-18083}"
export WEBHOOK_SINK_PORT FAKE_SLACK_PORT FAKE_TELEGRAM_PORT

wait_http() { # url, 최대 30회
  for _ in $(seq 1 30); do curl -fs -o /dev/null "$1" && return 0; sleep 0.5; done
  echo "timeout waiting for $1" >&2; return 1
}

case "${1:-}" in
  up)
    docker rm -f k9sweb-mailhog >/dev/null 2>&1
    docker run -d --name k9sweb-mailhog -p 127.0.0.1:1025:1025 -p 127.0.0.1:8025:8025 mailhog/mailhog:latest >/dev/null || exit 1
    for s in webhook-sink:"$WEBHOOK_SINK_PORT" fake-slack:"$FAKE_SLACK_PORT" fake-telegram:"$FAKE_TELEGRAM_PORT"; do
      name="${s%%:*}"
      nohup node "$here/$name.mjs" >"$state/$name.log" 2>&1 &
    done
    wait_http "http://127.0.0.1:8025/api/v2/messages" && wait_http "http://127.0.0.1:$WEBHOOK_SINK_PORT/__requests" \
      && wait_http "http://127.0.0.1:$FAKE_SLACK_PORT/__requests" && wait_http "http://127.0.0.1:$FAKE_TELEGRAM_PORT/__requests" || exit 1
    echo "sinks up: smtp=1025 mailhog=8025 webhook=$WEBHOOK_SINK_PORT slack=$FAKE_SLACK_PORT telegram=$FAKE_TELEGRAM_PORT"
    ;;
  down)
    for p in "$WEBHOOK_SINK_PORT" "$FAKE_SLACK_PORT" "$FAKE_TELEGRAM_PORT"; do curl -fs -X POST -o /dev/null "http://127.0.0.1:$p/__quit" || true; done
    docker rm -f k9sweb-mailhog >/dev/null 2>&1 || true
    echo "sinks down"
    ;;
  *) echo "usage: sinks.sh up|down" >&2; exit 2 ;;
esac
