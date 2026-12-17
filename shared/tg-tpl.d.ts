export interface TgInput { sev: 'high' | 'mid' | 'low'; state: 'firing' | 'resolved'; title: string; body?: string; cluster?: string; ns?: string | null; link?: string }
export interface TgModel { dot: string; head: string; sub: string; body: string; link: string; linkText: string }
export function tgEscHtml(s: unknown): string;
export function tgEscMd(s: unknown): string;
export function tgModel(m: TgInput): TgModel;
export function tgMessage(m: TgInput, fmt?: 'html' | 'md'): { text: string; parse_mode: 'HTML' | 'MarkdownV2' };
