// 22개 규칙 레지스트리: 상태 규칙(주기 평가)과 감사 규칙(감사 훅), 측정 불가 규칙(pfd)
import type { AuditRule, StateRule } from '../types.ts';
import * as crash from './crash.ts';
import * as img from './img.ts';
import * as oom from './oom.ts';
import * as pend from './pend.ts';
import * as roll from './roll.ts';
import * as job from './job.ts';
import * as cron from './cron.ts';
import * as node from './node.ts';
import * as pvc from './pvc.ts';
import * as cert from './cert.ts';
import * as cpu from './cpu.ts';
import * as mem from './mem.ts';
import * as conn from './conn.ts';
import * as cred from './cred.ts';
import * as pfd from './pfd.ts';
import * as lfail from './lfail.ts';
import * as newip from './newip.ts';
import * as prodw from './prodw.ts';
import * as secret from './secret.ts';
import * as perm from './perm.ts';
import * as deny from './deny.ts';
import * as mine from './mine.ts';

export const STATE_RULES: StateRule[] = [crash, img, oom, pend, roll, job, cron, node, pvc, cert, cpu, mem, conn, cred, pfd];
export const AUDIT_RULES: AuditRule[] = [lfail, newip, prodw, secret, perm, deny, mine];
