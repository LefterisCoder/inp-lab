package dev.inplab.api.runs;

import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/** List view: the same run without the report body. */
public record RunSummary(
        UUID id,
        @Nullable String scenario,
        @Nullable String url,
        String label,
        String throttling,
        int repeats,
        RunStatus status,
        @Nullable Double medianLatencyMs,
        Instant createdAt,
        @Nullable Instant finishedAt,
        /** True for the caller who asked for it, who may also stop it. */
        boolean mine) {}
