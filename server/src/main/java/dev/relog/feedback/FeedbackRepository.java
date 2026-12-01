package dev.relog.feedback;

import dev.relog.auth.UserAccount;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.List;

public interface FeedbackRepository extends JpaRepository<FeedbackEntity, Long> {
    List<FeedbackEntity> findByUserOrderByCreatedAtAsc(UserAccount user);
    void deleteByUser(UserAccount user);
    @Query("select f.id from FeedbackEntity f where f.user = ?1 order by f.id desc")
    List<Long> idsNewestFirst(UserAccount user, Pageable page);
}
