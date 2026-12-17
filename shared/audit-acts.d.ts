export const ACAT: Record<'auth' | 'res' | 'access' | 'admin', [string, string]>;
export const AACT: Record<string, [string, 'auth' | 'res' | 'access' | 'admin']>;
export function audCat(act: string): 'auth' | 'res' | 'access' | 'admin';
export function audLbl(act: string): string;
export function actsOf(cat: string): string[];
