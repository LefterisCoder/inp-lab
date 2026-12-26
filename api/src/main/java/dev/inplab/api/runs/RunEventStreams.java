package dev.inplab.api.runs;

import java.io.IOException;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * Holds the open Server-Sent Events streams, keyed by run.
 *
 * <p>This registry is in memory, so it only reaches browsers connected to <em>this</em>
 * instance. That is correct for the single-instance deployment this project targets: the
 * run-events queue delivers each message to one consumer, so a second API instance would
 * not see transitions belonging to the first one's clients. Running more than one instance
 * means binding a fanout exchange per instance instead; the clients fall back to polling
 * in the meantime, which is why {@code GET /api/runs/{id}} stays authoritative.
 */
@Component
public class RunEventStreams {

    private static final Logger log = LoggerFactory.getLogger(RunEventStreams.class);

    /** Generous: a queued run may wait a while before a worker frees up. */
    private static final long STREAM_TIMEOUT_MS = 15 * 60 * 1000L;

    /** A test is watched by one or two people. Whoever comes after these still gets the answer by asking. */
    private static final int MAX_WATCHERS = 20;

    private final Map<UUID, Set<SseEmitter>> streams = new ConcurrentHashMap<>();

    /**
     * Opens a stream and immediately sends the current state, so a client that connects
     * after the run already finished still gets an answer rather than an idle socket.
     */
    public SseEmitter open(UUID runId, RunResponse snapshot) {
        if (streams.getOrDefault(runId, Set.of()).size() >= MAX_WATCHERS) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "too many are watching this run");
        }
        var emitter = new SseEmitter(STREAM_TIMEOUT_MS);

        if (!send(emitter, snapshot)) {
            return emitter;
        }
        if (snapshot.status().isTerminal()) {
            emitter.complete();
            return emitter;
        }

        streams.computeIfAbsent(runId, key -> ConcurrentHashMap.newKeySet()).add(emitter);
        emitter.onCompletion(() -> remove(runId, emitter));
        emitter.onTimeout(() -> {
            emitter.complete();
            remove(runId, emitter);
        });
        emitter.onError(error -> remove(runId, emitter));
        return emitter;
    }

    /** Pushes a status change to everyone watching this run, closing terminal streams. */
    public void publish(UUID runId, RunResponse snapshot) {
        var watchers = streams.get(runId);
        if (watchers == null || watchers.isEmpty()) {
            return;
        }
        for (var emitter : watchers) {
            if (send(emitter, snapshot) && snapshot.status().isTerminal()) {
                emitter.complete();
            }
        }
        if (snapshot.status().isTerminal()) {
            streams.remove(runId);
        }
    }

    /** Keeps idle connections alive through proxies that would otherwise close them. */
    @Scheduled(fixedDelay = 20_000L)
    public void heartbeat() {
        streams.forEach((runId, watchers) -> {
            for (var emitter : watchers) {
                try {
                    emitter.send(SseEmitter.event().comment("keep-alive"));
                } catch (IOException | IllegalStateException e) {
                    remove(runId, emitter);
                }
            }
        });
    }

    public int openStreamCount() {
        return streams.values().stream().mapToInt(Set::size).sum();
    }

    private boolean send(SseEmitter emitter, RunResponse snapshot) {
        try {
            emitter.send(SseEmitter.event().name("status").data(snapshot));
            return true;
        } catch (IOException | IllegalStateException e) {
            // A browser that navigated away is ordinary, not an error worth shouting about.
            log.debug("Dropping a closed stream for run {}", snapshot.id());
            return false;
        }
    }

    private void remove(UUID runId, SseEmitter emitter) {
        var watchers = streams.get(runId);
        if (watchers == null) {
            return;
        }
        watchers.remove(emitter);
        if (watchers.isEmpty()) {
            streams.remove(runId, watchers);
        }
    }
}
