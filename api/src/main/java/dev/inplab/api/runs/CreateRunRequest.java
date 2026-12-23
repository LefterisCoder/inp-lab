package dev.inplab.api.runs;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Size;
import org.jspecify.annotations.Nullable;

/**
 * A run names either a bundled scenario or a URL with the element to interact with.
 * Exactly one of the two, checked in the service so the reply can say what is allowed.
 */
public record CreateRunRequest(
        @Nullable String scenario,
        @Nullable @Size(max = 2048) String url,
        @Nullable @Size(max = 200) String selector,
        @Nullable String throttling,
        @Nullable @Min(1) @Max(25) Integer repeats) {}
