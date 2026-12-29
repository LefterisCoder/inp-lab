package dev.inplab.api.runs;

import dev.inplab.api.limits.CidrRange;
import java.net.InetAddress;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.UnknownHostException;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Refuses a URL the API should never hand to a worker.
 *
 * <p>This mirrors the runner's own guard rather than replacing it. The worker checks
 * again and connects the browser only through a proxy that checks every address, which is
 * what actually defeats DNS rebinding; checking here as well means an obviously bad URL is
 * rejected immediately, with a reason, instead of occupying a worker to find out.
 */
@Component
public class UrlGuard {

    /** This server's own public addresses, which nobody may use it to reach from the inside. */
    private final List<CidrRange> ownAddresses;
    /** The only ports a URL may name; empty means any. */
    private final List<Integer> allowedPorts;

    @Autowired
    public UrlGuard(
            @Value("${inplab.own-addresses}") List<String> ownAddresses,
            @Value("${inplab.allowed-ports}") List<Integer> allowedPorts) {
        this.ownAddresses = ownAddresses.stream()
                .map(String::trim)
                .filter(entry -> !entry.isEmpty())
                .map(CidrRange::parse)
                .toList();
        this.allowedPorts = List.copyOf(allowedPorts);
    }

    /** Refuses private addresses and nothing else. */
    public UrlGuard() {
        this(List.of(), List.of());
    }

    /** At least two labels: "db" or "rabbitmq" is how an internal service is addressed. */
    private static final Pattern PUBLIC_HOSTNAME =
            Pattern.compile("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$",
                    Pattern.CASE_INSENSITIVE);

    private static final int MAX_URL_LENGTH = 2048;

    public sealed interface Result permits Allowed, Refused {}

    public record Allowed(String url, String hostname) implements Result {}

    public record Refused(String reason) implements Result {}

    public Result check(String input) {
        var trimmed = input == null ? "" : input.trim();
        if (trimmed.isEmpty()) {
            return new Refused("No URL was given.");
        }
        if (trimmed.length() > MAX_URL_LENGTH) {
            return new Refused("That URL is too long.");
        }

        URI uri;
        try {
            uri = new URI(trimmed);
        } catch (URISyntaxException e) {
            return new Refused("That is not a valid URL. It must start with http:// or https://");
        }

        var scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) {
            return new Refused("Only http and https are supported.");
        }
        if (uri.getUserInfo() != null) {
            return new Refused("Remove the username and password from the URL.");
        }

        var host = uri.getHost();
        if (host == null || host.isBlank()) {
            return new Refused("That URL has no hostname.");
        }
        var hostname = host.startsWith("[") && host.endsWith("]")
                ? host.substring(1, host.length() - 1)
                : host;

        if (!isIpLiteral(hostname) && !PUBLIC_HOSTNAME.matcher(hostname).matches()) {
            return new Refused("\"%s\" is not a public hostname.".formatted(hostname));
        }

        var port = uri.getPort() >= 0 ? uri.getPort() : scheme.equals("http") ? 80 : 443;
        if (!allowedPorts.isEmpty() && !allowedPorts.contains(port)) {
            return new Refused("Port %d is not allowed. Use an address on port %s.".formatted(
                    port, allowedPorts.stream().map(String::valueOf).collect(Collectors.joining(" or "))));
        }

        InetAddress[] addresses;
        try {
            addresses = InetAddress.getAllByName(hostname);
        } catch (UnknownHostException e) {
            return new Refused("%s could not be resolved.".formatted(hostname));
        }
        if (addresses.length == 0) {
            return new Refused("%s could not be resolved.".formatted(hostname));
        }

        for (var address : addresses) {
            // One private answer is enough: a host with mixed records would otherwise be
            // a way to reach the inside.
            var blocked = describeIfBlocked(address);
            if (blocked != null) {
                return new Refused(
                        "%s resolves to %s, which is %s. Only public addresses can be measured."
                                .formatted(hostname, address.getHostAddress(), blocked));
            }
            if (ownAddresses.stream().anyMatch(range -> range.contains(address.getHostAddress()))) {
                return new Refused("%s is this server. It cannot measure itself.".formatted(hostname));
            }
        }

        return new Allowed(uri.toString(), hostname);
    }

    /** Null when the address is a public one the worker may be pointed at. */
    public @Nullable String describeIfBlocked(InetAddress address) {
        if (address.isLoopbackAddress()) return "loopback";
        if (address.isAnyLocalAddress()) return "this network";
        if (address.isLinkLocalAddress()) return "link-local, including cloud metadata";
        if (address.isSiteLocalAddress()) return "private";
        if (address.isMulticastAddress()) return "multicast";

        var bytes = address.getAddress();
        return bytes.length == 4 ? describeIpv4(bytes) : describeIpv6(bytes);
    }

    /** Ranges Java's own predicates do not cover. */
    private static @Nullable String describeIpv4(byte[] b) {
        int first = b[0] & 0xff;
        int second = b[1] & 0xff;
        int third = b[2] & 0xff;

        if (first == 100 && second >= 64 && second <= 127) return "carrier-grade NAT";
        if (first == 192 && second == 0 && third == 0) return "IETF protocol assignments";
        if (first == 192 && second == 0 && third == 2) return "documentation (TEST-NET-1)";
        if (first == 192 && second == 88 && third == 99) return "a 6to4 relay";
        if (first == 198 && (second == 18 || second == 19)) return "benchmarking";
        if (first == 198 && second == 51 && third == 100) return "documentation (TEST-NET-2)";
        if (first == 203 && second == 0 && third == 113) return "documentation (TEST-NET-3)";
        if (first >= 240) return "reserved";
        return null;
    }

    private static @Nullable String describeIpv6(byte[] b) {
        int first = b[0] & 0xff;
        int second = b[1] & 0xff;
        // These carry an IPv4 address inside, which could be a private one.
        if (first == 0 && allZero(b, 1, 12)) return "IPv4-compatible";
        if (first == 0 && second == 0x64 && (b[2] & 0xff) == 0xff && (b[3] & 0xff) == 0x9b) return "NAT64";
        if (first == 0x20 && second == 0x01 && b[2] == 0 && b[3] == 0) return "Teredo";
        if (first == 0x20 && second == 0x02) return "6to4";
        // fc00::/7, which Java does not report as site-local.
        if ((first & 0xfe) == 0xfc) return "unique local";
        // 2001:db8::/32
        if (first == 0x20 && second == 0x01 && (b[2] & 0xff) == 0x0d && (b[3] & 0xff) == 0xb8) {
            return "documentation";
        }
        return null;
    }

    private static boolean allZero(byte[] bytes, int from, int to) {
        for (int index = from; index < to; index++) {
            if (bytes[index] != 0) return false;
        }
        return true;
    }

    private static boolean isIpLiteral(String hostname) {
        return hostname.indexOf(':') >= 0 || hostname.matches("^\\d{1,3}(\\.\\d{1,3}){3}$");
    }
}
