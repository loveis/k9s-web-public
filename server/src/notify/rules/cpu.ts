// CPU 사용량 높음: limit 의 {pct}% 넘는 상태가 {min}분 이어짐 (metrics-server 필요)
import type { Finding, Params, StateCtx } from '../types.ts';
import { evaluateUsage } from './usage.ts';

export const id = 'cpu';
export const needs = ['pods'];
export const evaluate = (ctx: StateCtx, p: Params, now: number): Finding[] => evaluateUsage(ctx, p, now, { rule: id, key: 'cpu', label: 'CPU', unit: 'm' });
