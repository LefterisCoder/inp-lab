package dev.inplab.api.runs;

import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/** List view: the same run without the report body. */
public record RunSummary(
        UUID id,
        String scenario,
        String throttling,
        int repeats,
        RunStatus status,
        @Nullable Double medianLatencyMs,
        Instant createdAt,
        @Nullable Instant finishedAt) {}
