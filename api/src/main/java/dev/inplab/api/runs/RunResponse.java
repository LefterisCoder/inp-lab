package dev.inplab.api.runs;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;

/** {@code progress} is live-only: it is pushed over SSE and never stored. */
public record RunResponse(
        UUID id,
        @Nullable String scenario,
        @Nullable String url,
        @Nullable String selector,
        String throttling,
        int repeats,
        RunStatus status,
        @Nullable JsonNode report,
        @Nullable String error,
        Instant createdAt,
        @Nullable Instant startedAt,
        @Nullable Instant finishedAt,
        @Nullable RunProgress progress,
        /** Whether the caller may stop it. Null on the live stream, which everyone watching shares. */
        @Nullable Boolean mine) {

    public record RunProgress(
            String phase,
            int completed,
            int total,
            int warmups,
            @Nullable String note,
            @Nullable List<String> routes) {}

    public RunResponse withProgress(@Nullable RunProgress newProgress) {
        return new RunResponse(
                id, scenario, url, selector, throttling, repeats, status, report, error,
                createdAt, startedAt, finishedAt, newProgress, mine);
    }

    public RunResponse withMine(boolean isMine) {
        return new RunResponse(
                id, scenario, url, selector, throttling, repeats, status, report, error,
                createdAt, startedAt, finishedAt, progress, isMine);
    }
}
