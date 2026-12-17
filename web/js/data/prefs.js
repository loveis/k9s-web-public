// 테마·마지막 선택 클러스터 같은 순수 UI 설정만 localStorage 에 보관한다 (계정·클러스터·감사 등 나머지는 모두 서버가 소유)
const K = 'k9sweb.';
/** localStorage 에 둘 수 있는 키의 허용 목록 (접두사 k9sweb. 뒤). 새 키는 여기에 더하고 계획 §11 D18 도 고친다. */
export const PREF_KEYS = Object.freeze(['theme', 'cur']);
const allowed = (k) => PREF_KEYS.includes(k);

export const prefs = {
  get(k, d) { if (!allowed(k)) return d; try { const v = localStorage.getItem(K + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { if (!allowed(k)) return; try { localStorage.setItem(K + k, JSON.stringify(v)); } catch { /* 저장소를 못 써도 화면은 동작한다 */ } },
  /** 테마는 index.html 의 선적용 스크립트가 문자열 그대로 읽으므로 JSON 이 아니다. */
  getTheme() { try { return localStorage.getItem(K + 'theme'); } catch { return null; } },
  setTheme(t) { try { localStorage.setItem(K + 'theme', t); } catch { /* 위와 같음 */ } },
};
