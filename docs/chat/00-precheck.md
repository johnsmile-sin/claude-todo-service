# C0-2 사전 점검 결과 (2026-12-07)

> 채팅 코드를 넣기 전에 기존 코드를 읽고 정리한 것. 이 점검으로 고친 코드는 없다.

## ① 채팅 아이콘·서랍 위치
- 아이콘: `app.html` 헤더 `.user-bar` 맨 앞(알림 버튼 앞)에 `.icon-btn`으로 추가. 기존 버튼과 같은 모양·테마 변수 사용
- 서랍: `body` 끝에 별도 `<aside>`로 둔다. 보드 편집 서랍(`.app.board-mode .editor`, z-index 60, 오른쪽)과 같은 자리라 **채팅 서랍은 z-index 70**으로 그 위에 띄운다
  - 순서: 보드 서랍 60 < 채팅 70 < 모달 200 < 메뉴 250 < 토스트 300 → 채팅 중에도 확인창·토스트가 위에 보임
- 모바일(767px 이하): 전체 화면. 하단 새 할일 버튼(z 50)은 가려진다
- `Escape`: `app.js`의 문서 전체 keydown이 모바일·보드에서 `goBackToList()`를 부른다. 채팅 서랍은 자기 요소에서 Escape를 처리하고 `stopPropagation()`으로 할일 화면에 전달되지 않게 한다

## ② 채팅에 쓸 테마 변수 (`style.css` `:root` / `html[data-theme="calm"]`)
- 헤더 버튼: `--chrome-bg`, `--chrome-bg-hover`, `--chrome-border`, `--chrome-fg`, `--chrome-focus`
- 서랍 안쪽은 편집 화면처럼 흰 카드(`#fff`, 글자 `#1f1f2e`) → 두 테마 모두 대비 4.5:1 이상
- 강조색: `#5b21b6`(흰 글자 대비 약 9:1), 보조 글자 `#5f5f6e`(흰 바탕 약 6:1). 내 메시지 말풍선은 `#5b21b6` 바탕 + 흰 글자
- 안 읽은 수 배지: `#b3261e`(토스트 오류색) 바탕 + 흰 글자 (약 6.5:1)

## ③ 5초 목록 갱신과 충돌할 부분
- 갱신(`startPolling`)은 HTTP, 채팅은 소켓이라 데이터가 겹치지 않는다
- 공유하는 것은 토큰뿐: 둘 다 `api.js`의 `refreshSession()`을 쓰므로 동시에 만료돼도 갱신은 한 번
- 로그아웃 버튼이 `stopPolling()` 후 이동 → 채팅도 페이지 이동으로 끊김. 따로 정리할 필요 없음
- `body { overflow: hidden }` → 서랍 안에서만 스크롤(`overflow-y: auto`)

## ④ 문서와 기존 코드가 다른 부분 (문서대로 진행 가능, 구현 시 주의)
- `api.js`의 `BASE_URL`이 export되어 있지 않다 → 채팅이 같은 주소를 쓰도록 export 추가 (C6)
- 팀 데이터 `teams/{teamId}/members/{uid}`에 **이메일이 들어 있다** → 채팅 응답의 User에는 `uid, name, online`만 담는다
- 팀 ID는 Firebase push 키(`-Nx…`), `isValidId`(`/^[A-Za-z0-9_-]{1,40}$/`)로 검사 가능. 방 ID의 `:`는 Realtime Database 키에 쓸 수 있는 문자
- 날짜 구분선은 `date-utils.js`의 `formatDateShort(toDateKey(new Date(ms)))` 재사용
- 이름은 `users/{uid}.name`, 없으면 팀 멤버의 `name`, 그래도 없으면 "이름 없음" (이메일로 대체하지 않음)
- 로컬에 `backend/.env`가 없어 실제 Firebase로 실행 확인은 배포 후(C9)에 한다. 그 전까지는 메모리 저장소 테스트로 확인
