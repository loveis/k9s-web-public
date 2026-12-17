#!/usr/bin/env bash
# docker-desktop(kind 기반)에 ingress-nginx 를 멱등 설치하고 호스트에서 닿는 방법을 확인한다
#   사용법: ingress-nginx.sh            (설치 + 대기 + 포트 확인)
#   kind 노드가 80/443 을 호스트에 매핑하지 않으면(docker-desktop 기본) port-forward 가 대체 경로다:
#     kubectl -n ingress-nginx port-forward svc/ingress-nginx-controller <로컬포트>:80
set -eu
CTX="${K9SWEB_KUBE_CONTEXT:-docker-desktop}"
NODE="${K9SWEB_KIND_NODE:-desktop-control-plane}"
VER="${INGRESS_NGINX_VERSION:-controller-v1.12.1}"
k() { kubectl --context "$CTX" "$@"; }

if k -n ingress-nginx get deploy ingress-nginx-controller >/dev/null 2>&1 \
  && [ "$(k -n ingress-nginx get deploy ingress-nginx-controller -o jsonpath='{.status.readyReplicas}')" = "1" ]; then
  echo "ingress-nginx: 이미 설치됨"
else
  manifest="${TMPDIR:-/tmp}/ingress-nginx-$VER.yaml"
  [ -s "$manifest" ] || curl -fsSL -o "$manifest" "https://raw.githubusercontent.com/kubernetes/ingress-nginx/$VER/deploy/static/provider/kind/deploy.yaml"
  # 노드가 외부 레지스트리를 못 당기므로 호스트 docker 로 받아 노드 containerd 에 넣는다 (digest 고정은 떼어 tag 로 해석되게 한다)
  for img in $(grep -oE 'registry\.k8s\.io/ingress-nginx/[^ @"]+' "$manifest" | sort -u); do
    if ! docker exec "$NODE" ctr -n k8s.io images ls -q | grep -qx "$img"; then
      docker image inspect "$img" >/dev/null 2>&1 || docker pull "$img"
      docker save "$img" | docker exec -i "$NODE" ctr -n k8s.io images import --all-platforms - >/dev/null
    fi
  done
  k label node "$NODE" ingress-ready=true --overwrite >/dev/null # kind provider 매니페스트의 nodeSelector
  sed -E 's/(image: [^ @]+)@sha256:[0-9a-f]+/\1/' "$manifest" | k apply -f -
  k -n ingress-nginx rollout status deploy/ingress-nginx-controller --timeout=180s
  k -n ingress-nginx wait --for=condition=complete job --all --timeout=120s >/dev/null 2>&1 || true
fi

# admission webhook 이 준비될 때까지 (Ingress 생성이 거부되는 것을 막는다)
for _ in $(seq 1 30); do
  [ -n "$(k -n ingress-nginx get endpoints ingress-nginx-controller-admission -o jsonpath='{.subsets[*].addresses[*].ip}' 2>/dev/null)" ] && break
  sleep 2
done

# 호스트 80/443 매핑 여부
if docker port "$NODE" 80 >/dev/null 2>&1 || docker port "$NODE" 443 >/dev/null 2>&1; then
  echo "ports: 노드가 80/443 을 호스트에 매핑함"
else
  echo "ports: 노드가 80/443 을 호스트에 매핑하지 않음 -> port-forward 로 접근 (helm.sh 가 자동 사용)"
fi
