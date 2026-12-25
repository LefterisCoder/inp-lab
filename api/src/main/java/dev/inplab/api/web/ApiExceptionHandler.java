package dev.inplab.api.web;

import dev.inplab.api.limits.LimitExceededException;
import dev.inplab.api.runs.BadTargetException;
import dev.inplab.api.runs.NotYourRunException;
import dev.inplab.api.runs.UnknownOptionException;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice
public class ApiExceptionHandler {

    public record ApiError(String message, List<String> allowed) {}

    /** An unknown scenario is the caller's mistake, and the reply says what is allowed. */
    @ExceptionHandler(UnknownOptionException.class)
    public ResponseEntity<ApiError> onUnknownOption(UnknownOptionException exception) {
        return ResponseEntity.badRequest().body(new ApiError(exception.getMessage(), exception.allowed()));
    }

    /** A URL we will not load, or a target we cannot act on: the caller can fix both. */
    @ExceptionHandler(BadTargetException.class)
    public ResponseEntity<ApiError> onBadTarget(BadTargetException exception) {
        return ResponseEntity.badRequest().body(new ApiError(exception.getMessage(), List.of()));
    }

    @ExceptionHandler(NotYourRunException.class)
    public ResponseEntity<ApiError> onNotYourRun(NotYourRunException exception) {
        return ResponseEntity.status(HttpStatus.FORBIDDEN).body(new ApiError(exception.getMessage(), List.of()));
    }

    /**
     * 429 when this caller is over their allowance, 503 when the whole queue is full:
     * different problems, and the difference matters to whoever is waiting.
     */
    @ExceptionHandler(LimitExceededException.class)
    public ResponseEntity<ApiError> onLimitExceeded(LimitExceededException exception) {
        var status = exception.serviceBusy() ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.TOO_MANY_REQUESTS;
        return ResponseEntity.status(status)
                .header("Retry-After", String.valueOf(exception.retryAfterSeconds()))
                .body(new ApiError(exception.getMessage(), List.of()));
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ApiError> onInvalidBody(MethodArgumentNotValidException exception) {
        var messages = exception.getBindingResult().getFieldErrors().stream()
                .map(error -> error.getField() + ": " + error.getDefaultMessage())
                .toList();
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .body(new ApiError("Invalid request", messages));
    }
}
