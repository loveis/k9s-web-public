// 감사 로그 CSV 직렬화 (수식 주입 방지 + 따옴표 이스케이프, BOM 은 첫 조각에만)
import { ACAT, audCat, audLbl } from '../../../shared/audit-acts.js';
import type { AuditItem } from './query.ts';

export const CSV_HEADER = ['시간', '사용자', 'IP', '분류', '동작', '대상', '네임스페이스', '클러스터', '결과', '내용'];
const RES_LABEL: Record<string, string> = { ok: '성공', deny: '거부', fail: '실패' };

/** 스프레드시트가 수식으로 읽는 시작 문자(= + - @ 탭 CR)를 ' 로 무력화한다 */
export const csvCell = (v: unknown): string => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
};

export const csvHeader = (): string => '﻿' + CSV_HEADER.map(csvCell).join(',') + '\r\n';

export const csvRow = (e: AuditItem): string =>
  [new Date(e.t).toISOString(), e.u, e.ip, ACAT[audCat(e.act)][0], audLbl(e.act), e.tgt, e.ns, e.cl, RES_LABEL[e.res] ?? e.res, e.msg].map(csvCell).join(',') + '\r\n';
