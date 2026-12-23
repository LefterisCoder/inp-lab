package dev.inplab.api.limits;

import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Keeps one caller, and the queue as a whole, within bounds.
 *
 * <p>A run costs around twenty seconds of a CPU core and workers take one at a time, so
 * an unbounded queue is the obvious way to spoil this for everyone. Three limits apply:
 * a burst ceiling, a daily allowance, and a cap on how deep the queue may get.
 */
@Component
public class RunLimits {

    private static final Logger log = LoggerFactory.getLogger(RunLimits.class);

    private final JdbcClient jdbc;
    private final LimitProperties properties;

    RunLimits(JdbcClient jdbc, LimitProperties properties) {
        this.jdbc = jdbc;
        this.properties = properties;
    }

    /**
     * Must run inside the same transaction as the insert that follows it. The advisory
     * lock serialises concurrent requests from one caller, so two arriving together
     * cannot both read the same count and both be allowed through.
     */
    public void check(String clientKey) {
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtext(:key))")
                .param("key", clientKey)
                .query()
                .listOfRows();

        var queued = count("SELECT count(*) FROM runs WHERE status = 'QUEUED'", null, null);
        if (queued >= properties.maxQueueDepth()) {
            log.warn("Turning a run away: {} already queued", queued);
            throw new LimitExceededException(
                    "The queue is full with %d runs waiting. Measurements run one at a time, so please try again shortly."
                            .formatted(queued),
                    60,
                    true);
        }

        var today = count(
                "SELECT count(*) FROM runs WHERE client_key = :key AND created_at >= date_trunc('day', now())",
                clientKey, null);
        if (today >= properties.runsPerDay()) {
            throw new LimitExceededException(
                    "You have used all %d runs for today. The allowance resets at midnight UTC."
                            .formatted(properties.runsPerDay()),
                    secondsUntilMidnight(),
                    false);
        }
        var lastMinute = count(
                "SELECT count(*) FROM runs WHERE client_key = :key AND created_at > now() - interval '1 minute'",
                clientKey, null);
        if (lastMinute >= properties.runsPerMinute()) {
            throw new LimitExceededException(
                    "That is %d runs in a minute, which is the limit. Please wait a moment."
                            .formatted(lastMinute),
                    60,
                    false);
        }

    }

    /** How many runs this caller has left today, for the response headers. */
    public int remainingToday(String clientKey) {
        var used = count(
                "SELECT count(*) FROM runs WHERE client_key = :key AND created_at >= date_trunc('day', now())",
                clientKey, null);
        return Math.max(0, properties.runsPerDay() - used);
    }

    public int runsPerDay() {
        return properties.runsPerDay();
    }

    private int count(String sql, String clientKey, Void unused) {
        var spec = jdbc.sql(sql);
        if (clientKey != null) {
            spec = spec.param("key", clientKey);
        }
        return spec.query(Integer.class).single();
    }

    private static int secondsUntilMidnight() {
        var now = Instant.now();
        return (int) Duration.between(now, now.truncatedTo(ChronoUnit.DAYS).plus(Duration.ofDays(1))).toSeconds();
    }
}

@Configuration
@EnableConfigurationProperties(LimitProperties.class)
class LimitConfiguration {}
