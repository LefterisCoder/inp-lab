package dev.inplab.api.runs;

import java.time.Instant;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * A measurement run. Exactly one of {@code scenario} or {@code url} is set, which the
 * database enforces too. {@code report} holds the runner's JSON verbatim.
 */
public record Run(
        UUID id,
        @Nullable String scenario,
        @Nullable String url,
        @Nullable String selector,
        String throttling,
        int repeats,
        RunStatus status,
        @Nullable String report,
        @Nullable String errorMessage,
        Instant createdAt,
        @Nullable Instant startedAt,
        @Nullable Instant finishedAt) {

    /** What to show as the run's name: the scenario, or the URL's host and path. */
    public String label() {
        return scenario != null ? scenario : url != null ? url : "unknown";
    }
}
