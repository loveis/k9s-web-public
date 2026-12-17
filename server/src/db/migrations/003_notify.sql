-- 알림 엔진: 접속 인증서·토큰 만료 시각 (엔진이 kubeconfig 에서 계산해 채운다)
ALTER TABLE clusters ADD COLUMN cred_not_after INTEGER;
