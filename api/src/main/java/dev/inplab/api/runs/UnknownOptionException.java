package dev.inplab.api.runs;

import java.util.List;

/** The caller asked for a scenario or throttling profile that is not on the allow-list. */
public class UnknownOptionException extends RuntimeException {

    private final List<String> allowed;

    public UnknownOptionException(String field, String value, List<String> allowed) {
        super("Unknown %s \"%s\". Allowed: %s".formatted(field, value, String.join(", ", allowed)));
        this.allowed = List.copyOf(allowed);
    }

    public List<String> allowed() {
        return allowed;
    }
}
