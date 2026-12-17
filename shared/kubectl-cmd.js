// 포트포워드 명령 문자열 생성기 (서버 pf-command 응답과 브라우저 모달이 같이 쓴다)
const SAFE = /^[A-Za-z0-9_@%+=:,./-]+$/;

/** 셸에 그대로 붙여 넣어도 안전하도록 필요할 때만 작은따옴표로 감싼다 */
export function shq(s) {
  const v = String(s);
  if (v !== '' && SAFE.test(v)) return v;
  return "'" + v.replace(/'/g, "'\\''") + "'";
}

export const validPort = (n) => Number.isInteger(n) && n >= 1 && n <= 65535;

/** kubectl port-forward -n <ns> <kind>/<name> <local>:<remote> --context <ctx> (kind 는 pod|svc) */
export function pfCommand({ ns, kind, name, local, remote, context }) {
  if (kind !== 'pod' && kind !== 'svc') throw new Error('kind 는 pod 또는 svc 여야 합니다');
  if (!validPort(local) || !validPort(remote)) throw new Error('포트는 1~65535 정수여야 합니다');
  return `kubectl port-forward -n ${shq(ns)} ${kind}/${shq(name)} ${local}:${remote} --context ${shq(context)}`;
}
