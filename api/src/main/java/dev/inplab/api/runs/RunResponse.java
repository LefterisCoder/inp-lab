package dev.inplab.api.runs;

import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;

public record RunResponse(
        UUID id,
        String scenario,
        String throttling,
        int repeats,
        RunStatus status,
        @Nullable JsonNode report,
        @Nullable String error,
        Instant createdAt,
        @Nullable Instant startedAt,
        @Nullable Instant finishedAt) {}
