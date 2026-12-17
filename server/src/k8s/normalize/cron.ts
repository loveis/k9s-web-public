// 5필드 cron 식의 다음 실행 시각 계산 (UTC 기준, 단순 구현. 해석 불가면 null)
const MACROS: Record<string, string> = { '@hourly': '0 * * * *', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@weekly': '0 0 * * 0', '@monthly': '0 0 1 * *', '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *' };

function field(s: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>();
  for (const part of s.split(',')) {
    const [rng, stepS] = part.split('/');
    const step = stepS === undefined ? 1 : Number(stepS);
    if (!Number.isInteger(step) || step < 1) return null;
    let a: number, b: number;
    if (rng === '*' || rng === '?') { a = min; b = max; }
    else if (rng!.includes('-')) { [a, b] = rng!.split('-').map(Number) as [number, number]; }
    else { a = Number(rng); b = stepS === undefined ? a : max; }
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < min || b > max || a > b) return null;
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}

export function nextCronRun(expr: string, from: number): number | null {
  const e = MACROS[expr.trim()] ?? expr.trim();
  const p = e.split(/\s+/);
  if (p.length !== 5) return null;
  const min = field(p[0]!, 0, 59), hr = field(p[1]!, 0, 23), dom = field(p[2]!, 1, 31), mon = field(p[3]!, 1, 12);
  const dowRaw = field(p[4]!.replace(/7/g, '0'), 0, 6);
  if (!min || !hr || !dom || !mon || !dowRaw) return null;
  const domStar = p[2] === '*', dowStar = p[4] === '*';
  const d = new Date(from); d.setUTCSeconds(0, 0); d.setUTCMinutes(d.getUTCMinutes() + 1);
  const limit = from + 366 * 86400_000;
  while (d.getTime() <= limit) {
    if (!mon.has(d.getUTCMonth() + 1)) { d.setUTCMonth(d.getUTCMonth() + 1, 1); d.setUTCHours(0, 0, 0, 0); continue; }
    const dayOk = domStar && dowStar ? true : domStar ? dowRaw.has(d.getUTCDay()) : dowStar ? dom.has(d.getUTCDate()) : dom.has(d.getUTCDate()) || dowRaw.has(d.getUTCDay());
    if (!dayOk) { d.setUTCDate(d.getUTCDate() + 1); d.setUTCHours(0, 0, 0, 0); continue; }
    if (!hr.has(d.getUTCHours())) { d.setUTCHours(d.getUTCHours() + 1, 0, 0, 0); continue; }
    if (!min.has(d.getUTCMinutes())) { d.setUTCMinutes(d.getUTCMinutes() + 1); continue; }
    return d.getTime();
  }
  return null;
}
