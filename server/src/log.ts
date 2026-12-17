// 구조화 JSON 로그 한 줄 출력기 (비밀 값은 호출자가 넘기지 않는다)

export function log(level: 'info' | 'warn' | 'error', msg: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ level, t: new Date().toISOString(), msg, ...fields });
  (level === 'info' ? process.stdout : process.stderr).write(line + '\n');
}
