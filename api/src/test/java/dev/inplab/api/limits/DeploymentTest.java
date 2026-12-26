package dev.inplab.api.limits;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import org.junit.jupiter.api.Test;

class DeploymentTest {

    private static Deployment deploy(String host, String broker, String secret) {
        return new Deployment(List.of("localhost", host), "a-real-one", broker, new LimitProperties(10, 3, 20, secret, List.of()));
    }

    @Test
    void refusesAPublicHostWithAPublishedPassword() {
        assertThatThrownBy(() -> deploy("inplab.example", "inplab-local-dev", "a-real-one"))
                .hasMessageContaining("RABBITMQ_PASSWORD");
        assertThatThrownBy(() -> deploy("inplab.example", "a-real-one", "inplab-local-dev-salt"))
                .hasMessageContaining("CLIENT_KEY_SECRET");
        assertThat(deploy("inplab.example", "a-real-one", "a-real-one").isPublic()).isTrue();
    }

    @Test
    void refusesAPublicHostWithTheLimitsForDevelopment() {
        var limits = new LimitProperties(500, 60, 50, "a-real-one", List.of());
        assertThatThrownBy(() -> new Deployment(List.of("inplab.example"), "a-real-one", "a-real-one", limits))
                .hasMessageContaining("LIMIT_RUNS_PER_DAY");
    }

    @Test
    void leavesALaptopAlone() {
        assertThat(deploy("127.0.0.1", "inplab-local-dev", "inplab-local-dev-salt").isPublic()).isFalse();
    }
}
