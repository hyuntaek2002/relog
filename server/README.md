# relog server

Spring Boot 4.0 (Java 21), Spring Security, JPA, MySQL 8. 통계·카탈로그·추천·피드백만 다룬다.
대화 원문·임베딩·플랫폼 계정 정보는 어떤 테이블에도 컬럼이 없다. 요청 DTO도 숫자·열거형·버전 문자열뿐이다.

> 브리핑은 Spring Boot 3이었으나 2026-11 기준 start.spring.io가 4.x만 제공하고 3.5는 OSS 지원이 끝나 4.0 GA 라인을 쓴다. Java 21은 그대로.

## 실행
```bash
# MySQL (Docker Desktop 실행 중이어야 함)
cd server && docker compose up -d
./mvnw spring-boot:run

# MySQL 없이 개발 (H2 파일 DB, server/data/)
./mvnw spring-boot:run -Dspring-boot.run.profiles=dev
```
테스트: `./mvnw test` (H2 메모리 DB, `test` 프로필)

배포(Docker 이미지, 운영용 compose, HTTPS 앞단): [docs/deploy.md](../docs/deploy.md)

## 테이블
user_account · usage_snapshot · restatement_stat · feature_catalog · recommendation · feedback · analysis_record

## API
| 메서드 | 경로 | 인증 | 설명 |
|---|---|---|---|
| POST | /api/auth/register | - | {email, password(8+)} → {token}. 토큰은 해시로만 저장, 한 번만 응답, 7일 뒤 만료. IP마다 1시간 20번까지(넘으면 429) |
| POST | /api/auth/login | - | → {token} (새 토큰 발급, 이전 토큰 무효, 7일 뒤 만료). 15분 동안 같은 IP에서 같은 계정은 5번, 모든 계정을 합쳐 20번 틀리면 429 |
| GET | /api/catalog | - | verified 카탈로그 + catalogVersion (`/catalog/catalog.json` 단일 원본) |
| GET | /api/health | - | 상태 |
| PUT | /api/snapshots | Bearer | 주별 스냅샷 배열 upsert. 키 (user, periodStart, versionKey). 같은 기간 재전송 = 덮어쓰기 |
| GET | /api/snapshots | Bearer | 내 스냅샷 전체 |
| POST | /api/recommendations | Bearer | 집계 스냅샷 + {plan, featuresInUse, mode?} → 처방 0~3개(규칙 rec-0.1.0, 웹과 동일). mode=generic/both면 인기 3개도 |
| POST | /api/feedback | Bearer | [{catalogId, value: helpful/not_helpful/already_using/ab_score, source?, abScore?, abOrder?}] |
| GET | /api/feedback | Bearer | 내 피드백 |
| GET | /api/recommendations | Bearer | 가장 최근 추천 요청의 처방 묶음(뷰어용) |
| GET | /api/trend?recentWeeks=N | Bearer | 이전 기간 대 최근 N주, 대화 종류별 다시 말한 지시 비율 비교 |
| GET | /api/me | Bearer | 계정 요약(알림 수신 여부 포함) |
| PUT | /api/me/notify | Bearer | {enabled} 알림 수신 여부 저장 |
| PUT | /api/me/password | Bearer | {currentPassword, newPassword(8+)} → {token}. 새 토큰 발급, 예전 토큰 무효. 현재 비밀번호는 계정마다 15분에 5번까지 틀릴 수 있음 |
| DELETE | /api/me/token | Bearer | 로그아웃(지금 토큰만 서버에서 무효) |
| DELETE | /api/me | Bearer | 서버 데이터 전부 삭제(스냅샷·통계·추천·피드백·분석 기록·계정) |
| PUT | /api/records | Bearer | 분석 기록 1건 {savedAt, platform, firstAt, lastAt, versionKey, judgeable, high, tokenEstimate, rx[], plugins[]}. (user, platform, lastAt) 같으면 덮어쓰기, 사용자당 100개 |
| GET | /api/records | Bearer | 내 분석 기록 전체(마지막 메시지 시각 순) |
| DELETE | /api/records | Bearer | 내 분석 기록 전부 삭제 |

인증: `Authorization: Bearer rlg_…`. 세션 없음. CORS는 `relog.cors-origins`(localhost:5173, github.io Pages).

시도 횟수는 서버 메모리에서 세고 IP를 DB에 저장하지 않는다. 서버를 다시 시작하면 초기화된다. 실제 IP는 앞단(Caddy)이 붙인 `X-Forwarded-For`에서 읽으므로 8080 포트를 인터넷에 직접 열지 않는다.
저장량은 계정마다 분석 기록 100개, 추천 이력 300개, 주별 집계 2,000개, 피드백 5,000개까지이고, 넘으면 오래된 것부터 지운다.

## 원문 미전송 보장 방식
- 스키마: 텍스트 컬럼은 email, 버전 문자열, 카탈로그 JSON, 열거형뿐.
- 입력 검증: 스냅샷 DTO의 모든 맵 키는 과업 유형 열거형으로 제한(`@Pattern`), 값은 정수. 문자열 필드는 길이 제한.
- 웹의 네트워크 감사 패널(?dev=1)로 동기화 요청 본문에 원문 조각이 없는지 재검증한다.
