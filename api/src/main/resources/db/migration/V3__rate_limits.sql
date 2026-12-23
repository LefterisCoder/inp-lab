-- Who asked for a run, as a salted hash. Raw addresses are never stored: the hash is
-- only ever compared against other hashes, which is all counting needs.
ALTER TABLE runs ADD COLUMN client_key TEXT;

-- Counting a caller's recent runs is the hot path for both limits.
CREATE INDEX runs_client_key_created_at_idx ON runs (client_key, created_at DESC);
