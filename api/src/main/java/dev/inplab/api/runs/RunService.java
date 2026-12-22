package dev.inplab.api.runs;

import dev.inplab.api.catalog.Catalog;
import dev.inplab.api.messaging.JobPublisher;
import dev.inplab.api.messaging.RunJobMessage;
import dev.inplab.api.messaging.RunResultMessage;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Service
public class RunService {

    private static final Logger log = LoggerFactory.getLogger(RunService.class);

    private final RunRepository repository;
    private final JobPublisher publisher;
    private final Catalog catalog;
    private final ObjectMapper objectMapper;
    private final Duration runTimeout;

    RunService(
            RunRepository repository,
            JobPublisher publisher,
            Catalog catalog,
            ObjectMapper objectMapper,
            @Value("${inplab.run-timeout}") Duration runTimeout) {
        this.repository = repository;
        this.publisher = publisher;
        this.catalog = catalog;
        this.objectMapper = objectMapper;
        this.runTimeout = runTimeout;
    }

    /**
     * Inserting and publishing share one transaction, so a broker that refuses the job
     * rolls back the row rather than leaving a run that nothing will ever pick up.
     */
    @Transactional
    public Run create(CreateRunRequest request) {
        var scenario = catalog.findScenario(request.scenario())
                .orElseThrow(() -> new UnknownOptionException("scenario", request.scenario(), catalog.scenarioNames()));

        var throttlingName = request.throttling() == null ? Catalog.DEFAULT_THROTTLING : request.throttling();
        catalog.findThrottling(throttlingName)
                .orElseThrow(() -> new UnknownOptionException("throttling", throttlingName, catalog.throttlingNames()));

        var repeats = request.repeats() == null ? Catalog.DEFAULT_REPEATS : request.repeats();

        var run = new Run(
                UUID.randomUUID(), scenario.name(), throttlingName, repeats,
                RunStatus.QUEUED, null, null, Instant.now(), null, null);

        repository.insert(run);
        publisher.publish(new RunJobMessage(run.id(), run.scenario(), run.throttling(), run.repeats()));
        log.info("Queued run {} for scenario {}", run.id(), run.scenario());
        return run;
    }

    public Optional<RunResponse> find(UUID id) {
        return repository.find(id).map(this::toResponse);
    }

    public List<RunSummary> recent(int limit) {
        return repository.findRecent(limit).stream().map(this::toSummary).toList();
    }

    /** Idempotent: a redelivered result updates nothing the second time. */
    public void applyResult(RunResultMessage result) {
        if (result.isCompleted()) {
            if (result.report() == null) {
                repository.markFailed(result.runId(), "worker reported success without a report");
                return;
            }
            var applied = repository.markCompleted(result.runId(), objectMapper.writeValueAsString(result.report()));
            if (!applied) {
                log.info("Ignored a duplicate or late result for run {}", result.runId());
            }
        } else {
            var reason = result.error() == null ? "the worker failed without a reason" : result.error();
            repository.markFailed(result.runId(), reason);
        }
    }

    /** A worker that dies mid-run would otherwise leave a run queued forever. */
    @Scheduled(fixedDelayString = "PT1M")
    public void failStaleRuns() {
        var failed = repository.failStaleRuns(
                Instant.now().minus(runTimeout),
                "no result within " + runTimeout);
        if (failed > 0) {
            log.warn("Failed {} run(s) that never reported back within {}", failed, runTimeout);
        }
    }

    private RunResponse toResponse(Run run) {
        return new RunResponse(
                run.id(), run.scenario(), run.throttling(), run.repeats(), run.status(),
                parseReport(run), run.errorMessage(), run.createdAt(), run.startedAt(), run.finishedAt());
    }

    private RunSummary toSummary(Run run) {
        return new RunSummary(
                run.id(), run.scenario(), run.throttling(), run.repeats(), run.status(),
                medianLatency(run), run.createdAt(), run.finishedAt());
    }

    private @org.jspecify.annotations.Nullable JsonNode parseReport(Run run) {
        if (run.report() == null) {
            return null;
        }
        try {
            return objectMapper.readTree(run.report());
        } catch (JacksonException e) {
            // Stored JSON that no longer parses is a bug worth seeing, not worth a 500.
            log.error("Stored report for run {} is not valid JSON", run.id(), e);
            return null;
        }
    }

    private @org.jspecify.annotations.Nullable Double medianLatency(Run run) {
        var report = parseReport(run);
        if (report == null) {
            return null;
        }
        var median = report.path("summary").path("latencyMs").path("median");
        return median.isNumber() ? median.doubleValue() : null;
    }
}
