package dev.inplab.api.runs;

import dev.inplab.api.catalog.Catalog;
import dev.inplab.api.limits.LimitExceededException;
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
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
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
    private final TransactionTemplate transaction;
    private final Duration runTimeout;
    private final Duration queueTimeout;
    private final Duration keepRunsFor;

    /** Callers whose address is being looked up right now. */
    private final Set<String> lookingUp = ConcurrentHashMap.newKeySet();

    RunService(
            RunRepository repository,
            JobPublisher publisher,
            Catalog catalog,
            UrlGuard urlGuard,
            RunLimits limits,
            ObjectMapper objectMapper,
            RunEventStreams streams,
            TransactionTemplate transaction,
            @Value("${inplab.run-timeout}") Duration runTimeout,
            @Value("${inplab.queue-timeout}") Duration queueTimeout,
            @Value("${inplab.keep-runs-for}") Duration keepRunsFor) {
        // Today's runs are what the daily allowance is counted from.
        if (keepRunsFor.compareTo(Duration.ofDays(1)) < 0) {
            throw new IllegalArgumentException("inplab.keep-runs-for must be at least one day");
        }
        this.repository = repository;
        this.publisher = publisher;
        this.catalog = catalog;
        this.urlGuard = urlGuard;
        this.limits = limits;
        this.objectMapper = objectMapper;
        this.streams = streams;
        this.transaction = transaction;
        this.runTimeout = runTimeout;
        this.queueTimeout = queueTimeout;
        this.keepRunsFor = keepRunsFor;
    }

    /**
     * Inserting and publishing share one transaction, so a broker that refuses the job
     * rolls back the row rather than leaving a run that nothing will ever pick up. The address
     * is looked up before it: a slow name server would otherwise hold a database connection
     * for as long as it likes, and a few of those stop everyone.
     */
    public Run create(CreateRunRequest request, String clientKey, String ownerKey) {
        var throttlingName = request.throttling() == null ? Catalog.DEFAULT_THROTTLING : request.throttling();
        catalog.findThrottling(throttlingName)
                .orElseThrow(() -> new UnknownOptionException("throttling", throttlingName, catalog.throttlingNames()));

        var repeats = request.repeats() == null ? Catalog.DEFAULT_REPEATS : request.repeats();
        var run = describeTarget(request, throttlingName, repeats, clientKey);

        transaction.executeWithoutResult(status -> {
            // Inside the transaction, so the count it reads cannot go stale before the insert.
            limits.check(clientKey);
            repository.insert(run, clientKey, ownerKey);
            publisher.publish(new RunJobMessage(
                    run.id(), run.scenario(), run.url(), run.selector(), run.throttling(), run.repeats()));
        });
        log.info("Queued run {} for {}", run.id(), run.label());
        return run;
    }

    /** Exactly one of a scenario or a URL, each validated before anything is stored. */
    private Run describeTarget(CreateRunRequest request, String throttling, int repeats, String clientKey) {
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

        var checked = checkUrl(request.url(), clientKey);
        if (checked instanceof UrlGuard.Refused refused) {
            throw new BadTargetException(refused.reason());
        }
        var allowed = (UrlGuard.Allowed) checked;

        return new Run(base.id(), null, allowed.url(), selector, throttling, repeats,
                base.status(), null, null, base.createdAt(), null, null);
    }

    /** One at a time per caller, so that slow lookups cannot take up every thread there is. */
    private UrlGuard.Result checkUrl(String url, String clientKey) {
        if (!lookingUp.add(clientKey)) {
            throw new LimitExceededException(
                    "We are still looking up the last address you gave us. Please wait a moment.", 5, false);
        }
        try {
            return urlGuard.check(url);
        } finally {
            lookingUp.remove(clientKey);
        }
    }

    public Optional<RunResponse> find(UUID id) {
        return repository.find(id).map(this::toResponse);
    }

    /** The same, with whether this visitor is the one who asked for it. */
    public Optional<RunResponse> find(UUID id, String ownerKey) {
        return find(id).map(run -> run.withMine(repository.isOwnedBy(id, ownerKey)));
    }

    /** This visitor's own runs. Anyone else's can only be opened by its link. */
    public List<RunSummary> recent(int limit, String ownerKey) {
        return repository.findRecent(limit, ownerKey).stream().map(this::toSummary).toList();
    }

    /**
     * Stops a run for the visitor who asked for it, and frees the worker for the next one.
     * Stopping one that is already over changes nothing, since it may have just finished.
     */
    public Optional<RunResponse> stop(UUID id, String ownerKey) {
        if (repository.markStopped(id, ownerKey)) {
            find(id).ifPresent(snapshot -> streams.publish(id, snapshot));
            publisher.publish(new StopRunMessage(id));
            log.info("Stopped run {}", id);
        }
        var run = find(id, ownerKey);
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
        try {
            return repository.markCompleted(event.runId(), objectMapper.writeValueAsString(event.report()));
        } catch (DataIntegrityViolationException e) {
            // It will not fit on the next try either, and the visitor is waiting for an answer.
            log.warn("The report for run {} could not be stored", event.runId(), e);
            return repository.markFailed(event.runId(), "The result could not be stored.");
        }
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

    /** Reports carry pictures and the addresses people tested, so they are not kept for ever. */
    @Scheduled(fixedDelayString = "PT1H")
    public void deleteOldRuns() {
        var deleted = repository.deleteCreatedBefore(Instant.now().minus(keepRunsFor));
        if (deleted > 0) {
            log.info("Deleted {} run(s) older than {}", deleted, keepRunsFor);
        }
    }

    private RunResponse toResponse(Run run) {
        return new RunResponse(
                run.id(), run.scenario(), run.url(), run.selector(), run.throttling(), run.repeats(),
                run.status(), parseReport(run), run.errorMessage(),
                run.createdAt(), run.startedAt(), run.finishedAt(), null, null);
    }

    private RunSummary toSummary(Run run) {
        return new RunSummary(
                run.id(), run.scenario(), run.url(), run.label(), run.throttling(), run.repeats(),
                run.status(), medianLatency(run), run.createdAt(), run.finishedAt());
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
