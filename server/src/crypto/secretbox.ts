// AES-256-GCM 비밀정보 암호화 (형식 v1:<kid>:<iv>:<tag>:<ct>, AAD = table.column.rowkey)
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export class MasterKeyError extends Error {}

export interface Secretbox {
  readonly kid: string;
  encrypt(plain: string, aad: string): string;
  decrypt(blob: string, aad: string): string;
}

/** 마스터 키는 base64 로 인코딩된 32바이트. 값 자체는 오류 메시지에도 넣지 않는다. */
export function parseMasterKey(b64: string | null | undefined): Buffer {
  if (!b64) throw new MasterKeyError('K9SWEB_MASTER_KEY 가 설정되지 않았습니다 (base64, 32바이트).');
  const key = Buffer.from(b64, 'base64');
  if (key.length !== 32) throw new MasterKeyError(`K9SWEB_MASTER_KEY 는 base64 로 인코딩된 32바이트여야 합니다 (현재 ${key.length}바이트).`);
  return key;
}

/** keys: kid → 키. 쓰기는 activeKid, 읽기는 암호문의 kid 로 고른다 (키 회전 대비). */
export function createSecretbox(keys: Map<string, Buffer>, activeKid: string): Secretbox {
  const active = keys.get(activeKid);
  if (!active) throw new MasterKeyError(`활성 키 kid=${activeKid} 가 없습니다.`);
  return {
    kid: activeKid,
    encrypt(plain, aad) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', active, iv);
      c.setAAD(Buffer.from(aad, 'utf8'));
      const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return ['v1', activeKid, iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
    },
    decrypt(blob, aad) {
      const p = blob.split(':');
      if (p.length !== 5 || p[0] !== 'v1') throw new MasterKeyError('지원하지 않는 암호문 형식입니다.');
      const key = keys.get(p[1]!);
      if (!key) throw new MasterKeyError(`알 수 없는 키 kid=${p[1]}`);
      const iv = Buffer.from(p[2]!, 'base64'), tag = Buffer.from(p[3]!, 'base64');
      // 짧은 태그로도 GCM 검증이 통과하는 것을 막기 위해 IV 12바이트·태그 16바이트가 아니면 거부한다.
      if (iv.length !== 12 || tag.length !== 16) throw new MasterKeyError('암호문의 IV 또는 인증 태그 길이가 올바르지 않습니다.');
      const d = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
      d.setAAD(Buffer.from(aad, 'utf8'));
      d.setAuthTag(tag);
      try {
        return Buffer.concat([d.update(Buffer.from(p[4]!, 'base64')), d.final()]).toString('utf8');
      } catch {
        throw new MasterKeyError(`복호화 실패 (kid=${p[1]}): 키가 다르거나 데이터·AAD 가 변조되었습니다.`);
      }
    },
  };
}

export function secretboxFromEnv(b64: string | null | undefined, kid: string): Secretbox {
  return createSecretbox(new Map([[kid, parseMasterKey(b64)]]), kid);
}

const CANARY_AAD = 'settings.v.key_check';
const CANARY_PLAIN = 'k9sweb-key-check';

export type KeyState = { ok: true } | { ok: false; reason: string };

interface SettingsDb {
  prepare(sql: string): { get(...a: unknown[]): unknown; run(...a: unknown[]): unknown };
}

/** settings.key_check 에 canary 를 저장(처음) 하거나 복호화해 마스터 키가 맞는지 확인한다. 기존 값은 덮어쓰지 않는다. */
export function verifyKeyCanary(db: SettingsDb, box: Secretbox): KeyState {
  const row = db.prepare("SELECT v FROM settings WHERE k = 'key_check'").get() as { v: string } | undefined;
  if (!row) {
    db.prepare("INSERT INTO settings (k, v) VALUES ('key_check', ?)").run(JSON.stringify(box.encrypt(CANARY_PLAIN, CANARY_AAD)));
    return { ok: true };
  }
  try {
    const plain = box.decrypt(JSON.parse(row.v) as string, CANARY_AAD);
    return plain === CANARY_PLAIN ? { ok: true } : { ok: false, reason: 'canary 값이 다릅니다.' };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}
