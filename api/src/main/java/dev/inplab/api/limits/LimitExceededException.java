package dev.inplab.api.limits;

/** The caller may try again later; {@code retryAfterSeconds} says roughly when. */
public class LimitExceededException extends RuntimeException {

    private final int retryAfterSeconds;
    private final boolean serviceBusy;

    public LimitExceededException(String message, int retryAfterSeconds, boolean serviceBusy) {
        super(message);
        this.retryAfterSeconds = retryAfterSeconds;
        this.serviceBusy = serviceBusy;
    }

    public int retryAfterSeconds() {
        return retryAfterSeconds;
    }

    /** True when the whole service is saturated rather than this caller being over quota. */
    public boolean serviceBusy() {
        return serviceBusy;
    }
}
