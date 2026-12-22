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
 * Declares the topology. The API owns it, so the Node worker never declares queues and
 * therefore cannot disagree with these definitions; it waits for them to appear instead.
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

    /** A job that keeps failing is dead-lettered rather than redelivered forever. */
    @Bean
    Queue runsQueue(QueueProperties properties) {
        return QueueBuilder.durable(properties.runs())
                .deadLetterExchange(properties.deadLetterExchange())
                .build();
    }

    @Bean
    Queue resultsQueue(QueueProperties properties) {
        return QueueBuilder.durable(properties.results()).build();
    }

    @Bean
    Queue deadLetterQueue(QueueProperties properties) {
        return QueueBuilder.durable(properties.deadLetter()).build();
    }

    @Bean
    Binding runsBinding(QueueProperties properties, Queue runsQueue, TopicExchange inpLabExchange) {
        return BindingBuilder.bind(runsQueue).to(inpLabExchange).with(properties.runsRoutingKey());
    }

    @Bean
    Binding resultsBinding(QueueProperties properties, Queue resultsQueue, TopicExchange inpLabExchange) {
        return BindingBuilder.bind(resultsQueue).to(inpLabExchange).with(properties.resultsRoutingKey());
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
