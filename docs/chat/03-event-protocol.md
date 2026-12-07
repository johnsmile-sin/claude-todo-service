# 채팅 이벤트 프로토콜 명세 (v2.0, 메모앱 통합)

> 구현: `backend/src/chat/chat-protocol.js` 와 `memo-app/chat-protocol.js` (백엔드는 CommonJS, 프론트는 ES 모듈이라 파일은 다르지만 내보내는 값은 같음, 테스트로 확인). 이벤트명·에러 코드·제한값은 이 상수만 사용한다.

## 1. 공통 규칙
- 이벤트 이름 `도메인:동작`, **C→S** 클라이언트→서버 / **S→C** 서버→클라이언트
- C→S 요청은 ack 콜백으로 결과를 받는다 (`typing:*` 제외)
```js
// 성공 { ok: true, data } / 실패 { ok: false, error: { code, message } }
```
- 시간은 서버 기준 epoch ms. 서버는 모든 payload를 검증하고 실패 시 `INVALID_PAYLOAD`

## 2. 데이터 형태
```js
User    = { uid, name, online }                 // 이메일은 보내지 않음
Member  = { uid, name, online, lastReadSeq, joinedAt }  // room:open 응답. 읽음 표시용 (joinedAt: 팀에 들어온 시각 ms, DM은 0)
Room    = {
  id,                       // 팀: "team:{teamId}", DM: "dm:{작은uid}:{큰uid}"
  type,                     // 'team' | 'dm'
  name,                     // 팀 이름. DM은 상대 이름
  memberIds,                // uid 배열
  lastSeq,                  // 마지막 메시지 번호
  lastMessage,              // { content(앞 50자), senderName, createdAt } | null
  unread                    // 나의 안 읽은 수 (lastSeq - 내 lastReadSeq)
}
Message = {
  id,                       // "{roomId}:{seq}"
  roomId, seq,              // seq: 방마다 1부터 증가, 순서의 기준
  clientMsgId,              // 클라이언트 생성 UUID
  sender: { uid, name },
  content, createdAt
}
```

## 3. 연결 (핸드셰이크)
```js
io(BACKEND_URL, { auth: (cb) => cb({ token: 최신_idToken }) })  // 함수로 넘겨 재연결마다 새 토큰
```
서버:
1. `firebase-admin`으로 토큰 검증 → 실패 시 `connect_error` (`err.data.code`: `AUTH_REQUIRED` | `AUTH_INVALID`)
2. 소켓을 `user:{uid}` 소켓룸에**만** 넣음. 채팅방 단위 소켓룸은 쓰지 않는다
   - 이유: 팀에서 나가거나 내보내져도 이미 연결된 소켓은 방에 남아 계속 메시지를 받고, 새 팀원은 재연결 전까지 받지 못하기 때문
   - 모든 S→C 알림은 보낼 때마다 **현재 멤버 명단**(팀: `teams/{teamId}/members`, DM: `memberIds`)을 읽어 각 멤버의 `user:{uid}`로 보낸다 → 보고 있지 않은 방의 새 메시지도 받아 안 읽은 수 갱신
3. `session:ready` 전송
- `AUTH_INVALID`를 받으면 클라이언트는 토큰을 갱신하고 다시 연결한다. 갱신도 실패하면 로그인 화면으로

## 4. C→S 요청
| 이벤트 | payload | ack data | 에러 |
|---|---|---|---|
| `room:list` | `{}` | `{ rooms: Room[] }` | — |
| `room:open` | `{ roomId }` | `{ room, members: Member[], messages: Message[], hasMore }` (최근 30) | `ROOM_NOT_FOUND`, `NOT_A_MEMBER` |
| `room:history` | `{ roomId, beforeSeq }` | `{ messages, hasMore }` (beforeSeq 이전 30) | `NOT_A_MEMBER` |
| `room:sync` | `{ roomId, afterSeq }` | `{ messages, hasMore }` (afterSeq 이후, 오래된 순 최대 200. 더 남았으면 `hasMore: true`) | `NOT_A_MEMBER` |
| `room:read` | `{ roomId, seq }` | `{}` | `NOT_A_MEMBER` |
| `dm:open` | `{ email }` 또는 `{ uid }` | `{ room }` | `USER_NOT_FOUND`, `CANNOT_DM_SELF` |
| `message:send` | `{ roomId, clientMsgId, content }` | `{ message }` | `NOT_A_MEMBER`, `MESSAGE_EMPTY`, `MESSAGE_TOO_LONG`, `RATE_LIMITED` |
| `typing:start` / `typing:stop` | `{ roomId }` | (없음) | — |

- 팀 방 권한은 **요청마다** `teams/{teamId}/members/{uid}`로 확인 (팀에서 나간 사람 차단)
- `room:read`의 seq는 기존 값보다 클 때만 저장
- `dm:open {email}`: 가입자가 없으면 `USER_NOT_FOUND`. 없는 이메일인지 여부 외의 정보는 주지 않음

## 5. S→C 알림
| 이벤트 | payload | 받는 대상 |
|---|---|---|
| `session:ready` | `{ user, rooms: Room[] }` | 본인 |
| `room:added` | `{ room }` | DM이 새로 생겼을 때 두 사람 |
| `room:updated` | `{ roomId, lastSeq, lastMessage }` | 방 멤버 (현재 명단 기준) |
| `message:new` | `{ message }` | 방 멤버 (현재 명단 기준, 보낸 사람 포함) |
| `presence:update` | `{ uid, online }` | 그 사용자와 방을 함께 쓰는 사람 |
| `typing:update` | `{ roomId, users: [{ uid, name }] }` | 방 멤버 (현재 명단 기준) |
| `read:update` | `{ roomId, uid, lastReadSeq }` | 방 멤버 (현재 명단 기준). 누군가의 읽은 위치가 앞으로 나아갔을 때 |

- "받는 대상"은 모두 각 사람의 `user:{uid}` 소켓룸으로 보낸다 (3장 참고). 팀에서 빠진 사람에게는 보내지 않는다

## 6. 동작 규칙
### 6.1 전송 · 중복 방지 · 순서
1. 클라이언트: `clientMsgId` 생성 → "보내는 중" 표시 → `message:send`
2. 서버: `chatClientIds/{roomId}/{clientMsgId}` 자리를 **트랜잭션으로 먼저 잡는다** (없을 때만 `"pending"` 기록)
   - 이미 seq가 있으면 → 기존 메시지를 ack로 돌려주고 끝 (재전송 중복 방지, 서버 재시작 후에도 유지)
   - 이미 `"pending"`이면 → 같은 메시지가 처리 중이므로 저장하지 않고, 잠시 뒤 seq가 생기면 그 메시지를 ack로 돌려줌
   - 이유: "있는지 확인 → 없으면 저장"을 따로 하면, 첫 요청이 처리되는 동안 들어온 재전송도 "없음"을 보고 두 번 저장된다
3. 자리를 잡았으면 `chatRooms/{roomId}/lastSeq`를 **트랜잭션**으로 +1 → 메시지 저장 → `chatClientIds`에 seq 기록 → `message:new`, `room:updated` → ack
   - 저장 중 실패하면 `"pending"`을 지워 재전송이 가능하게 한다
4. 화면 정렬은 `seq`. 메시지는 `id`로 중복 제거
5. 5초 안에 ack가 없으면 "실패" + 재전송(같은 clientMsgId)

### 6.2 재연결
- 연결이 끊기면 "연결 끊김", 재시도 중 "다시 연결 중"
- 다시 연결되면 열린 방은 `room:sync {afterSeq: 화면의 마지막 seq}`로 놓친 메시지를 받고, 방 목록은 `session:ready`로 새로 받음
- `room:sync`가 `hasMore: true`이면 놓친 메시지가 너무 많은 것이므로, 화면을 비우고 `room:open`으로 최근 30개부터 다시 연다
- 첫 연결이 5초 넘게 걸리면 "서버 깨우는 중" (Render 무료 플랜)

### 6.3 접속 상태
- 마지막 소켓이 끊기고 5초 지나면 offline (새로고침 깜빡임 방지). 접속 상태는 서버 메모리에만 둠

### 6.4 입력 중
- 클라이언트: 최대 2초에 1번 `typing:start`, 3초 입력 없거나 전송 시 `typing:stop`
- 서버: 5초 지나면 자동 해제

### 6.5 안 읽은 수
- 서버: `unread = lastSeq - lastReadSeq` (0 미만이면 0)
- 팀 방에 `lastReadSeq` 기록이 없으면(새 팀원) unread는 0으로 본다. 처음 `room:open`할 때 `lastReadSeq = lastSeq`로 저장한다 → 팀에 들어오자마자 예전 메시지 수백 개가 "안 읽음"으로 보이지 않게
- DM은 처음 생길 때 `lastReadSeq = 0`이므로 기존 규칙 그대로
- 클라이언트: 보고 있는 방에서 새 메시지가 화면에 보이면 `room:read`. 다른 방의 `message:new`는 unread +1
- 메시지를 보낸 사람은 그 메시지까지 읽은 것으로 저장한다

### 6.6 읽음 표시 (2026-12-07 추가)
- 서버: 읽은 위치가 앞으로 나아가면(`room:read`, 팀 방 첫 열기, 메시지 전송) 방 멤버에게 `read:update`
- 클라이언트: 내 메시지마다 "안 읽은 사람 수" = 보낸 사람을 뺀 멤버 중 `lastReadSeq < seq`인 사람 (메시지보다 나중에 팀에 들어온 사람은 제외). 0이면 표시하지 않음
- 계산: `chat-model.js`의 `unreadReaders`

## 7. 저장 구조 (Realtime Database, 서버만 접근)
```
chatRooms/{roomId}/            type, teamId?, memberIds{uid:true}(DM), lastSeq, lastMessage, createdAt
chatMessages/{roomId}/{seq10}  seq를 10자리 0채움 키로 → 키 순서 = 메시지 순서, 페이지 조회 쉬움
                               { clientMsgId, senderId, senderName, content, createdAt }
chatClientIds/{roomId}/{clientMsgId}: seq     중복 방지 색인
userChats/{uid}/{roomId}/      lastReadSeq, (DM만) joinedAt   내 DM 목록 + 읽은 위치
```
- 팀 방 목록은 기존 `userTeams/{uid}`에서 만든다. 팀 이름·팀원은 `teams/{teamId}`에서 읽는다 (기존 `isMember` 재사용)
- DM 이메일 검색은 기존 팀원 추가와 같은 방식: `normalizeEmail` → `auth.getUserByEmail`
- 팀을 삭제하면 기존 팀 삭제 코드(`routes/teams.js`의 한 번에 지우는 patch)에 `chatRooms/team:{teamId}`, `chatMessages/team:{teamId}`, `chatClientIds/team:{teamId}`를 함께 넣어 지운다. 팀원 `userChats/{uid}/team:{teamId}`도 함께 지운다
- 보안 규칙에 위 경로를 넣지 않는다 (= 클라이언트 직접 접근 차단, 기존 팀 데이터와 같은 방식)

## 8. 에러 코드
`INVALID_PAYLOAD`, `AUTH_REQUIRED`, `AUTH_INVALID`, `ROOM_NOT_FOUND`, `NOT_A_MEMBER`, `USER_NOT_FOUND`, `CANNOT_DM_SELF`, `MESSAGE_EMPTY`, `MESSAGE_TOO_LONG`, `RATE_LIMITED`, `SERVER_ERROR`
- 화면에는 코드 대신 한국어 문구로 표시 (예: `NOT_A_MEMBER` → "이 대화방에 참여하고 있지 않아요")

## 9. 제한값
```js
export const LIMITS = {
  MESSAGE_MAX: 1000,
  PAGE_SIZE: 30,
  SYNC_MAX: 200,
  PREVIEW_MAX: 50,
  TYPING_THROTTLE_MS: 2000,
  TYPING_IDLE_MS: 3000,
  TYPING_EXPIRE_MS: 5000,
  OFFLINE_GRACE_MS: 5000,
  ACK_TIMEOUT_MS: 5000,
  WAKE_NOTICE_MS: 5000,
  RATE_LIMIT: { count: 10, perMs: 10000 },
};
```
