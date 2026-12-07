# 송아지 To do 앱 — 할일 관리 앱

체크만 하는 할일 앱에서 **진행을 관리하는 앱**으로 확장한 웹 서비스입니다.
상태 단계, D-day, 하위 할일, 칸반 보드, 반복 할일, 주간 리포트, 팀 공유, **팀 채팅·1:1 대화**까지 지원합니다.

- 프론트엔드: https://memo-app-nu-eight.vercel.app (Vercel)
- 백엔드: https://claude-todo-service.onrender.com (Render)
- 데이터: Firebase Authentication + Realtime Database

> 최종 갱신: 2026-12-07 — 채팅(팀 채팅방·DM·읽음 표시, Socket.IO), 로그인 유지(토큰 자동 갱신), 앱 이름 변경(MY TODO → 송아지 To do 앱), 휴대폰 키보드 대응·목록 폭·필터 메뉴 통일. 계획·명세는 [docs/chat/](../docs/chat/), 오늘 기록은 [작업 기록 (2026-12-07)](#작업-기록-2026-12-07)

---

## 목차

1. [주요 기능](#주요-기능)
2. [시스템 구조](#시스템-구조)
3. [채팅 이벤트 흐름](#채팅-이벤트-흐름)
4. [API 엔드포인트](#api-엔드포인트)
5. [데이터 구조](#데이터-구조)
6. [파일 구조](#파일-구조)
7. [설정 (Firebase · Render)](#설정)
8. [테스트](#테스트)
9. [배포](#배포)
10. [로컬 실행](#로컬-실행)
11. [문제 해결](#문제-해결)
12. [로드맵 진행 현황](#로드맵-진행-현황)
13. [작업 기록 (2026-12-03)](#작업-기록-2026-12-03)
14. [작업 기록 (2026-12-04)](#작업-기록-2026-12-04)
15. [작업 기록 (2026-12-07)](#작업-기록-2026-12-07)

---

## 주요 기능

### 인증
| 기능 | 설명 |
|------|------|
| 회원가입 | 소속·이름·아이디(이메일)·비밀번호 |
| 로그인 | 이메일 + 비밀번호. 틀리면 "아이디 또는 비밀번호가 틀렸습니다" 안내 |
| 로그인 유지 | 출입증(idToken)이 1시간 뒤 만료되면 refreshToken으로 자동 갱신 후 같은 요청을 한 번 더 보냄. 동시에 여러 요청이 만료돼도 갱신은 한 번. 갱신도 실패하면 로그인 화면 |
| 비밀번호 찾기 | 가입 이메일로 재설정 링크 발송 |

### 할일 작성
| 기능 | 설명 |
|------|------|
| 새 할일 | 첫 입력이 있을 때 저장. 비운 채 나가면 자동 삭제, 제목이 없으면 메모 첫 줄로 채움 |
| 자동 저장 | 입력 후 0.4초 모아서 저장. 저장 대상을 고정해 다른 할일로 옮겨도 엉뚱한 곳에 저장되지 않음 |
| 상태 단계 | 대기 / 진행 / 보류 / 완료. 완료 시각을 기록(주간 리포트에 사용) |
| 완료 체크 해제 | 완료 직전 상태(진행·보류)로 돌아감. 기억된 상태가 없으면 대기 (상태 버튼은 고른 상태로 바로 변경) |
| 마감일 · D-day | `D-3`, `D-Day`, `3일 지남`. 색 규칙: 지남=빨강 / 오늘=노랑 / 1~3일=주황 / 이후=회색 / 완료=초록 |
| 반복 | 매일 / 평일 / 매주 / 2주마다 / 매월. 완료하면 서버가 다음 회차 자동 생성(마감일 기준, 월말 보정) |
| 하위 할일 | 체크리스트 + 진행률 막대. Enter로 추가, 빈 항목 Backspace로 삭제 |
| 메모에서 가져오기 | 메모의 번호·글머리·체크박스 목록을 하위 할일로 변환 |
| 프로젝트 · 태그 | 프로젝트 1개 + 태그 최대 10개. 기존 이름 자동완성 |
| 중요 | 별 아이콘으로 표시, 목록 위쪽 정렬 |
| 편집 화면 속성 | 상태·일정 / 프로젝트·태그를 2열로 배치 (보드 서랍·모바일처럼 좁으면 1열) |

### 목록 · 보기
| 기능 | 설명 |
|------|------|
| 스마트 필터 | 한 줄 세그먼트: 전체 / (팀) 내 담당 / 중요 / 오늘 / 이번 주(월~일) / 지연. 개수는 '오늘'·'지연'(빨강)에만 표시. 목록·보드가 같은 모양·같은 버튼(전환해도 메뉴가 움직이지 않음). 완료된 일은 목록의 '완료됨' 칸·보드의 '완료' 열에서 |
| 보기 범위 | 사이드바 위 작은 칩 "보기 범위: 내 할일 ▾" (팀 공간 전환) |
| 프로젝트 · 태그로 묶어 보기 | 프로젝트 칩, 카드의 #태그 클릭 |
| 검색 | 제목·메모·하위 할일·프로젝트·태그. `#태그`로 검색하면 태그만 |
| 정렬 | 대기·진행 → 보류 → 완료, 그 안에서 중요 → 마감일 → 최근 생성 |
| 카드 | 1줄 제목(+중요 별), 2줄 메타: 담당 · 상태 · D-day · 하위 할일 `2/5` · 반복 · 프로젝트 · #태그 (있는 것만) |
| 카드 ⋯ 메뉴 | 상태 변경(대기/진행/보류/완료) · 중요 표시 · 휴지통. 끌어다 놓기를 못 쓰는 터치·키보드 사용자용 (방향키로 이동) |
| 완료됨 섹션 | 완료 항목은 하단 접이식 섹션(접힘 상태 기억) |
| 칸반 보드 | '목록 / 보드' 전환. 4열 사이를 끌어다 놓거나 카드 ⋯ 메뉴로 상태 변경, 편집은 오른쪽 서랍. 모바일은 열을 가로로 넘겨 보기 |
| 상단 요약 | `N개 남음 · 지연 · 진행 · 보류 · 중요` |

### 삭제 · 되돌리기
| 기능 | 설명 |
|------|------|
| 휴지통 | 편집 화면·카드의 '⋯' 메뉴 → 휴지통으로 이동 + "되돌리기" 알림. 30일 보관 후 자동 정리 |
| 휴지통 열기 | 필터가 아니라 목록 아래 '휴지통 N' 버튼 (목록 보기에서만) |
| 영구 삭제 | 휴지통에서만, 확인 창을 거침 |
| Ctrl+Z | 입력창 밖에서 마지막 변경(상태 변경·완료 해제·휴지통 이동·담당자 변경) 되돌리기 |

### 리포트 · 알림
| 기능 | 설명 |
|------|------|
| 주간 리포트 | 이번 주 완료(지난주 대비), 마감 달성률(이번 주가 마감인 일 중 끝낸 비율), 제때 완료율(이번 주에 끝낸 일 중 마감일 안에 끝낸 비율), 연속 달성일, 요일별·최근 8주 막대 차트. 표는 '표로 보기'로 펼침 |
| 리포트 집계 기준 | 완료 시각 기록 시작(2026-12-03 13:30 KST) 이전 완료는 완료일을 알 수 없어 제외하고 개수만 안내. 아직 오지 않은 날은 0 대신 '—' |
| 마감 알림 | 마감 전날·당일·지연을 할일마다 하루 한 번. **앱이 열려 있을 때만** 동작 |

### 화면 · 계정
| 기능 | 설명 |
|------|------|
| 헤더 | 로고 · 알림 아이콘 · 리포트 아이콘 · 아바타+이름 (이메일은 화면에 노출하지 않음) |
| 계정 메뉴 | 이름·소속·이메일 확인, 배경 테마, 로그아웃 |
| 배경 테마 | **그라데이션(기본)** / **차분한**(중립 회색 배경, 브랜드 색은 버튼·선택 상태에만). 기기에 기억 |
| 아이콘 | 한 가지 SVG 아이콘 세트(`icons.js`, 선 굵기 2·24 격자). 이모지·텍스트 기호는 쓰지 않음 |

### 팀 공간 (3차)
| 기능 | 설명 |
|------|------|
| 공간 전환 | "보기 범위" 칩: 내 할일 / 팀: 이름 / 팀 만들기·관리… |
| 팀 관리 | 팀 만들기, 가입자 이메일로 팀원 추가(팀장), 내보내기·나가기, 이름 변경, 팀 삭제 |
| 담당자 | 팀 할일마다 담당자 지정, 카드에 표시, '내 담당' 필터 |
| 공개 범위 | 개인 할일은 팀원에게 보이지 않음. 팀 공간의 알림은 나에게 배정된 할일만 |

### 채팅
| 기능 | 설명 |
|------|------|
| 열기 | 헤더의 말풍선 아이콘 (안 읽은 수 배지). 데스크탑은 오른쪽 서랍, 모바일은 전체 화면. Esc: 대화 → 목록 → 닫기 |
| 팀 채팅방 | 팀마다 1개, 팀원이면 자동으로 목록에 보임. 팀에서 나가거나 내보내지면 바로 읽기·쓰기·알림 모두 끊김 |
| 1:1 대화(DM) | 가입자의 **이메일을 정확히 입력**해 시작 (가입자 목록은 보여 주지 않음). 같은 두 사람은 항상 같은 방 |
| 방 목록 | 마지막 메시지 순, 미리보기, 안 읽은 수 (서버에 저장 → 다른 기기에서도 같음). 새 팀원은 예전 메시지를 안 읽음으로 세지 않음 |
| 메시지 | 텍스트 1000자, 줄바꿈(Shift+Enter), Enter 전송. 날짜 구분선 `12월 7일 (월)`. 최근 30개, 위로 스크롤하면 30개씩 더 |
| 전송 상태 | 보내는 중 → 전송됨, 실패하면 "다시 보내기" (같은 메시지는 서버에 한 번만 저장) |
| 읽음 표시 | 내 메시지 옆 숫자 = 아직 읽지 않은 사람 수. 상대가 읽으면 바로 줄거나 사라짐 (팀 방은 메시지 뒤에 들어온 사람 제외) |
| 실시간 | 입력 중 표시, 접속 상태(DM: 접속 중/오프라인, 팀: N명 접속 중), 연결 상태(연결 끊김 / 다시 연결 중 / 서버 깨우는 중) |
| 재연결 | 와이파이가 끊겼다 돌아오면 자동 재연결 후 놓친 메시지를 채움 |
| 보안 | 메시지는 글자 그대로만 표시(HTML 해석 안 함), 보낸 사람은 서버가 로그인 정보로 채움, 도배 제한 10초에 10개 |
| 제외 | 이미지(다음 1), 할일 댓글·멘션(다음 2), 메시지 수정·삭제, 앱을 닫아도 오는 푸시 알림 |

### 공통
- 화면 먼저 반영 → 서버 저장 → 실패 시 원래대로 되돌리고 알림 표시
- 5초마다 목록 갱신. 저장·편집 중인 할일은 덮어쓰지 않음 (열린 카드 메뉴도 유지)
- 반응형(데스크탑·모바일). 모바일 하단 '+' 버튼, 아이콘 버튼에 화면 낭독용 이름
- 왼쪽 목록 폭은 화면 폭에 맞춰 320~440px (태블릿 260~320px)
- 휴대폰 키보드 대응: 키보드가 올라오면 화면·채팅·팝업을 보이는 영역에 맞춤([viewport.js](viewport.js), 안드로이드는 viewport 메타 `interactive-widget=resizes-content`). 로그인·가입 카드는 잘리지 않고 스크롤
- 날짜 표기는 `6월 4일 (목)` 한 가지 형식 (올해가 아니면 연도 포함)
- 글자 대비 4.5:1 이상

---

## 시스템 구조

```
브라우저 (Vercel, memo-app/)
   │  ① fetch + Authorization: Bearer <idToken>      (할일·팀)
   │  ② WebSocket (Socket.IO) + 연결 때 idToken      (채팅, 연결 유지)
   ▼
백엔드 서버 (Render, backend/) — Express와 Socket.IO가 같은 포트
   │  ├─ 개인 할일: 사용자 idToken으로 Realtime Database REST 호출 → Firebase 보안 규칙 적용
   │  ├─ 팀 공간·회원가입: 서비스 계정(firebase-admin) 사용 → 서버가 팀원 여부를 직접 확인
   │  └─ 채팅: 서비스 계정 사용, 요청마다 방 멤버 확인. 접속 상태·입력 중은 서버 메모리에만
   ▼
Firebase (Authentication + Realtime Database)
```

프론트엔드는 Firebase를 직접 호출하지 않습니다. 할일 요청은 [api.js](api.js), 채팅은 [chat-client.js](chat-client.js)를 통해 Render 백엔드로 갑니다.

### 백엔드의 역할

| 역할 | 설명 | 코드 |
|------|------|------|
| 로그인·회원가입 | Firebase 인증 호출, idToken 반환 | `backend/src/routes/auth.js` |
| 토큰 검증 | 요청마다 idToken 확인 | `backend/src/middleware/auth.js` |
| 할일 CRUD (개인·팀 공용) | 입력 검증, 상태↔완료 동기화, 휴지통 30일 정리, 반복 다음 회차 생성, 예전 형식 데이터 자동 이전 | `backend/src/lib/todo-router.js` |
| 데이터 규칙 | 스키마 v2, 검증, 이전, 반복 계산 (순수 함수) | `backend/src/lib/todo-schema.js` |
| 팀 공간 | 팀·팀원·팀 할일, 요청마다 팀원 확인 | `backend/src/routes/teams.js`, `lib/team-schema.js` |
| 토큰 갱신 | refreshToken → 새 idToken (Firebase securetoken API) | `backend/src/lib/token-refresh.js` |
| 채팅 | 소켓 인증, 방 권한, 메시지 번호·저장·중복 방지, DM, 접속 상태, 입력 중 | `backend/src/chat/` |
| CORS | `FRONTEND_URL`과 `localhost:5500`만 허용 (채팅도 같은 목록) | `backend/index.js` |

---

## 채팅 이벤트 흐름

이벤트 이름·에러 코드·제한값은 [chat-protocol.js](chat-protocol.js)(서버 사본 `backend/src/chat/chat-protocol.js`)의 상수만 씁니다. 전체 명세: [03-event-protocol.md](../docs/chat/03-event-protocol.md)

```mermaid
sequenceDiagram
    participant A as 민지 (브라우저)
    participant S as 백엔드 (Socket.IO)
    participant DB as Realtime Database
    participant B as 준호 (브라우저)

    A->>S: 연결 (auth: idToken)
    S->>S: 토큰 확인 → 소켓을 user:민지 에 넣음
    S-->>A: session:ready { 내 정보, 방 목록 }
    A->>S: room:open { roomId }
    S->>DB: 팀원인지 확인 + 최근 30개
    S-->>A: ack { room, members, messages }
    A->>S: message:send { roomId, clientMsgId, content }
    S->>DB: clientMsgId 자리 잡기(트랜잭션)
    S->>DB: lastSeq +1 (트랜잭션) → 메시지 저장
    S-->>A: ack { message (seq 포함) }
    S-->>B: message:new / room:updated (지금 팀원 명단의 각 사람에게)
    Note over A,S: 연결이 끊겼다 돌아오면
    A->>S: 재연결 (새 토큰) → session:ready
    A->>S: room:sync { afterSeq: 화면의 마지막 번호 }
    S-->>A: ack { 놓친 메시지, hasMore }
```

| 원리 | 이 앱에서 |
|------|------|
| 방 | 팀 방 `team:{teamId}`, DM `dm:{작은uid}:{큰uid}`. 알림은 방 단위 소켓룸이 아니라 지금 멤버 명단의 `user:{uid}`로 보냄 → 팀에서 빠지면 바로 끊김 |
| ack | 모든 요청은 서버 확인 응답 `{ ok, data }` / `{ ok:false, error }`. 5초 안에 없으면 실패 표시 |
| 순서 | 방마다 `seq`를 트랜잭션으로 +1. 화면은 seq 순 |
| 중복 방지 | 클라이언트가 만든 `clientMsgId`. 같은 ID로 다시 보내면 기존 메시지를 돌려줌 |
| 재연결 | 연결 때마다 최신 토큰, 거부되면 갱신 후 다시 연결, 놓친 메시지는 `room:sync` |
| 접속 상태 | 마지막 연결이 끊기고 5초 뒤 오프라인 (새로고침 깜빡임 방지) |

---

## API 엔드포인트

| 메서드 | 경로 | 설명 | 인증 |
|------|------|------|------|
| GET | `/api/health` | 배포 확인 (`api` 버전) | - |
| GET | `/api/health?deep=1` | 서비스 계정 키·DB 주소 점검 (통과 여부만, 1분 캐시) | - |
| POST | `/api/auth/login` · `signup` · `logout` · `forgot-password` | 인증 (로그인·가입은 `refreshToken`도 반환) | - |
| POST | `/api/auth/refresh` | `{ refreshToken }` → 새 `idToken`·`refreshToken` (로그인 유지) | - |
| WS | `/socket.io/` | 채팅 (Socket.IO). 이벤트는 [채팅 이벤트 흐름](#채팅-이벤트-흐름) | 연결 시 idToken |
| GET | `/api/users/me` | 내 프로필 | 필요 |
| GET · POST | `/api/todos` | 내 할일 목록 · 생성 | 필요 |
| PATCH · DELETE | `/api/todos/:id` | 수정(휴지통 이동은 `deletedAt`) · 영구 삭제 | 필요 |
| GET · POST | `/api/teams` | 내 팀 목록 · 팀 만들기 | 필요 |
| GET · PATCH · DELETE | `/api/teams/:teamId` | 팀 정보 · 이름 변경(팀장) · 팀 삭제(팀장) | 팀원 |
| POST | `/api/teams/:teamId/members` | 팀원 추가 `{ email }` (팀장, 가입자만) | 팀장 |
| DELETE | `/api/teams/:teamId/members/:uid` | 내보내기(팀장) · 나가기(본인) | 팀원 |
| GET · POST · PATCH · DELETE | `/api/teams/:teamId/todos[/:id]` | 팀 할일 (개인 할일과 같은 규칙 + `assigneeId`) | 팀원 |

**PATCH로 바꿀 수 있는 항목**: `title`, `notes`, `dueDate`, `important`, `status`, `done`(예전 화면 호환), `subtasks`, `deletedAt`, `tags`, `project`, `recurrence`, (팀 공간) `assigneeId`.
그 밖의 항목이나 잘못된 형식은 400으로 거부합니다. `done` · `completedAt` · `updatedAt`은 서버가 맞춥니다.

---

## 데이터 구조

```
(root)
├── users/{uid}/                     org, name, email, createdAt
│
├── todos/{uid}/{todoId}/            개인 할일 (아래 필드)
│
├── teams/{teamId}/                  name, ownerId, createdAt,
│   └── members/{uid}/               name, email, role(owner|member), joinedAt
├── userTeams/{uid}/{teamId}: true   내가 속한 팀 색인
├── teamTodos/{teamId}/{todoId}/     팀 할일 (아래 필드 + assigneeId, assigneeName)
│
│   ── 채팅 (서버만 접근) ──
├── chatRooms/{roomId}/              type, teamId?, memberIds{uid:true}(DM), lastSeq, lastMessage, createdAt
├── chatMessages/{roomId}/{seq 10자리}/  clientMsgId, senderId, senderName, content, createdAt
├── chatClientIds/{roomId}/{clientMsgId}: 'pending' | seq   재전송 중복 방지
└── userChats/{uid}/{roomId}/        lastReadSeq(읽은 위치), joinedAt(DM)
```

팀을 삭제하면 그 팀의 채팅방·메시지·읽은 위치도 함께 지웁니다. 접속 상태·입력 중은 저장하지 않습니다(서버 메모리).

### 할일 필드 (스키마 v2)

| 필드 | 설명 |
|------|------|
| `title`, `notes` | 제목(200자), 메모(20000자) |
| `status` | `todo` / `doing` / `hold` / `done` |
| `done` | 예전 화면 호환용. 서버가 `status`와 항상 맞춤 |
| `completedAt` | 완료 시각 (완료 해제 시 삭제). 2026-12-03 13:30 KST 이전 값은 이전 때 채운 추정값이라 주간 리포트에서 제외 |
| `reopenStatus` | 완료 직전 상태(`doing`/`hold`). 체크를 풀면 이 상태로 돌아감, 없으면 `todo` |
| `dueDate` | `YYYY-MM-DD` 또는 빈 값 |
| `important` | 중요 여부 |
| `subtasks` | `{ [id]: { title, done, order } }` 최대 100개 |
| `tags`, `project` | 태그 배열(최대 10개·20자), 프로젝트(30자) |
| `recurrence` | `{ freq: daily\|weekdays\|weekly\|monthly, interval }` |
| `nextSpawnedId` | 반복 다음 회차를 이미 만들었는지 (중복 생성 방지) |
| `deletedAt` | 휴지통 이동 시각 (30일 지나면 정리) |
| `authorId`, `authorName` | 작성자 |
| `schemaVersion`, `createdAt`, `updatedAt` | 관리용 |

예전 형식(`done`만 있는 할일)은 사용자가 앱을 열 때 서버가 그 사용자 것만 v2로 옮깁니다. `done`은 지우지 않습니다.

---

## 파일 구조

```
claude-todo-service/
├── backend/                       백엔드 (Render, Root Directory: backend)
│   ├── index.js                   Express 진입점 · CORS · /api/health
│   ├── src/
│   │   ├── firebase-admin.js      Admin SDK 초기화(키 오류에도 서버 유지), DB 호출 헬퍼
│   │   ├── middleware/auth.js     idToken 검증
│   │   ├── lib/
│   │   │   ├── todo-schema.js     스키마·검증·이전·반복 계산
│   │   │   ├── todo-router.js     개인·팀 공용 할일 CRUD 라우터
│   │   │   ├── team-schema.js     팀 규칙·담당자 검증
│   │   │   └── token-refresh.js   refreshToken → 새 idToken
│   │   ├── chat/                  채팅 (Socket.IO)
│   │   │   ├── index.js           startChat: 부품 조립 (index.js에서 한 줄)
│   │   │   ├── chat-protocol.js   이벤트·에러 코드·제한값·방 ID·검증 (memo-app 사본과 같은 값)
│   │   │   ├── chat-socket.js     소켓 인증·이벤트 → 서비스 → ack
│   │   │   ├── chat-service.js    방 권한·메시지·DM·접속 상태·입력 중 (순수 로직)
│   │   │   ├── chat-store.js      저장소 인터페이스
│   │   │   ├── chat-store-memory.js   테스트용
│   │   │   └── chat-store-firebase.js 운영용 (트랜잭션)
│   │   └── routes/                auth · users · todos · teams
│   └── test/                      백엔드 테스트 (node:test)
├── memo-app/                      프론트엔드 (Vercel, Root Directory: memo-app)
│   ├── index.html · login.js      로그인
│   ├── signup.* · forgot-password.*
│   ├── app.html · app.js          메인 화면 (목록·보드·편집·삭제·필터·메뉴·테마)
│   ├── icons.js                   SVG 아이콘 세트 (문서에 아이콘 정의를 넣고 icon(name) 제공)
│   ├── api.js                     백엔드 호출 (공간별 할일 주소 전환)
│   ├── store.js                   할일 상태·저장·되돌리기·갱신 충돌 처리
│   ├── todo-model.js              목록 계산(필터·정렬·요약·태그·반복·알림 대상) — 순수 함수
│   ├── date-utils.js              날짜(사용자 시간대 오늘, 월~일 주, D-day) — 순수 함수
│   ├── subtask-editor.js          하위 할일 편집
│   ├── classify-editor.js         프로젝트·태그 편집
│   ├── team-view.js               공간 전환·팀 관리 창
│   ├── report-model.js · report-view.js   주간 리포트 계산·화면
│   ├── reminders.js               마감 알림
│   ├── toast.js                   하단 알림
│   ├── chat-protocol.js           채팅 상수 (서버 사본과 같은 값, 테스트로 확인)
│   ├── chat-client.js             채팅 연결·재연결·ack (DOM 없음, 재사용: docs/chat/chat-client.md)
│   ├── chat-model.js              채팅 계산(방 정렬·안 읽은 수·메시지 병합·날짜 구분선) — 순수 함수
│   ├── chat-view.js               채팅 서랍 화면
│   ├── style.css                  스타일
│   └── firebase-config.js         (사용 안 함)
├── tests/                         프론트엔드 테스트 (node:test)
├── docs/chat/                     채팅 계획·범위·프로토콜·작업 순서·회고
└── playground/chat-phase0/        채팅 원리 실습 (ws 에코·브로드캐스트, 배포 안 함)
```

---

## 설정

### Firebase 콘솔

1. **Authentication → Sign-in method → Email/Password** 사용 설정
2. **Realtime Database → 규칙**: 본인 데이터만 읽고 쓰기

```json
{
  "rules": {
    "users": { "$uid": { ".read": "$uid === auth.uid", ".write": "$uid === auth.uid" } },
    "todos": { "$uid": { ".read": "$uid === auth.uid", ".write": "$uid === auth.uid" } }
  }
}
```

`teams`, `userTeams`, `teamTodos`와 채팅 경로(`chatRooms`, `chatMessages`, `chatClientIds`, `userChats`)는 규칙에 넣지 않습니다(= 클라이언트 접근 차단). 서버만 서비스 계정으로 접근합니다. 채팅을 위해 규칙을 바꿀 필요는 없습니다.

### Render 환경변수

Render → `claude-todo-service` → **Environment** (편집은 **✎ Edit**)

| 변수 | 설명 |
|------|------|
| `FRONTEND_URL` | `https://memo-app-nu-eight.vercel.app` (CORS 허용) |
| `FIREBASE_API_KEY` | Firebase Web API Key |
| `FIREBASE_PROJECT_ID` | `vibe-coding-backend-b283f` |
| `FIREBASE_DATABASE_URL` | `https://vibe-coding-backend-b283f-default-rtdb.asia-southeast1.firebasedatabase.app` |
| `FIREBASE_SERVICE_ACCOUNT` | **서비스 계정 JSON 파일 내용 전체** (권장). 회원가입·팀 기능에 필요 |
| `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` | 예전 방식. `FIREBASE_SERVICE_ACCOUNT`가 있으면 사용하지 않음 |

**서비스 계정 키 넣기**: Firebase 콘솔 → 프로젝트 설정 → 서비스 계정 → 새 비공개 키 생성 → 파일을 **메모장으로** 열어 전체 복사 → `FIREBASE_SERVICE_ACCOUNT`에 붙여넣기.
키 파일은 VS Code로 열지 말고, 채팅이나 저장소에 올리지 마세요. 교체 후 예전 키는 Google Cloud → IAM 및 관리자 → 서비스 계정 → 키 탭에서 삭제합니다.

**점검**: `https://claude-todo-service.onrender.com/api/health?deep=1` → `"adminCredential": true` 이면 정상.

- Start Command: `npm start` · Auto-Deploy 켜짐 (main push 시 자동 배포)
- 무료 요금제는 요청이 없으면 잠들어 첫 접속이 30~60초 걸릴 수 있음

---

## 테스트

Node.js 18 이상. 채팅 테스트에 `socket.io`가 필요하므로 처음 한 번 `cd backend && npm install`을 합니다.

```bash
node --test backend/test/   # 백엔드: 스키마·검증·팀 규칙·토큰 갱신·채팅(프로토콜·저장소·서비스·소켓·통합) (93개)
node --test tests/          # 프론트엔드: 날짜·필터·리포트·store·토큰 갱신·채팅(모델·클라이언트·화면)·키보드 대응 (91개)
```

채팅 통합 테스트(`backend/test/chat-e2e.test.js`)는 실제 Socket.IO 서버와 `memo-app/chat-client.js`를 메모리 저장소로 실행해 완료 기준(실시간 대화·DM·다른 기기·재연결·팀 탈퇴)을 확인합니다. 배포 후 직접 확인할 순서는 [06-acceptance.md](../docs/chat/06-acceptance.md).

날짜 테스트는 한국 시간(`TZ=Asia/Seoul`)과 UTC 모두에서 통과해야 합니다.

---

## 배포

| 항목 | 프론트엔드 | 백엔드 |
|------|------|------|
| 레포지토리 | github.com/johnsmile-sin/claude-todo-service | 동일 |
| 브랜치 | `main` | `main` |
| Root Directory | `memo-app` | `backend` |
| 배포 | Vercel, push 후 약 10~30초 | Render, push 후 약 2~4분 |

```bash
git add .
git commit -m "변경 내용"
git push origin main
```

배포 확인: Vercel은 바뀐 파일 내용, Render는 `/api/health`의 `api` 번호(현재 9 = 채팅 읽음 표시)로 확인합니다.
채팅 연결은 앱 헤더의 말풍선 아이콘을 눌러 방 목록이 뜨는지로 확인합니다. Render 로그에 `[chat] Socket.IO 채팅 시작`이 있어야 합니다.

---

## 로컬 실행

### 프론트엔드만 (운영 백엔드에 연결)

백엔드 CORS가 `localhost:5500`을 허용하므로 5500 포트로 띄우면 실제 데이터로 확인할 수 있습니다. **실제 데이터이므로 주의하세요.**

```bash
cd memo-app
python -m http.server 5500          # Python이 있으면
npx serve -l 5500 .                 # Node.js만 있으면
```

브라우저에서 `http://localhost:5500` 접속.

### 다른 컴퓨터(집)에서 이어서 작업하기

```bash
git clone https://github.com/johnsmile-sin/claude-todo-service.git
cd claude-todo-service
cd backend && npm install && cd ..                  # 테스트·채팅 서버에 필요 (node_modules는 저장소에 없음)
node --test backend/test/ && node --test tests/     # 모두 통과하면 준비 끝
```

- 이미 받아 둔 폴더가 있으면 `git pull`만 하면 됩니다.
- `backend/.env`(비밀값)는 저장소에 없습니다. 실제 Firebase로 백엔드를 띄우려면 Render의 Environment 값을 복사해 만듭니다. 화면만 볼 때는 필요 없습니다(위 "프론트엔드만").
- 채팅 원리 실습(`playground/chat-phase0`)은 그 폴더에서 `npm install` 후 `npm start`.
- 작업 규칙은 저장소 루트의 `CLAUDE.md`, 채팅 문서는 `docs/chat/`.

### 백엔드까지 로컬로

```bash
cd backend
cp .env.example .env   # 실제 값으로 수정 (FIREBASE_SERVICE_ACCOUNT 권장)
npm install
npm run dev            # http://localhost:3000
```

[api.js](api.js)의 `BASE_URL`을 임시로 `http://localhost:3000`으로 바꿉니다 (커밋 전 원복).

---

## 문제 해결

| 증상 | 확인할 곳 |
|------|------|
| 로딩 화면에서 멈춤 | Render가 깨어나는 중 (1분 대기) |
| "데이터를 불러오지 못했습니다: …" | 화면에 표시된 서버 메시지 + Render **Logs**의 `[todos GET]` |
| 로그인은 되는데 데이터가 안 보임 | Render 로그에 `Permission denied` → Firebase 보안 규칙 확인 |
| 회원가입·팀 기능만 실패 | `/api/health?deep=1`의 `adminCredential`이 `false` → 서비스 계정 키 다시 넣기 |
| 모든 요청 실패 (CORS) | `FRONTEND_URL`이 실제 Vercel 주소와 같은지 |
| 저장·삭제 실패 알림(빨간 토스트) | 네트워크 또는 서버 검증 오류 — 메시지 확인 |
| 예전 화면이 보임 | Ctrl+F5 (브라우저 캐시) |
| 채팅이 "서버 깨우는 중"에서 오래 멈춤 | Render 무료 요금제가 잠에서 깨는 중 (최대 1분). 계속되면 Render 로그 확인 |
| 채팅 아이콘이 없음 | 브라우저 콘솔의 `채팅 시작 실패` 오류 확인. 할일 기능은 그대로 동작 |
| 채팅이 계속 "연결 끊김" | Render 로그에 `[chat] 채팅을 시작하지 못했습니다` → `FIREBASE_DATABASE_URL`·서비스 계정 키 확인 (`/api/health?deep=1`) |
| 채팅방이 안 보이거나 "참여하고 있지 않아요" | 팀에서 나갔거나 팀이 삭제됨. 새 팀은 채팅 서랍을 다시 열면 목록에 나타남 |
| 이메일로 대화 시작 시 "가입하지 않은 이메일" | 상대가 아직 가입하지 않았거나 이메일 오타 (대소문자·공백은 자동 정리) |
| 1시간 뒤 로그인 화면으로 감 | 이 기능 배포 전에 로그인한 경우 refreshToken이 없음 → 한 번만 다시 로그인 |

---

## 로드맵 진행 현황

| 단계 | 내용 | 상태 |
|------|------|------|
| UI/UX A 묶음 | 가독성(대비 4.5:1), 빈 할일 방지, 모바일 헤더·'+' 버튼, 접근성 | ✅ 완료 |
| 0단계 공통 기반 | 스키마 v2·자동 이전, 서버 검증, 날짜 도구, 필터 구조, 되돌리기·토스트, 갱신 충돌 처리, 파일 분리, 테스트 | ✅ 완료 |
| 1차 | 상태 단계, D-day·지연, 스마트 필터, 하위 할일·진행률, 실행 취소·휴지통 | ✅ 완료 |
| 2차 | 태그·프로젝트, 칸반 보드, 반복 할일, 주간 리포트, 마감 알림(앱 열려 있을 때) | ✅ 완료 |
| 3차 | 팀 공간·담당자 지정 | ✅ 완료 |
| 3차 | AI 하위 할일 추출 | ❌ 구현 후 비용 문제로 삭제 |
| 보류 | 앱을 닫아도 오는 푸시·메일 알림 (외부 서비스·예약 실행 필요) | ⏸ 보류 |
| 채팅 MVP | 로그인 유지, 팀 채팅방·DM, 안 읽은 수, 입력 중, 접속 상태, 재연결 복구 ([docs/chat](../docs/chat/)) | ✅ 배포 (실제 계정 확인 남음) |
| 채팅 읽음 표시 | 내 메시지를 안 읽은 사람 수, 실시간 갱신 | ✅ 배포 (실제 계정 확인 남음) |
| 화면 보완 (12-07) | 앱 이름 변경, 목록 폭, 휴대폰 키보드 대응, 목록·보드 필터 메뉴 통일 | ✅ 배포 (실제 휴대폰 확인 남음) |
| 채팅 다음 | 이미지 → 할일 댓글·멘션 → 할일 목록 실시간 알림 | 📋 대기 |
| UI/UX 리뷰 | 리포트 집계 수정, 카드 메타·⋯ 메뉴, 필터 정리, 헤더·계정 메뉴, 아이콘 통일, 배경 테마 선택 | ✅ 완료 |
| 백로그 | 구글 캘린더·슬랙 연동, 시간 기록, 캘린더 보기, 댓글·멘션·변경 이력, 자연어 입력, 다크 모드(테마 선택에 추가 예정) | 📋 대기 |

---

## 작업 기록 (2026-12-03)

### 장애 대응
- **데이터가 안 보이던 문제**: Firebase 보안 규칙이 읽기를 막고 있었음 → 규칙 수정
- 서버 에러를 빈 목록으로 숨기지 않고 화면에 표시, 로그인 실패 안내 표시
- **회원가입 장애**: Render의 서비스 계정 키 형식 오류 → `FIREBASE_SERVICE_ACCOUNT`(JSON 통째) 방식 추가, 키 교체·폐기
- 키 형식이 잘못돼도 서버가 멈추지 않도록 보완, `/api/health?deep=1` 점검 추가

### 기능 (커밋)
| 커밋 | 내용 |
|------|------|
| `b363574` | UI/UX A 묶음 |
| `e3b67f6` | 0단계 공통 기반 |
| `c961283` · `9a2c1b0` · `d8494b8` · `b78dfd1` · `2906961` | 1차: 상태 · D-day · 스마트 필터 · 하위 할일 · 휴지통 |
| `db01d2b` · `5fcf631` · `7bde168` · `1a47800` · `2c7af97` | 2차: 태그·프로젝트 · 칸반 · 반복 · 리포트 · 알림 |
| `40f4c5b` | 화면 점검 보정 (필터 탭 잘림, 모바일 상단, 차트 겹침) |
| `b84289b` | 3차: 팀 공간·담당자 |
| `d9dc137` → `04a69da` · `686adae` | AI 하위 할일 추출 추가 후 삭제 |
| `9bc09ff` | 보드 보기 편집 서랍을 닫을 수 없던 문제 수정 |

### 검토 후 적용하지 않은 것
- **다크 대시보드 테마**: 로컬에서 확인 후 기존 그라데이션 디자인 유지로 결정 (배포 안 함)

---

## 작업 기록 (2026-12-04)

UI/UX 리뷰 3묶음 반영 — 커밋 `1275180`

### 1. 리포트 숫자 오류
- **증상**: 6~8월에 끝낸 할일 4건이 12월 3일 완료로 집계 → "지난주보다 4개 많아요", 기한 내 완료 0%, 연속 달성·8주 그래프가 틀어짐
- **원인**: 예전 앱은 완료 시각을 기록하지 않았고, 데이터 이전 때 '마지막 수정 시각'을 완료 시각으로 채움. 이전 당일에 열어 본 할일은 수정 시각이 12월 3일이었음
- **조치**: 2026-12-03 13:30 KST 이전 완료 시각은 '알 수 없음'으로 보고 리포트에서 제외(개수만 안내). DB 데이터는 바꾸지 않음 (`report-model.js`의 `COMPLETION_TRACKED_SINCE`)
- 아직 오지 않은 날은 그래프·표에서 '—'

### 2. UX 보완
카드 메타 줄 · 필터 한 줄(개수는 오늘·지연만) · 휴지통 버튼 분리 · 보드에서 '완료' 필터 숨김 · 체크 해제 시 완료 직전 상태 복귀(서버 `reopenStatus`) · 편집 속성 2열 · 날짜 표기 통일 · 보기 범위 칩 · 헤더 정리(이메일 비노출) · 리포트 지표 이름 변경·표 접기

### 3. 방향성
- 배경 테마 선택 추가 — 그라데이션은 기본 유지, 중립색 '차분한' 테마 추가 (다크 모드는 백로그)
- 아이콘을 SVG 한 세트로 통일
- 카드 ⋯ 메뉴로 상태 변경 (끌어다 놓기 대안), 모바일 보드 가로 넘기기 확인

---

## 작업 기록 (2026-12-07)

채팅 기능 추가 + 화면 보완. 계획·명세·작업 순서는 [docs/chat/](../docs/chat/) (`04-tasks.md`의 S0~C10 모두 완료).

### 기능 (커밋, 모두 배포됨)
| 커밋 | 내용 |
|------|------|
| `1716720` | 채팅 계획 문서 (`CLAUDE.md`, `docs/chat/01~04`) |
| `227e881` · `e7cd4f6` | 원리 실습: WebSocket 에코 → 브로드캐스트 (`playground/chat-phase0`, 배포 안 함) |
| `dc7cd9b` | 로그인 유지: refreshToken 저장, `POST /api/auth/refresh`, 401이면 한 번 갱신 후 재시도 (api 7) |
| `196fed4` | 사전 점검 결과 (`docs/chat/00-precheck.md`) |
| `9adf0a3` · `a1f03ea` | 채팅 프로토콜 상수(서버·브라우저 사본), 저장소(메모리·Firebase, seq 트랜잭션, 중복 방지) |
| `083309a` | Socket.IO 서버: 인증, 팀 방·DM, 메시지, 접속 상태, 입력 중, 팀 삭제 시 채팅 정리 (api 8) |
| `9c700c6` · `58ebe01` | 채팅 클라이언트(재사용 SDK)·계산 모델, 채팅 화면(헤더 아이콘·서랍·모바일 전체 화면) |
| `e68d14c` · `e7a7d48` · `f4ffa53` | 통합 테스트(완료 기준 자동 확인), README·회고 문서, 배포 완료 표시 |
| `2a14493` | 앱 이름 변경: MY TODO → 송아지 To do 앱 (모바일 로고 크기 자동 조절) |
| `103309d` · `da6144c` | 채팅 읽음 표시: 내 메시지를 안 읽은 사람 수, `read:update` (api 9) |
| `7bed744` | 왼쪽 목록 폭(320~440px), 휴대폰 키보드 대응(`viewport.js`), 가입 카드 잘림, 긴 프로젝트 이름 말줄임 |
| `93c7285` | 목록·보드 전환 때 필터 메뉴가 흔들리던 문제 → 보드 모양으로 통일, '완료' 칩 제거 |

### 확인 방법
- 자동 테스트: 백엔드 93개, 프론트엔드 91개 통과 (채팅 통합 테스트 포함)
- 화면: 가짜 API + 실제 채팅 코드로 앱을 띄워 헤드리스 Chrome으로 데스크톱·휴대폰(390·360px)·두 배경 테마 스크린샷, 화면 밖으로 나가는 요소 자동 검사, iPhone 키보드 상황 흉내
- 운영: `/api/health` api 9, 서비스 계정 정상, 채팅 소켓 인증 거부 동작, Vercel 파일 반영

### 남은 확인 (직접)
- 채팅을 실제 두 계정으로 — 순서는 [06-acceptance.md](../docs/chat/06-acceptance.md). 실제 Firebase에서의 저장·조회는 아직 아무도 실행해 보지 않음
- 실제 휴대폰에서 키보드가 올라올 때: 할일 편집, 채팅 입력, 팀원 초대, 회원가입
- 로그인 유지: 1시간 뒤에도 튕기지 않는지 (배포 전에 로그인한 계정은 한 번 다시 로그인)

### 보류·다음
- 보류: 앱을 닫아도 오는 푸시·메일 알림
- 채팅 다음: 이미지 → 할일 댓글·멘션(`chat-client.js` 재사용) → 할일 목록 실시간 갱신(5초 폴링 대체)
- 백로그: 캘린더 보기, 시간 기록, 자연어 입력, 다크 모드, 구글 캘린더·슬랙 연동
