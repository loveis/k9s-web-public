// Telegram 알림 본문 형식 (디자인 tgBubble 의 단일 출처) — 서버 발송과 웹 미리보기가 함께 쓴다
const SEV = { high: ['높음', '🔴'], mid: ['보통', '🟠'], low: ['낮음', '⚪'] };

export const tgEscHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** MarkdownV2 일반 텍스트 이스케이프 (공식 목록의 예약 문자 전부) */
export const tgEscMd = (s) => String(s ?? '').replace(/[_*\[\]()~`>#+\-=|{}.!\\]/g, '\\$&');
/** MarkdownV2 의 `code` 안에서는 ` 와 \ 만 이스케이프한다 */
const mdCode = (s) => String(s ?? '').replace(/[`\\]/g, '\\$&');
/** MarkdownV2 링크 URL 안에서는 ) 와 \ 만 이스케이프한다 */
const mdUrl = (s) => String(s ?? '').replace(/[)\\]/g, '\\$&');

/** 말풍선 구성요소. m 은 {sev,state,title,body,cluster,ns,link} */
export function tgModel(m) {
  const res = m.state === 'resolved', [lbl, dot] = SEV[m.sev] ?? SEV.low;
  return {
    dot: res ? '🟢' : dot,
    head: `${res ? '[해결됨]' : `[${lbl}]`} ${m.title}`,
    sub: m.cluster ? m.cluster + (m.ns ? ' · ' + m.ns : '') : '',
    body: m.body ?? '',
    link: m.link ?? '',
    linkText: 'k9s web 에서 열기',
  };
}

/** sendMessage 에 넣을 {text, parse_mode}. fmt: 'html' | 'md' */
export function tgMessage(m, fmt = 'html') {
  const t = tgModel(m);
  if (fmt === 'md') {
    const lines = [`${t.dot} *${tgEscMd(t.head)}*`];
    if (t.sub) lines.push(tgEscMd(t.sub));
    if (t.body) lines.push('`' + mdCode(t.body) + '`');
    if (t.link) lines.push(`[${tgEscMd(t.linkText)}](${mdUrl(t.link)})`);
    return { text: lines.join('\n'), parse_mode: 'MarkdownV2' };
  }
  const lines = [`${t.dot} <b>${tgEscHtml(t.head)}</b>`];
  if (t.sub) lines.push(tgEscHtml(t.sub));
  if (t.body) lines.push(`<code>${tgEscHtml(t.body)}</code>`);
  if (t.link) lines.push(`<a href="${tgEscHtml(t.link).replace(/"/g, '&quot;')}">${tgEscHtml(t.linkText)}</a>`);
  return { text: lines.join('\n'), parse_mode: 'HTML' };
}
