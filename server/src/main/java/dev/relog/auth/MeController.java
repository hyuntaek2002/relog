package dev.relog.auth;

import dev.relog.feedback.FeedbackRepository;
import dev.relog.history.AnalysisRecordRepository;
import dev.relog.recommend.RecommendationRepository;
import dev.relog.snapshot.SnapshotRepository;
import dev.relog.snapshot.RestatementStatRepository;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/** 서버 데이터 삭제: 사용자의 스냅샷·통계·추천·피드백·분석 기록·계정을 모두 지운다. */
@RestController
public class MeController {
    private final AuthService auth;
    private final UserAccountRepository users;
    private final SnapshotRepository snapshots;
    private final RestatementStatRepository stats;
    private final RecommendationRepository recommendations;
    private final FeedbackRepository feedback;
    private final AnalysisRecordRepository records;

    public MeController(AuthService auth, UserAccountRepository users, SnapshotRepository snapshots, RestatementStatRepository stats,
                        RecommendationRepository recommendations, FeedbackRepository feedback, AnalysisRecordRepository records) {
        this.auth = auth; this.users = users; this.snapshots = snapshots; this.stats = stats; this.recommendations = recommendations; this.feedback = feedback; this.records = records;
    }

    @GetMapping("/api/me")
    public Map<String, Object> me() {
        UserAccount me = BearerTokenFilter.current();
        return Map.of("email", me.email, "createdAt", me.createdAt.toString(), "snapshots", snapshots.findByUserOrderByPeriodStartAsc(me).size(), "notify", me.notifyEnabled);
    }

    /** 알림 설정 변경. 수신 여부(참/거짓)만 받는다. */
    public record NotifyRequest(boolean enabled) {}

    @PutMapping("/api/me/notify")
    @Transactional
    public Map<String, Boolean> notify(@RequestBody NotifyRequest r) {
        users.setNotify(BearerTokenFilter.current().id, r.enabled());
        return Map.of("notify", r.enabled());
    }

    /** 로그아웃: 지금 쓰는 토큰을 서버에서도 무효로 한다. */
    @DeleteMapping("/api/me/token")
    public Map<String, Boolean> logout(@RequestHeader("Authorization") String header) {
        auth.revoke(BearerTokenFilter.token(header));
        return Map.of("loggedOut", true);
    }

    @DeleteMapping("/api/me")
    @Transactional
    public Map<String, Boolean> delete() {
        UserAccount me = BearerTokenFilter.current();
        stats.deleteBySnapshotUser(me);
        snapshots.deleteByUser(me);
        recommendations.deleteByUser(me);
        feedback.deleteByUser(me);
        records.deleteByUser(me);
        users.delete(me);
        return Map.of("deleted", true);
    }
}
