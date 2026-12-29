package dev.inplab.api.runs;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class RunRepository {

    private final JdbcClient jdbc;

    RunRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public void insert(Run run, String clientKey, String ownerKey) {
        jdbc.sql("""
                INSERT INTO runs
                    (id, scenario, url, selector, throttling, repeats, status, created_at, client_key, owner_key)
                VALUES
                    (:id, :scenario, :url, :selector, :throttling, :repeats, :status, :createdAt, :clientKey, :ownerKey)
                """)
                .param("id", run.id())
                .param("scenario", run.scenario())
                .param("url", run.url())
                .param("selector", run.selector())
                .param("throttling", run.throttling())
                .param("repeats", run.repeats())
                .param("status", run.status().name())
                .param("createdAt", java.sql.Timestamp.from(run.createdAt()))
                .param("clientKey", clientKey)
                .param("ownerKey", ownerKey)
                .update();
    }

    public Optional<Run> find(UUID id) {
        return jdbc.sql("SELECT * FROM runs WHERE id = :id")
                .param("id", id)
                .query(RunRepository::mapRun)
                .optional();
    }

    public List<Run> findRecent(int limit, String ownerKey) {
        return jdbc.sql("SELECT * FROM runs WHERE owner_key = :ownerKey ORDER BY created_at DESC LIMIT :limit")
                .param("ownerKey", ownerKey)
                .param("limit", limit)
                .query(RunRepository::mapRun)
                .list();
    }

    /** Only moves a run forward from QUEUED, so a redelivered job cannot restart it. */
    public boolean markRunning(UUID id) {
        return jdbc.sql("""
                UPDATE runs SET status = 'RUNNING', started_at = now()
                WHERE id = :id AND status = 'QUEUED'
                """)
                .param("id", id)
                .update() == 1;
    }

    /**
     * Terminal updates are guarded on a non-terminal status, which makes them idempotent:
     * RabbitMQ can deliver the same result twice and the second one is a no-op.
     */
    public boolean markCompleted(UUID id, String reportJson) {
        return jdbc.sql("""
                UPDATE runs
                SET status = 'COMPLETED', report = CAST(:report AS jsonb), finished_at = now()
                WHERE id = :id AND status IN ('QUEUED', 'RUNNING')
                """)
                .param("id", id)
                .param("report", reportJson)
                .update() == 1;
    }

    public boolean markFailed(UUID id, String reason) {
        return jdbc.sql("""
                UPDATE runs
                SET status = 'FAILED', error_message = :reason, finished_at = now()
                WHERE id = :id AND status IN ('QUEUED', 'RUNNING')
                """)
                .param("id", id)
                .param("reason", reason)
                .update() == 1;
    }

    /** Only the visitor who asked for a run may stop it, and only while there is something to stop. */
    public boolean markStopped(UUID id, String ownerKey) {
        return jdbc.sql("""
                UPDATE runs
                SET status = 'STOPPED', finished_at = now()
                WHERE id = :id AND owner_key = :ownerKey AND status IN ('QUEUED', 'RUNNING')
                """)
                .param("id", id)
                .param("ownerKey", ownerKey)
                .update() == 1;
    }

    /** Whether this visitor asked for it. */
    public boolean isOwnedBy(UUID id, String ownerKey) {
        return jdbc.sql("SELECT count(*) FROM runs WHERE id = :id AND owner_key = :ownerKey")
                .param("id", id)
                .param("ownerKey", ownerKey)
                .query(Integer.class)
                .single() == 1;
    }

    /** Fails runs that were accepted but never reported back, so nothing hangs forever. */
    public int failStaleRuns(Instant startedCutoff, Instant queuedCutoff, String reason) {
        return jdbc.sql("""
                UPDATE runs
                SET status = 'FAILED', error_message = :reason, finished_at = now()
                WHERE (status = 'RUNNING' AND started_at < :startedCutoff)
                   OR (status = 'QUEUED' AND created_at < :queuedCutoff)
                """)
                .param("reason", reason)
                .param("startedCutoff", java.sql.Timestamp.from(startedCutoff))
                .param("queuedCutoff", java.sql.Timestamp.from(queuedCutoff))
                .update();
    }

    /** Deletes runs created before the cutoff, unless they are still going. */
    public int deleteCreatedBefore(Instant cutoff) {
        return jdbc.sql("DELETE FROM runs WHERE created_at < :cutoff AND status NOT IN ('QUEUED', 'RUNNING')")
                .param("cutoff", java.sql.Timestamp.from(cutoff))
                .update();
    }

    private static Run mapRun(ResultSet rs, int rowNum) throws SQLException {
        return new Run(
                rs.getObject("id", UUID.class),
                rs.getString("scenario"),
                rs.getString("url"),
                rs.getString("selector"),
                rs.getString("throttling"),
                rs.getInt("repeats"),
                RunStatus.valueOf(rs.getString("status")),
                rs.getString("report"),
                rs.getString("error_message"),
                instant(rs, "created_at"),
                instant(rs, "started_at"),
                instant(rs, "finished_at"));
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        var timestamp = rs.getTimestamp(column);
        return timestamp == null ? null : timestamp.toInstant();
    }
}
