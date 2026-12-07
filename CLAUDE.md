# CLAUDE.md — 송아지 To do 앱 + 채팅

> 기존 앱 설명은 `memo-app/README.md`를 따른다. 이 파일은 채팅 기능 추가 작업의 규칙이다.

## 목적
- 채팅의 원리를 배우면서, 메모앱에 팀 채팅방 + DM을 추가한다. 학습용이므로 유료 서비스·유료 API를 쓰지 않는다.
- 사용자는 코드를 직접 쓰지 않는다. 작업 후에는 무엇을 했고 어떻게 확인하는지 쉬운 한국어로 설명한다.

## 기준 문서
- `docs/chat/01-plan-and-spec.md` 계획·스택·파일 구조
- `docs/chat/02-mvp-scope.md` 범위(In/Out)·완료 기준
- `docs/chat/03-event-protocol.md` 이벤트·저장 구조·에러 코드·제한값
- `docs/chat/04-tasks.md` 작업 순서

문서와 다르게 만들어야 하면 먼저 묻고, 합의되면 문서도 함께 고친다. Out 항목은 요청 없이 만들지 않는다.

## 기존 앱을 지키는 규칙
- 기존 스택 유지: 빌드 없는 순수 JS(ES 모듈), Express, Firebase, `node:test`. 새 라이브러리는 `socket.io`(백엔드)만 추가하고, 그 밖에는 이유를 말하고 묻는다. 예외: `playground/` 원리 실습은 `ws`를 쓴다(배포 대상 아님).
- 프론트엔드는 Firebase를 직접 호출하지 않는다. 채팅도 백엔드(Socket.IO)를 거친다.
- 채팅 데이터 경로(`chatRooms`, `chatMessages`, `chatClientIds`, `userChats`)는 Firebase 보안 규칙에 넣지 않는다. 서버만 서비스 계정으로 접근한다.
- `app.js`에는 채팅 초기화 몇 줄만 넣는다. 채팅 코드는 `chat-*.js` 파일에 둔다.
- 기존 테스트(`node --test backend/test/`, `node --test tests/`)가 항상 통과해야 한다.
- 기존 코드를 재사용한다: 토큰 검증은 `firebase-admin.js`의 `auth`, 팀원 확인은 `team-schema.js`의 `isMember`, 이메일 검색은 `normalizeEmail` + `auth.getUserByEmail`, CORS는 `index.js`의 `allowedOrigins`.
- 기존 화면 규칙을 따른다: `icons.js` SVG 아이콘(이모지 금지), `toast.js` 알림, 배경 테마 2종, 글자 대비 4.5:1, 날짜 형식 `6월 4일 (목)`, 이메일은 화면에 표시하지 않음.

## 재사용 설계 원칙
1. 이벤트 이름·에러 코드·제한값은 `chat-protocol.js` 상수만 쓴다. 백엔드(CommonJS)와 프론트(ES 모듈) 사본은 모듈 방식이 달라 파일 글자는 다르지만, 내보내는 값은 같아야 한다(테스트로 확인).
2. 저장소는 `chat-store` 인터페이스 뒤에 둔다. 테스트는 메모리 구현, 운영은 Firebase 구현.
3. `chat-client.js`는 DOM을 쓰지 않는다. 화면은 `chat-view.js`가 맡는다.
4. 계산(정렬, 안 읽은 수, 메시지 병합)은 `chat-model.js` 순수 함수로 두고 테스트한다.

## 보안 규칙
- 메시지·이름은 `textContent`로만 렌더링한다. `innerHTML`에 사용자 입력 금지.
- 보낸 사람은 토큰의 uid로 서버가 채운다. 팀 방 권한은 요청마다 확인한다.
- 비밀값·서비스 계정 키는 커밋하지 않는다.

## 작업 방식
- `docs/chat/04-tasks.md`의 작업을 한 번에 하나만 한다.
- 끝나면 테스트 실행 → 실행·확인 방법 안내 → 문서의 해당 작업에 완료 표시.
- 루트 `.gitignore`에는 `node_modules`가 없다(backend에만 있음). `playground/` 등 새 폴더에서 npm을 쓰면 루트 `.gitignore`에 `node_modules/`와 `.env`를 추가한다.
- push(배포)는 사용자가 요청할 때만 한다. 로컬 확인 시 `api.js`의 `BASE_URL`을 바꿨다면 커밋 전에 원래대로 돌린다.
- 서버 기능을 바꾸면 `backend/index.js`의 `/api/health` `api` 번호를 올린다 (배포 확인용, 현재 9).
- 화면을 바꾸면 휴대폰 폭(390·360px)과 두 배경 테마에서 넘치거나 겹치는 곳이 없는지 확인한다.

## 현재 상태 (2026-12-07)
- `docs/chat/04-tasks.md`의 S0~C10 완료·배포. 그 뒤 추가: 앱 이름 변경, 채팅 읽음 표시, 목록 폭·휴대폰 키보드 대응, 목록·보드 필터 메뉴 통일 (README의 "작업 기록 (2026-12-07)")
- 남은 일: 실제 계정·실제 휴대폰 확인 (`docs/chat/06-acceptance.md`). 실제 Firebase에서 채팅 저장·조회를 아직 실행해 보지 않았다 — 문제가 나면 `chat-store-firebase.js`부터 본다
- 다음 후보: 채팅 이미지 → 할일 댓글·멘션 → 할일 목록 실시간 갱신. 사용자가 고르기 전에는 만들지 않는다
- 다른 컴퓨터에서 시작: `git pull` (또는 clone) → `cd backend && npm install` → `node --test backend/test/`, `node --test tests/`
