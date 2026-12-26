package dev.inplab.api.limits;

import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.util.UUID;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Component;
import org.springframework.web.util.WebUtils;

/**
 * Tells one visitor's runs from another's by a random cookie, set with their first run.
 *
 * <p>The cookie is the only proof of ownership there is, so only its hash is stored: reading
 * the database does not let anyone act as somebody else.
 */
@Component
public class Visitor {

    static final String COOKIE = "visitor";

    private final ClientKey hasher;
    private final Deployment deployment;

    Visitor(ClientKey hasher, Deployment deployment) {
        this.hasher = hasher;
        this.deployment = deployment;
    }

    /** The visitor's cookie, or a new one for somebody who has none. */
    public String idOf(HttpServletRequest request) {
        var cookie = WebUtils.getCookie(request, COOKIE);
        return cookie == null || cookie.getValue().isBlank() ? UUID.randomUUID().toString() : cookie.getValue();
    }

    /** What their runs are stored under. Somebody without a cookie matches no run at all. */
    public String keyOf(HttpServletRequest request) {
        return keyOf(idOf(request));
    }

    public String keyOf(String id) {
        return hasher.hash("visitor:" + id);
    }

    public ResponseCookie cookie(String id) {
        return ResponseCookie.from(COOKIE, id)
                .httpOnly(true)
                .secure(deployment.isPublic())
                .sameSite("Lax")
                .path("/api")
                .maxAge(Duration.ofDays(365))
                .build();
    }
}
