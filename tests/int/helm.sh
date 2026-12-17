#!/usr/bin/env bash
# P8 배포 하드닝 통합 시험: docker-desktop 에 Helm 으로 설치해 AC-S3·업그레이드·existingSecret·메트릭 격리·WS(Ingress) 를 확인한다
#   사전: k9s-web:dev 이미지 (docker build -t k9s-web:dev .). K9SWEB_SKIP_LOAD=1 이면 노드로 로드를 건너뛴다.
#   네임스페이스는 k9sweb-p8-a / k9sweb-p8-b 만 쓰고 끝나면 지운다. 로컬 포트는 임시 포트를 쓴다.
set -u
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
export MSYS_NO_PATHCONV=1
CTX="${K9SWEB_KUBE_CONTEXT:-docker-desktop}"; NODE_NAME="${K9SWEB_KIND_NODE:-desktop-control-plane}"
HELM="$PWD/.tools/helm.exe"; [ -x "$HELM" ] || HELM=helm
NS_A=k9sweb-p8-a; NS_B=k9sweb-p8-b; REL_A=k9s; REL_B=k9sb
NAME_A="$REL_A-k9s-web"; NAME_B="$REL_B-k9s-web"
HH="node tests/support/helm-http.mjs"
TMPD="$(cd "$(mktemp -d)" && { pwd -W 2>/dev/null || pwd; })"; PIDS=(); FAILS=0
k() { kubectl --context "$CTX" "$@"; }
h() { "$HELM" --kube-context "$CTX" "$@"; }
freeport() { node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"; }
ok()   { echo "PASS  $1"; }
bad()  { echo "FAIL  $1 -- $2"; FAILS=$((FAILS+1)); }
check() { local name="$1"; shift; local out; if out="$("$@" 2>&1)"; then ok "$name"; else bad "$name" "$(echo "$out" | tail -3)"; fi; }
sha() { k -n "$1" get secret "$2" -o jsonpath="{.data.$3}" | sha256sum | cut -c1-16; }
secret_val() { k -n "$1" get secret "$2" -o jsonpath="{.data.$3}" | base64 -d; }
waitready() { # origin
  for _ in $(seq 1 60); do $HH readyz "$1" && return 0; sleep 2; done; return 1
}
rollout() { k -n "$1" rollout status "deploy/$2" --timeout=180s >/dev/null; }

cleanup() {
  for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null; done
  h uninstall "$REL_A" -n "$NS_A" >/dev/null 2>&1; h uninstall "$REL_B" -n "$NS_B" >/dev/null 2>&1
  k delete ns "$NS_A" "$NS_B" --wait=false >/dev/null 2>&1
  rm -rf "$TMPD"
}
trap cleanup EXIT

# ---- 준비 ----
bash tests/support/ingress-nginx.sh || { echo "ingress-nginx 준비 실패"; exit 1; }
if [ -z "${K9SWEB_SKIP_LOAD:-}" ]; then
  docker save k9s-web:dev | docker exec -i "$NODE_NAME" ctr -n k8s.io images import - >/dev/null || { echo "이미지 로드 실패"; exit 1; }
fi
k delete ns "$NS_A" "$NS_B" --ignore-not-found --wait=true >/dev/null 2>&1
IP="$(freeport)"; BP="$(freeport)"; ORIGIN_A="http://127.0.0.1:$IP"; ORIGIN_B="http://127.0.0.1:$BP"
COMMON=(--set image.repository=k9s-web --set image.tag=dev --set image.pullPolicy=Never --set nodeEnv=development)
node tests/support/mk-kubeconfig.mjs | sed -E 's#(server:) .*#\1 https://kubernetes.default.svc:443#' > "$TMPD/kc.yaml" || { echo "kubeconfig 생성 실패"; exit 1; }

# ---- (1) 기본 설치 → 로그인 → 클러스터 등록 → 파드 삭제 → 데이터 유지 (AC-S3) ----
echo "== (1) 기본 설치 + 파드 삭제 후 데이터 유지"
h upgrade --install "$REL_A" chart/k9s-web -n "$NS_A" --create-namespace --wait --timeout 240s "${COMMON[@]}" \
  --set publicOrigin="$ORIGIN_A" --set trustProxy=true --set ingress.enabled=true >"$TMPD/h1.log" 2>&1 || { cat "$TMPD/h1.log"; echo "helm install 실패"; exit 1; }
k -n ingress-nginx port-forward svc/ingress-nginx-controller "$IP:80" >/dev/null 2>&1 & PIDS+=($!)
waitready "$ORIGIN_A" || { echo "ingress 경유 /readyz 실패"; k -n "$NS_A" logs "deploy/$NAME_A" --tail=20; exit 1; }
PW0="$(secret_val "$NS_A" "$NAME_A-initial-admin" password)"; PW1="P8-changed-Pass1!"
COOKIE="$($HH login "$ORIGIN_A" admin "$PW0" "$PW1")" || { bad "(1) 로그인" "초기 비밀번호로 로그인 실패"; exit 1; }
CID="$($HH register "$ORIGIN_A" "$COOKIE" "$TMPD/kc.yaml" p8-incluster)" || { bad "(1) 클러스터 등록" "등록 실패"; exit 1; }
check "(1a) 클러스터 연결 시험" $HH cluster-ok "$ORIGIN_A" "$COOKIE" p8-incluster
k -n "$NS_A" delete pod -l "app.kubernetes.io/instance=$REL_A" --wait=true >/dev/null
rollout "$NS_A" "$NAME_A"; waitready "$ORIGIN_A"
check "(1b) 파드 삭제 후 /readyz 200" $HH readyz "$ORIGIN_A"
c2() { $HH login "$ORIGIN_A" admin "$PW1"; }
COOKIE="$(c2)" && ok "(1c) 파드 삭제 후 바뀐 비밀번호로 로그인 (사용자 데이터 유지)" || bad "(1c)" "로그인 실패"
check "(1d) 파드 삭제 후 클러스터 등록 유지 + 연결" $HH cluster-ok "$ORIGIN_A" "$COOKIE" p8-incluster

# ---- (2) helm upgrade 두 번 ----
echo "== (2) helm upgrade x2: 마스터 키·클러스터 연결 유지"
MK0="$(sha "$NS_A" "$NAME_A-masterkey" master-key)"
for mem in 600Mi 640Mi; do
  h upgrade "$REL_A" chart/k9s-web -n "$NS_A" --wait --timeout 240s "${COMMON[@]}" --set publicOrigin="$ORIGIN_A" --set trustProxy=true --set ingress.enabled=true \
    --set resources.limits.memory=$mem >"$TMPD/h2.log" 2>&1 || { cat "$TMPD/h2.log"; bad "(2) helm upgrade ($mem)" "실패"; continue; }
  rollout "$NS_A" "$NAME_A"; waitready "$ORIGIN_A"
done
[ "$(sha "$NS_A" "$NAME_A-masterkey" master-key)" = "$MK0" ] && ok "(2a) 마스터 키 Secret 유지" || bad "(2a)" "마스터 키가 바뀜"
check "(2b) /readyz 200" $HH readyz "$ORIGIN_A"
COOKIE="$(c2)" || bad "(2c)" "업그레이드 뒤 로그인 실패"
check "(2c) 클러스터 연결 유지 (kubeconfig 복호화 가능)" $HH cluster-ok "$ORIGIN_A" "$COOKIE" p8-incluster

# ---- (3) existingSecret 별도 릴리스 ----
echo "== (3) existingSecret 릴리스"
k create ns "$NS_B" >/dev/null
MKB="$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))")"; PWB="P8-given-Pass1!"
k -n "$NS_B" create secret generic p8-mk --from-literal=master-key="$MKB" >/dev/null
k -n "$NS_B" create secret generic p8-admin --from-literal=password="$PWB" >/dev/null
if h upgrade --install "$REL_B" chart/k9s-web -n "$NS_B" --wait --timeout 240s "${COMMON[@]}" --set publicOrigin="$ORIGIN_B" \
     --set masterKey.existingSecret=p8-mk --set initialAdmin.existingSecret=p8-admin >"$TMPD/h3.log" 2>&1; then
  k -n "$NS_B" port-forward "svc/$NAME_B" "$BP:80" >/dev/null 2>&1 & PIDS+=($!)
  waitready "$ORIGIN_B"
  check "(3a) 지정한 비밀번호로 로그인" $HH login "$ORIGIN_B" admin "$PWB"
  [ -z "$(k -n "$NS_B" get secret -o name | grep -E "masterkey|initial-admin")" ] && ok "(3b) 차트가 자체 Secret 을 만들지 않음" || bad "(3b)" "차트 Secret 이 생김"
else cat "$TMPD/h3.log"; bad "(3) 설치" "helm 실패"; fi

# ---- (4) 메트릭 포트 격리 ----
echo "== (4) 메트릭 포트는 Ingress·앱 Service 로 열리지 않음"
BODY="$(curl -s -m 10 "$ORIGIN_A/metrics")"
echo "$BODY" | grep -q k9sweb_up && bad "(4a)" "Ingress 로 /metrics 가 열림" || ok "(4a) Ingress 의 /metrics 는 메트릭을 주지 않음"
PORTS="$(k -n "$NS_A" get ing "$NAME_A" -o jsonpath='{.spec.rules[*].http.paths[*].backend.service.port.name}')"; SVCP="$(k -n "$NS_A" get svc "$NAME_A" -o jsonpath='{.spec.ports[*].port}')"
[ "$PORTS" = "http" ] && [ "$SVCP" = "80" ] && ok "(4b) Ingress 는 http 포트 이름만, 앱 Service 는 80 만 노출" || bad "(4b)" "ing=$PORTS svc=$SVCP"
OUT="$(k -n "$NS_A" run p8-probe --image=k9s-web:dev --image-pull-policy=Never --restart=Never --rm -i --quiet --command -- node -e "
const t=(h,p)=>new Promise(r=>{const s=require('net').connect({host:h,port:p,timeout:4000});s.on('connect',()=>{s.destroy();r(1)});s.on('error',()=>r(0));s.on('timeout',()=>{s.destroy();r(0)})});
(async()=>{const a='$NAME_A.$NS_A.svc';console.log('R',await t(a,80),await t(a,9090),await t('$NAME_A-metrics.$NS_A.svc',9090))})()" 2>&1 | grep '^R ')"
[ "$OUT" = "R 1 0 1" ] && ok "(4c) 앱 Service:80 열림, 앱 Service:9090 닫힘, 별도 metrics Service:9090 열림" || bad "(4c)" "결과 '$OUT' (기대 R 1 0 1)"

# ---- (5) Ingress 경유 WS ----
echo "== (5) Ingress 경유 /ws 업그레이드"
check "(5a) /ws 업그레이드 + hello" $HH ws "$ORIGIN_A" "$COOKIE"
ANN="$(k -n "$NS_A" get ing "$NAME_A" -o jsonpath='{.metadata.annotations}')"
echo "$ANN" | grep -q '"nginx.ingress.kubernetes.io/proxy-read-timeout":"3600"' && echo "$ANN" | grep -q 'proxy-send-timeout":"3600"' && ok "(5b) WS 타임아웃 annotation 3600" || bad "(5b)" "$ANN"

echo
[ "$FAILS" = 0 ] && echo "helm.sh: 모든 확인 통과" || echo "helm.sh: 실패 $FAILS 건"
exit $((FAILS>0))
