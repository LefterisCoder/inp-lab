CREATE TABLE runs (
    id            UUID PRIMARY KEY,
    scenario      TEXT        NOT NULL,
    throttling    TEXT        NOT NULL,
    repeats       INTEGER     NOT NULL CHECK (repeats BETWEEN 1 AND 25),
    status        TEXT        NOT NULL CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED')),
    report        JSONB,
    error_message TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at    TIMESTAMPTZ,
    finished_at   TIMESTAMPTZ,

    -- A completed run must carry the report it completed with, and a failed one
    -- must say why. These are the invariants the API promises its callers.
    CONSTRAINT completed_run_has_report CHECK (status <> 'COMPLETED' OR report IS NOT NULL),
    CONSTRAINT failed_run_has_reason    CHECK (status <> 'FAILED' OR error_message IS NOT NULL)
);

CREATE INDEX runs_created_at_idx ON runs (created_at DESC);
CREATE INDEX runs_status_idx ON runs (status) WHERE status IN ('QUEUED', 'RUNNING');
