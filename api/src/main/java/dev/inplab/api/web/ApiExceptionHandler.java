package dev.inplab.api.web;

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

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ApiError> onInvalidBody(MethodArgumentNotValidException exception) {
        var messages = exception.getBindingResult().getFieldErrors().stream()
                .map(error -> error.getField() + ": " + error.getDefaultMessage())
                .toList();
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .body(new ApiError("Invalid request", messages));
    }
}
