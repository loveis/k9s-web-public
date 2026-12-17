export type EmKind = 'instant' | 'resolved' | 'digest';
export interface EmCfg { from?: string; fromName?: string; to?: string; user?: boolean }
export interface EmMsg {
  id?: number; ruleName?: string; sev: 'high' | 'mid' | 'low'; state?: 'firing' | 'resolved'; cluster?: string; clusterEnv?: string;
  ns?: string | null; target?: string; title: string; body: string; cnt: number; firstT: number; lastT: number; link?: string;
  resolvedT?: number | null; cond?: string;
}
export interface EmItem { sev: 'high' | 'mid' | 'low'; t: number; title: string; body: string; cnt: number; state?: 'firing' | 'resolved'; cluster?: string; clusterEnv?: string }
export interface EmCtx { pol?: { quiet?: boolean; qhigh?: boolean; qf?: string; qt?: string; self?: boolean }; toLabel?: string; host?: string; base?: string }
export interface EmInput { kind: EmKind; cfg?: EmCfg; userEmails?: string[]; msg?: EmMsg; items?: EmItem[]; ctx?: EmCtx; now?: number }
export interface EmModel {
  kind: EmKind; from: string; rcpt: string[]; toTxt: string; subj: string; ctx: EmCtx; now: number;
  n?: EmMsg; c?: { name: string; env: string } | null; res?: boolean; L: EmItem[];
}
export function esc(s: unknown): string;
export function fmtT(t: number | null | undefined): string;
export function isEmail(s: unknown): boolean;
export function emDigest<T extends { sev: string; t: number }>(list: T[], now?: number): T[];
export function emModel(o: EmInput): EmModel;
export function emHtml(m: EmModel): string;
export function emDoc(m: EmModel): string;
export function emText(m: EmModel): string;
