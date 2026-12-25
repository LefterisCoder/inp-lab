package dev.inplab.api.messaging;

import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.stereotype.Component;

@Component
public class JobPublisher {

    private final RabbitTemplate rabbitTemplate;
    private final QueueProperties properties;

    JobPublisher(RabbitTemplate rabbitTemplate, QueueProperties properties) {
        this.rabbitTemplate = rabbitTemplate;
        this.properties = properties;
    }

    public void publish(RunJobMessage job) {
        rabbitTemplate.convertAndSend(properties.exchange(), properties.runsRoutingKey(), job);
    }

    public void publish(StopRunMessage stop) {
        rabbitTemplate.convertAndSend(properties.controlExchange(), "", stop);
    }
}
