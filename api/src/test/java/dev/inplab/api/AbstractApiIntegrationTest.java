package dev.inplab.api;

import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.rabbitmq.RabbitMQContainer;

/**
 * Real PostgreSQL and RabbitMQ, started once and shared by every integration test.
 *
 * <p>The containers are static and started here rather than per class, so suites that
 * need different limit settings — which means a separate application context — do not
 * each pay to boot their own database and broker.
 */
public abstract class AbstractApiIntegrationTest {

    @ServiceConnection
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("postgres:18.7");

    @ServiceConnection
    static final RabbitMQContainer RABBIT = new RabbitMQContainer("rabbitmq:4.4-management-alpine");

    static {
        POSTGRES.start();
        RABBIT.start();
    }
}
