-- Whose run it is, as a hash of a random cookie. The address in client_key counts runs, but
-- people in one office or on one mobile network share it, so it cannot decide who sees what.
ALTER TABLE runs ADD COLUMN owner_key TEXT;

CREATE INDEX runs_owner_key_created_at_idx ON runs (owner_key, created_at DESC);
