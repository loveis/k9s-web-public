export function shq(s: string): string;
export function validPort(n: unknown): n is number;
export function pfCommand(o: { ns: string; kind: 'pod' | 'svc'; name: string; local: number; remote: number; context: string }): string;
