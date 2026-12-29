package dev.inplab.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import dev.inplab.api.runs.RunService;
import dev.inplab.api.messaging.QueueProperties;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessageProperties;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.TestPropertySource;
import org.springframework.http.HttpStatusCode;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
// These tests are about behaviour other than the limits, so the limits are raised out of
// the way. RunLimitsIntegrationTest pins them down instead.
@TestPropertySource(properties = {
    "inplab.limits.runs-per-day=1000",
    "inplab.limits.runs-per-minute=1000",
    "inplab.limits.max-queue-depth=1000",
})
class RunApiIntegrationTest extends AbstractApiIntegrationTest {

    @LocalServerPort
    int port;

    @Autowired
    RabbitTemplate rabbitTemplate;

    @Autowired
    QueueProperties queueProperties;

    @Autowired
    ObjectMapper objectMapper;

    @Autowired
    JdbcClient jdbc;

    @Autowired
    RunService runService;

    @Autowired
    org.springframework.amqp.core.AmqpAdmin amqpAdmin;

    RestClient client;

    @BeforeEach
    void setUp() {
        client = visitor("me");
        jdbc.sql("DELETE FROM runs").update();
        drainRunsQueue();
    }

    // ---------- creating runs ----------

    @Test
    void acceptsARunAndPutsAJobOnTheQueue() {
        var created = postRun(Map.of("scenario", "slow-menu"));

        assertThat(created.path("status").asString()).isEqualTo("QUEUED");
        assertThat(created.path("scenario").asString()).isEqualTo("slow-menu");
        assertThat(created.path("throttling").asString()).isEqualTo("mobile-slow-4g");
        assertThat(created.path("repeats").asInt()).isEqualTo(5);
        assertThat(created.path("report").isNull()).isTrue();

        var job = receiveJob();
        assertThat(job.path("runId").asString()).isEqualTo(created.path("id").asString());
        assertThat(job.path("scenario").asString()).isEqualTo("slow-menu");
        assertThat(job.path("repeats").asInt()).isEqualTo(5);
    }

    @Test
    void honoursAnExplicitThrottlingProfileAndRepeatCount() {
        var created = postRun(Map.of("scenario", "fast-menu", "throttling", "none", "repeats", 3));
        assertThat(created.path("throttling").asString()).isEqualTo("none");
        assertThat(created.path("repeats").asInt()).isEqualTo(3);
    }

    @Test
    void acceptsAUrlWithASelectorAndQueuesIt() {
        var created = postRun(Map.of(
                "url", "https://93.184.216.34/pricing",
                "selector", "#menu-toggle",
                "repeats", 3));

        assertThat(created.path("status").asString()).isEqualTo("QUEUED");
        assertThat(created.path("url").asString()).isEqualTo("https://93.184.216.34/pricing");
        assertThat(created.path("selector").asString()).isEqualTo("#menu-toggle");
        assertThat(created.path("scenario").isNull()).isTrue();

        var job = receiveJob();
        assertThat(job.path("url").asString()).isEqualTo("https://93.184.216.34/pricing");
        assertThat(job.path("selector").asString()).isEqualTo("#menu-toggle");
        assertThat(job.path("scenario").isNull()).isTrue();
    }

    @Test
    void refusesAUrlOnAPrivateAddressWithoutWakingAWorker() {
        var response = postExpectingBody(Map.of("url", "http://169.254.169.254/", "selector", "#x"));

        assertThat(response.getStatusCode().value()).isEqualTo(400);
        assertThat(response.getBody()).contains("cloud metadata");
        // Nothing may have been queued: refusing must not cost a worker.
        assertThat(rabbitTemplate.receive(queueProperties.runs(), 300)).isNull();
    }

    @Test
    void acceptsAUrlWithNoSelectorAsARequestToScanThePage() {
        var created = postRun(Map.of("url", "https://93.184.216.34/"));

        assertThat(created.path("status").asString()).isEqualTo("QUEUED");
        assertThat(created.path("selector").isNull()).isTrue();

        var job = receiveJob();
        assertThat(job.path("url").asString()).isEqualTo("https://93.184.216.34/");
        assertThat(job.path("selector").isNull()).isTrue();
    }

    @Test
    void refusesBothAScenarioAndAUrlAtOnce() {
        var response = postExpectingBody(
                Map.of("scenario", "slow-menu", "url", "https://93.184.216.34/", "selector", "#x"));
        assertThat(response.getStatusCode().value()).isEqualTo(400);
        assertThat(response.getBody()).contains("not both");
    }

    @Test
    void refusesARunNamingNeither() {
        var response = postExpectingBody(Map.of("repeats", 3));
        assertThat(response.getStatusCode().value()).isEqualTo(400);
        assertThat(response.getBody()).contains("scenario name or a URL");
    }

    @Test
    void labelsAUrlRunByItsAddressInTheListing() {
        var created = postRun(Map.of("url", "https://93.184.216.34/pricing", "selector", "#menu"));
        receiveJob();
        publishWorkerResult(
                UUID.fromString(created.path("id").asString()), "completed", reportJson(208.0), null);

        await().atMost(Duration.ofSeconds(15)).untilAsserted(() -> {
            var list = readJson(client.get().uri("/api/runs?limit=5").retrieve().body(String.class));
            assertThat(list.get(0).path("label").asString()).isEqualTo("https://93.184.216.34/pricing");
            assertThat(list.get(0).path("scenario").isNull()).isTrue();
        });
    }

    // ---------- rejecting input ----------

    @Test
    void rejectsAScenarioThatIsNotOnTheAllowList() {
        var response = client.post().uri("/api/runs")
                .header("content-type", "application/json")
                .body(Map.of("scenario", "https://example.com"))
                .retrieve().onStatus(status -> true, (req, res) -> {})
                .toEntity(String.class);

        assertThat(response.getStatusCode().value()).isEqualTo(400);
        assertThat(response.getBody()).contains("slow-menu").contains("Unknown scenario");
    }

    @Test
    void rejectsAnUnknownThrottlingProfile() {
        assertThat(postExpectingStatus(Map.of("scenario", "slow-menu", "throttling", "turbo")).value())
                .isEqualTo(400);
    }

    @Test
    void rejectsARepeatCountOutsideTheAllowedRange() {
        assertThat(postExpectingStatus(Map.of("scenario", "slow-menu", "repeats", 99)).value()).isEqualTo(400);
        assertThat(postExpectingStatus(Map.of("scenario", "slow-menu", "repeats", 0)).value()).isEqualTo(400);
    }

    @Test
    void rejectsAMissingScenario() {
        assertThat(postExpectingStatus(Map.of("repeats", 3)).value()).isEqualTo(400);
    }

    @Test
    void returnsNotFoundForAnUnknownRun() {
        var response = client.get().uri("/api/runs/" + UUID.randomUUID())
                .retrieve().onStatus(status -> true, (req, res) -> {})
                .toEntity(String.class);
        assertThat(response.getStatusCode().value()).isEqualTo(404);
    }

    // ---------- results coming back from the worker ----------

    @Test
    void storesTheReportWhenTheWorkerCompletesARun() {
        var runId = UUID.fromString(postRun(Map.of("scenario", "slow-menu")).path("id").asString());
        receiveJob();

        publishWorkerResult(runId, "completed", reportJson(208.0), null);

        await().atMost(Duration.ofSeconds(15)).untilAsserted(() -> {
            var run = getRun(runId);
            assertThat(run.path("status").asString()).isEqualTo("COMPLETED");
            assertThat(run.path("report").path("summary").path("latencyMs").path("median").asDouble())
                    .isEqualTo(208.0);
            assertThat(run.path("finishedAt").isNull()).isFalse();
        });
    }

    @Test
    void marksTheRunFailedWhenTheWorkerReportsAFailure() {
        var runId = UUID.fromString(postRun(Map.of("scenario", "slow-menu")).path("id").asString());
        receiveJob();

        publishWorkerResult(runId, "failed", null, "Chromium sandboxing failed");

        await().atMost(Duration.ofSeconds(15)).untilAsserted(() -> {
            var run = getRun(runId);
            assertThat(run.path("status").asString()).isEqualTo("FAILED");
            assertThat(run.path("error").asString()).contains("sandboxing failed");
        });
    }

    @Test
    void ignoresADuplicateResultSoRedeliveryIsHarmless() {
        var runId = UUID.fromString(postRun(Map.of("scenario", "slow-menu")).path("id").asString());
        receiveJob();

        publishWorkerResult(runId, "completed", reportJson(208.0), null);
        await().atMost(Duration.ofSeconds(15))
                .until(() -> "COMPLETED".equals(getRun(runId).path("status").asString()));

        // A redelivered result must not overwrite the report or flip the status.
        publishWorkerResult(runId, "failed", null, "late duplicate");

        await().during(Duration.ofSeconds(2)).atMost(Duration.ofSeconds(10)).untilAsserted(() -> {
            var run = getRun(runId);
            assertThat(run.path("status").asString()).isEqualTo("COMPLETED");
            assertThat(run.path("report").path("summary").path("latencyMs").path("median").asDouble())
                    .isEqualTo(208.0);
        });
    }

    @Test
    void marksTheRunRunningWhenTheWorkerSaysItStarted() {
        var runId = UUID.fromString(postRun(Map.of("scenario", "slow-menu")).path("id").asString());
        receiveJob();

        publishWorkerEvent(queueProperties.startedRoutingKey(), runId, "started", null, null);

        await().atMost(Duration.ofSeconds(15))
                .until(() -> "RUNNING".equals(getRun(runId).path("status").asString()));
        assertThat(getRun(runId).path("startedAt").isNull()).isFalse();
    }

    @Test
    void ignoresAStartedEventForAnAlreadyFinishedRun() {
        var runId = UUID.fromString(postRun(Map.of("scenario", "slow-menu")).path("id").asString());
        receiveJob();
        publishWorkerResult(runId, "completed", reportJson(208.0), null);
        await().atMost(Duration.ofSeconds(15))
                .until(() -> "COMPLETED".equals(getRun(runId).path("status").asString()));

        publishWorkerEvent(queueProperties.startedRoutingKey(), runId, "started", null, null);

        await().during(Duration.ofSeconds(2)).atMost(Duration.ofSeconds(10))
                .until(() -> "COMPLETED".equals(getRun(runId).path("status").asString()));
    }

    // ---------- live status over SSE ----------

    @Test
    void streamsEveryStatusChangeToAWatchingBrowser() throws Exception {
        var runId = UUID.fromString(postRun(Map.of("scenario", "slow-menu")).path("id").asString());
        receiveJob();

        try (var stream = openEventStream(runId)) {
            // The stream opens with the run's current state, so there is no gap between
            // a client's initial fetch and its first event.
            assertThat(stream.nextStatus()).isEqualTo("QUEUED");

            publishWorkerEvent(queueProperties.startedRoutingKey(), runId, "started", null, null);
            assertThat(stream.nextStatus()).isEqualTo("RUNNING");

            publishWorkerResult(runId, "completed", reportJson(208.0), null);
            var finished = stream.nextSnapshot();
            assertThat(finished.path("status").asString()).isEqualTo("COMPLETED");
            assertThat(finished.path("report").path("summary").path("latencyMs").path("median").asDouble())
                    .isEqualTo(208.0);
        }
    }

    @Test
    void sendsTheCurrentStateAndClosesForARunThatAlreadyFinished() throws Exception {
        var runId = UUID.fromString(postRun(Map.of("scenario", "slow-menu")).path("id").asString());
        receiveJob();
        publishWorkerResult(runId, "completed", reportJson(99.0), null);
        await().atMost(Duration.ofSeconds(15))
                .until(() -> "COMPLETED".equals(getRun(runId).path("status").asString()));

        try (var stream = openEventStream(runId)) {
            assertThat(stream.nextStatus()).isEqualTo("COMPLETED");
            // Nothing is left open for a run that can never change again.
            assertThat(stream.endOfStream()).isTrue();
        }
    }

    @Test
    void refusesToStreamAnUnknownRun() throws Exception {
        var response = java.net.http.HttpClient.newHttpClient().send(
                java.net.http.HttpRequest.newBuilder(
                                java.net.URI.create("http://localhost:" + port + "/api/runs/" + UUID.randomUUID() + "/events"))
                        .header("Accept", "text/event-stream")
                        .build(),
                java.net.http.HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).isEqualTo(404);
    }

    @Test
    void streamsProgressWithoutStoringIt() throws Exception {
        var runId = UUID.fromString(postRun(Map.of("scenario", "slow-menu")).path("id").asString());
        receiveJob();

        try (var stream = openEventStream(runId)) {
            assertThat(stream.nextStatus()).isEqualTo("QUEUED");

            publishWorkerEvent(queueProperties.startedRoutingKey(), runId, "started", null, null);
            assertThat(stream.nextStatus()).isEqualTo("RUNNING");

            publishProgress(runId, "measuring", 2, 6, 1);

            var update = stream.nextSnapshot();
            assertThat(update.path("status").asString()).isEqualTo("RUNNING");
            assertThat(update.path("progress").path("phase").asString()).isEqualTo("measuring");
            assertThat(update.path("progress").path("completed").asInt()).isEqualTo(2);
            assertThat(update.path("progress").path("total").asInt()).isEqualTo(6);
            assertThat(update.path("progress").path("warmups").asInt()).isEqualTo(1);
        }

        // Progress is live-only: a later fetch knows the status but not the position.
        var fetched = getRun(runId);
        assertThat(fetched.path("status").asString()).isEqualTo("RUNNING");
        assertThat(fetched.path("progress").isNull()).isTrue();
    }

    @Test
    void ignoresProgressForARunThatHasAlreadyFinished() {
        var runId = UUID.fromString(postRun(Map.of("scenario", "slow-menu")).path("id").asString());
        receiveJob();
        publishWorkerResult(runId, "completed", reportJson(208.0), null);
        await().atMost(Duration.ofSeconds(15))
                .until(() -> "COMPLETED".equals(getRun(runId).path("status").asString()));

        publishProgress(runId, "measuring", 3, 6, 1);

        await().during(Duration.ofSeconds(2)).atMost(Duration.ofSeconds(10))
                .until(() -> "COMPLETED".equals(getRun(runId).path("status").asString()));
    }

    @Test
    void carriesTheScanPhaseThroughToWatchers() throws Exception {
        var runId = UUID.fromString(postRun(Map.of("url", "https://93.184.216.34/")).path("id").asString());
        receiveJob();

        try (var stream = openEventStream(runId)) {
            assertThat(stream.nextStatus()).isEqualTo("QUEUED");

            publishWorkerEvent(queueProperties.startedRoutingKey(), runId, "started", null, null);
            assertThat(stream.nextStatus()).isEqualTo("RUNNING");

            // Before the page has been searched there is nothing to count, only to tell.
            publishProgress(runId, "scanning", 0, 0, 0);
            var searching = stream.nextSnapshot().path("progress");
            assertThat(searching.path("total").asInt()).isZero();
            assertThat(searching.path("note").asString()).isEqualTo("Tapping “Μενού” now.");
            assertThat(searching.path("routes").path(0).asString()).isEqualTo("/car/details");

            publishProgress(runId, "scanning", 1, 4, 0);
            var update = stream.nextSnapshot();
            assertThat(update.path("progress").path("phase").asString()).isEqualTo("scanning");
            assertThat(update.path("progress").path("total").asInt()).isEqualTo(4);
        }
    }

    @Test
    void givesUpOnARunThatTakesTooLongButNotOnOneStillWaitingItsTurn() {
        var stuck = UUID.randomUUID();
        var waiting = UUID.randomUUID();
        for (var run : List.of(Map.entry(stuck, "RUNNING"), Map.entry(waiting, "QUEUED"))) {
            jdbc.sql("""
                    INSERT INTO runs (id, scenario, throttling, repeats, status, created_at, started_at)
                    VALUES (:id, 'slow-menu', 'mobile-slow-4g', 5, :status, now() - interval '1 hour',
                            CASE WHEN :status = 'RUNNING' THEN now() - interval '1 hour' END)
                    """)
                    .param("id", run.getKey())
                    .param("status", run.getValue())
                    .update();
        }

        runService.failStaleRuns();

        assertThat(getRun(stuck).path("status").asString()).isEqualTo("FAILED");
        assertThat(getRun(waiting).path("status").asString()).isEqualTo("QUEUED");
    }

    @Test
    void deletesOldRunsButNotOneStillGoing() throws Exception {
        var old = UUID.fromString(postRun(Map.of("scenario", "fast-menu")).path("id").asString());
        var going = UUID.fromString(postRun(Map.of("scenario", "fast-menu")).path("id").asString());
        var recent = UUID.fromString(postRun(Map.of("scenario", "fast-menu")).path("id").asString());
        jdbc.sql("UPDATE runs SET created_at = now() - interval '31 days' WHERE id IN (:ids)")
                .param("ids", List.of(old, going)).update();
        jdbc.sql("UPDATE runs SET status = 'STOPPED' WHERE id IN (:ids)")
                .param("ids", List.of(old, recent)).update();

        runService.deleteOldRuns();

        assertThat(jdbc.sql("SELECT id FROM runs WHERE id IN (:ids)")
                .param("ids", List.of(old, going, recent)).query(UUID.class).list())
                .containsExactlyInAnyOrder(going, recent);
    }

    // ---------- stopping ----------

    @Test
    void stopsARunForItsOwnerAndTellsTheWorkers() throws Exception {
        var control = new org.springframework.amqp.core.AnonymousQueue();
        amqpAdmin.declareQueue(control);
        amqpAdmin.declareBinding(new org.springframework.amqp.core.Binding(
                control.getName(), org.springframework.amqp.core.Binding.DestinationType.QUEUE,
                queueProperties.controlExchange(), "", null));

        var created = postRun(Map.of("scenario", "slow-menu"));
        var runId = UUID.fromString(created.path("id").asString());
        assertThat(created.path("mine").asBoolean()).isTrue();

        try (var stream = openEventStream(runId)) {
            assertThat(stream.nextStatus()).isEqualTo("QUEUED");
            assertThat(putStop(runId).getStatusCode().value()).isEqualTo(200);
            assertThat(stream.nextStatus()).isEqualTo("STOPPED");
        }
        var told = rabbitTemplate.receive(control.getName(), 5_000);
        assertThat(told).isNotNull();
        assertThat(objectMapper.readTree(told.getBody()).path("runId").asString()).isEqualTo(runId.toString());

        // Whatever the worker still sends about it comes too late.
        publishWorkerResult(runId, "completed", reportJson(208.0), null);
        await().during(Duration.ofSeconds(1)).atMost(Duration.ofSeconds(10))
                .until(() -> "STOPPED".equals(getRun(runId).path("status").asString()));
        // Stopping again is no error: it may just have finished by itself.
        assertThat(putStop(runId).getStatusCode().value()).isEqualTo(200);
    }

    @Test
    void refusesToStopSomeoneElsesRun() {
        var runId = UUID.fromString(postRun(Map.of("scenario", "slow-menu")).path("id").asString());
        jdbc.sql("UPDATE runs SET owner_key = 'someone-else' WHERE id = :id").param("id", runId).update();

        var refused = putStop(runId);
        assertThat(refused.getStatusCode().value()).isEqualTo(403);
        assertThat(refused.getBody()).contains("Only whoever started");
        assertThat(getRun(runId).path("status").asString()).isEqualTo("QUEUED");
        assertThat(getRun(runId).path("mine").asBoolean()).isFalse();

        assertThat(putStop(UUID.randomUUID()).getStatusCode().value()).isEqualTo(404);
    }

    // ---------- whose run it is ----------

    @Test
    void givesANewVisitorACookieThatScriptsCannotRead() {
        var created = RestClient.create("http://localhost:" + port).post().uri("/api/runs")
                .header("content-type", "application/json")
                .body(Map.of("scenario", "slow-menu"))
                .retrieve().toEntity(String.class);

        assertThat(created.getHeaders().getFirst("Set-Cookie"))
                .matches("visitor=[0-9a-f-]{36};.*")
                .contains("HttpOnly", "SameSite=Lax");
        assertThat(readJson(created.getBody()).path("mine").asBoolean()).isTrue();
    }

    @Test
    void listsOnlyAVisitorsOwnRunsAndOpensTheOthersByLink() {
        var id = postRun(Map.of("scenario", "slow-menu")).path("id").asString();

        assertThat(listFor(client)).hasSize(1);
        // The same address, as in one office, but another browser.
        assertThat(listFor(visitor("a colleague"))).isEmpty();
        assertThat(listFor(RestClient.create("http://localhost:" + port))).isEmpty();
        var shared = readJson(visitor("a colleague").get().uri("/api/runs/" + id).retrieve().body(String.class));
        assertThat(shared.path("mine").asBoolean()).isFalse();
    }

    // ---------- what a hostile page can put in a report ----------

    @Test
    void failsARunWhoseReportCannotBeStoredAndCarriesOn() {
        var poisoned = UUID.fromString(postRun(Map.of("scenario", "slow-menu")).path("id").asString());
        var next = UUID.fromString(postRun(Map.of("scenario", "slow-menu")).path("id").asString());

        publishWorkerResult(poisoned, "completed", readJson("{\"label\": \"a\\u0000b\"}"), null);
        publishWorkerResult(next, "completed", reportJson(208.0), null);

        await().atMost(Duration.ofSeconds(15))
                .until(() -> "COMPLETED".equals(getRun(next).path("status").asString()));
        assertThat(getRun(poisoned).path("status").asString()).isEqualTo("FAILED");
    }

    @Test
    void doesNotHoldMoreThanAFewStreamsOpenForOneRun() throws Exception {
        var runId = UUID.fromString(postRun(Map.of("scenario", "slow-menu")).path("id").asString());
        var open = new java.util.ArrayList<EventStream>();
        try {
            for (int index = 0; index < 20; index++) open.add(openEventStream(runId));
            var refused = client.get().uri("/api/runs/" + runId + "/events")
                    .retrieve().onStatus(status -> true, (req, res) -> {})
                    .toBodilessEntity();
            assertThat(refused.getStatusCode().value()).isEqualTo(503);
        } finally {
            for (var stream : open) stream.close();
        }
    }

    // ---------- listing and catalog ----------

    @Test
    void listsRecentRunsWithTheirMedianButWithoutTheWholeReport() {
        var runId = UUID.fromString(postRun(Map.of("scenario", "slow-menu")).path("id").asString());
        receiveJob();
        publishWorkerResult(runId, "completed", reportJson(208.0), null);
        await().atMost(Duration.ofSeconds(15))
                .until(() -> "COMPLETED".equals(getRun(runId).path("status").asString()));

        var list = readJson(client.get().uri("/api/runs?limit=10").retrieve().body(String.class));
        assertThat(list.isArray()).isTrue();
        assertThat(list.get(0).path("medianLatencyMs").asDouble()).isEqualTo(208.0);
        assertThat(list.get(0).has("report")).isFalse();
    }

    @Test
    void exposesTheScenariosTheUiWillOffer() {
        var catalog = readJson(client.get().uri("/api/scenarios").retrieve().body(String.class));
        assertThat(catalog.path("scenarios")).hasSize(3);
        assertThat(catalog.path("defaultThrottling").asString()).isEqualTo("mobile-slow-4g");
        assertThat(catalog.path("scenarios").valueStream().map(node -> node.path("name").asString()))
                .containsExactly("slow-menu", "fast-menu", "late-shift");
    }

    @Test
    void reportsItselfHealthy() {
        var health = readJson(client.get().uri("/actuator/health").retrieve().body(String.class));
        assertThat(health.path("status").asString()).isEqualTo("UP");
    }

    // ---------- helpers ----------

    private RestClient visitor(String cookie) {
        return RestClient.builder()
                .baseUrl("http://localhost:" + port)
                .defaultCookie("visitor", cookie.replace(' ', '-'))
                .build();
    }

    private JsonNode listFor(RestClient visitor) {
        return readJson(visitor.get().uri("/api/runs").retrieve().body(String.class));
    }

    private JsonNode postRun(Map<String, Object> body) {
        return readJson(client.post().uri("/api/runs")
                .header("content-type", "application/json")
                .body(body)
                .retrieve()
                .body(String.class));
    }

    private org.springframework.http.ResponseEntity<String> postExpectingBody(Map<String, Object> body) {
        return client.post().uri("/api/runs")
                .header("content-type", "application/json")
                .body(body)
                .retrieve().onStatus(status -> true, (req, res) -> {})
                .toEntity(String.class);
    }

    private HttpStatusCode postExpectingStatus(Map<String, Object> body) {
        return client.post().uri("/api/runs")
                .header("content-type", "application/json")
                .body(body)
                .retrieve().onStatus(status -> true, (req, res) -> {})
                .toEntity(String.class)
                .getStatusCode();
    }

    private org.springframework.http.ResponseEntity<String> putStop(UUID id) {
        return client.put().uri("/api/runs/" + id + "/stop")
                .retrieve().onStatus(status -> true, (req, res) -> {})
                .toEntity(String.class);
    }

    private JsonNode getRun(UUID id) {
        return readJson(client.get().uri("/api/runs/" + id).retrieve().body(String.class));
    }

    private JsonNode receiveJob() {
        var message = rabbitTemplate.receive(queueProperties.runs(), 10_000);
        assertThat(message).as("a job should have been queued").isNotNull();
        return objectMapper.readTree(message.getBody());
    }

    private void drainRunsQueue() {
        while (rabbitTemplate.receive(queueProperties.runs(), 50) != null) {
            // Left over from a previous test.
        }
    }

    /**
     * Sends exactly what the Node worker sends: plain JSON with a content type and no
     * Java type header, so the listener has to infer the type from its own signature.
     */
    private void publishWorkerResult(UUID runId, String status, JsonNode report, String error) {
        publishWorkerEvent(queueProperties.finishedRoutingKey(), runId, status, report, error);
    }

    /** Sends a status change exactly the way the Node worker sends it. */
    private void publishWorkerEvent(
            String routingKey, UUID runId, String status, JsonNode report, String error) {
        var payload = new java.util.HashMap<String, Object>();
        payload.put("runId", runId.toString());
        payload.put("status", status);
        payload.put("report", report);
        payload.put("error", error);

        var properties = new MessageProperties();
        properties.setContentType(MessageProperties.CONTENT_TYPE_JSON);
        rabbitTemplate.send(
                queueProperties.exchange(),
                routingKey,
                new Message(objectMapper.writeValueAsBytes(payload), properties));
    }


    private void publishProgress(UUID runId, String phase, int completed, int total, int warmups) {
        var payload = new java.util.HashMap<String, Object>();
        payload.put("runId", runId.toString());
        payload.put("status", "progress");
        payload.put("phase", phase);
        payload.put("completed", completed);
        payload.put("total", total);
        payload.put("warmups", warmups);
        payload.put("note", "Tapping “Μενού” now.");
        payload.put("routes", List.of("/car/details"));

        var properties = new MessageProperties();
        properties.setContentType(MessageProperties.CONTENT_TYPE_JSON);
        rabbitTemplate.send(
                queueProperties.exchange(),
                queueProperties.progressRoutingKey(),
                new Message(objectMapper.writeValueAsBytes(payload), properties));
    }

    private JsonNode reportJson(double median) {
        return readJson("""
                {
                  "reportVersion": 3,
                  "metric": {"id": "lab-interaction-latency", "label": "lab interaction latency"},
                  "summary": {"repeats": 5, "latencyMs": {"median": %s, "min": %s, "max": %s, "p75": %s}}
                }
                """.formatted(median, median, median, median));
    }

    private JsonNode readJson(String json) {
        return objectMapper.readTree(json);
    }

    /** Minimal Server-Sent Events reader: collects the JSON payload of each event. */
    private EventStream openEventStream(UUID runId) throws Exception {
        var response = java.net.http.HttpClient.newHttpClient().send(
                java.net.http.HttpRequest.newBuilder(
                                java.net.URI.create("http://localhost:" + port + "/api/runs/" + runId + "/events"))
                        .header("Accept", "text/event-stream")
                        .build(),
                java.net.http.HttpResponse.BodyHandlers.ofInputStream());
        assertThat(response.statusCode()).isEqualTo(200);
        return new EventStream(response.body(), objectMapper);
    }

    private static final class EventStream implements AutoCloseable {
        private final java.io.InputStream body;
        private final java.util.concurrent.BlockingQueue<String> payloads =
                new java.util.concurrent.LinkedBlockingQueue<>();
        private final java.util.concurrent.atomic.AtomicBoolean ended =
                new java.util.concurrent.atomic.AtomicBoolean(false);
        private final ObjectMapper mapper;
        private final Thread reader;

        EventStream(java.io.InputStream body, ObjectMapper mapper) {
            this.body = body;
            this.mapper = mapper;
            this.reader = Thread.ofVirtual().start(() -> {
                try (var lines = new java.io.BufferedReader(
                        new java.io.InputStreamReader(body, java.nio.charset.StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = lines.readLine()) != null) {
                        if (line.startsWith("data:")) {
                            payloads.add(line.substring(5).trim());
                        }
                    }
                } catch (java.io.IOException e) {
                    // The stream closed; endOfStream reports it.
                } finally {
                    ended.set(true);
                }
            });
        }

        JsonNode nextSnapshot() throws InterruptedException {
            var payload = payloads.poll(20, java.util.concurrent.TimeUnit.SECONDS);
            assertThat(payload).as("an event should have arrived").isNotNull();
            return mapper.readTree(payload);
        }

        String nextStatus() throws InterruptedException {
            return nextSnapshot().path("status").asString();
        }

        boolean endOfStream() throws InterruptedException {
            reader.join(java.time.Duration.ofSeconds(10));
            return ended.get();
        }

        @Override
        public void close() throws java.io.IOException {
            body.close();
        }
    }
}
