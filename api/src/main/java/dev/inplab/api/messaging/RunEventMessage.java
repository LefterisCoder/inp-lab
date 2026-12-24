package dev.inplab.api.messaging;

import java.util.UUID;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;

/**
 * A status change published by the worker. One message type on one queue keeps the
 * ordering guarantee: a "started" event can never be processed after the run finished.
 */
public record RunEventMessage(
        UUID runId,
        String status,
        @Nullable JsonNode report,
        @Nullable String error,
        /** Set only on a progress event: "scanning" the page, or "measuring" repeats. */
        @Nullable String phase,
        /** Set only on a progress event: how many passes are done, out of how many. */
        @Nullable Integer completed,
        @Nullable Integer total,
        @Nullable Integer warmups) {

    public static final String STATUS_STARTED = "started";
    public static final String STATUS_PROGRESS = "progress";
    public static final String STATUS_COMPLETED = "completed";
    public static final String STATUS_FAILED = "failed";

    public boolean isStarted() {
        return STATUS_STARTED.equals(status);
    }

    public boolean isProgress() {
        return STATUS_PROGRESS.equals(status);
    }

    /** Progress is only usable when the worker sent all three counts. */
    public boolean hasUsableProgress() {
        return completed != null && total != null && warmups != null && total > 0;
    }

    public boolean isCompleted() {
        return STATUS_COMPLETED.equals(status);
    }
}
