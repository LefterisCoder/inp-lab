package dev.inplab.api.messaging;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "inplab.queue")
public record QueueProperties(
        String exchange,
        String runs,
        /** One queue for every status change, so events cannot arrive out of order. */
        String runEvents,
        String deadLetterExchange,
        String deadLetter,
        /** Fanned out, because any worker may be the one with the run. */
        String controlExchange,
        String runsRoutingKey,
        String startedRoutingKey,
        String progressRoutingKey,
        String finishedRoutingKey) {}
