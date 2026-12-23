-- A run now measures either a bundled scenario or a user-supplied URL.
ALTER TABLE runs
    ADD COLUMN url      TEXT,
    ADD COLUMN selector TEXT;

ALTER TABLE runs ALTER COLUMN scenario DROP NOT NULL;

-- Exactly one kind of target, never both and never neither.
ALTER TABLE runs ADD CONSTRAINT run_has_exactly_one_target CHECK (
    (scenario IS NOT NULL AND url IS NULL AND selector IS NULL)
    OR (scenario IS NULL AND url IS NOT NULL AND selector IS NOT NULL)
);
