package dev.inplab.api.runs;

import dev.inplab.api.limits.ClientKey;
import dev.inplab.api.limits.RunLimits;
import dev.inplab.api.limits.Visitor;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.net.URI;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
@RequestMapping("/api/runs")
@Validated
public class RunController {

    private final RunService runService;
    private final ClientKey clientKey;
    private final Visitor visitor;
    private final RunLimits limits;

    RunController(RunService runService, ClientKey clientKey, Visitor visitor, RunLimits limits) {
        this.runService = runService;
        this.clientKey = clientKey;
        this.visitor = visitor;
        this.limits = limits;
    }

    @PostMapping
    public ResponseEntity<RunResponse> create(
            @Valid @RequestBody CreateRunRequest request, HttpServletRequest http) {
        var caller = clientKey.of(http);
        var visitorId = visitor.idOf(http);
        var owner = visitor.keyOf(visitorId);
        var run = runService.create(request, caller, owner);
        var body = runService.find(run.id(), owner).orElseThrow();

        return ResponseEntity.created(URI.create("/api/runs/" + run.id()))
                .header(HttpHeaders.SET_COOKIE, visitor.cookie(visitorId).toString())
                .header("X-RateLimit-Limit", String.valueOf(limits.runsPerDay()))
                .header("X-RateLimit-Remaining", String.valueOf(limits.remainingToday(caller)))
                .body(body);
    }

    @GetMapping("/{id}")
    public ResponseEntity<RunResponse> get(@PathVariable UUID id, HttpServletRequest http) {
        return runService.find(id, visitor.keyOf(http))
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    /**
     * PUT rather than POST: stopping twice is the same as once, and another site cannot make a
     * visitor's browser send it without a preflight, which matters because the cookie
     * that proves whose run it is goes along by itself.
     */
    @PutMapping("/{id}/stop")
    public ResponseEntity<RunResponse> stop(@PathVariable UUID id, HttpServletRequest http) {
        return runService.stop(id, visitor.keyOf(http))
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    /**
     * Live status for one run. The stream opens with the run's current state and closes
     * once it reaches a terminal status, so a client needs no separate initial fetch.
     */
    @GetMapping(path = "/{id}/events", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter events(@PathVariable UUID id) {
        return runService.stream(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "no such run"));
    }

    @GetMapping
    public List<RunSummary> recent(
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int limit, HttpServletRequest http) {
        return runService.recent(limit, visitor.keyOf(http));
    }
}
