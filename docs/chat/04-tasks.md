# 작업 지시서 — 메모앱에 채팅 추가 (Claude Code 진행 순서)

## 사용법
- 저장소 폴더(`claude-todo-service-main`)에서 Claude Code를 열고, 위에서부터 **한 번에 하나씩** 프롬프트를 붙여 넣는다.
- 끝나면 "확인 방법"대로 확인 → 문제없으면 "커밋해줘" → 다음 작업.
- 배포(push)는 C9에서 한 번에. 그 전에는 로컬에서만 확인한다 (운영 데이터 보호).
- 문제가 있으면 본 현상을 그대로 말한다.

## 시작 전 준비
- `CLAUDE.md`와 `docs/chat/` 문서는 이미 폴더에 들어 있다.
- 이 폴더(`Desktop\CESCO\claude-todo-service-main`)는 ZIP으로 받은 것이라 Git 연결이 없다. 내용은 GitHub `main`(커밋 `9b93f34`)과 같다(2026-12-07 확인). 그래서 S0에서 이 폴더를 GitHub 저장소에 연결한다.
- 테스트용 계정 2개를 준비한다 (서로 다른 팀, 그리고 같은 팀 하나). 운영 DB를 쓰므로 테스트 팀 이름에 `[테스트]`를 붙인다.

### [x] S0. Git 연결 (최초 1번)
**프롬프트**
> 이 폴더는 GitHub 저장소 https://github.com/johnsmile-sin/claude-todo-service 의 main을 ZIP으로 받은 것이고 .git이 없어. 파일을 지우거나 덮어쓰지 말고 이 폴더를 그 저장소에 연결해줘 (git init → remote 추가 → fetch → main 브랜치를 origin/main에 맞추되 작업 폴더 파일은 그대로). 연결 뒤 git status로 바뀐 파일이 CLAUDE.md와 docs/chat만인지 확인하고, 그 둘을 "docs: 채팅 기능 계획 문서 추가"로 커밋해줘. push는 하지 마. git이 설치돼 있지 않으면 설치 방법을 알려줘.

**확인**: `git log`에 기존 커밋(`9b93f34` 등)이 보이고, 새 커밋 1개가 맨 위에 있다. 기존 파일이 "수정됨"으로 잡히면 멈추고 알려달라고 한다 (줄바꿈 설정 문제일 수 있음).

---

## Phase 0 — 원리 실습 (배포와 무관)

### [x] P0-1. 에코 서버
> `playground/chat-phase0`에 `ws` 라이브러리만 써서 WebSocket 에코 서버와 HTML 클라이언트를 만들어줘. backend·memo-app과 완전히 분리해서 따로 실행되게 해줘. HTTP 요청과 WebSocket 연결의 차이(핸드셰이크, Upgrade 헤더, 연결 유지)를 주석과 설명으로 알려줘.

**확인**: 보낸 글자가 그대로 돌아온다. 개발자도구 Network → WS 탭에서 프레임이 보인다.

### [x] P0-2. 브로드캐스트
> P0-1을 고쳐서 한 사람의 메시지가 모든 접속자에게 가게 해줘. 서버가 연결 목록을 관리하고 끊긴 연결을 정리하는 방법을 설명하고, 실서비스에 부족한 점(방, 인증, 순서, 중복, 재연결, 저장)을 정리해줘.

**확인**: 탭 두 개에서 서로의 메시지가 보이고, 한 탭을 닫아도 서버가 멈추지 않는다.

---

## 채팅 MVP

### [x] C0-1. 로그인 유지 (토큰 자동 갱신) — 채팅의 전제 조건
> 점검 결과: 로그인 API가 idToken만 저장하고 refreshToken은 버린다. 그래서 로그인 1시간 뒤 첫 요청이 401 → 로그인 화면으로 튕긴다. 채팅은 재연결 때마다 유효한 토큰이 필요하므로 먼저 고친다.

> 로그인·회원가입 응답에 refreshToken을 추가하고 localStorage에 저장해줘. backend에 POST /api/auth/refresh를 만들어 Firebase securetoken API로 새 idToken을 받게 하고, api.js는 401을 받으면 한 번만 갱신 후 재시도, 갱신도 실패하면 지금처럼 로그인 화면으로 보내줘. 로그아웃 시 refreshToken도 지워줘. 동시에 여러 요청이 401을 받아도 갱신은 한 번만 하게 해줘. 테스트도 추가해줘.

**확인**: 테스트 통과. 개발자도구 Application → Local Storage에서 idToken 값을 일부러 망가뜨린 뒤 할일을 저장해도 로그인 화면으로 가지 않고 저장된다.

### [x] C0-2. 사전 점검 (코드 수정 없음)
> docs/chat 문서를 읽고 기존 코드를 점검해서 보고해줘. 코드는 아직 고치지 마. ① app.js·app.html에서 채팅 아이콘과 서랍을 붙일 위치(보드 편집 서랍과 겹치지 않게) ② style.css의 테마 변수 중 채팅에 쓸 것 ③ 5초 목록 갱신과 채팅이 충돌할 부분 ④ 문서와 기존 코드가 충돌하는 부분.

**확인**: 보고서를 읽고 이상한 점이 있으면 문서를 먼저 고친다.

### [x] C1. 프로토콜 상수
> docs/chat/03-event-protocol.md대로 backend/src/chat/chat-protocol.js와 memo-app/chat-protocol.js를 만들어줘(이벤트명, 에러 코드, 한국어 에러 문구, LIMITS, 방 ID 생성·해석 함수, payload 검증 함수). backend는 CommonJS(require), memo-app은 ES 모듈(import)이라 파일 글자는 달라도 되지만, 두 파일이 내보내는 값(이벤트명, 에러 코드, 문구, LIMITS)이 같은지 확인하는 테스트를 추가해줘. 프론트 테스트 파일은 기존처럼 tests/*.test.mjs로 만들어줘.

**확인**: `node --test backend/test/` 와 `node --test tests/` 모두 통과 (기존 테스트 포함).

### [x] C2. 저장소
> chat-store 인터페이스와 메모리 구현, Firebase 구현을 만들어줘. Firebase 구현은 기존 adminDb 대신 admin.database()를 직접 써서 트랜잭션을 사용해줘. 방 정보, seq 트랜잭션 증가, 메시지 저장(10자리 키), 30개 페이지 조회, afterSeq 이후 조회, clientMsgId 중복 색인(트랜잭션으로 "pending" 자리를 먼저 잡는 방식, 03 문서 6.1), lastReadSeq 저장을 포함해줘. 메모리 구현으로 테스트를 작성하고, 트랜잭션이 왜 필요한지 설명해줘.

**확인**: 같은 clientMsgId 두 번 저장 시 메시지 1개, 같은 clientMsgId를 **동시에** 보내도 메시지 1개, 동시에 두 메시지를 저장해도 seq가 겹치지 않는 테스트가 통과한다.

### [x] C3. 서버 연결 · 인증
> backend에 Socket.IO를 붙여줘. index.js의 app.listen이 돌려주는 서버에 붙이고, CORS는 기존 allowedOrigins 배열을 그대로 써줘. 토큰 검증은 firebase-admin.js의 auth.verifyIdToken을 재사용. 핸드셰이크에서 idToken 검증, 소켓은 user:{uid} 소켓룸에만 입장(채팅방 단위 소켓룸은 쓰지 않음, 03 문서 3장), session:ready 전송. /api/health의 api 번호를 올려줘. 그리고 localhost:5500 화면에서 백엔드의 /socket.io/socket.io.esm.min.js를 import로 불러올 수 있는지(CORS 헤더) 확인하고, 막히면 그 파일을 memo-app/vendor/에 복사해서 쓰는 방식으로 바꿔줘.

**확인**: 테스트 통과. 로컬 백엔드 실행 후 잘못된 토큰으로는 연결이 거부된다. 브라우저 콘솔에 socket.io 클라이언트 불러오기 CORS 오류가 없다.

### [x] C4. 방 · 메시지
> chat-service에 room:list, room:open, room:history, room:sync, room:read, message:send를 프로토콜대로 구현해줘. 팀 방은 요청마다 팀원인지 확인하고, rate limit을 넣어줘. 알림(message:new, room:updated)은 그때의 멤버 명단을 읽어 각자의 user:{uid}로 보내줘. 팀 방은 lastReadSeq가 없으면 unread 0, 처음 열 때 lastReadSeq를 lastSeq로 저장(03 문서 6.5). room:sync는 hasMore를 돌려줘. 팀 삭제 시 그 팀의 채팅 데이터도 함께 지우도록 routes/teams.js의 삭제 patch에 추가해줘(03 문서 7장). 메모리 저장소로 테스트해줘.

**확인**: 팀원이 아닌 사용자가 NOT_A_MEMBER를 받는 테스트, 11번째 연속 메시지가 RATE_LIMITED인 테스트, **팀에서 빠진 사람에게 message:new가 가지 않는** 테스트, 새 팀원의 팀 방 unread가 0인 테스트가 통과한다.

### [x] C5. DM · 접속 상태 · 입력 중
> dm:open(이메일 또는 uid — 이메일은 기존 팀원 추가처럼 normalizeEmail + auth.getUserByEmail), room:added, presence:update(5초 유예), typing:start/stop과 자동 만료를 구현해줘. 타이머는 테스트에서 가짜 시간으로 확인해줘.

**확인**: 자기 자신 DM은 CANNOT_DM_SELF, 없는 이메일은 USER_NOT_FOUND. 같은 두 사람은 누가 시작해도 같은 방 ID.

### [x] C6. chat-client (재사용 SDK)
> memo-app/chat-client.js를 만들어줘. DOM을 쓰지 않고 connect, listRooms, openRoom, loadHistory, sendMessage, markRead, openDm, startTyping/stopTyping과 on/off 이벤트를 제공해줘. auth는 함수로 넘겨 재연결마다 새 토큰을 쓰고, AUTH_INVALID면 토큰 갱신 후 재연결, ack 5초 타임아웃, 재연결 후 열린 방 room:sync(hasMore면 방을 다시 열기), 연결 상태(connected/disconnected/reconnecting/waking) 이벤트를 넣어줘. 순수 계산은 chat-model.js로 분리하고 테스트해줘. 다른 앱에서 쓰는 예시를 docs/chat/chat-client.md에 적어줘.

**확인**: tests/ 통과. 예시 문서가 10줄 안팎으로 이해된다.

### [x] C7. 채팅 화면
> memo-app/chat-view.js로 채팅 화면을 만들어줘. 헤더에 채팅 아이콘 + 안 읽은 수 배지(icons.js에 아이콘 추가), 데스크톱은 오른쪽 서랍, 모바일은 전체 화면. 방 목록(마지막 메시지·안 읽은 수), 대화 화면(날짜 구분선, 내 메시지 오른쪽, 보내는 중/실패+재전송, 위로 스크롤 시 이전 메시지), 입력창(Enter 전송, Shift+Enter 줄바꿈), 입력 중 표시, 연결 상태, 이메일로 DM 시작. 메시지는 textContent로만 렌더링. 배경 테마 두 가지와 대비 4.5:1, 화면 낭독 이름을 지켜줘. app.js에는 초기화 몇 줄만 추가해줘.

**확인**: 로컬(localhost:5500 + 로컬 백엔드)에서 데스크톱·모바일 크기 모두 화면이 깨지지 않는다.

### [x] C8. 통합 점검
> docs/chat/02-mvp-scope.md의 완료 기준 7개를 점검하는 순서를 만들어줘. 자동화 가능한 건 테스트로 추가하고, 내가 직접 할 일은 단계별로 알려줘. 발견한 문제는 고쳐줘.

**확인**: 계정 2개(일반 창 + 시크릿 창)로 완료 기준 7개 통과. 기존 할일 기능도 정상.

### [x] C9. 배포
> 배포 전 점검(테스트 전체, api.js BASE_URL 원복, 비밀값 미포함)을 하고 커밋·push 해줘. 배포 후 /api/health 번호와 채팅 연결을 확인하는 방법을 알려줘.

**확인**: Vercel 화면에서 채팅 아이콘이 보이고, 운영 환경에서 두 계정이 대화된다.

### [x] C10. 문서 · 회고
> README에 채팅 기능, 이벤트 흐름(mermaid), 저장 구조, 문제 해결 항목을 추가해줘. docs/chat/05-retrospective.md에 배운 채팅 원리(연결, 브로드캐스트, 방, ack, seq, 중복 방지, 재연결, presence)를 어느 파일에서 볼 수 있는지 정리해줘.

---

## C10 이후 추가 작업 (2026-12-07, 모두 배포)
- [x] 앱 이름 변경: MY TODO → 송아지 To do 앱 (`2a14493`)
- [x] 다음 1 중 **상대 읽음 표시** (`103309d`, api 9)
- [x] 왼쪽 목록 폭, 휴대폰 키보드 대응 `viewport.js` (`7bed744`)
- [x] 목록·보드 필터 메뉴 통일 (`93c7285`)
- [ ] 실제 계정·휴대폰으로 확인 — `06-acceptance.md`

## 다음 단계
- 다음 1: ~~상대 읽음 표시~~ (완료), 이미지 전송
- 다음 2: 할일 댓글·멘션 (`todo:{todoId}` 방으로 chat-client 재사용)
- 다음 3: 할일 5초 갱신 → 소켓 알림
