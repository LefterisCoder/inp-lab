package dev.inplab.api.messaging;

import dev.inplab.api.runs.RunService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.stereotype.Component;

@Component
public class RunResultListener {

    private static final Logger log = LoggerFactory.getLogger(RunResultListener.class);

    private final RunService runService;

    RunResultListener(RunService runService) {
        this.runService = runService;
    }

    @RabbitListener(queues = "${inplab.queue.results}")
    public void onResult(RunResultMessage result) {
        log.info("Result for run {}: {}", result.runId(), result.status());
        runService.applyResult(result);
    }
}
