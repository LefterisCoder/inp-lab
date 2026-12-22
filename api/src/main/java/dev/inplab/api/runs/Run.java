package dev.inplab.api.runs;

import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/** A measurement run. {@code report} holds the runner's JSON verbatim. */
public record Run(
        UUID id,
        String scenario,
        String throttling,
        int repeats,
        RunStatus status,
        @Nullable String report,
        @Nullable String errorMessage,
        Instant createdAt,
        @Nullable Instant startedAt,
        @Nullable Instant finishedAt) {}
