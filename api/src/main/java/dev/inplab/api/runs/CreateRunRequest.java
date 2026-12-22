package dev.inplab.api.runs;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import org.jspecify.annotations.Nullable;

/**
 * Only a scenario name is required. There is deliberately no URL field: accepting one
 * needs SSRF protection that belongs to a later milestone.
 */
public record CreateRunRequest(
        @NotBlank String scenario,
        @Nullable String throttling,
        @Nullable @Min(1) @Max(25) Integer repeats) {}
