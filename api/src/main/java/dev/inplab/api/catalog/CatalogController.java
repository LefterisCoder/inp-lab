package dev.inplab.api.catalog;

import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/scenarios")
public class CatalogController {

    private final Catalog catalog;

    CatalogController(Catalog catalog) {
        this.catalog = catalog;
    }

    public record CatalogResponse(
            List<Catalog.Scenario> scenarios,
            List<Catalog.Throttling> throttling,
            String defaultThrottling,
            int defaultRepeats) {}

    @GetMapping
    public CatalogResponse list() {
        return new CatalogResponse(
                catalog.scenarios(),
                catalog.throttlingProfiles(),
                Catalog.DEFAULT_THROTTLING,
                Catalog.DEFAULT_REPEATS);
    }
}
