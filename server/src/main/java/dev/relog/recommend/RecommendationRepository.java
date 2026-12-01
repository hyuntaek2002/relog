package dev.relog.recommend;

import dev.relog.auth.UserAccount;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface RecommendationRepository extends JpaRepository<RecommendationEntity, Long> {
    void deleteByUser(UserAccount user);
    @Query("select r.id from RecommendationEntity r where r.user = ?1 order by r.id desc")
    java.util.List<Long> idsNewestFirst(UserAccount user, Pageable page);
    java.util.Optional<RecommendationEntity> findFirstByUserOrderByIdDesc(UserAccount user);
    java.util.List<RecommendationEntity> findByUserAndRequestIdOrderByIdAsc(UserAccount user, String requestId);
}
