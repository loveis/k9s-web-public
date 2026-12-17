// 출력 필터: managedFields 제거, Secret 의 data·stringData·last-applied annotation 제거 (YAML·describe 공통)
import { stringify } from 'yaml';

const LAST_APPLIED = 'kubectl.kubernetes.io/last-applied-configuration';

/** 원본을 변형하지 않고 안전한 복사본을 돌려준다. */
export function filterObject(o: any): any {
  const c = structuredClone(o);
  if (c?.metadata) {
    delete c.metadata.managedFields;
    if (c.kind === 'Secret' || o?.kind === 'Secret') {
      if (c.metadata.annotations) {
        delete c.metadata.annotations[LAST_APPLIED];
        if (!Object.keys(c.metadata.annotations).length) delete c.metadata.annotations;
      }
    }
  }
  if (c?.kind === 'Secret') { delete c.data; delete c.stringData; }
  return c;
}

export const toYaml = (o: any): string => stringify(filterObject(o), { lineWidth: 0 });

/** Secret 은 키 이름과 길이만 (값 없음) */
export function secretKeyInfo(o: any): { name: string; len: number }[] {
  return Object.entries<string>(o?.data ?? {}).map(([name, v]) => ({ name, len: Buffer.from(String(v), 'base64').length }));
}
