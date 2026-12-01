package dev.relog.auth;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import java.time.Duration;
import java.util.HashMap;
import java.util.Map;

/**
 * 로그인·가입 시도 횟수 제한. 비밀번호를 확인하기 전에 먼저 세므로 동시에 여러 번 보내도 한도를 넘지 못한다.
 * ponytail: 서버 한 대의 메모리에만 센다(재시작하면 초기화). 서버를 늘리면 Redis 같은 공용 저장소로 옮긴다.
 * 여러 IP로 나눠 시도하는 공격은 막지 못한다. 이메일만으로 막으면 남의 로그인을 일부러 막을 수 있어 쓰지 않는다.
 */
@Component
public class AttemptLimiter {
    private record Slot(int count, long resetAt) {}

    private static final long PURGE_EVERY = Duration.ofMinutes(1).toNanos();
    private final Map<String, Slot> slots = new HashMap<>();
    private long lastPurge = System.nanoTime();

    /** 한 번 센다. 이 기간의 한도를 이미 채웠으면 세지 않고 false. */
    synchronized boolean tryAcquire(String key, int max, Duration window) {
        long now = System.nanoTime();
        if (now - lastPurge > PURGE_EVERY) { // 지난 항목을 치워 메모리가 계속 늘지 않게 한다
            slots.values().removeIf(s -> now - s.resetAt() >= 0);
            lastPurge = now;
        }
        Slot s = slots.get(key);
        if (s == null || now - s.resetAt() >= 0) s = new Slot(0, now + window.toNanos());
        if (s.count() >= max) return false;
        slots.put(key, new Slot(s.count() + 1, s.resetAt()));
        return true;
    }

    /** 센 것을 하나 되돌린다(성공한 로그인은 한도에 넣지 않는다). */
    synchronized void release(String key) {
        slots.computeIfPresent(key, (k, s) -> s.count() <= 1 ? null : new Slot(s.count() - 1, s.resetAt()));
    }

    synchronized void reset(String key) { slots.remove(key); }

    static ResponseStatusException tooMany(Duration window) {
        return new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "시도가 너무 많습니다. " + window.toMinutes() + "분 뒤에 다시 시도해 주세요.");
    }
}
