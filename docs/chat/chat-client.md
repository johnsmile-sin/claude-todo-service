# chat-client 사용법

`memo-app/chat-client.js`는 화면(DOM)을 모르는 채팅 연결 도구다. 채팅 서랍(`chat-view.js`) 말고 다른 화면(예: 할일 댓글)에서도 그대로 쓴다.

```js
import { createChatClient } from './chat-client.js';
import { BASE_URL, getToken, refreshSession } from './api.js';

const chat = createChatClient({ url: BASE_URL, getToken, refreshToken: refreshSession });
chat.on('status', (s) => console.log('연결 상태', s));      // connecting | connected | disconnected | reconnecting | waking
chat.on('message', (m) => console.log(m.sender.name, m.content));
await chat.connect();

const { messages } = await chat.openRoom('team:팀ID');     // 최근 30개
await chat.sendMessage('team:팀ID', '안녕하세요');          // 실패하면 같은 clientMsgId로 다시 보내면 1번만 저장
```

## 알아 둘 것
- 재연결은 자동이다. 다시 연결되면 열어 둔 방의 놓친 메시지가 `synced` 이벤트로 온다. 너무 많으면 `resync`가 오므로 그때 `openRoom`을 다시 부른다
- 토큰이 만료돼 거부되면 `refreshToken`으로 한 번 갱신하고 다시 연결한다. 그래도 안 되면 `auth-failed`가 온다 (로그인 화면으로 보내기)
- 요청이 5초 안에 응답이 없으면 `code: 'TIMEOUT'` 오류. 서버 오류는 `err.code`(예: `NOT_A_MEMBER`)와 한국어 `err.message`
- 그 밖의 이벤트: `session`(연결 직후 방 목록), `room:added`, `room:updated`, `presence`, `typing`, `room-error`
- 계산(정렬·안 읽은 수·메시지 병합·날짜 구분선)은 `chat-model.js`의 함수를 쓴다
