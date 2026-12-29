package dev.inplab.api.limits;

import java.util.List;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Refuses to start on a public host with the passwords this repository publishes, or the limits it develops with.
 *
 * <p>The web server answers only to the hosts in ALLOWED_HOSTS, so a deployment cannot do
 * without naming its own there, and that is what tells it from a laptop.
 */
@Component
public class Deployment {

    private static final Set<String> LOCAL_HOSTS = Set.of("localhost", "127.0.0.1", "[::1]");
    private static final String PUBLISHED = "inplab-local-dev";
    /** What compose.yaml sets unless told otherwise. */
    private static final int DEVELOPMENT_RUNS_PER_DAY = 500;

    private final boolean isPublic;

    Deployment(
            @Value("${inplab.allowed-hosts}") List<String> allowedHosts,
            @Value("${spring.datasource.password}") String databasePassword,
            @Value("${spring.rabbitmq.password}") String brokerPassword,
            LimitProperties limits,
            @Value("${inplab.own-addresses}") List<String> ownAddresses) {
        this.isPublic = allowedHosts.stream()
                .map(String::trim)
                .anyMatch(host -> !host.isEmpty() && !LOCAL_HOSTS.contains(host));

        var secrets = List.of(databasePassword, brokerPassword, limits.clientKeySecret());
        if (isPublic && secrets.stream().anyMatch(secret -> secret.isBlank() || secret.startsWith(PUBLISHED))) {
            throw new IllegalStateException("ALLOWED_HOSTS names a public host, so POSTGRES_PASSWORD, "
                    + "RABBITMQ_PASSWORD and CLIENT_KEY_SECRET must all be set to values of your own.");
        }
        if (isPublic && limits.runsPerDay() >= DEVELOPMENT_RUNS_PER_DAY) {
            throw new IllegalStateException("ALLOWED_HOSTS names a public host, but the limits are the ones for "
                    + "development. Set LIMIT_RUNS_PER_DAY=10, LIMIT_RUNS_PER_MINUTE=3 and LIMIT_MAX_QUEUE_DEPTH=10.");
        }
        // It has no way of finding out: from inside a container only private addresses show.
        if (isPublic && ownAddresses.stream().allMatch(String::isBlank)) {
            throw new IllegalStateException("ALLOWED_HOSTS names a public host, so OWN_ADDRESSES must list this "
                    + "server's public addresses. Pages under test are kept away from them.");
        }
    }

    public boolean isPublic() {
        return isPublic;
    }
}
