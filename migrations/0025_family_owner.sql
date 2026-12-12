-- The family's owner: the one parent who decides who else is an admin. Admins they appoint can do the other admin
-- things (rewards by hand, adjustments, adding accounts) but can't appoint or remove admins, and can't reset the
-- owner's or another admin's password. Every family so far has exactly one admin, who becomes its owner.
ALTER TABLE users ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0;
UPDATE users SET is_owner = 1 WHERE is_admin = 1 AND role = 'parent';
