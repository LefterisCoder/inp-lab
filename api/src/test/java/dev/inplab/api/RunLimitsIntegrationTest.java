package dev.inplab.api;

import static org.assertj.core.api.Assertions.assertThat;

import dev.inplab.api.limits.ClientKey;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.TestPropertySource;
import org.springframework.web.client.RestClient;

/** Limits deliberately set tiny, so a handful of requests is enough to reach them. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@TestPropertySource(properties = {
    "inplab.limits.runs-per-day=3",
    "inplab.limits.runs-per-minute=2",
    "inplab.limits.max-queue-depth=4",
})
class RunLimitsIntegrationTest extends AbstractApiIntegrationTest {

    @LocalServerPort
    int port;

    @Autowired
    JdbcClient jdbc;

    @Autowired
    ClientKey clientKey;

    RestClient client;

    @BeforeEach
    void setUp() {
        client = RestClient.builder().baseUrl("http://localhost:" + port).build();
        jdbc.sql("DELETE FROM runs").update();
    }

    @Test
    void allowsRunsUpToTheBurstCeilingAndThenRefuses() {
        assertThat(post().getStatusCode().value()).isEqualTo(201);
        assertThat(post().getStatusCode().value()).isEqualTo(201);

        var refused = post();
        assertThat(refused.getStatusCode().value()).isEqualTo(429);
        assertThat(refused.getBody()).contains("runs in a minute");
        assertThat(refused.getHeaders().getFirst("Retry-After")).isEqualTo("60");
    }

    @Test
    void reportsASpentDailyAllowanceAheadOfTheBurstCeiling() {
        // The day's allowance is checked before the burst ceiling, so three runs already
        // taken today is reported as a spent allowance however recent they were.
        seedRunsToday(3);

        var refused = post();
        assertThat(refused.getStatusCode().value()).isEqualTo(429);
        assertThat(refused.getBody()).contains("all 3 runs for today");
        // Reset at midnight, so the wait is longer than a minute.
        assertThat(Integer.parseInt(refused.getHeaders().getFirst("Retry-After"))).isGreaterThan(60);
    }

    @Test
    void reportsWhatIsLeftOnASuccessfulRun() {
        var first = post();
        assertThat(first.getHeaders().getFirst("X-RateLimit-Limit")).isEqualTo("3");
        assertThat(first.getHeaders().getFirst("X-RateLimit-Remaining")).isEqualTo("2");
    }

    @Test
    void refusedRequestsDoNotSpendTheAllowance() {
        // A rejected URL never reaches the database, so it must not count against anyone.
        for (int attempt = 0; attempt < 5; attempt++) {
            var bad = client.post().uri("/api/runs")
                    .header("content-type", "application/json")
                    .body(Map.of("url", "http://127.0.0.1/", "selector", "#x"))
                    .retrieve().onStatus(status -> true, (req, res) -> {})
                    .toEntity(String.class);
            assertThat(bad.getStatusCode().value()).isEqualTo(400);
        }

        assertThat(post().getStatusCode().value()).isEqualTo(201);
    }

    @Test
    void turnsRunsAwayWhileTheQueueIsFull() {
        seedQueued(4);

        var refused = post();
        // The queue being full is the service's problem, not the caller's: 503, not 429.
        assertThat(refused.getStatusCode().value()).isEqualTo(503);
        assertThat(refused.getBody()).contains("queue is full");
    }

    @Test
    void doesNotCountRunsThatHaveAlreadyFinishedTowardTheQueueDepth() {
        seedQueued(4);
        jdbc.sql("UPDATE runs SET status = 'COMPLETED', report = '{}'::jsonb, finished_at = now()").update();

        assertThat(post().getStatusCode().value()).isEqualTo(201);
    }

    @Test
    void keepsCallersApartRatherThanSharingOneAllowance() {
        seedRunsToday(3, clientKey.hash("198.51.100.9"));

        // Another caller's spent allowance must not block this one.
        assertThat(post().getStatusCode().value()).isEqualTo(201);
    }

    @Test
    void neverStoresTheCallersRawAddress() {
        post();

        var keys = jdbc.sql("SELECT client_key FROM runs").query(String.class).list();
        assertThat(keys).isNotEmpty();
        assertThat(keys).allSatisfy(key -> {
            assertThat(key).doesNotContain("127.0.0.1").doesNotContain("0:0:0:0");
            assertThat(key).matches("[0-9a-f]{32}");
        });
    }

    private ResponseEntity<String> post() {
        return client.post().uri("/api/runs")
                .header("content-type", "application/json")
                .body(Map.of("scenario", "slow-menu"))
                .retrieve().onStatus(status -> true, (req, res) -> {})
                .toEntity(String.class);
    }

    private void seedRunsToday(int count) {
        seedRunsToday(count, clientKey.hash("127.0.0.1"));
    }

    /** Rows that are already finished, so only the daily allowance is affected. */
    private void seedRunsToday(int count, String key) {
        for (int index = 0; index < count; index++) {
            jdbc.sql("""
                    INSERT INTO runs (id, scenario, throttling, repeats, status, report, finished_at, client_key)
                    VALUES (:id, 'slow-menu', 'mobile-slow-4g', 5, 'COMPLETED', '{}'::jsonb, now(), :key)
                    """)
                    .param("id", UUID.randomUUID())
                    .param("key", key)
                    .update();
        }
    }

    private void seedQueued(int count) {
        for (int index = 0; index < count; index++) {
            jdbc.sql("""
                    INSERT INTO runs (id, scenario, throttling, repeats, status, client_key)
                    VALUES (:id, 'slow-menu', 'mobile-slow-4g', 5, 'QUEUED', :key)
                    """)
                    .param("id", UUID.randomUUID())
                    .param("key", clientKey.hash("203.0.113.5"))
                    .update();
        }
    }
}
