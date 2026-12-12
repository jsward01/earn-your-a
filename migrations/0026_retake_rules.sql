-- Which kinds of work get a retake window for a LOW grade (missing work always gets one while retakes are on), and
-- whether the window counts from the due date instead of from when the grade is entered. Defaults = old behavior.
ALTER TABLE reward_settings ADD COLUMN retake_assignments INTEGER NOT NULL DEFAULT 1;
ALTER TABLE reward_settings ADD COLUMN retake_quizzes INTEGER NOT NULL DEFAULT 1;
ALTER TABLE reward_settings ADD COLUMN retake_tests INTEGER NOT NULL DEFAULT 1;
ALTER TABLE reward_settings ADD COLUMN window_from_due INTEGER NOT NULL DEFAULT 0;
