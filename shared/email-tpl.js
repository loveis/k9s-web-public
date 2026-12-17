// 이메일 알림 템플릿 (디자인 emModel·emHtml·emText·emDigest 의 단일 출처) — 서버 발송과 웹 미리보기가 같은 함수를 쓴다.
// 메일 클라이언트는 다크 모드 변환이 제각각이라 색은 디자인처럼 밝은 고정값을 인라인 스타일로 쓴다.
const SEV = { high: '높음', mid: '보통', low: '낮음' };
const BAND = { high: '#F04438', mid: '#F79009', low: '#98A2B3', ok: '#12B76A', run: '#2E90FA' };
const PILL = { high: ['#FEE4E2', '#B42318'], mid: ['#FEF0C7', '#93370D'], low: ['#F2F4F7', '#667085'], ok: ['#E3F8EE', '#067647'], wait: ['#F2F4F7', '#667085'] };
const MONO = "Consolas,'Courier New',monospace";
const LINE = '----------------------------------------';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const fmtT = (t) => (t ? new Date(t).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }) : '-');
const ageS = (m) => (m < 1 ? Math.max(1, Math.round(m * 60)) + 's' : m < 60 ? Math.floor(m) + 'm' : m < 1440 ? Math.floor(m / 60) + 'h' + (m < 600 ? Math.floor(m % 60) + 'm' : '') : Math.floor(m / 1440) + 'd');
const hhmm = (t) => new Date(t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });

/** 하루 요약 대상: 높음을 뺀 최근 24시간 알림 최대 10건, 없으면 최근 6건 (디자인 emDigest). L 은 최신순 [{sev,t,...}] */
export function emDigest(L, now = Date.now()) {
  const nh = L.filter((n) => n.sev !== 'high');
  const recent = nh.filter((n) => now - n.t < 24 * 3600_000).slice(0, 10);
  return recent.length ? recent : nh.slice(0, 6);
}

const RCPT_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const isEmail = (s) => RCPT_RE.test(String(s ?? ''));

/**
 * 메일 모델. o = {
 *   kind: 'instant'|'resolved'|'digest',
 *   cfg: {from, fromName, to, user}, userEmails?: string[] (user 가 켜졌을 때 더할 사용자 이메일),
 *   msg?: OutboundMsg + {resolvedT?, cond?},  // instant·resolved
 *   items?: [{sev,title,body,cnt,state,t,cluster,clusterEnv}],  // digest (emDigest 로 거른 목록)
 *   ctx?: {pol:{quiet,qhigh,qf,qt,self}, toLabel, host, base}, now?: number }
 */
export function emModel(o) {
  const E = o.cfg ?? {}, ctx = o.ctx ?? {}, now = o.now ?? Date.now();
  const from = `${E.fromName || 'k9s web 알림'} <${E.from || 'k9s-alerts@example.com'}>`;
  const to = String(E.to || '').split(',').map((x) => x.trim()).filter(Boolean);
  const rcpt = [...new Set((E.user ? o.userEmails ?? [] : []).concat(to))];
  const toTxt = rcpt.length ? rcpt[0] + (rcpt.length > 1 ? ` 외 ${rcpt.length - 1}명` : '') : '(받는 사람 없음)';
  const base = { from, rcpt, toTxt, ctx, now };
  if (o.kind === 'digest') {
    const L = o.items ?? [], c = (s) => L.filter((n) => n.sev === s).length;
    const d = new Date(now).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
    return { ...base, kind: 'digest', L, subj: `[k9s] 하루 요약 — ${d} · 보통 ${c('mid')}건 · 낮음 ${c('low')}건` };
  }
  const n = o.msg, res = o.kind === 'resolved' || n.state === 'resolved';
  const cl = n.cluster ? { name: n.cluster, env: n.clusterEnv || '' } : null;
  return { ...base, kind: res ? 'resolved' : 'instant', n, c: cl, res, subj: `[k9s] ${res ? '[해결됨]' : `[${SEV[n.sev]}]`} ${n.title}${cl ? ' — ' + cl.name : ''}` };
}

const pill = (k, txt) => `<span style="display:inline-block;font-size:11.5px;font-weight:700;border-radius:5px;padding:1px 7px;background:${PILL[k][0]};color:${PILL[k][1]}">${txt}</span>`;
const cta = (href, txt) => `<a href="${esc(href)}" style="display:inline-block;background:#101828;color:#fff;border-radius:8px;padding:9px 16px;font-weight:700;font-size:13px;text-decoration:none">${esc(txt)}</a>`;
const td1 = 'padding:6px 0;border-bottom:1px solid #F2F4F7;vertical-align:top;color:#667085;width:100px';
const td2 = 'padding:6px 0;border-bottom:1px solid #F2F4F7;vertical-align:top;color:#101828';

function footer(m, ruleName) {
  const { pol, toLabel, host, base } = m.ctx, q = pol?.quiet;
  const quiet = !q ? '' : pol.qhigh
    ? ` 조용한 시간(${pol.qf}–${pol.qt})에는 높음만 보내고 나머지는 아침에 모아 보냅니다.`
    : ` 조용한 시간(${pol.qf}–${pol.qt})에는 메일을 보내지 않고 모아 둡니다.`;
  const why = ruleName ? `「${esc(ruleName)}」 규칙에 따라 <b>${esc(toLabel || '받는 사람')}</b>에게` : '하루 요약 설정에 따라';
  const inbox = base ? `<a href="${esc(base)}/#inbox" style="color:#667085">알림함 열기</a>` : '<u>알림함 열기</u>';
  return `<div style="border-top:1px solid #E1E6EC;background:#F9FAFB;padding:12px 24px;color:#667085;font-size:11.5px;line-height:1.7">이 메일은 ${why} 보냈습니다.${quiet}<br>${pol?.self ? '<u>이 알림 그만 받기</u> · ' : ''}${inbox} · k9s web · ${esc(host || 'k9s.acme.local')}</div>`;
}

const wrap = (inner) => `<div style="max-width:580px;margin:0 auto;background:#fff;border-radius:10px;overflow:hidden;border:1px solid #E1E6EC;color:#101828;font:13.5px/1.6 -apple-system,'Segoe UI','Malgun Gothic',sans-serif">${inner}</div>`;
const logo = '<div style="font-weight:800;font-size:13px"><span style="background:#101828;color:#fff;border-radius:5px;font:700 10px/1 Consolas,monospace;padding:4px 5px">k9</span> k9s web</div>';
const h2 = (t) => `<h2 style="font-size:19px;margin:8px 0 4px;letter-spacing:-.3px;color:#101828">${t}</h2>`;

/** 본문 HTML (카드 하나). 전체 문서가 필요하면 emDoc */
export function emHtml(m) {
  const base = m.ctx.base || '';
  if (m.kind === 'digest') {
    const cls = [...new Set(m.L.map((n) => n.cluster || ''))];
    const groups = cls.map((cn) => {
      const rows = m.L.filter((n) => (n.cluster || '') === cn).map((n) => `<tr><td style="width:14px;padding:8px 0;vertical-align:top;border-bottom:1px solid #F2F4F7"><span style="display:inline-block;width:8px;height:8px;border-radius:2px;margin-top:7px;background:${BAND[n.sev]}"></span></td><td style="padding:8px 0;border-bottom:1px solid #F2F4F7"><b>${esc(n.title)}</b>${n.cnt > 1 ? ' ' + pill('wait', `×${n.cnt}`) : ''}${n.state === 'resolved' ? ' ' + pill('ok', '해결됨') : ''}<br><span style="font:12px ${MONO};color:#475467">${esc(n.body)}</span></td><td style="padding:8px 0;border-bottom:1px solid #F2F4F7;text-align:right;color:#667085;font-size:11.5px;white-space:nowrap;vertical-align:top">${hhmm(n.t)}</td></tr>`).join('');
      const env = m.L.find((n) => (n.cluster || '') === cn)?.clusterEnv;
      return `<h4 style="margin:16px 0 2px;font-size:12px;color:#667085">${cn ? esc(cn) + (env ? ' · ' + esc(String(env).toUpperCase()) : '') : '클러스터 밖'}</h4><table style="width:100%;border-collapse:collapse;font-size:13px">${rows}</table>`;
    }).join('');
    return wrap(`<div style="height:5px;background:${BAND.run}"></div><div style="padding:20px 24px">${logo}${h2('지난 24시간 알림 요약')}<p style="margin:0;color:#475467">높음 알림은 그때그때 따로 보냈고, 여기에는 보통 · 낮음만 모았습니다.</p>${groups}<p style="margin:18px 0 0">${cta(base ? base + '/#inbox' : '#', '알림함 열기')}</p></div>${footer(m, null)}`);
  }
  const { n, c, res } = m, cond = n.cond;
  const rows = [
    c ? ['클러스터', `<b>${esc(c.name)}</b>${c.env ? ' · ' + esc(String(c.env).toUpperCase()) : ''}`] : null,
    n.ns ? ['네임스페이스', esc(n.ns)] : null,
    n.target ? ['대상', `<span style="font-family:${MONO}">${esc(n.target)}</span>`] : null,
    ['처음 발생', fmtT(n.firstT)],
    n.cnt > 1 ? ['마지막', `${fmtT(n.lastT)} · ${n.cnt}번`] : null,
    res && n.resolvedT ? ['해결', `${fmtT(n.resolvedT)} · ${ageS((n.resolvedT - n.firstT) / 60000)} 걸림`] : null,
    cond ? ['조건', esc(cond)] : null,
  ].filter(Boolean).map(([k, v]) => `<tr><td style="${td1}">${k}</td><td style="${td2}">${v}</td></tr>`).join('');
  return wrap(`<div style="height:5px;background:${res ? BAND.ok : BAND[n.sev]}"></div><div style="padding:20px 24px">${logo}<p style="margin:14px 0 0">${res ? pill('ok', '해결됨') : pill(n.sev, SEV[n.sev])}${n.cnt > 1 ? ' ' + pill('wait', `${n.cnt}번 묶임`) : ''}</p>${h2((res ? '해결됨 — ' : '') + esc(n.title))}<pre style="white-space:pre-wrap;font:12.5px/1.55 ${MONO};background:#F8FAFC;border:1px solid #E1E6EC;border-radius:8px;padding:10px 12px;margin:10px 0;color:#344054">${esc(n.body)}</pre><table style="width:100%;border-collapse:collapse;font-size:12.5px;margin:6px 0 16px">${rows}</table>${cta(n.link || (base ? base + '/#inbox' : '#'), 'k9s web 에서 열기')}</div>${footer(m, n.ruleName)}`);
}

/** 메일 클라이언트용 완전한 HTML 문서 (배경 포함) */
export const emDoc = (m) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="color-scheme" content="light only"><title>${esc(m.subj)}</title></head><body style="margin:0;background:#F3F5F8;padding:18px">${emHtml(m)}</body></html>`;

/** multipart/alternative 의 text/plain 쪽 */
export function emText(m) {
  const base = m.ctx.base || '';
  if (m.kind === 'digest') {
    return `지난 24시간 알림 요약 (보통 · 낮음)\n${LINE}\n${m.L.map((n) => `[${SEV[n.sev]}] ${n.title}${n.cnt > 1 ? ` x${n.cnt}` : ''}${n.state === 'resolved' ? ' (해결됨)' : ''}\n  ${n.cluster || '-'} · ${n.body}\n  ${fmtT(n.t)}`).join('\n\n')}\n${LINE}\n알림함: ${base}/#inbox`;
  }
  const { n, c, res } = m;
  return `${res ? '[해결됨]' : `[${SEV[n.sev]}]`} ${n.title}\n${LINE}\n${n.body}\n\n클러스터    ${c ? c.name : '-'}\n네임스페이스 ${n.ns || '-'}\n대상        ${n.target || '-'}\n처음 발생   ${fmtT(n.firstT)}${n.cnt > 1 ? `\n마지막      ${fmtT(n.lastT)} (${n.cnt}번)` : ''}${res && n.resolvedT ? `\n해결        ${fmtT(n.resolvedT)}` : ''}\n${LINE}\n열기: ${n.link || base + '/#inbox'}`;
}
