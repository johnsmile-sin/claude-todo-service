// 채팅 원리 실습 P0-1 — WebSocket 에코 서버
// 실행: playground/chat-phase0 폴더에서  npm install  →  npm start  →  브라우저에서 http://localhost:8080
//
// 이 서버는 한 포트(8080)에서 두 가지를 한다.
//   1) 일반 HTTP: 화면(index.html)과 비교용 API(/api/time)를 돌려준다
//   2) WebSocket: 연결을 유지한 채 받은 글자를 그대로 돌려준다(에코)
//
// ─── HTTP와 WebSocket의 차이 ─────────────────────────────────────────
// HTTP  : 브라우저가 묻고(요청) → 서버가 한 번 답하면(응답) 끝. 서버는 먼저 말을 걸 수 없다.
//         새 소식을 받으려면 브라우저가 계속 다시 물어봐야 한다(메모앱의 5초 목록 갱신이 이 방식).
// WebSocket: 처음 한 번은 HTTP 요청으로 시작하지만, 그 요청에
//            "Upgrade: websocket" 헤더를 붙여 "이 연결을 WebSocket으로 바꾸자"고 부탁한다(핸드셰이크).
//            서버가 "101 Switching Protocols"로 답하면, 그 TCP 연결은 끊기지 않고 계속 열려 있고
//            이후로는 양쪽 누구나 아무 때나 짧은 메시지(프레임)를 보낼 수 있다.
//            → 서버가 먼저 "새 메시지 왔어"라고 밀어줄 수 있다. 이것이 채팅의 핵심.
// ─────────────────────────────────────────────────────────────────────

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;

// 1) 일반 HTTP 서버 — 요청 하나에 응답 하나, 응답이 끝나면 이 요청은 끝
const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(path.join(__dirname, 'index.html')).pipe(res);
    return;
  }
  if (req.url === '/api/time') {
    // 비교용: 브라우저가 물어볼 때만 답할 수 있다
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ now: new Date().toLocaleTimeString('ko-KR') }));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('없는 주소예요');
});

// 핸드셰이크 엿보기: WebSocket 연결 요청은 일반 요청과 달리 'upgrade' 이벤트로 들어온다.
// ws 라이브러리도 내부에서 이 이벤트를 받아 처리한다. 여기서는 배우기 위해 헤더만 찍어 본다.
server.on('upgrade', (req) => {
  console.log('\n[핸드셰이크] 브라우저가 연결을 바꾸자고 요청했어요');
  console.log(`  ${req.method} ${req.url} HTTP/${req.httpVersion}`);
  console.log(`  Upgrade: ${req.headers.upgrade}`);                       // "websocket"
  console.log(`  Connection: ${req.headers.connection}`);                 // "Upgrade"
  console.log(`  Sec-WebSocket-Key: ${req.headers['sec-websocket-key']}`); // 브라우저가 만든 임의 값
  console.log(`  Sec-WebSocket-Version: ${req.headers['sec-websocket-version']}`);
  // 서버(ws)는 이 Key에 정해진 문자열을 붙여 SHA-1 → base64로 만든 값을
  // "Sec-WebSocket-Accept"에 담아 101 응답을 보낸다. 브라우저는 이 값을 보고
  // "진짜 WebSocket 서버가 맞구나"를 확인한다.
});

// 2) WebSocket 서버 — 같은 HTTP 서버(같은 포트)에 붙인다
const wss = new WebSocketServer({ server });

let nextId = 1;

wss.on('connection', (socket, req) => {
  // 여기까지 왔다면 101 응답이 나갔고, 연결이 열린 상태로 유지된다
  const id = nextId++;
  console.log(`[연결] #${id} 연결됨 (주소: ${req.socket.remoteAddress})`);

  // 서버가 먼저 말을 거는 예: HTTP로는 불가능한 일
  socket.send(`서버: 안녕하세요, #${id}번 연결이에요. 보내는 글자를 그대로 돌려줄게요.`);

  // 메시지(프레임)가 올 때마다 실행 — 연결은 그대로 열려 있다
  socket.on('message', (data, isBinary) => {
    const text = isBinary ? '(바이너리 데이터)' : data.toString();
    console.log(`[받음] #${id}: ${text}`);
    socket.send(`에코: ${text}`); // 받은 것을 그대로 돌려준다
  });

  // 탭을 닫거나 새로고침하면 연결이 닫힌다
  socket.on('close', (code) => {
    console.log(`[끊김] #${id} (종료 코드 ${code})`);
  });

  // 오류가 나도 서버 전체가 멈추지 않도록 연결 하나의 오류로만 처리
  socket.on('error', (err) => {
    console.log(`[오류] #${id}: ${err.message}`);
  });
});

server.listen(PORT, () => {
  console.log(`실습 서버 실행 중: http://localhost:${PORT}`);
  console.log('브라우저에서 위 주소를 열어 보세요. 끄려면 Ctrl + C');
});
