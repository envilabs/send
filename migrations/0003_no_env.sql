-- .env files belong in Envi Secrets, which keeps them for a team. Send never had one when this was written.
ALTER TABLE sends DROP CONSTRAINT sends_kind_check;
ALTER TABLE sends ADD CONSTRAINT sends_kind_check CHECK (kind IN ('text', 'login', 'file'));
