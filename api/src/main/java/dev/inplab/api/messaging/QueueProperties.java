package dev.inplab.api.messaging;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "inplab.queue")
public record QueueProperties(
        String exchange,
        String runs,
        String results,
        String deadLetterExchange,
        String deadLetter,
        String runsRoutingKey,
        String resultsRoutingKey) {}
