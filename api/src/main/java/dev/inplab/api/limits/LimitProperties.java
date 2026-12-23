package dev.inplab.api.limits;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * @param runsPerDay    how many runs one caller may queue in a day
 * @param runsPerMinute a burst ceiling, so a caller cannot spend the day's allowance at once
 * @param maxQueueDepth how many runs may be waiting before new ones are turned away
 * @param clientKeySecret salt for hashing caller addresses; set this on deployment
 * @param trustedProxies CIDRs whose X-Forwarded-For may be believed. Empty means none,
 *                       because an attacker who can set that header otherwise gets an
 *                       unlimited number of identities.
 */
@ConfigurationProperties(prefix = "inplab.limits")
public record LimitProperties(
        int runsPerDay,
        int runsPerMinute,
        int maxQueueDepth,
        String clientKeySecret,
        List<String> trustedProxies) {}
