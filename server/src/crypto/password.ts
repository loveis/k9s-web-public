// node:crypto argon2id 로 비밀번호를 해시·검증하고 정책(디자인 pwRules)을 검사하는 모듈
import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

const PARAMS = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 } as const;

function derive(pw: string, salt: Buffer, p: { memory: number; passes: number; parallelism: number; tagLength: number }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2('argon2id', { message: pw, nonce: salt, ...p }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** 저장 형식 `argon2id$m=<KiB>,t=<passes>,p=<lanes>$<salt b64>$<hash b64>` */
export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(pw, salt, PARAMS);
  return `argon2id$m=${PARAMS.memory},t=${PARAMS.passes},p=${PARAMS.parallelism}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const m = /^argon2id\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(stored);
  if (!m) return false;
  const expected = Buffer.from(m[5]!, 'base64');
  const key = await derive(pw, Buffer.from(m[4]!, 'base64'), {
    memory: Number(m[1]), passes: Number(m[2]), parallelism: Number(m[3]), tagLength: expected.length,
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

let dummy: Promise<string> | null = null;
/** 없는 아이디로 로그인할 때도 같은 비용의 검증을 하기 위한 더미 해시. */
export function dummyVerify(pw: string): Promise<boolean> {
  dummy ??= hashPassword(randomBytes(12).toString('hex'));
  return dummy.then((h) => verifyPassword(pw, h));
}

export interface PwRule { id: 'len' | 'mix' | 'special' | 'differs'; ok: boolean; text: string }

/** 디자인 pwRules 1806 과 같은 규칙. 확인 칸 일치는 화면 책임이라 서버는 검사하지 않는다. */
export function checkPasswordPolicy(next: string, current: string): PwRule[] {
  return [
    { id: 'len', ok: next.length >= 10, text: '10자 이상' },
    { id: 'mix', ok: /[A-Za-z]/.test(next) && /\d/.test(next), text: '영문과 숫자를 함께' },
    { id: 'special', ok: /[^A-Za-z0-9]/.test(next), text: '특수문자 1개 이상' },
    { id: 'differs', ok: !!next && next !== current, text: '지금 비밀번호와 다름' },
  ];
}
