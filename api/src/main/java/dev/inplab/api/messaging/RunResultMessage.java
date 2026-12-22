package dev.inplab.api.messaging;

import java.util.UUID;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;

/**
 * Published by the worker when a measurement ends. Exactly one of {@code report} or
 * {@code error} is set, matching the worker's own contract.
 */
public record RunResultMessage(
        UUID runId,
        String status,
        @Nullable JsonNode report,
        @Nullable String error) {

    public static final String STATUS_COMPLETED = "completed";
    public static final String STATUS_FAILED = "failed";

    public boolean isCompleted() {
        return STATUS_COMPLETED.equals(status);
    }
}
