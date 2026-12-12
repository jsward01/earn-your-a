-- A parent's hand-set reward for one assignment (any amount, incl. 0 or negative). NULL = priced by the rules.
-- When set it wins over every rule (grade, holds, history/Track only) and survives re-grades and "recalculate".
ALTER TABLE assignments ADD COLUMN reward_override REAL;
