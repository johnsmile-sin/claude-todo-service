# 채팅 회고 — 배운 원리와 코드 위치 (2026-12-07)

## 원리별로 볼 곳
| 원리 | 한 줄 설명 | 실습 (playground) | 메모앱 |
|---|---|---|---|
| 연결 | HTTP 요청에 `Upgrade: websocket`을 붙여 연결을 바꾸고(101), 그 연결을 계속 연다 | `playground/chat-phase0/server.js` (핸드셰이크 헤더 출력) | `chat-socket.js` `attachChat`, `chat-client.js` `connect` |
| 인증 | 연결할 때 한 번 토큰 확인. 재연결마다 최신 토큰 | — | `chat-socket.js` `createAuthMiddleware`, `chat-client.js`의 `auth: (cb) => …` |
| 브로드캐스트 | 서버가 연결 목록을 돌며 모두에게 보낸다 | `server.js` `broadcast` | `chat-socket.js` `notify` (Socket.IO가 목록 관리) |
| 방 | 보낼 대상을 묶는다. 이 앱은 "지금 멤버 명단 → 각자의 `user:{uid}`" | — | `chat-service.js` `access`, `sendMessage`의 ③ |
| ack | 요청마다 서버가 확인 응답. 없으면 5초 뒤 실패 | — | `chat-socket.js` `handleRequest`, `chat-client.js` `request` |
| 순서(seq) | 방마다 번호를 트랜잭션으로 +1 | P0-2의 "부족한 점" | `chat-store-firebase.js` `appendMessage` ① |
| 중복 방지 | 클라이언트가 만든 ID로 "한 번만 저장" | — | `chat-store-*.js` `reserveClientMsgId`, `chat-model.js` `mergeMessages` |
| 재연결 | 자동 재시도 + 놓친 메시지는 마지막 번호 이후를 다시 받기 | P0-2 (끊기면 끝) | `chat-client.js` `resync`, 서비스 `sync` |
| 끊긴 연결 정리 | ping/pong 하트비트 | `server.js` `heartbeat` | Socket.IO 내장 |
| 접속 상태 | 연결 수를 세고, 0이 된 뒤 5초 기다렸다 오프라인 | 접속자 수 표시 | `chat-service.js` `connect` / `disconnect` |
| 입력 중 | 2초에 한 번 알림, 3초 조용하면 끝, 서버는 5초 뒤 자동 해제 | — | `chat-client.js` `startTyping`, `chat-service.js` `typingStart` |

## 잘 된 점
- 규칙(`chat-service`)이 소켓·DB를 몰라서 메모리 저장소와 가짜 시간으로 대부분을 테스트할 수 있었다
- Firebase 구현은 가짜 Realtime Database로 코드 경로를 실행해 봤다 (`backend/test/helpers/fake-rtdb.js`)
- 계획 단계 검토에서 "팀에서 나간 사람이 계속 메시지를 받는 문제", "동시 재전송 중복" 같은 구멍을 미리 막았다

## 아쉬웠던 점 (다음에 지킬 것)
- 서버 기능을 바꾸고 `/api/health`의 api 번호를 올리는 것을 한 번 빠뜨려 배포 확인이 늦었다 → CLAUDE.md 작업 방식에 추가
- 헤드리스 브라우저로 화면을 확인할 때 창 높이만 줄이면 실제 휴대폰 키보드와 다르게 동작한다 (iPhone은 100dvh가 줄지 않음) → `viewport.js`로 보이는 영역을 직접 재고, 그 값을 흉내 내어 확인

## 아직 확인하지 못한 것
- 실제 Firebase(운영 DB)에서의 트랜잭션·정렬 조회 동작 — 배포 후 두 계정으로 확인 필요 (02 문서 완료 기준)
- 실제 휴대폰에서의 화면(키보드·터치), 실제 와이파이 끊김 → 복구 (재연결 자체는 `chat-e2e` 테스트로 확인)
- 확인 순서: `06-acceptance.md`

## 다음
- 다음 1: ~~상대 읽음 표시~~ (2026-12-07 완료: `read:update`, `unreadReaders`), 이미지
- 다음 2: 할일 댓글 — `todo:{todoId}` 방으로 `chat-client.js` 재사용
- 다음 3: 할일 5초 갱신을 소켓 알림으로 교체
