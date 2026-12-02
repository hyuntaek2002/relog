package dev.relog.auth;

import dev.relog.feedback.FeedbackEntity;
import dev.relog.feedback.FeedbackRepository;
import dev.relog.recommend.RecommendationEntity;
import dev.relog.recommend.RecommendationRepository;
import dev.relog.snapshot.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

/** 시도 횟수 제한, 토큰 만료·로그아웃, 계정별 저장량 제한, 다른 계정 기록 분리. 테스트마다 새 IP와 새 계정을 쓴다. */
@SpringBootTest
@ActiveProfiles("test")
class AccountProtectionTest {
    private static final String PW = "test-password-1";
    private static int nextIp = 1;

    @Autowired WebApplicationContext ctx;
    @Autowired AuthService authService;
    @Autowired UserAccountRepository users;
    @Autowired FeedbackRepository feedback;
    @Autowired RecommendationRepository recommendations;
    @Autowired SnapshotRepository snapshots;
    @Autowired RestatementStatRepository stats;
    MockMvc mvc;
    String ip;
    String email;

    @BeforeEach
    void setUp() {
        mvc = MockMvcBuilders.webAppContextSetup(ctx).apply(springSecurity()).build();
        ip = "203.0.113." + nextIp++;
        email = newEmail();
    }

    static String newEmail() { return "t-" + UUID.randomUUID() + "@example.com"; }

    int auth(String path, String mail, String pw, String from) throws Exception {
        return authRes(path, mail, pw, from).getStatus();
    }

    org.springframework.mock.web.MockHttpServletResponse authRes(String path, String mail, String pw, String from) throws Exception {
        return mvc.perform(post("/api/auth/" + path).contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"" + mail + "\",\"password\":\"" + pw + "\"}")
                .with(r -> { r.setRemoteAddr(from); return r; })).andReturn().getResponse();
    }

    String token(String path, String mail) throws Exception {
        var res = authRes(path, mail, PW, ip);
        assertEquals(200, res.getStatus());
        return res.getContentAsString().replaceAll(".*\"token\":\"([^\"]+)\".*", "$1");
    }

    org.springframework.mock.web.MockHttpServletResponse call(MockHttpServletRequestBuilder b, String token, String body) throws Exception {
        b.header("Authorization", "Bearer " + token);
        if (body != null) b.contentType(MediaType.APPLICATION_JSON).content(body);
        return mvc.perform(b).andReturn().getResponse();
    }

    // ── 시도 횟수 제한 ──
    @Test
    void 같은_계정은_5번_틀리면_맞는_비밀번호도_막고_다른_IP는_막지_않는다() throws Exception {
        token("register", email);
        for (int i = 0; i < AuthService.LOGIN_PER_ACCOUNT; i++) assertEquals(400, auth("login", email, "wrong-password", ip));
        var blocked = authRes("login", email, PW, ip);
        assertEquals(429, blocked.getStatus());
        assertTrue(new String(blocked.getContentAsByteArray(), java.nio.charset.StandardCharsets.UTF_8).contains("15분 뒤에 다시 시도해 주세요"));
        assertEquals(200, auth("login", email, PW, "198.51.100.7"));
    }

    @Test
    void 성공하면_틀린_횟수가_초기화되고_성공한_로그인은_세지_않는다() throws Exception {
        token("register", email);
        for (int i = 0; i < AuthService.LOGIN_PER_ACCOUNT - 1; i++) assertEquals(400, auth("login", email, "wrong-password", ip));
        for (int i = 0; i < AuthService.LOGIN_PER_IP + 5; i++) assertEquals(200, auth("login", email, PW, ip));
        for (int i = 0; i < AuthService.LOGIN_PER_ACCOUNT; i++) assertEquals(400, auth("login", email, "wrong-password", ip));
        assertEquals(429, auth("login", email, PW, ip));
    }

    @Test
    void 계정을_바꿔_가며_시도해도_IP_한도에서_막고_막힌_계정_재시도는_IP_한도를_쓰지_않는다() throws Exception {
        for (int i = 0; i < 40; i++) auth("login", email, "wrong-password", ip); // 5번만 센다
        int allowed = 0;
        for (int i = 0; i < 40; i++) if (auth("login", newEmail(), "wrong-password", ip) == 400) allowed++;
        assertEquals(AuthService.LOGIN_PER_IP - AuthService.LOGIN_PER_ACCOUNT, allowed);
    }

    @Test
    void 가입은_IP마다_제한하고_이미_있는_이메일로_한_시도도_센다() throws Exception {
        token("register", email);
        for (int i = 1; i < AuthService.REGISTER_PER_IP; i++) assertEquals(400, auth("register", email, PW, ip));
        assertEquals(429, auth("register", newEmail(), PW, ip));
        assertEquals(200, auth("register", newEmail(), PW, "198.51.100.8"));
    }

    @Test
    void 동시에_보내도_한도를_넘지_않고_기간이_지나면_다시_된다() throws Exception {
        AttemptLimiter l = new AttemptLimiter();
        try (var pool = Executors.newFixedThreadPool(16)) {
            List<Callable<Boolean>> jobs = new ArrayList<>();
            for (int i = 0; i < 200; i++) jobs.add(() -> l.tryAcquire("k", 5, Duration.ofMinutes(1)));
            int ok = 0;
            for (var f : pool.invokeAll(jobs)) if (f.get()) ok++;
            assertEquals(5, ok);
        }
        assertTrue(l.tryAcquire("short", 1, Duration.ofMillis(200)));
        assertFalse(l.tryAcquire("short", 1, Duration.ofMillis(200)));
        Thread.sleep(250);
        assertTrue(l.tryAcquire("short", 1, Duration.ofMillis(200)));
    }

    // ── 토큰 ──
    @Test
    void 토큰은_7일짜리이고_만료됐거나_만료_시각이_없으면_거절한다() throws Exception {
        String t = token("register", email);
        assertEquals(200, call(get("/api/me"), t, null).getStatus());
        UserAccount u = users.findByEmail(email).orElseThrow();
        long left = Duration.between(Instant.now(), u.tokenExpiresAt).toMinutes();
        assertTrue(left > 7 * 24 * 60 - 5 && left <= 7 * 24 * 60, "남은 시간(분): " + left);

        u.tokenExpiresAt = Instant.now().minusSeconds(1);
        users.save(u);
        assertEquals(401, call(get("/api/me"), t, null).getStatus());
        u.tokenExpiresAt = null; // 만료가 없던 때 발급한 토큰
        users.save(u);
        assertEquals(401, call(get("/api/me"), t, null).getStatus());
        assertEquals(200, call(get("/api/me"), token("login", email), null).getStatus());
    }

    @Test
    void 로그아웃하면_서버에서도_무효가_되고_새_토큰은_그대로다() throws Exception {
        String old = token("register", email);
        assertEquals(200, call(put("/api/me/notify"), old, "{\"enabled\":true}").getStatus()); // 알림 저장이 토큰을 건드리지 않는다
        assertEquals(200, call(delete("/api/me/token"), old, null).getStatus());
        assertEquals(401, call(get("/api/me"), old, null).getStatus());
        assertEquals(401, call(delete("/api/me/token"), old, null).getStatus());
        String fresh = token("login", email);
        authService.revoke(old); // 늦게 도착한 옛 로그아웃
        var me = call(get("/api/me"), fresh, null);
        assertEquals(200, me.getStatus());
        assertTrue(me.getContentAsString().contains("\"notify\":true"));
    }

    // ── 비밀번호 변경 ──
    static String pwBody(String cur, String next) { return "{\"currentPassword\":\"" + cur + "\",\"newPassword\":\"" + next + "\"}"; }
    static String body(org.springframework.mock.web.MockHttpServletResponse r) throws Exception { return new String(r.getContentAsByteArray(), java.nio.charset.StandardCharsets.UTF_8); }

    @Test
    void 비밀번호를_바꾸면_새_비밀번호와_새_토큰만_쓸_수_있다() throws Exception {
        String old = token("register", email);
        var res = call(put("/api/me/password"), old, pwBody(PW, "new-password-2"));
        assertEquals(200, res.getStatus());
        String fresh = res.getContentAsString().replaceAll(".*\"token\":\"([^\"]+)\".*", "$1");
        assertEquals(401, call(get("/api/me"), old, null).getStatus());
        assertEquals(200, call(get("/api/me"), fresh, null).getStatus());
        assertEquals(400, auth("login", email, PW, "198.51.100.9"));
        assertEquals(200, auth("login", email, "new-password-2", "198.51.100.9"));
    }

    @Test
    void 비밀번호_변경은_현재_비밀번호가_맞아야_하고_5번_틀리면_막는다() throws Exception {
        String t = token("register", email);
        var wrong = call(put("/api/me/password"), t, pwBody("wrong-password", "new-password-2"));
        assertEquals(400, wrong.getStatus()); // 401이면 웹이 로그아웃시키므로 400이어야 한다
        assertTrue(body(wrong).contains("현재 비밀번호가 맞지 않습니다"));
        assertTrue(body(call(put("/api/me/password"), t, pwBody(PW, PW))).contains("지금과 다른 비밀번호"));
        // 현재 비밀번호가 맞으면(위 요청) 틀린 횟수가 초기화되므로, 그 뒤로 5번을 틀린다
        for (int i = 0; i < AuthService.LOGIN_PER_ACCOUNT; i++) assertEquals(400, call(put("/api/me/password"), t, pwBody("wrong-password", "new-password-2")).getStatus());
        assertEquals(429, call(put("/api/me/password"), t, pwBody(PW, "new-password-2")).getStatus());
        assertEquals(400, call(put("/api/me/password"), token("register", newEmail()), pwBody(PW, "short")).getStatus()); // 다른 계정은 막히지 않음, 8자 미만은 400
        assertEquals(401, mvc.perform(put("/api/me/password").contentType(MediaType.APPLICATION_JSON).content(pwBody(PW, "new-password-2"))).andReturn().getResponse().getStatus());
    }

    @Test
    void 바이트_72를_넘는_비밀번호는_한국어_안내와_함께_거절한다() throws Exception {
        String longPw = "가".repeat(25); // 75바이트
        var r = authRes("register", email, longPw, ip);
        assertEquals(400, r.getStatus());
        assertTrue(body(r).contains("한글 24자 이내"));
        String t = token("register", email);
        assertTrue(body(call(put("/api/me/password"), t, pwBody(PW, longPw))).contains("한글 24자 이내"));
        assertEquals(200, call(put("/api/me/password"), t, pwBody(PW, "가".repeat(24))).getStatus());
    }

    // ── 계정 분리와 저장량 ──
    @Test
    void 다른_계정의_기록은_보거나_지울_수_없다() throws Exception {
        String a = token("register", email), b = token("register", newEmail());
        String rec = "{\"savedAt\":1,\"platform\":\"chatgpt\",\"firstAt\":1,\"lastAt\":2,\"versionKey\":\"v\",\"rx\":[],\"plugins\":[\"OnlyA\"]}";
        assertEquals(200, call(put("/api/records"), a, rec).getStatus());
        assertEquals(200, call(post("/api/feedback"), a, "[{\"catalogId\":\"only-a\",\"value\":\"helpful\"}]").getStatus());
        assertEquals("[]", call(get("/api/records"), b, null).getContentAsString());
        assertEquals("[]", call(get("/api/feedback"), b, null).getContentAsString());
        assertEquals(200, call(delete("/api/records"), b, null).getStatus());
        assertEquals(200, call(delete("/api/me"), b, null).getStatus());
        assertTrue(call(get("/api/records"), a, null).getContentAsString().contains("OnlyA"));
        assertTrue(call(get("/api/feedback"), a, null).getContentAsString().contains("only-a"));
    }

    @Test
    void 피드백은_5000개를_넘으면_오래된_것부터_지우고_다른_계정은_그대로다() throws Exception {
        String t = token("register", email), other = token("register", newEmail());
        assertEquals(200, call(post("/api/feedback"), other, "[{\"catalogId\":\"other\",\"value\":\"using\"}]").getStatus());
        UserAccount u = users.findByEmail(email).orElseThrow();
        List<FeedbackEntity> rows = new ArrayList<>();
        for (int i = 0; i < 5000; i++) {
            FeedbackEntity f = new FeedbackEntity();
            f.user = u; f.catalogId = "old-" + i; f.value = "using";
            rows.add(f);
        }
        feedback.saveAll(rows);
        assertEquals(200, call(post("/api/feedback"), t, "[{\"catalogId\":\"new-1\",\"value\":\"using\"},{\"catalogId\":\"new-2\",\"value\":\"using\"}]").getStatus());
        List<String> left = feedback.findByUserOrderByCreatedAtAsc(u).stream().map(f -> f.catalogId).toList();
        assertEquals(5000, left.size());
        assertTrue(left.containsAll(List.of("new-1", "new-2", "old-2", "old-4999")));
        assertFalse(left.contains("old-0") || left.contains("old-1"));
        assertTrue(call(get("/api/feedback"), other, null).getContentAsString().contains("other"));
    }

    @Test
    void 추천_이력은_300개까지_남고_방금_받은_추천은_지워지지_않는다() throws Exception {
        String t = token("register", email);
        UserAccount u = users.findByEmail(email).orElseThrow();
        List<RecommendationEntity> rows = new ArrayList<>();
        for (int i = 0; i < 310; i++) {
            RecommendationEntity r = new RecommendationEntity();
            r.user = u; r.catalogId = "old-" + i; r.grade = "A"; r.ruleVersion = "t"; r.catalogVersion = "t"; r.requestId = "old";
            rows.add(r);
        }
        recommendations.saveAll(rows);
        String body = "{\"platform\":\"chatgpt\",\"taskShare\":{\"coding\":0.9},\"userTurnCount\":300,\"conversationCount\":40,\"longConversationShare\":0.6,"
                + "\"avgTurnsPerConversation\":20,\"codeShare\":0.8,\"answer\":{\"avgTokens\":800,\"ratio\":8},\"plan\":\"plus\",\"featuresInUse\":[],\"mode\":\"personalized\"}";
        var res = call(post("/api/recommendations"), t, body);
        assertEquals(200, res.getStatus());
        int made = res.getContentAsString().split("\"catalogId\"", -1).length - 1;
        assertTrue(made > 0, "추천이 나와야 확인할 수 있음");
        assertEquals(300, recommendations.idsNewestFirst(u, org.springframework.data.domain.Pageable.unpaged()).size());
        var last = recommendations.findFirstByUserOrderByIdDesc(u).orElseThrow();
        assertEquals(made, recommendations.findByUserAndRequestIdOrderByIdAsc(u, last.requestId).size());
    }

    @Test
    void 집계는_2000주를_넘으면_가장_오래전에_보낸_것부터_딸린_통계와_함께_지운다() throws Exception {
        String t = token("register", email);
        UserAccount u = users.findByEmail(email).orElseThrow();
        List<UsageSnapshotEntity> rows = new ArrayList<>();
        for (int i = 0; i < 2000; i++) {
            UsageSnapshotEntity s = new UsageSnapshotEntity();
            s.user = u; s.platform = "chatgpt"; s.periodStart = i + 1; s.periodEnd = i + 2; s.versionKey = "old";
            s.updatedAt = Instant.parse("2026-01-01T00:00:00Z").plusSeconds(i);
            rows.add(s);
        }
        snapshots.saveAll(rows);
        RestatementStatEntity st = new RestatementStatEntity();
        st.snapshot = rows.get(0); // 지워질 주에 딸린 예전 통계
        stats.save(st);
        String week = "{\"platform\":\"chatgpt\",\"periodStart\":%d,\"periodEnd\":%d,\"analysisVersion\":{\"parserVersion\":\"p\",\"normalizerVersion\":\"n\",\"modelVersion\":\"m\","
                + "\"classifierVersion\":\"c\",\"detectorVersion\":\"d\",\"catalogVersion\":\"k\",\"recommendationRuleVersion\":\"r\"},\"userTurnCount\":1,\"okCount\":1,\"judgeable\":0,"
                + "\"conversationCount\":1,\"longConversationCount\":0,\"codeCount\":0,\"taskCounts\":{},\"hourHistogram\":[" + "0,".repeat(23) + "0]}";
        var res = call(put("/api/snapshots"), t, "[" + week.formatted(1L, 2L) + "," + week.formatted(5L, 6L) + "]");
        assertEquals(200, res.getStatus(), res.getContentAsString());
        var left = snapshots.findByUserOrderByPeriodStartAsc(u);
        assertEquals(2000, left.size());
        assertEquals(2, left.stream().filter(s -> !s.versionKey.equals("old")).count());
        assertFalse(left.stream().anyMatch(s -> s.versionKey.equals("old") && s.periodStart <= 2));
        assertTrue(stats.findById(st.id).isEmpty());
    }
}
