package dev.inplab.api.runs;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import dev.inplab.api.catalog.Catalog;
import dev.inplab.api.limits.LimitExceededException;
import dev.inplab.api.limits.RunLimits;
import dev.inplab.api.messaging.JobPublisher;
import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

/** A name server may take as long as it likes to answer, and whoever runs it may want it to. */
class RunServiceLookupTest {

    @Test
    void aSlowLookupHoldsNoDatabaseConnectionAndOnlyOnePerCallerIsWaitedFor() throws Exception {
        var guard = mock(UrlGuard.class);
        var transaction = mock(TransactionTemplate.class);
        var asked = new CountDownLatch(1);
        var answer = new CountDownLatch(1);
        when(guard.check(any())).thenAnswer(call -> {
            asked.countDown();
            assertThat(answer.await(10, TimeUnit.SECONDS)).isTrue();
            return new UrlGuard.Allowed("https://slow.example/", "slow.example");
        });
        var service = new RunService(
                mock(RunRepository.class), mock(JobPublisher.class), new Catalog(), guard, mock(RunLimits.class),
                new ObjectMapper(), new RunEventStreams(), transaction, Duration.ofMinutes(20), Duration.ofHours(3),
                Duration.ofDays(30));
        var request = new CreateRunRequest(null, "https://slow.example/", null, null, null);

        try (var threads = Executors.newSingleThreadExecutor()) {
            var first = threads.submit(() -> service.create(request, "caller", "owner"));
            assertThat(asked.await(10, TimeUnit.SECONDS)).isTrue();

            verifyNoInteractions(transaction);
            assertThatThrownBy(() -> service.create(request, "caller", "owner"))
                    .isInstanceOf(LimitExceededException.class);

            answer.countDown();
            assertThat(first.get(10, TimeUnit.SECONDS).url()).isEqualTo("https://slow.example/");
        }
        // The turn is given back.
        assertThat(service.create(request, "caller", "owner")).isNotNull();
    }
}
