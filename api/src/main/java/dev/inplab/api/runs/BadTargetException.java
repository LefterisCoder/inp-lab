package dev.inplab.api.runs;

/** The caller described the thing to measure in a way the API cannot act on. */
public class BadTargetException extends RuntimeException {
    public BadTargetException(String message) {
        super(message);
    }
}
