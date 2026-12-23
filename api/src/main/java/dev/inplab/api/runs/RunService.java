package dev.inplab.api.runs;

import dev.inplab.api.catalog.Catalog;
import dev.inplab.api.messaging.JobPublisher;
import dev.inplab.api.messaging.RunJobMessage;
import dev.inplab.api.messaging.RunEventMessage;
import static java.util.Objects.requireNonNull;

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
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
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
    private final RunEventStreams streams;
    private final Duration runTimeout;

    RunService(
            RunRepository repository,
            JobPublisher publisher,
            Catalog catalog,
            ObjectMapper objectMapper,
            RunEventStreams streams,
            @Value("${inplab.run-timeout}") Duration runTimeout) {
        this.repository = repository;
        this.publisher = publisher;
        this.catalog = catalog;
        this.objectMapper = objectMapper;
        this.streams = streams;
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

    /**
     * Applies a status change from the worker. Every branch is idempotent, and the live
     * stream is only told once the database actually changed, so a redelivered message
     * cannot push a stale status to a browser.
     */
    public void applyEvent(RunEventMessage event) {
        // Progress is live-only: it says which repeat is under way, which is not something
        // the run's stored state can answer, so it is pushed without touching the database.
        if (event.isProgress()) {
            publishProgress(event);
            return;
        }

        var changed = switch (event.status()) {
            case RunEventMessage.STATUS_STARTED -> repository.markRunning(event.runId());
            case RunEventMessage.STATUS_COMPLETED -> applyCompletion(event);
            case RunEventMessage.STATUS_FAILED -> repository.markFailed(
                    event.runId(),
                    event.error() == null ? "the worker failed without a reason" : event.error());
            default -> {
                log.warn("Ignoring unknown run event status \"{}\" for run {}", event.status(), event.runId());
                yield false;
            }
        };

        if (changed) {
            find(event.runId()).ifPresent(snapshot -> streams.publish(event.runId(), snapshot));
        } else {
            log.info("Ignored a duplicate or late \"{}\" event for run {}", event.status(), event.runId());
        }
    }

    private void publishProgress(RunEventMessage event) {
        if (!event.hasUsableProgress()) {
            log.warn("Ignoring a progress event without counts for run {}", event.runId());
            return;
        }
        find(event.runId())
                .filter(snapshot -> !snapshot.status().isTerminal())
                .ifPresent(snapshot -> streams.publish(
                        event.runId(),
                        snapshot.withProgress(new RunResponse.RunProgress(
                                requireNonNull(event.completed()),
                                requireNonNull(event.total()),
                                requireNonNull(event.warmups())))));
    }

    private boolean applyCompletion(RunEventMessage event) {
        if (event.report() == null) {
            return repository.markFailed(event.runId(), "worker reported success without a report");
        }
        return repository.markCompleted(event.runId(), objectMapper.writeValueAsString(event.report()));
    }

    /** Opens a live stream for one run, seeded with its current state. */
    public Optional<SseEmitter> stream(UUID id) {
        return find(id).map(snapshot -> streams.open(id, snapshot));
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
                parseReport(run), run.errorMessage(), run.createdAt(), run.startedAt(), run.finishedAt(),
                null);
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
