package dev.inplab.api.messaging;

import java.util.UUID;

/** Published to the runs queue; the Node worker consumes it. */
public record RunJobMessage(UUID runId, String scenario, String throttling, int repeats) {}
