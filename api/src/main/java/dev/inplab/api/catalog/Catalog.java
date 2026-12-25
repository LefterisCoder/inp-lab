package dev.inplab.api.catalog;

import java.util.List;
import java.util.Optional;
import java.util.stream.Stream;
import org.springframework.stereotype.Component;

/**
 * The scenarios and throttling profiles the API will accept. This deliberately mirrors
 * the runner's own registry: the API takes scenario names, never URLs, so there is no
 * user-supplied address to guard against yet. The compose smoke test compares this list
 * against {@code node src/cli.ts --catalog} so the two cannot drift apart unnoticed.
 */
@Component
public class Catalog {

    public record Scenario(String name, String title, String expectation) {}

    public record Throttling(String name, String description) {}

    private static final List<Scenario> SCENARIOS = List.of(
            new Scenario("slow-menu", "Menu with an expensive click handler",
                    "High latency blamed on menu.js, plus a shift the metric excludes."),
            new Scenario("fast-menu", "The same menu done well",
                    "Control: low latency, no layout shift."),
            new Scenario("late-shift", "Menu followed by a late advert",
                    "Low latency, but a banner lands after the input window and counts as CLS."));

    /** Every phone on every connection, in the runner's order. */
    private static final List<Throttling> THROTTLING = Stream.of(
                    onEveryConnection("a Nokia G21 (10x CPU slowdown)",
                            "old-phone-slow-4g", "old-phone-good-4g", "old-phone-wifi"),
                    onEveryConnection("a Samsung Galaxy A16 (4x CPU slowdown)",
                            "mobile-slow-4g", "mobile-good-4g", "mobile-cpu-only"),
                    onEveryConnection("an iPhone 18 Pro (no CPU slowdown)",
                            "new-phone-slow-4g", "new-phone-good-4g", "new-phone-wifi"),
                    onEveryConnection("a fast desktop computer (no CPU slowdown)",
                            "desktop-slow-4g", "desktop-good-4g", "none"))
            .flatMap(List::stream)
            .toList();

    private static List<Throttling> onEveryConnection(String like, String slow4g, String good4g, String wifi) {
        var about = "About as fast as " + like + ", on ";
        return List.of(
                new Throttling(slow4g, about + "slow 4G."),
                new Throttling(good4g, about + "good 4G."),
                new Throttling(wifi, about + "fast Wi-Fi."));
    }

    public static final String DEFAULT_THROTTLING = "mobile-slow-4g";
    public static final int DEFAULT_REPEATS = 5;

    public List<Scenario> scenarios() {
        return SCENARIOS;
    }

    public List<Throttling> throttlingProfiles() {
        return THROTTLING;
    }

    public Optional<Scenario> findScenario(String name) {
        return SCENARIOS.stream().filter(scenario -> scenario.name().equals(name)).findFirst();
    }

    public Optional<Throttling> findThrottling(String name) {
        return THROTTLING.stream().filter(profile -> profile.name().equals(name)).findFirst();
    }

    public List<String> scenarioNames() {
        return SCENARIOS.stream().map(Scenario::name).toList();
    }

    public List<String> throttlingNames() {
        return THROTTLING.stream().map(Throttling::name).toList();
    }
}
