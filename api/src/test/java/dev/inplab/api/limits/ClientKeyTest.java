package dev.inplab.api.limits;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * X-Forwarded-For decides who a caller is, so believing it from the wrong source would
 * hand anybody an unlimited supply of identities and make every limit decorative.
 */
class ClientKeyTest {

    private static ClientKey withProxies(String... cidrs) {
        return new ClientKey(new LimitProperties(10, 3, 20, "test-salt", List.of(cidrs)));
    }

    private static HttpServletRequest request(String peer, String forwardedFor) {
        var http = mock(HttpServletRequest.class);
        when(http.getRemoteAddr()).thenReturn(peer);
        when(http.getHeader("X-Forwarded-For")).thenReturn(forwardedFor);
        return http;
    }

    @Test
    void ignoresForwardedHeadersWhenNoProxyIsConfigured() {
        var key = withProxies();
        assertThat(key.addressOf(request("203.0.113.9", "1.2.3.4"))).isEqualTo("203.0.113.9");
    }

    @Test
    void ignoresForwardedHeadersFromAnUntrustedPeer() {
        var key = withProxies("172.20.0.0/16");
        // The peer is not our proxy, so whatever it claims about the client is its own word.
        assertThat(key.addressOf(request("203.0.113.9", "1.2.3.4"))).isEqualTo("203.0.113.9");
    }

    @Test
    void believesTheHeaderWhenItComesFromOurProxy() {
        var key = withProxies("172.20.0.0/16");
        assertThat(key.addressOf(request("172.20.0.3", "198.51.100.7"))).isEqualTo("198.51.100.7");
    }

    @Test
    void takesTheLastAddressTheCallerCouldNotHaveForged() {
        var key = withProxies("172.20.0.0/16");
        // Anything left of the real client was supplied by the client itself.
        assertThat(key.addressOf(request("172.20.0.3", "9.9.9.9, 198.51.100.7, 172.20.0.3")))
                .isEqualTo("198.51.100.7");
    }

    @Test
    void fallsBackToThePeerWhenTheHeaderIsAbsentOrEmpty() {
        var key = withProxies("172.20.0.0/16");
        assertThat(key.addressOf(request("172.20.0.3", null))).isEqualTo("172.20.0.3");
        assertThat(key.addressOf(request("172.20.0.3", "   "))).isEqualTo("172.20.0.3");
    }

    @Test
    void producesAStableHashThatIsNotTheAddress() {
        var key = withProxies();
        var hashed = key.hash("198.51.100.7");

        assertThat(hashed).isEqualTo(key.hash("198.51.100.7"));
        assertThat(hashed).doesNotContain("198.51.100.7").matches("[0-9a-f]{32}");
        assertThat(hashed).isNotEqualTo(key.hash("198.51.100.8"));
    }

    @Test
    void differentSaltsGiveDifferentHashes() {
        var one = new ClientKey(new LimitProperties(10, 3, 20, "salt-one", List.of()));
        var two = new ClientKey(new LimitProperties(10, 3, 20, "salt-two", List.of()));
        assertThat(one.hash("198.51.100.7")).isNotEqualTo(two.hash("198.51.100.7"));
    }

    @Test
    void countsAWholeIpv6NetworkAsOneCaller() {
        var key = withProxies();
        var first = key.of(request("2001:db8:1:2::1", null));
        assertThat(key.of(request("2001:db8:1:2:ffff::9", null))).isEqualTo(first);
        assertThat(key.of(request("2001:db8:1:3::1", null))).isNotEqualTo(first);
    }

    @Test
    void doesNotLookUpANameSomebodyPutInTheHeader() {
        assertThat(CidrRange.parse("127.0.0.0/8").contains("localhost")).isFalse();
        assertThat(CidrRange.parse("127.0.0.0/8").contains("127.0.0.1")).isTrue();
    }
}
