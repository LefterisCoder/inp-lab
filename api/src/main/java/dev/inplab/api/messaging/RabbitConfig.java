package dev.inplab.api.messaging;

import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.FanoutExchange;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.QueueBuilder;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.amqp.support.converter.JacksonJsonMessageConverter;
import org.springframework.amqp.support.converter.MessageConverter;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Declares the topology. The worker declares the same definitions, which is ordinary AMQP
 * practice and means neither service has to start first; if the two ever disagree,
 * RabbitMQ rejects the second declaration loudly instead of failing quietly.
 */
@Configuration
@EnableConfigurationProperties(QueueProperties.class)
public class RabbitConfig {

    @Bean
    TopicExchange inpLabExchange(QueueProperties properties) {
        return new TopicExchange(properties.exchange(), true, false);
    }

    @Bean
    FanoutExchange deadLetterExchange(QueueProperties properties) {
        return new FanoutExchange(properties.deadLetterExchange(), true, false);
    }

    @Bean
    FanoutExchange controlExchange(QueueProperties properties) {
        return new FanoutExchange(properties.controlExchange(), true, false);
    }

    /** A job that keeps failing is dead-lettered rather than redelivered forever. */
    @Bean
    Queue runsQueue(QueueProperties properties) {
        return QueueBuilder.durable(properties.runs())
                .deadLetterExchange(properties.deadLetterExchange())
                .build();
    }

    @Bean
    Queue runEventsQueue(QueueProperties properties) {
        return QueueBuilder.durable(properties.runEvents()).build();
    }

    @Bean
    Queue deadLetterQueue(QueueProperties properties) {
        return QueueBuilder.durable(properties.deadLetter()).build();
    }

    @Bean
    Binding runsBinding(QueueProperties properties, Queue runsQueue, TopicExchange inpLabExchange) {
        return BindingBuilder.bind(runsQueue).to(inpLabExchange).with(properties.runsRoutingKey());
    }

    // Both status changes land on one queue, in the order the worker sent them.
    @Bean
    Binding startedBinding(QueueProperties properties, Queue runEventsQueue, TopicExchange inpLabExchange) {
        return BindingBuilder.bind(runEventsQueue).to(inpLabExchange).with(properties.startedRoutingKey());
    }

    @Bean
    Binding progressBinding(QueueProperties properties, Queue runEventsQueue, TopicExchange inpLabExchange) {
        return BindingBuilder.bind(runEventsQueue).to(inpLabExchange).with(properties.progressRoutingKey());
    }

    @Bean
    Binding finishedBinding(QueueProperties properties, Queue runEventsQueue, TopicExchange inpLabExchange) {
        return BindingBuilder.bind(runEventsQueue).to(inpLabExchange).with(properties.finishedRoutingKey());
    }

    @Bean
    Binding deadLetterBinding(Queue deadLetterQueue, FanoutExchange deadLetterExchange) {
        return BindingBuilder.bind(deadLetterQueue).to(deadLetterExchange);
    }

    /**
     * Messages are JSON on the wire so the Node worker can read them. Boot applies this
     * converter to both the RabbitTemplate and the listener containers.
     */
    @Bean
    MessageConverter jsonMessageConverter() {
        return new JacksonJsonMessageConverter();
    }
}
