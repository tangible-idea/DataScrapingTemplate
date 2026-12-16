-- 가맹점명과 IP 원문은 저장하지 않고 SHA-256 해시만 저장한다
-- usage.hash = '*' 는 전체 합계. 지난 날짜는 자동으로 지운다
CREATE TABLE IF NOT EXISTS usage (
  hash TEXT NOT NULL,
  day TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (hash, day)
);
CREATE TABLE IF NOT EXISTS results (
  key TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  p REAL NOT NULL
);
