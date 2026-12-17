#!/usr/bin/env bash
# E2E 환경 준비·정리 함수 (source 해서 쓴다): 이미지 빌드·노드 로드, ingress-nginx, sinks, 테스트 SA kubeconfig, Helm 설치(IfNotPresent), Ingress port-forward
#   source tests/support/env.sh && e2e_env_up      # 끝나면 BASE 를 출력한다. 이후 BASE=... node tests/e2e/flow.e2e.mjs
#   source tests/support/env.sh && e2e_env_down    # 릴리스·네임스페이스·port-forward·시험 자원·(우리가 띄운) sinks 정리
# 환경변수: E2E_NS(k9sweb-p9) E2E_REL(k9s) E2E_PORT(18480) K9SWEB_SKIP_BUILD=1 K9SWEB_SKIP_LOAD=1 K9SWEB_KUBE_CONTEXT K9SWEB_KIND_NODE
_e2e_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export MSYS_NO_PATHCONV=1
E2E_CTX="${K9SWEB_KUBE_CONTEXT:-docker-desktop}"; E2E_NODE="${K9SWEB_KIND_NODE:-desktop-control-plane}"
E2E_NS="${E2E_NS:-k9sweb-p9}"; E2E_REL="${E2E_REL:-k9s}"; E2E_PORT="${E2E_PORT:-18480}"
E2E_WL_NS="${E2E_WL_NS:-k9sweb-p9-e2e}"   # 시험 워크로드 네임스페이스 (릴리스 네임스페이스는 보호됨)
E2E_STATE="$_e2e_root/.data/e2e"
E2E_HELM="$_e2e_root/.tools/helm.exe"; [ -x "$E2E_HELM" ] || E2E_HELM=helm
_k() { kubectl --context "$E2E_CTX" "$@"; }
_h() { "$E2E_HELM" --kube-context "$E2E_CTX" "$@"; }

e2e_env_up() {
  ( set -eu
    cd "$_e2e_root"; mkdir -p "$E2E_STATE"
    if [ -z "${K9SWEB_SKIP_BUILD:-}" ]; then docker build -q -t k9s-web:dev . >/dev/null; fi
    if [ -z "${K9SWEB_SKIP_LOAD:-}" ]; then docker save k9s-web:dev | docker exec -i "$E2E_NODE" ctr -n k8s.io images import - >/dev/null; fi
    bash tests/support/ingress-nginx.sh
    if ! curl -fs -o /dev/null http://127.0.0.1:8025/api/v2/messages; then bash tests/support/sinks.sh up; : > "$E2E_STATE/sinks-started"; fi
    # 앱 Pod 안에서 쓰는 테스트 SA kubeconfig (쓰기·exec 가능 SA, 서버 주소는 클러스터 내부 주소로)
    K9SWEB_E2E_WRITE=1 node tests/support/mk-kubeconfig.mjs | sed -E 's#(server:) .*#\1 https://kubernetes.default.svc:443#' > "$E2E_STATE/kc.yaml"
    _k delete ns "$E2E_NS" --ignore-not-found --wait=true >/dev/null 2>&1 || true
    _h upgrade --install "$E2E_REL" chart/k9s-web -n "$E2E_NS" --create-namespace --wait --timeout 240s \
      --set image.repository=k9s-web --set image.tag=dev --set image.pullPolicy=IfNotPresent --set nodeEnv=development \
      --set publicOrigin="http://127.0.0.1:$E2E_PORT" --set trustProxy=true --set ingress.enabled=true >"$E2E_STATE/helm.log" 2>&1 || { cat "$E2E_STATE/helm.log"; exit 1; }
    if [ -f "$E2E_STATE/pf.pid" ]; then kill "$(cat "$E2E_STATE/pf.pid")" 2>/dev/null || true; fi
    nohup kubectl --context "$E2E_CTX" -n ingress-nginx port-forward svc/ingress-nginx-controller "$E2E_PORT:80" >"$E2E_STATE/pf.log" 2>&1 &
    echo $! > "$E2E_STATE/pf.pid"; disown 2>/dev/null || true
    for _ in $(seq 1 60); do curl -fs -o /dev/null "http://127.0.0.1:$E2E_PORT/readyz" && break; sleep 2; done
    curl -fs -o /dev/null "http://127.0.0.1:$E2E_PORT/readyz"
  ) || { echo "e2e_env_up 실패"; return 1; }
  export BASE="http://127.0.0.1:$E2E_PORT"
  echo "e2e env up: BASE=$BASE ns=$E2E_NS release=$E2E_REL kubeconfig=$E2E_STATE/kc.yaml"
}

e2e_env_down() {
  if [ -f "$E2E_STATE/pf.pid" ]; then kill "$(cat "$E2E_STATE/pf.pid")" 2>/dev/null || true; rm -f "$E2E_STATE/pf.pid"; fi
  _h uninstall "$E2E_REL" -n "$E2E_NS" >/dev/null 2>&1 || true
  _k delete ns "$E2E_NS" "$E2E_WL_NS" --ignore-not-found --wait=false >/dev/null 2>&1 || true
  if [ -f "$E2E_STATE/sinks-started" ]; then bash "$_e2e_root/tests/support/sinks.sh" down; rm -f "$E2E_STATE/sinks-started"; fi
  rm -f "$E2E_STATE/kc.yaml"
  echo "e2e env down"
}
