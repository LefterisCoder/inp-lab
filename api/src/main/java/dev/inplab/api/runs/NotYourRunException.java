package dev.inplab.api.runs;

/** Someone tried to stop a run that another caller asked for. */
public class NotYourRunException extends RuntimeException {

    public NotYourRunException() {
        super("Only whoever started a test can stop it.");
    }
}
