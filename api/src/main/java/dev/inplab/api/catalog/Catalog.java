package dev.inplab.api.catalog;

import java.util.List;
import java.util.Optional;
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

    private static final List<Throttling> THROTTLING = List.of(
            new Throttling("mobile-slow-4g", "Lighthouse's mobile preset: 4x CPU slowdown and slow 4G."),
            new Throttling("mobile-cpu-only", "4x CPU slowdown with no network shaping, for comparing handler cost."),
            new Throttling("none", "No throttling: a desktop baseline, far faster than real phones."));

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
