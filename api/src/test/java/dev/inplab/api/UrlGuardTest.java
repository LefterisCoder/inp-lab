package dev.inplab.api;

import static org.assertj.core.api.Assertions.assertThat;

import dev.inplab.api.runs.UrlGuard;
import java.net.InetAddress;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/**
 * The guard resolves names, so these cases use literal addresses and hostnames that need
 * no lookup. The runner's own guard is what the browser ultimately trusts; this one only
 * has to refuse the obvious before a worker is woken.
 */
class UrlGuardTest {

    private final UrlGuard guard = new UrlGuard();

    @ParameterizedTest
    @CsvSource({
        "127.0.0.1,          loopback",
        "10.1.2.3,           private",
        "172.16.0.1,         private",
        "192.168.1.1,        private",
        "169.254.169.254,    'link-local, including cloud metadata'",
        "100.64.0.1,         carrier-grade NAT",
        "0.0.0.0,            this network",
        "198.18.0.1,         benchmarking",
        "198.51.100.7,       documentation (TEST-NET-2)",
        "203.0.113.7,        documentation (TEST-NET-3)",
        "240.0.0.1,          reserved",
        "::1,                loopback",
        "fd00::1,            unique local",
        "::7f00:1,           IPv4-compatible",
        "64:ff9b::7f00:1,    NAT64",
        "64:ff9b:1::7f00:1,  NAT64",
        "2001:0:7f00:1::,    Teredo",
        "2002:7f00:1::,      6to4",
        "fe80::1,            'link-local, including cloud metadata'",
    })
    void namesWhyAnAddressIsRefused(String address, String expected) throws Exception {
        assertThat(guard.describeIfBlocked(InetAddress.getByName(address))).isEqualTo(expected);
    }

    @ParameterizedTest
    @ValueSource(strings = {"93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"})
    void allowsPublicAddresses(String address) throws Exception {
        assertThat(guard.describeIfBlocked(InetAddress.getByName(address))).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "http://127.0.0.1/",
        "http://169.254.169.254/latest/meta-data/",
        "http://192.168.0.1/",
        "http://[::1]/",
    })
    void refusesUrlsPointingInside(String url) {
        assertThat(guard.check(url)).isInstanceOf(UrlGuard.Refused.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"http://db:5432/", "http://rabbitmq:15672/", "http://localhost:8080/"})
    void refusesSingleLabelHostnames(String url) {
        // This is exactly how an internal service is addressed from inside the network.
        var result = guard.check(url);
        assertThat(result).isInstanceOf(UrlGuard.Refused.class);
        assertThat(((UrlGuard.Refused) result).reason()).contains("not a public hostname");
    }

    @ParameterizedTest
    @CsvSource({
        "file:///etc/passwd,     Only http and https",
        "ftp://example.com/,     Only http and https",
        "'',                     No URL was given",
        "not-a-url,              Only http and https",
    })
    void refusesWhatItCannotLoad(String url, String expected) {
        var result = guard.check(url);
        assertThat(result).isInstanceOf(UrlGuard.Refused.class);
        assertThat(((UrlGuard.Refused) result).reason()).contains(expected);
    }

    @Test
    void refusesCredentialsInTheUrl() {
        var result = guard.check("https://user:secret@example.com/");
        assertThat(result).isInstanceOf(UrlGuard.Refused.class);
        assertThat(((UrlGuard.Refused) result).reason()).contains("username and password");
    }

    @Test
    void refusesAnAbsurdlyLongUrl() {
        var result = guard.check("https://example.com/" + "a".repeat(2100));
        assertThat(((UrlGuard.Refused) result).reason()).contains("too long");
    }

    @Test
    void acceptsAPublicAddressWrittenAsALiteral() {
        var result = guard.check("http://93.184.216.34/pricing");
        assertThat(result).isInstanceOf(UrlGuard.Allowed.class);
        assertThat(((UrlGuard.Allowed) result).hostname()).isEqualTo("93.184.216.34");
    }

    @Test
    void refusesToMeasureThisServer() {
        var configured = new UrlGuard(List.of("93.184.216.34", " 2606:4700:1:2::/64"), List.of());
        assertThat(((UrlGuard.Refused) configured.check("http://93.184.216.34/")).reason()).contains("this server");
        assertThat(configured.check("http://[2606:4700:1:2::9]/")).isInstanceOf(UrlGuard.Refused.class);
        assertThat(configured.check("http://93.184.216.35:8443/")).isInstanceOf(UrlGuard.Allowed.class);
    }

    @Test
    void refusesOtherPortsWhereOnlySomeAreAllowed() {
        var configured = new UrlGuard(List.of(), List.of(80, 443));
        var refused = configured.check("http://93.184.216.34:8080/");
        assertThat(((UrlGuard.Refused) refused).reason()).contains("port 80 or 443");
        assertThat(configured.check("http://93.184.216.34/")).isInstanceOf(UrlGuard.Allowed.class);
        assertThat(configured.check("https://93.184.216.34/")).isInstanceOf(UrlGuard.Allowed.class);
    }
}
