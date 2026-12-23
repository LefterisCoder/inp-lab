package dev.inplab.api.messaging;

import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * Published to the runs queue; the Node worker consumes it. Exactly one of
 * {@code scenario} or {@code url} is set.
 */
public record RunJobMessage(
        UUID runId,
        @Nullable String scenario,
        @Nullable String url,
        @Nullable String selector,
        String throttling,
        int repeats) {}
