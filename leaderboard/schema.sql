-- ตารางอันดับรวมของเกมกำจัดหนู (Cloudflare D1)
CREATE TABLE IF NOT EXISTS scores (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  name    TEXT    NOT NULL,
  score   INTEGER NOT NULL,
  created INTEGER NOT NULL            -- เวลา (มิลลิวินาที)
);
CREATE INDEX IF NOT EXISTS idx_scores_rank ON scores (score DESC, created ASC);

-- ตั๋วเล่นเกม: ออกตอนกดเริ่มเกม ใช้ส่งคะแนนได้ครั้งเดียว (กันส่งคะแนนโดยไม่ได้เล่นจริง)
CREATE TABLE IF NOT EXISTS plays (
  token   TEXT    PRIMARY KEY,
  who     TEXT    NOT NULL,            -- ค่าแฮชของ IP (ไม่เก็บ IP จริง) ใช้จำกัดจำนวนครั้ง
  created INTEGER NOT NULL,
  used    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_plays_who ON plays (who, created);
