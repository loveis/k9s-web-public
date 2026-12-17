// 포트포워드 끊김: 서버가 forward 를 들고 있지 않아 신호가 없다 (§11 D2) — 항상 측정 불가, 발화하지 않는다
import type { Finding } from '../types.ts';
import { PFD_UNMEASURABLE } from '../../../../shared/rules.js';

export const id = 'pfd';
export const needs: string[] = [];
export const measurable = (): string | null => PFD_UNMEASURABLE;
export const evaluate = (): Finding[] => [];
