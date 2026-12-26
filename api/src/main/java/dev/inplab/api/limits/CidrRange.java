package dev.inplab.api.limits;

import java.net.InetAddress;
import java.net.UnknownHostException;

/** A CIDR block, used to decide whether a peer is one of our own proxies. */
public record CidrRange(byte[] network, int prefixBits) {

    public static CidrRange parse(String cidr) {
        var slash = cidr.indexOf('/');
        var host = slash < 0 ? cidr : cidr.substring(0, slash);
        try {
            var address = InetAddress.getByName(host).getAddress();
            var bits = slash < 0 ? address.length * 8 : Integer.parseInt(cidr.substring(slash + 1));
            if (bits < 0 || bits > address.length * 8) {
                throw new IllegalArgumentException("prefix out of range in " + cidr);
            }
            return new CidrRange(address, bits);
        } catch (UnknownHostException e) {
            throw new IllegalArgumentException("not a CIDR block: " + cidr, e);
        }
    }

    public boolean contains(String candidate) {
        // It may come from a header, and anything but an address would be looked up as a name.
        if (!candidate.matches("[0-9.]+") && candidate.indexOf(':') < 0) {
            return false;
        }
        byte[] bytes;
        try {
            bytes = InetAddress.getByName(candidate).getAddress();
        } catch (UnknownHostException e) {
            return false;
        }
        if (bytes.length != network.length) {
            return false;
        }

        var wholeBytes = prefixBits / 8;
        for (int index = 0; index < wholeBytes; index++) {
            if (bytes[index] != network[index]) {
                return false;
            }
        }
        var remainingBits = prefixBits % 8;
        if (remainingBits == 0) {
            return true;
        }
        var mask = (byte) (0xff << (8 - remainingBits));
        return (bytes[wholeBytes] & mask) == (network[wholeBytes] & mask);
    }
}
