# syntax=docker/dockerfile:1
# k9s web 서버 이미지 (다단계, 비루트, 읽기 전용 루트 파일시스템 호환, DB 는 /data)
FROM node:26-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# better-sqlite3 13 은 prebuild(.node)를 패키지에 포함하므로 install 스크립트(node-gyp rebuild)를 건너뛴다.
RUN npm ci --omit=dev --ignore-scripts

FROM node:26-bookworm-slim
ENV NODE_ENV=production \
    DB_PATH=/data/k9sweb.db \
    PORT=8080 \
    METRICS_PORT=9090
RUN groupadd -g 10001 k9sweb && useradd -u 10001 -g 10001 -M -s /usr/sbin/nologin k9sweb \
 && mkdir /data && chown 10001:10001 /data
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY shared ./shared
COPY web ./web
USER 10001:10001
VOLUME ["/data"]
EXPOSE 8080 9090
CMD ["node", "server/src/main.ts"]
