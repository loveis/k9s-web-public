#!/usr/bin/env bash
# 이미지를 docker.io 에 올리고 차트를 패키징해 gh-pages 브랜치(GitHub Pages Helm 저장소)에 게시하는 릴리스 스크립트
# 버전은 chart/k9s-web/Chart.yaml 에서 읽는다: appVersion = 이미지 태그, version = 차트 버전.
# 사용법: scripts/release.sh   (docker.io 로그인과 k9s-web-public push 권한이 있어야 한다. 어느 저장소에서 돌려도 gh-pages 는 공개 저장소에만 푸시한다)
set -euo pipefail

IMAGE=docker.io/loveis/k9s-web
REPO_URL=https://loveis.github.io/k9s-web-public
PAGES_GIT=https://github.com/loveis/k9s-web-public.git
CHART=chart/k9s-web

cd "$(git rev-parse --show-toplevel)"
APP=$(sed -n 's/^appVersion: *"\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' $CHART/Chart.yaml)
VER=$(sed -n 's/^version: *//p' $CHART/Chart.yaml)
[ -n "$APP" ] && [ -n "$VER" ] || { echo "Chart.yaml 에서 version/appVersion 을 읽지 못했습니다" >&2; exit 1; }
if [ -n "$(git status --porcelain --untracked-files=no -- Dockerfile package.json package-lock.json server shared web $CHART)" ]; then
  echo "커밋되지 않은 변경이 있습니다. 릴리스할 내용을 먼저 커밋하세요." >&2; exit 1
fi
echo "이미지 $IMAGE:$APP · 차트 $VER"

helm lint $CHART --set publicOrigin=https://k9s.example.com

# 공개 저장소의 gh-pages 를 임시 브랜치·작업 트리로 꺼낸다 (없으면 빈 브랜치로 시작한다)
WT=$(mktemp -d) B=pages-tmp-$$
trap 'git worktree remove --force "$WT" 2>/dev/null; git branch -D "$B" >/dev/null 2>&1 || true' EXIT
if git fetch -q "$PAGES_GIT" gh-pages 2>/dev/null; then
  git worktree add -q -b "$B" "$WT" FETCH_HEAD
else
  git worktree add -q --orphan -b "$B" "$WT"
fi
# 차트 버전은 한 번 게시하면 바꾸지 않는다 (helm 클라이언트가 같은 버전을 캐시한다)
[ ! -e "$WT/k9s-web-$VER.tgz" ] || { echo "차트 $VER 은 이미 게시됐습니다. Chart.yaml 의 version 을 올리세요." >&2; exit 1; }

docker build -t "$IMAGE:$APP" .
docker push "$IMAGE:$APP"

helm package $CHART -d "$WT"
if [ -f "$WT/index.yaml" ]; then helm repo index "$WT" --url "$REPO_URL" --merge "$WT/index.yaml"; else helm repo index "$WT" --url "$REPO_URL"; fi
touch "$WT/.nojekyll"
git -C "$WT" add -A
git -C "$WT" commit -q -m "k9s-web 차트 $VER (이미지 $APP) 게시"
git -C "$WT" push "$PAGES_GIT" "$B:gh-pages"
echo "완료: helm repo add k9s-web $REPO_URL && helm install k9s k9s-web/k9s-web --version $VER"
