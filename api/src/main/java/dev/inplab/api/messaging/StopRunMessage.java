package dev.inplab.api.messaging;

import java.util.UUID;

/** Tells every worker to drop a run, whether it is measuring it or has yet to reach it. */
public record StopRunMessage(UUID runId) {}
