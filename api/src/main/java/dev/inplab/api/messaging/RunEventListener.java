package dev.inplab.api.messaging;

import dev.inplab.api.runs.RunService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.stereotype.Component;

@Component
public class RunEventListener {

    private static final Logger log = LoggerFactory.getLogger(RunEventListener.class);

    private final RunService runService;

    RunEventListener(RunService runService) {
        this.runService = runService;
    }

    @RabbitListener(queues = "${inplab.queue.run-events}")
    public void onRunEvent(RunEventMessage event) {
        log.info("Run {} is {}", event.runId(), event.status());
        runService.applyEvent(event);
    }
}
