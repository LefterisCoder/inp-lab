package dev.inplab.api.runs;

import dev.inplab.api.catalog.Catalog;
import dev.inplab.api.limits.RunLimits;
import dev.inplab.api.messaging.JobPublisher;
import dev.inplab.api.messaging.RunJobMessage;
import dev.inplab.api.messaging.StopRunMessage;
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
    private final UrlGuard urlGuard;
    private final RunLimits limits;
    private final ObjectMapper objectMapper;
    private final RunEventStreams streams;
    private final Duration runTimeout;
    private final Duration queueTimeout;

    RunService(
            RunRepository repository,
            JobPublisher publisher,
            Catalog catalog,
            UrlGuard urlGuard,
            RunLimits limits,
            ObjectMapper objectMapper,
            RunEventStreams streams,
            @Value("${inplab.run-timeout}") Duration runTimeout,
            @Value("${inplab.queue-timeout}") Duration queueTimeout) {
        this.repository = repository;
        this.publisher = publisher;
        this.catalog = catalog;
        this.urlGuard = urlGuard;
        this.limits = limits;
        this.objectMapper = objectMapper;
        this.streams = streams;
        this.runTimeout = runTimeout;
        this.queueTimeout = queueTimeout;
    }

    /**
     * Inserting and publishing share one transaction, so a broker that refuses the job
     * rolls back the row rather than leaving a run that nothing will ever pick up.
     */
    @Transactional
    public Run create(CreateRunRequest request, String clientKey) {
        // Inside the transaction, so the count it reads cannot go stale before the insert.
        limits.check(clientKey);

        var throttlingName = request.throttling() == null ? Catalog.DEFAULT_THROTTLING : request.throttling();
        catalog.findThrottling(throttlingName)
                .orElseThrow(() -> new UnknownOptionException("throttling", throttlingName, catalog.throttlingNames()));

        var repeats = request.repeats() == null ? Catalog.DEFAULT_REPEATS : request.repeats();
        var run = describeTarget(request, throttlingName, repeats);

        repository.insert(run, clientKey);
        publisher.publish(new RunJobMessage(
                run.id(), run.scenario(), run.url(), run.selector(), run.throttling(), run.repeats()));
        log.info("Queued run {} for {}", run.id(), run.label());
        return run;
    }

    /** Exactly one of a scenario or a URL, each validated before anything is stored. */
    private Run describeTarget(CreateRunRequest request, String throttling, int repeats) {
        var hasScenario = request.scenario() != null && !request.scenario().isBlank();
        var hasUrl = request.url() != null && !request.url().isBlank();

        if (hasScenario == hasUrl) {
            throw new BadTargetException(hasScenario
                    ? "Give either a scenario or a URL, not both."
                    : "Give a scenario name or a URL to measure.");
        }

        var base = new Run(UUID.randomUUID(), null, null, null, throttling, repeats,
                RunStatus.QUEUED, null, null, Instant.now(), null, null);

        if (hasScenario) {
            var scenario = catalog.findScenario(request.scenario())
                    .orElseThrow(() -> new UnknownOptionException(
                            "scenario", request.scenario(), catalog.scenarioNames()));
            return new Run(base.id(), scenario.name(), null, null, throttling, repeats,
                    base.status(), null, null, base.createdAt(), null, null);
        }

        // No selector is fine: the run scans the page and measures the slowest element.
        var selector = request.selector() == null || request.selector().isBlank()
                ? null
                : request.selector().trim();

        var checked = urlGuard.check(request.url());
        if (checked instanceof UrlGuard.Refused refused) {
            throw new BadTargetException(refused.reason());
        }
        var allowed = (UrlGuard.Allowed) checked;

        return new Run(base.id(), null, allowed.url(), selector, throttling, repeats,
                base.status(), null, null, base.createdAt(), null, null);
    }

    public Optional<RunResponse> find(UUID id) {
        return repository.find(id).map(this::toResponse);
    }

    /** The same, with whether this caller is the one who asked for it. */
    public Optional<RunResponse> find(UUID id, String clientKey) {
        return find(id).map(run -> run.withMine(repository.ownedBy(clientKey, List.of(id)).contains(id)));
    }

    public List<RunSummary> recent(int limit, String clientKey) {
        var runs = repository.findRecent(limit);
        var mine = repository.ownedBy(clientKey, runs.stream().map(Run::id).toList());
        return runs.stream().map(run -> toSummary(run, mine.contains(run.id()))).toList();
    }

    /**
     * Stops a run for the caller who asked for it, and frees the worker for the next one.
     * Stopping one that is already over changes nothing, since it may have just finished.
     */
    public Optional<RunResponse> stop(UUID id, String clientKey) {
        if (repository.markStopped(id, clientKey)) {
            find(id).ifPresent(snapshot -> streams.publish(id, snapshot));
            publisher.publish(new StopRunMessage(id));
            log.info("Stopped run {}", id);
        }
        var run = find(id, clientKey);
        if (run.isPresent() && !Boolean.TRUE.equals(run.get().mine())) {
            throw new NotYourRunException();
        }
        return run;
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
                                event.phase() == null ? "measuring" : event.phase(),
                                requireNonNull(event.completed()),
                                requireNonNull(event.total()),
                                requireNonNull(event.warmups()),
                                event.note(),
                                event.routes()))));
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
                Instant.now().minus(queueTimeout),
                "The test took too long, so it was given up on.");
        if (failed > 0) {
            log.warn("Failed {} run(s): not finished within {}, or not started within {}", failed, runTimeout, queueTimeout);
        }
    }

    private RunResponse toResponse(Run run) {
        return new RunResponse(
                run.id(), run.scenario(), run.url(), run.selector(), run.throttling(), run.repeats(),
                run.status(), parseReport(run), run.errorMessage(),
                run.createdAt(), run.startedAt(), run.finishedAt(), null, null);
    }

    private RunSummary toSummary(Run run, boolean mine) {
        return new RunSummary(
                run.id(), run.scenario(), run.url(), run.label(), run.throttling(), run.repeats(),
                run.status(), medianLatency(run), run.createdAt(), run.finishedAt(), mine);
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
