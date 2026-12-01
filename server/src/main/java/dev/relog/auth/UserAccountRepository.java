package dev.relog.auth;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.util.Optional;

public interface UserAccountRepository extends JpaRepository<UserAccount, Long> {
    Optional<UserAccount> findByEmail(String email);
    Optional<UserAccount> findByTokenHash(String tokenHash);

    @Modifying @Query("update UserAccount u set u.tokenHash = null, u.tokenExpiresAt = null where u.tokenHash = ?1")
    int clearToken(String tokenHash);

    // 계정 전체를 다시 저장하면 그사이 바뀐 토큰(로그아웃·새 로그인)을 옛 값으로 되돌릴 수 있어 이 값만 바꾼다
    @Modifying @Query("update UserAccount u set u.notifyEnabled = ?2 where u.id = ?1")
    int setNotify(Long id, boolean enabled);
}
