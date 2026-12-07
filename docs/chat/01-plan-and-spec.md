# 채팅 기능 — 계획 · 개발 스펙 (v2.0, 메모앱 통합)

> v1.0(독립 채팅웹)에서 변경: 기존 메모앱(claude-todo-service)에 채팅 기능을 추가하는 방향으로 전환.

## 1. 목표
- 채팅의 원리(연결, 브로드캐스트, 방, ack, 순서, 중복 방지, 재연결, 접속 상태)를 직접 구현하며 배운다.
- 메모앱의 로그인·팀 공간 위에 **팀 채팅방 + 1:1 대화(DM)**를 만든다.
- 채팅 엔진을 화면과 분리해, 할일 댓글·실시간 목록 갱신 등 다른 기능에 재사용할 수 있게 한다.

## 2. 단계
| 단계 | 목표 | 결과물 |
|---|---|---|
| Phase 0. 원리 실습 | 순수 `ws`로 에코 → 브로드캐스트 (메모앱과 분리된 로컬 실습) | `playground/chat-phase0` |
| MVP. 채팅 통합 | 팀 채팅방, DM, 메시지 저장, 이전 메시지, 안 읽은 수, 입력 중, 접속 상태, 재연결, 반응형 | 배포된 메모앱에 채팅 — ✅ 2026-12-07 배포 |
| 다음 1 | 읽음 표시(상대가 읽었는지), 이미지 전송 | 읽음 표시 ✅ 2026-12-07 배포, 이미지는 대기 |
| 다음 2 | 할일 댓글·멘션 (할일마다 채팅방 하나로 재사용) | |
| 다음 3 | 할일 목록 5초 갱신 → 서버 실시간 알림으로 교체 | |

## 3. 개발 스펙 (모두 무료, 기존 앱 스택 유지)
| 영역 | 선택 | 비고 |
|---|---|---|
| 프론트 | 기존 `memo-app/` — 빌드 없는 순수 JS (ES 모듈) | Vercel |
| 백엔드 | 기존 `backend/` Express에 **Socket.IO** 추가 | Render 무료 |
| 실시간 클라이언트 | Socket.IO 서버가 제공하는 `/socket.io/socket.io.esm.min.js` | 빌드·CDN 불필요 |
| 인증 | Firebase idToken을 소켓 연결 시 검증 (firebase-admin) | 기존 로그인 그대로 |
| 저장 | Firebase Realtime Database (서버만 서비스 계정으로 접근) | 보안 규칙에 채팅 경로를 넣지 않음 = 클라이언트 차단 |
| 테스트 | `node:test` (기존과 동일) | |

### Render 무료 플랜에서 주의할 점
- 15분간 HTTP 요청·WebSocket 메시지가 없으면 잠듦 → 채팅 화면이 열려 있으면 Socket.IO ping으로 깨어 있음
- 언제든 재시작될 수 있음 → 재연결 처리 필수, 접속 상태·입력 중 같은 메모리 데이터는 사라져도 되는 것만
- 파일 시스템이 재시작 때 지워짐 → 메시지는 반드시 Firebase에 저장

## 4. 파일 구조 (추가분)
```
backend/src/chat/
  chat-protocol.js     이벤트 이름·에러 코드·제한값 (CommonJS. memo-app 사본과 내보내는 값이 같아야 함, 테스트로 확인)
  chat-socket.js       Socket.IO 연결·토큰 인증·이벤트 처리
  chat-service.js      권한 확인·메시지 규칙 (순수 로직, 저장소에 의존)
  chat-store.js        저장소 인터페이스
  chat-store-memory.js 테스트용 구현
  chat-store-firebase.js 운영용 구현
backend/test/chat-*.test.js

memo-app/
  chat-protocol.js     서버와 같은 값 (ES 모듈)
  chat-client.js       연결·재연결·ack·토큰 갱신 (DOM 없음 → 다른 앱 재사용)
  chat-model.js        방 정렬·안 읽은 수·메시지 병합 (순수 함수)
  chat-view.js         채팅 서랍 화면 (icons.js·toast.js 재사용)
tests/chat-*.test.mjs   (기존 tests/와 같이 .mjs)

playground/chat-phase0/  원리 실습 (배포 대상 아님)
```

### 의존 방향
`chat-protocol ← chat-client ← chat-view`, `chat-model`은 순수 함수. `app.js`에는 채팅 초기화 몇 줄만 넣는다.
