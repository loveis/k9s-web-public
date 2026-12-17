export function podStatus(pod: Record<string, any>): string;
export function podChip(status: string): 'ok' | 'wait' | 'warn' | 'run' | 'bad';
export function jobStatus(j: { cond?: { type: string } | null }): 'Complete' | 'Failed' | 'Running';
export function workloadOk(w: { ready: number; rep: number }): boolean;
