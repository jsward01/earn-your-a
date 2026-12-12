-- Two parent switches (both off = the original rules) and the per-assignment mark they leave behind.
-- missing_forfeits: work that was ever missing (or that the school marked Late) earns no reward when it's turned in;
--   a passing grade still helps the grade, it just pays nothing. A failing grade still costs its normal penalty.
-- strict_retake_window: a failing grade fixed by a passing retake AFTER the retake window closed keeps its penalty.
ALTER TABLE reward_settings ADD COLUMN missing_forfeits INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reward_settings ADD COLUMN strict_retake_window INTEGER NOT NULL DEFAULT 0;
-- NULL = normal pricing; 'forfeit' = a passing grade pays nothing; 'late_retake' = a passing grade keeps the penalty.
-- Set by the server when the rules above apply; a parent can clear it on one assignment (e.g. a stale "missing").
ALTER TABLE assignments ADD COLUMN reward_hold TEXT;
