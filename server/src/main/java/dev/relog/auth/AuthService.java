package dev.relog.auth;

import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Optional;

/** 이메일+비밀번호 → 불투명 API 토큰. 토큰은 해시로만 저장하고, 발급 7일 뒤 만료된다. */
@Service
public class AuthService {
    static final Duration TOKEN_TTL = Duration.ofDays(7);
    static final Duration LOGIN_WINDOW = Duration.ofMinutes(15);
    static final int LOGIN_PER_ACCOUNT = 5; // 같은 IP에서 같은 계정
    static final int LOGIN_PER_IP = 20; // 같은 IP에서 모든 계정
    static final Duration REGISTER_WINDOW = Duration.ofHours(1);
    static final int REGISTER_PER_IP = 20; // 학교처럼 IP를 함께 쓰는 곳을 고려한 값. 실패한 가입도 센다

    private final UserAccountRepository users;
    private final PasswordEncoder encoder;
    private final AttemptLimiter limiter;
    private final SecureRandom random = new SecureRandom();

    public AuthService(UserAccountRepository users, PasswordEncoder encoder, AttemptLimiter limiter) { this.users = users; this.encoder = encoder; this.limiter = limiter; }

    @Transactional
    public String register(String email, String password, String ip) {
        if (!limiter.tryAcquire("register|" + ip, REGISTER_PER_IP, REGISTER_WINDOW)) throw AttemptLimiter.tooMany(REGISTER_WINDOW);
        if (users.findByEmail(email).isPresent()) throw new IllegalArgumentException("이미 등록된 이메일");
        checkLength(password);
        UserAccount u = new UserAccount();
        u.email = email;
        u.passwordHash = encoder.encode(password);
        return issueToken(users.save(u));
    }

    @Transactional
    public String login(String email, String password, String ip) {
        String ipKey = "login|" + ip;
        if (!limiter.tryAcquire(ipKey, LOGIN_PER_IP, LOGIN_WINDOW)) throw AttemptLimiter.tooMany(LOGIN_WINDOW);
        Optional<UserAccount> found = users.findByEmail(email);
        // MySQL은 대소문자가 달라도 같은 이메일로 찾으므로, 있는 계정은 이메일 글자가 아니라 계정 번호로 센다
        String accountKey = ipKey + "|" + found.map(u -> "#" + u.id).orElseGet(() -> email.toLowerCase(Locale.ROOT));
        if (!limiter.tryAcquire(accountKey, LOGIN_PER_ACCOUNT, LOGIN_WINDOW)) {
            limiter.release(ipKey); // 막힌 계정을 계속 시도해도 같은 IP의 다른 사람까지 막지는 않는다
            throw AttemptLimiter.tooMany(LOGIN_WINDOW);
        }
        UserAccount u = found.filter(x -> encoder.matches(password, x.passwordHash))
                .orElseThrow(() -> new IllegalArgumentException("이메일 또는 비밀번호가 맞지 않음"));
        limiter.reset(accountKey);
        limiter.release(ipKey);
        return issueToken(u);
    }

    /** 비밀번호 변경: 현재 비밀번호를 확인하고 새 토큰을 발급한다(예전 토큰은 무효). 현재 비밀번호 대입을 막으려 계정마다 15분에 5번까지 틀릴 수 있다. */
    @Transactional
    public String changePassword(Long userId, String current, String next) {
        String key = "password|#" + userId;
        if (!limiter.tryAcquire(key, LOGIN_PER_ACCOUNT, LOGIN_WINDOW)) throw AttemptLimiter.tooMany(LOGIN_WINDOW);
        UserAccount u = users.findById(userId).orElseThrow(() -> new IllegalStateException("인증 필요"));
        if (!encoder.matches(current, u.passwordHash)) throw new IllegalArgumentException("현재 비밀번호가 맞지 않습니다.");
        limiter.reset(key);
        checkLength(next);
        if (encoder.matches(next, u.passwordHash)) throw new IllegalArgumentException("지금과 다른 비밀번호를 입력해 주세요.");
        u.passwordHash = encoder.encode(next);
        return issueToken(u);
    }

    /** BCrypt는 72바이트까지만 쓴다. 넘으면 영어 예외가 나므로 먼저 막는다 */
    private static void checkLength(String password) {
        if (password.getBytes(StandardCharsets.UTF_8).length > 72) throw new IllegalArgumentException("비밀번호가 너무 깁니다. 영문 72자, 한글 24자 이내로 입력해 주세요.");
    }

    public Optional<UserAccount> byToken(String token) {
        // 만료 시각이 없는 토큰(2026-12-01 이전 발급)도 만료로 본다
        return users.findByTokenHash(sha256(token)).filter(u -> u.tokenExpiresAt != null && Instant.now().isBefore(u.tokenExpiresAt));
    }

    /** 로그아웃: 이 토큰만 무효로 한다. 그사이 새로 로그인했다면 새 토큰은 그대로 둔다. */
    @Transactional
    public void revoke(String token) { users.clearToken(sha256(token)); }

    private String issueToken(UserAccount u) {
        byte[] b = new byte[32];
        random.nextBytes(b);
        String token = "rlg_" + Base64.getUrlEncoder().withoutPadding().encodeToString(b);
        u.tokenHash = sha256(token);
        u.tokenExpiresAt = Instant.now().plus(TOKEN_TTL);
        users.save(u);
        return token;
    }

    static String sha256(String s) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) { throw new IllegalStateException(e); }
    }
}
