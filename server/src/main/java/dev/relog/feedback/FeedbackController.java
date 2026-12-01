package dev.relog.feedback;

import dev.relog.auth.BearerTokenFilter;
import dev.relog.auth.UserAccount;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.data.domain.PageRequest;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/feedback")
public class FeedbackController {
    public record Item(@NotBlank @Size(max = 64) String catalogId,
                       @NotBlank @Pattern(regexp = "helpful|not_helpful|already_using|using|not_using|unmarked|ab_score") String value, // using·not_using·unmarked: 쓰고 있음 표시(2026-11-24)
                       @Pattern(regexp = "generic|personalized|both") String source,
                       @Min(1) @Max(5) Integer abScore, @Min(1) @Max(20) Integer abOrder) {}

    static final int MAX_PER_USER = 5000; // 넘으면 오래된 것부터 지운다
    private final FeedbackRepository repo;

    public FeedbackController(FeedbackRepository repo) { this.repo = repo; }

    @PostMapping
    @Transactional
    public Map<String, Integer> post(@RequestBody List<@Valid Item> items) {
        UserAccount me = BearerTokenFilter.current();
        if (items.size() > 50) throw new IllegalArgumentException("한 번에 50건까지");
        for (Item i : items) {
            FeedbackEntity e = new FeedbackEntity();
            e.user = me; e.catalogId = i.catalogId(); e.value = i.value(); e.source = i.source(); e.abScore = i.abScore(); e.abOrder = i.abOrder();
            repo.save(e);
        }
        repo.deleteAllByIdInBatch(repo.idsNewestFirst(me, PageRequest.of(1, MAX_PER_USER))); // 둘째 쪽 = 한도를 넘은 것
        return Map.of("saved", items.size());
    }

    @GetMapping
    public List<Map<String, Object>> list() {
        UserAccount me = BearerTokenFilter.current();
        return repo.findByUserOrderByCreatedAtAsc(me).stream().map(f -> Map.<String, Object>of(
                "catalogId", f.catalogId, "value", f.value, "source", f.source == null ? "" : f.source,
                "abScore", f.abScore == null ? 0 : f.abScore, "createdAt", f.createdAt.toString())).toList();
    }
}
