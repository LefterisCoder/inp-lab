package dev.inplab.api.limits;

import jakarta.servlet.http.HttpServletRequest;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Identifies a caller for rate-limiting purposes, as a salted hash of their address.
 *
 * <p>{@code X-Forwarded-For} is only believed when the direct peer is a configured proxy.
 * Trusting it unconditionally would hand every caller an unlimited supply of identities
 * and make the limits decorative.
 */
@Component
public class ClientKey {

    private static final Logger log = LoggerFactory.getLogger(ClientKey.class);
    private static final String ALGORITHM = "HmacSHA256";

    private final byte[] secret;
    private final List<CidrRange> trustedProxies;

    ClientKey(LimitProperties properties) {
        this.secret = properties.clientKeySecret().getBytes(StandardCharsets.UTF_8);
        // An unset TRUSTED_PROXIES binds as a single empty entry, which is not a CIDR.
        this.trustedProxies = properties.trustedProxies().stream()
                .filter(entry -> entry != null && !entry.isBlank())
                .map(String::trim)
                .map(CidrRange::parse)
                .toList();

        if (trustedProxies.isEmpty()) {
            log.info("No trusted proxies configured: X-Forwarded-For will be ignored.");
        }
    }

    public String of(HttpServletRequest request) {
        return hash(networkOf(addressOf(request)));
    }

    /**
     * An IPv6 customer is given a whole /64 and can use a new address out of it every time, so
     * all of it counts as one caller.
     */
    static String networkOf(String address) {
        if (address.indexOf(':') < 0) {
            return address;
        }
        try {
            var bytes = InetAddress.getByName(address).getAddress();
            return bytes.length == 4 ? address : HexFormat.of().formatHex(bytes, 0, 8);
        } catch (UnknownHostException e) {
            return address;
        }
    }

    /** Visible for tests, which have no servlet request to hand. */
    public String hash(String address) {
        try {
            var mac = Mac.getInstance(ALGORITHM);
            mac.init(new SecretKeySpec(secret, ALGORITHM));
            return HexFormat.of().formatHex(mac.doFinal(address.getBytes(StandardCharsets.UTF_8)), 0, 16);
        } catch (Exception e) {
            throw new IllegalStateException("cannot hash a client address", e);
        }
    }

    /**
     * Walks X-Forwarded-For from the right, discarding addresses that belong to proxies we
     * run. The first address that is not one of ours is the caller; anything further left
     * was supplied by them and cannot be believed.
     */
    String addressOf(HttpServletRequest request) {
        var peer = request.getRemoteAddr();
        if (peer == null || !isTrustedProxy(peer)) {
            return peer == null ? "unknown" : peer;
        }

        var forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded == null || forwarded.isBlank()) {
            return peer;
        }

        var hops = Arrays.stream(forwarded.split(",")).map(String::trim).filter(hop -> !hop.isEmpty()).toList();
        for (int index = hops.size() - 1; index >= 0; index--) {
            if (!isTrustedProxy(hops.get(index))) {
                return hops.get(index);
            }
        }
        return peer;
    }

    private boolean isTrustedProxy(String address) {
        return trustedProxies.stream().anyMatch(range -> range.contains(address));
    }
}
