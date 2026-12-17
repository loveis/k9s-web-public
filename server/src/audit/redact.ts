// 셸 명령 감사 msg 에서 토큰·비밀번호·긴 인코딩 문자열을 가리는 함수
const MAX = 200;

const RULES: [RegExp, string][] = [
  // Authorization 헤더 (따옴표 안에 있어도 값까지)
  [/(Authorization:\s*)(?:(?:Bearer|Basic|Token)(?:\s|\\ )+)?(?:\\ |[^\s"'])+/gi, '$1***'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, '$1 ***'],
  // key=value, --password=…, TOKEN: … (이름이 password·passwd·pwd·token·secret·key 로 끝나는 것)
  [/([\w.-]*(?:password|passwd|pwd|token|secret|key))(\s*[=:]\s*)(?:"[^"]*"|'[^']*'|\S+)/gi, '$1$2***'],
  // --password foo, --token foo (공백으로 띄운 값)
  [/(--?[\w-]*(?:password|passwd|token|secret)\s+)(?!-)\S+/gi, '$1***'],
  // --pass foo, --pass=foo (password 로 끝나지 않는 짧은 이름)
  [/(--pass(?:=|\s+))(?!-)(?:"[^"]*"|'[^']*'|\S+)/gi, '$1***'],
  // curl -u user:pass, --user user:pass (콜론이 있는 자격증명만. mysql -u root 는 그대로)
  [/(\s(?:-u|--user)(?:=|\s+))[^\s:]+:\S+/g, '$1***'],
  // sshpass -p X (값을 띄운 -p)
  [/(\bsshpass\s+-p\s+)(?:"[^"]*"|'[^']*'|\S+)/g, '$1***'],
  // mysql -pSECRET (붙여 쓴 -p 값). 단독 -p 나 -p 80 은 건드리지 않는다
  [/(^|\s)-p(?=\S)\S+/g, '$1-p***'],
  // URL 의 user:pass@
  [/(:\/\/[^\s/:@]+:)[^\s/@]+@/g, '$1***@'],
  // 긴 base64·hex 문자열
  [/[A-Za-z0-9+/=_-]{40,}/g, '***'],
];

/** 한 줄 명령을 가리고 200자로 자른다. 제어 문자는 공백으로 바꾼다. */
export function redact(cmd: string): string {
  let s = cmd.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ').trim();
  for (const [re, to] of RULES) s = s.replace(re, to);
  return s.length > MAX ? s.slice(0, MAX) + '…' : s;
}
