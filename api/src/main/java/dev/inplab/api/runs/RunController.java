package dev.inplab.api.runs;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.net.URI;
import java.util.List;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.validation.annotation.Validated;

@RestController
@RequestMapping("/api/runs")
@Validated
public class RunController {

    private final RunService runService;

    RunController(RunService runService) {
        this.runService = runService;
    }

    @PostMapping
    public ResponseEntity<RunResponse> create(@Valid @RequestBody CreateRunRequest request) {
        var run = runService.create(request);
        var body = runService.find(run.id()).orElseThrow();
        return ResponseEntity.created(URI.create("/api/runs/" + run.id())).body(body);
    }

    @GetMapping("/{id}")
    public ResponseEntity<RunResponse> get(@PathVariable UUID id) {
        return runService.find(id)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    @GetMapping
    public List<RunSummary> recent(
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int limit) {
        return runService.recent(limit);
    }
}
