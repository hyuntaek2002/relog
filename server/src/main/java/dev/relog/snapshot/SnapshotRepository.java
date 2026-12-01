package dev.relog.snapshot;

import dev.relog.auth.UserAccount;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.List;
import java.util.Optional;

public interface SnapshotRepository extends JpaRepository<UsageSnapshotEntity, Long> {
    Optional<UsageSnapshotEntity> findByUserAndPeriodStartAndVersionKey(UserAccount user, long periodStart, String versionKey);
    List<UsageSnapshotEntity> findByUserOrderByPeriodStartAsc(UserAccount user);
    void deleteByUser(UserAccount user);
    @Query("select s.id from UsageSnapshotEntity s where s.user = ?1 order by s.updatedAt desc, s.id desc")
    List<Long> idsNewestFirst(UserAccount user, Pageable page);
}
