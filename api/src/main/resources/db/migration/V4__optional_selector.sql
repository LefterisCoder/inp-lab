-- A URL run may now leave the element out: the run scans the page and measures the
-- slowest thing it finds.
ALTER TABLE runs DROP CONSTRAINT run_has_exactly_one_target;

ALTER TABLE runs ADD CONSTRAINT run_has_exactly_one_target CHECK (
    (scenario IS NOT NULL AND url IS NULL AND selector IS NULL)
    OR (scenario IS NULL AND url IS NOT NULL)
);
