// better-sqlite3 연결을 열고 WAL·busy_timeout·EXCLUSIVE 잠금을 설정하는 모듈 (DB 접근은 이 파일 뒤에 모은다)
import Database from 'better-sqlite3';

export type Db = Database.Database;

export function openDb(path: string): Db {
  const db = new Database(path);
  // EXCLUSIVE 를 WAL 전환보다 먼저 지정해야 -shm 파일 없이 단일 프로세스 전용으로 동작한다.
  db.pragma('locking_mode = EXCLUSIVE');
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  return db;
}
