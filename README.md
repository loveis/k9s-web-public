# k9s web

브라우저에서 쓰는 k9s. Node.js 26 + SQLite 서버가 클러스터의 K8s API 를 대신 호출하고, replica 1 Deployment + PVC 로 Helm 설치한다.

![파드 목록과 실시간 로그](screenshots/pods-logs.png)

| ConfigMap YAML 보기·편집 | 알림 규칙 |
|---|---|
| ![ConfigMap YAML](screenshots/configmap-yaml.png) | ![알림 설정](screenshots/notify-rules.png) |

## Helm 으로 설치

필요한 것: Kubernetes 1.19 이상(`networking.k8s.io/v1` Ingress), Helm 3 이상, `ReadWriteOnce` PVC 를 만들 수 있는 StorageClass. 외부에서 쓰려면 Ingress 컨트롤러(ingress-nginx 기준)와 HTTPS 인증서가 필요하다.

### 1. 저장소 추가

```bash
helm repo add k9s-web https://loveis.github.io/k9s-web-public
helm repo update
helm search repo k9s-web          # 차트 버전 확인
```

### 2-A. 바로 써 보기 (port-forward)

```bash
helm install k9s k9s-web/k9s-web -n k9s --create-namespace \
  --set nodeEnv=development --set publicOrigin=http://localhost:8080
kubectl -n k9s port-forward svc/k9s-k9s-web 8080:80     # http://localhost:8080
```

`nodeEnv=development` 는 https 가 아닌 주소를 허용하는 확인용 설정이다. 운영에는 쓰지 않는다.

### 2-B. 운영 설치 (Ingress + HTTPS)

`values-prod.yaml` 을 만든다. 아래는 cert-manager 로 인증서를 받는 예다.

```yaml
publicOrigin: https://k9s.example.com   # 사용자가 브라우저에 치는 주소 (CSRF 검사·쿠키 기준, https 필수)
trustProxy: true                        # Ingress 뒤에서는 true (로그인 잠금이 실제 IP 기준이 된다)
ingress:
  enabled: true
  className: nginx
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt-prod
  tls:
    secretName: k9s-web-tls
persistence:
  size: 1Gi
  storageClass: ""                      # 비우면 기본 StorageClass
```

```bash
helm install k9s k9s-web/k9s-web -n k9s --create-namespace -f values-prod.yaml
kubectl -n k9s rollout status deploy/k9s-k9s-web
```

Ingress host 는 `publicOrigin` 의 호스트로 자동으로 정해진다. DNS 가 Ingress 컨트롤러를 가리키게 해 둔다.

### 3. 첫 로그인과 마스터 키 백업

```bash
# 초기 admin 임시 비밀번호 (아이디 admin, 첫 로그인에서 바꿔야 한다)
kubectl -n k9s get secret k9s-k9s-web-initial-admin -o jsonpath='{.data.password}' | base64 -d; echo

# 마스터 키 백업 — 저장된 kubeconfig 를 암호화하는 키라 잃으면 복구할 수 없다
kubectl -n k9s get secret k9s-k9s-web-masterkey -o yaml > k9s-masterkey-backup.yaml
```

로그인한 뒤 관리자 설정 › 클러스터 관리에서 kubeconfig 를 붙여 넣어 클러스터를 등록한다. 앱은 자기 ServiceAccount 로 클러스터에 접근하지 않고, 등록한 kubeconfig 의 권한으로만 호출한다.

Secret 이름은 `<릴리스 이름>-k9s-web-…` 이다 (위 예는 릴리스 `k9s`). 차트는 설치마다 무작위 값을 새로 만들고 업그레이드해도 유지한다. Argo CD·Flux 처럼 `helm template` 으로 배포한다면 아래 「GitOps」 항목처럼 Secret 을 미리 만들어야 한다.

### 4. 업그레이드·삭제

```bash
helm repo update
helm upgrade k9s k9s-web/k9s-web -n k9s -f values-prod.yaml            # 최신 차트
helm upgrade k9s k9s-web/k9s-web -n k9s -f values-prod.yaml --version 0.2.0   # 버전 고정
helm uninstall k9s -n k9s
```

`helm uninstall` 은 마스터 키·초기 admin Secret 과 데이터 PVC 를 **남긴다** (다시 설치하면 그대로 이어 쓴다). 완전히 지우려면 따로 지운다.

```bash
kubectl -n k9s delete secret/k9s-k9s-web-masterkey secret/k9s-k9s-web-initial-admin pvc/k9s-k9s-web-data
```

### 릴리스 (관리자용)

이미지는 `docker.io/loveis/k9s-web:<appVersion>`. `Chart.yaml` 의 `version`(차트)·`appVersion`(이미지 태그)을 올리고 커밋한 뒤 `scripts/release.sh` 를 실행한다 — 이미지 빌드·푸시, `helm package`, `index.yaml` 갱신, `gh-pages` 브랜치 푸시까지 한다. README 화면 이미지는 `node scripts/readme-shots.mjs` 로 데모 데이터에서 다시 찍는다.

## 소스로 빠른 시작 (개발)

```bash
docker build -t k9s-web:dev .
# kind 기반 docker-desktop 은 노드에 직접 넣는다 (다른 클러스터는 레지스트리에 push)
docker save k9s-web:dev | docker exec -i desktop-control-plane ctr -n k8s.io images import -

helm upgrade --install k9s chart/k9s-web -n k9s --create-namespace \
  --set image.repository=k9s-web --set image.tag=dev --set image.pullPolicy=Never \
  --set nodeEnv=development --set publicOrigin=http://localhost:8080     # 로컬 확인용
kubectl -n k9s port-forward svc/k9s-k9s-web 8080:80
```

- 초기 admin(`admin`)의 임시 비밀번호는 Secret 에 있다. 첫 로그인에서 바꿔야 한다.
  ```bash
  kubectl -n k9s get secret k9s-k9s-web-initial-admin -o jsonpath='{.data.password}' | base64 -d
  ```
- 운영(`nodeEnv=production`, 기본값)은 `publicOrigin` 이 `https://` 가 아니면 설치가 실패한다.
- 개발 서버: `npm ci && npm run dev` (환경변수는 `server/src/config.ts`). 시험: `npm test`, `npm run typecheck`, 통합 `npm run test:int`.

## Helm 값 (`chart/k9s-web/values.yaml`)

| 값 | 기본 | 설명 |
|---|---|---|
| `image.repository` / `tag` / `pullPolicy` | `docker.io/loveis/k9s-web` / appVersion / `IfNotPresent` | 이미지 |
| `autoGenerateSecrets` | `true` | existingSecret 이 없는 Secret 을 처음 한 번 무작위로 만든다. GitOps 는 `false` + existingSecret (아래 참고) |
| `nodeEnv` | `production` | production 이면 `publicOrigin` 이 https 여야 한다 |
| `publicOrigin` | `""` (필수) | CSRF Origin 검사 기준 주소. https 면 쿠키에 Secure·`__Host-` 접두사 |
| `timezone` | `Asia/Seoul` | 컨테이너 `TZ`. 조용한 시간·하루 요약·감사 보존 정리(03:00) 기준 |
| `trustProxy` | `false` | Ingress/LB 뒤면 `true` (아래 참고) |
| `masterKey.existingSecret` / `key` | `""` / `master-key` | 마스터 키 Secret |
| `initialAdmin.existingSecret` / `key` | `""` / `password` | 초기 admin 비밀번호 Secret |
| `persistence.size` / `storageClass` / `existingClaim` | `1Gi` / `""` / `""` | `/data` (SQLite). PVC 는 `helm.sh/resource-policy: keep` |
| `service.type` / `port` | `ClusterIP` / `80` | 앱 Service (8080 → 80). 메트릭 포트는 없다 |
| `metrics.service.enabled` / `port` | `true` / `9090` | 메트릭 전용 Service (`<release>-k9s-web-metrics`). Ingress·앱 Service 에는 노출되지 않는다 |
| `ingress.enabled` / `className` / `host` / `proxyBodySize` / `annotations` / `tls.secretName` | `false` / `nginx` / publicOrigin 호스트 / `10m` / `{}` / `""` | ingress-nginx 용 `proxy-read-timeout`·`proxy-send-timeout` 3600(WS 유지)이 자동으로 붙는다 |
| `resources` | req 50m/128Mi, limit 512Mi | |
| `podSecurityContext` | 비루트 10001, fsGroup 10001, seccomp RuntimeDefault | 컨테이너는 읽기 전용 루트 FS, 모든 capability 제거, `/tmp` 는 emptyDir |

배포 형태는 `replicas: 1` + `strategy: Recreate`(SQLite 단일 기록자)다. liveness 는 `/healthz`, readiness 는 `/readyz`(DB·마이그레이션·마스터 키 검증).

## GitOps (Argo CD / Flux) 와 existingSecret

값을 주지 않으면 차트가 `lookup` 으로 기존 Secret 을 유지하며 처음 한 번 무작위 값을 만든다(`resource-policy: keep` 이라 uninstall 후에도 남는다). 그런데 `helm template` 으로 렌더하는 GitOps 에서는 `lookup` 이 비어 **렌더할 때마다 새 키가 만들어진다.** 그러므로 GitOps 에서는 반드시 Secret 을 따로 관리(SealedSecrets·SOPS·External Secrets 등)하고 이름을 넘기며, `autoGenerateSecrets=false` 로 두면 existingSecret 을 빠뜨렸을 때 키를 새로 만드는 대신 설치가 실패한다.

```bash
kubectl -n k9s create secret generic k9s-masterkey --from-literal=master-key="$(openssl rand -base64 32)"
kubectl -n k9s create secret generic k9s-admin --from-literal=password='<초기 임시 비밀번호>'
helm upgrade --install k9s k9s-web/k9s-web -n k9s --set publicOrigin=https://k9s.example.com \
  --set masterKey.existingSecret=k9s-masterkey --set initialAdmin.existingSecret=k9s-admin \
  --set autoGenerateSecrets=false
```

마스터 키는 base64 로 인코딩된 **32바이트**여야 한다. 초기 admin 비밀번호는 users 테이블이 비었을 때만 쓰인다.

## 마스터 키 백업과 회전

- 마스터 키(`K9SWEB_MASTER_KEY`)는 저장된 kubeconfig 와 채널 비밀(Slack URL·토큰·SMTP 비밀번호·웹훅 키)을 암호화한다. **키를 잃으면 복구할 수 없다.** DB 만 백업해서는 쓸 수 없다.
- 백업: Secret 을 안전한 곳에(비밀 저장소 등) 복사해 두고, `/data` PVC(스냅샷 또는 서버를 멈춘 뒤 `k9sweb.db*` 복사)도 따로 보관한다.
  ```bash
  kubectl -n k9s get secret k9s-k9s-web-masterkey -o jsonpath='{.data.master-key}' | base64 -d   # 출력 취급 주의
  ```
- 키가 틀리면 서버는 DB 를 덮어쓰지 않고 `/readyz` 가 503(`master_key_mismatch`)을 돌려준다. 원래 키로 되돌리면 된다.
- **회전 도구(`cli/rotate-key`)는 아직 없다.** 저장소에는 `server/src/cli/reset-admin.ts` 만 있다. 암호문 형식(`v1:<kid>:…`)과 `createSecretbox` 는 여러 키를 읽도록 만들어져 있지만 기동 시에는 키 하나만 읽는다. 키가 유출되어 바꿔야 하면 다음 절차를 쓴다.
  1. 서버를 내리고(`kubectl scale deploy … --replicas=0`) DB 를 백업한다.
  2. 새 키로 새 PVC·새 릴리스를 만들어 설치한다(새 DB, 새 canary).
  3. 클러스터를 다시 등록하고 알림 채널 비밀을 다시 입력한다. 사용자·권한·감사 이력은 이전 DB 에서 옮겨지지 않는다.
  4. 이전 키와 이전 PVC 를 폐기한다. 유출된 kubeconfig 토큰·웹훅 URL 은 발급처에서 폐기한다.

## 관리자 비밀번호를 잊었을 때

일반 사용자는 관리자가 「사용자 관리」에서 초기화(임시 비밀번호 발급)한다. `admin` 계정 자체를 잃었다면 서버를 멈추고 CLI 로 임시 비밀번호로 되돌린다. DB 가 EXCLUSIVE 잠금이라 **서버가 떠 있으면 실패한다.**

```bash
# 로컬 실행: 서버를 멈춘 뒤
RESET_ADMIN_PW='새-임시-비밀번호' DB_PATH=.data/k9sweb.db node server/src/cli/reset-admin.ts

# Helm 설치: 같은 이미지·같은 PVC 로 일회용 파드를 띄운다 (릴리스 k9s, 네임스페이스 k9s 가정)
kubectl -n k9s scale deploy/k9s-k9s-web --replicas=0
kubectl -n k9s run reset-admin --rm -i --restart=Never --image=k9s-web:dev --image-pull-policy=IfNotPresent \
  --overrides='{"spec":{"securityContext":{"runAsUser":10001,"runAsGroup":10001,"fsGroup":10001},"volumes":[{"name":"d","persistentVolumeClaim":{"claimName":"k9s-k9s-web-data"}}],"containers":[{"name":"reset-admin","image":"k9s-web:dev","imagePullPolicy":"IfNotPresent","command":["node","server/src/cli/reset-admin.ts"],"env":[{"name":"RESET_ADMIN_PW","value":"새-임시-비밀번호"},{"name":"DB_PATH","value":"/data/k9sweb.db"}],"volumeMounts":[{"name":"d","mountPath":"/data"}]}]}}'
kubectl -n k9s scale deploy/k9s-k9s-web --replicas=1
```

`admin` 이 없으면 새로 만들고, 있으면 역할·사용 여부를 복구하고 임시 비밀번호(tmp)로 바꾼다. 첫 로그인에서 새 비밀번호를 정해야 하며 다른 세션은 모두 끊긴다. 감사에 `user-reset`(주체 `cli`)이 남는다. 화면의 「비밀번호를 잊으셨나요?」 안내도 이 절차를 가리킨다.

## Ingress 뒤에서 (`trustProxy`)

Ingress/LB 뒤에 배포하면 반드시 `--set trustProxy=true` 로 둔다. `false` 면 모든 요청이 프록시 IP 하나로 보여 IP 별 속도 제한과 (계정, IP) 로그인 잠금이 전체 사용자에게 한꺼번에 걸리고, 공격자가 admin 을 반복해서 잠글 수 있다. 프록시는 1단만 가정하며 클라이언트가 보낸 `X-Forwarded-For` 를 이어 붙이도록(덮어쓰지 않도록) 구성해야 한다. 서비스를 직접 노출한다면 `false` 가 맞다(헤더 위조 방지).

ingress-nginx 예:

```bash
helm upgrade --install k9s k9s-web/k9s-web -n k9s --set publicOrigin=https://k9s.example.com \
  --set trustProxy=true --set ingress.enabled=true --set ingress.tls.secretName=k9s-tls
```

다른 Ingress 컨트롤러를 쓰면 WS(`/ws`, `/ws/logs`, `/ws/exec`) 장기 연결을 위해 같은 의미의 읽기·보내기 타임아웃을 `ingress.annotations` 로 준다.

## 시간대 (TZ)

`timezone`(기본 `Asia/Seoul`)이 컨테이너 `TZ` 가 된다. 조용한 시간 판정, 이메일 하루 요약 시각(`digestHour`, 기본 09시), 감사 보존 정리(매일 03:00)가 이 시간대를 따른다. 서버 TZ 를 바꾸면 이미 저장된 하루 요약 실행 기록(`digest_runs`)의 날짜 경계도 같이 움직인다.

## 포트포워드 (U1)

서버는 포트포워드를 중계하지 않는다. 포트포워드 모달이 명령을 만들어 복사하게 한다.

```bash
kubectl port-forward -n <ns> <kind>/<name> <local>:<remote> --context <ctx>
```

`--context` 값은 이 앱에 등록된 **클러스터 이름**이다. 사용자 PC 의 kubeconfig context 이름과 다르면 고쳐서 실행한다. 모달을 열 때와 복사할 때 감사 `port-forward` 가 남는다. 이 때문에 `pfd`(포트포워드 끊김) 알림 규칙은 측정할 수 없다고 표시되고 발화하지 않는다.

## 권한 수준 (U2)

클러스터마다 사용자에게 `view` 또는 `edit` 를 준다. 클러스터가 읽기 전용(`ro`)이면 `edit` 도 `view` 로 낮춘다. `admin` 은 모든 클러스터를 관리한다.

- `view`: 목록·상세·YAML(Secret 값 제외)·로그·XRay·알림 읽기.
- `edit` 가 필요한 작업: 삭제, 스케일, 재시작, YAML 적용(PUT), 크론잡 trigger/suspend, 노드 cordon, **셸(exec), Secret 값 보기(decode), 포트포워드 명령**.
- YAML 편집(적용)은 Pod·Deployment·ConfigMap 은 `edit` 사용자도, 그 밖의 종류(Service·Ingress·CronJob·Secret·Node·Namespace 등, Event 제외)는 **admin 만** 된다(403 `admin_only`). Secret 은 편집을 열 때 decode(감사)로 값을 `stringData` 로 펼쳐 보여 주고, 적용 응답·감사에는 값이 남지 않는다.
- 서버가 REST·WS 모두에서 403 으로 강제하고 거부도 감사(`deny`)에 남긴다.

### 보호된 네임스페이스와 위험한 파드 스펙

k9s-web 이 돌아가는 클러스터에서 edit 권한을 가진 사용자가 마스터 키·DB·노드 root 를 얻어 모든 클러스터를 장악하지 못하게 막는다.

- **보호된 네임스페이스**: env `K9SWEB_PROTECTED_NS`(쉼표 목록) = Helm 값 `protectedNamespaces`. 차트는 목록에 **릴리스 네임스페이스를 항상 더한다**(기본 `kube-system` + 릴리스 ns). 개발 서버에서 env 가 없으면 `kube-system` 만이다.
- 보호된 네임스페이스에서는 **exec, Secret 디코드, YAML 적용(PUT), 삭제, 포트포워드 명령**을 **admin 을 포함한 모든 사용자에게, 어느 클러스터에서나** 403 `protected_namespace` 로 거부하고 감사 `deny` 를 남긴다. 목록·상세(Secret 값 가림)·로그 읽기는 그대로 된다. 이름만으로는 어느 클러스터가 k9s-web 을 호스팅하는지 알 수 없으므로 **같은 이름의 네임스페이스는 다른 클러스터에서도 막힌다**(의도된 동작). 화면은 `/api/me` 의 `protectedNs` 로 해당 작업을 미리 막고 "보호된 네임스페이스라 변경할 수 없습니다" 를 보여 준다. scale·restart 등 나머지 변경은 이 규칙의 대상이 아니다(기존 view/edit·ro 규칙만 적용).
- **위험한 파드 스펙 거부**: 파드 템플릿을 가진 종류(Pod `spec`, Deployment·StatefulSet·DaemonSet·ReplicaSet·Job `spec.template.spec`, CronJob `spec.jobTemplate.spec.template.spec`)의 YAML 적용에서 `hostPID`·`hostIPC`·`hostNetwork`, `hostPath` 볼륨, `privileged`·`allowPrivilegeEscalation: true`, `NET_BIND_SERVICE` 외 capability 추가(SYS_ADMIN·NET_ADMIN·ALL 포함), `procMount: Unmasked`(container·initContainer·ephemeralContainer)를 400 `unsafe_pod_spec` 으로 거부하고 위반한 JSON 경로 목록(`paths`)을 돌려준다.
- 이 검사는 앱이 YAML 로 적용하는 경로만 막는다. **대상 클러스터에 Pod Security Admission(restricted/baseline)을 켜는 것을 여전히 권장한다.**

## 설계와 달라지는 점 (계획 §11, 사용자 승인됨)

- D1 포트포워드는 서버 forward 대신 kubectl 명령 복사 모달 (U1).
- D2 `pfd` 규칙은 측정 불가 표시, 발화하지 않음.
- D3 셸·Secret 값 보기·포트포워드는 `edit` 권한 필요 (U2).
- D4 조용한 시간은 서버 TZ 기준, 정책 화면에 `시간대: Asia/Seoul` 라벨.
- D5 프로토타입 문구·"(설계안)" 꼬리말 제거, 감사 365일 보관.
- D6 클러스터가 0개인 첫 실행에도 관리자는 로그인 가능.
- D7 연결 테스트는 실제 `/version` 호출.
- D8 exec·auth-provider·파일 경로·proxy-url·basic auth·impersonation 이 있는 kubeconfig 는 거부.
- D9 Secret YAML·describe 에 data 가 없다 (값 보기는 decode 로만).
- D10 셸 감사는 세션당 시작·첫 명령(가림)·종료 3행.
- D11 IP 과다 요청 로그인 문구 추가.
- D12 WS 끊김·복구 토스트.
- D13 세션 만료 시 로그인 화면과 안내 문구.
- D14 첫 화면은 빈 상태(가짜 감사·알림 없음).
- D15 컨텍스트 전환이 실제 데이터를 바꾸고 감사 `switch` 를 남김.
- D16 알림함은 서버 전체 300건 상한.
- D17 보호된 네임스페이스에서는 변경이 막히고 "보호된 네임스페이스라 변경할 수 없습니다" 를 보여 줌(roWhy 방식). 위험한 파드 스펙 YAML 은 거부.
- D18 localStorage 는 허용 목록 두 키(`k9sweb.theme`, `k9sweb.cur`)만 쓴다. 가드 시험 있음.
- D19 `mine`(내 작업 결과) 알림은 디자인의 4초 지연 없이 작업 성공·실패 즉시 발화.
- D20 클러스터 추가는 kubeconfig 붙여 넣기만 지원(「API 서버 + 토큰」·「기본 네임스페이스」 입력은 숨김, 네임스페이스는 context 값).

## 이 저장소의 시험 도구

- `tests/int/helm.sh` — docker-desktop 에 Helm 설치부터 파드 삭제·업그레이드·existingSecret·메트릭 격리·Ingress WS 까지 확인. 끝나면 `k9sweb-p8-*` 네임스페이스를 지운다. `K9SWEB_SKIP_LOAD=1` 이면 이미지 로드를 건너뛴다.
- `tests/support/ingress-nginx.sh` — kind provider 매니페스트로 ingress-nginx 를 멱등 설치한다. docker-desktop(kind)은 노드 80/443 을 호스트에 매핑하지 않으므로 `kubectl -n ingress-nginx port-forward svc/ingress-nginx-controller <포트>:80` 로 접근한다.
