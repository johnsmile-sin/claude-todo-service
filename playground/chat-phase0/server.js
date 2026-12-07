// 채팅 원리 실습 P0-2 — WebSocket 브로드캐스트 서버 (P0-1 에코 서버를 고친 것)
// 실행: playground/chat-phase0 폴더에서  npm install  →  npm start  →  브라우저 탭 두 개에서 http://localhost:8080
//
// 이 서버는 한 포트(8080)에서 두 가지를 한다.
//   1) 일반 HTTP: 화면(index.html)과 비교용 API(/api/time)를 돌려준다
//   2) WebSocket: 연결을 유지하고, 한 사람이 보낸 메시지를 접속한 모든 사람에게 보낸다(브로드캐스트)
//
// ─── HTTP와 WebSocket의 차이 (P0-1) ──────────────────────────────────
// HTTP  : 브라우저가 묻고(요청) → 서버가 한 번 답하면(응답) 끝. 서버는 먼저 말을 걸 수 없다.
// WebSocket: 처음 한 번은 "Upgrade: websocket" 헤더를 붙인 HTTP 요청으로 시작(핸드셰이크).
//            서버가 "101 Switching Protocols"로 답하면 연결이 계속 열려 있고,
//            이후로는 양쪽 누구나 아무 때나 메시지(프레임)를 보낼 수 있다.
//
// ─── 브로드캐스트의 원리 (P0-2) ──────────────────────────────────────
// 서버는 "지금 열려 있는 연결 목록"을 들고 있다가, 메시지 하나가 오면
// 목록을 한 바퀴 돌며 모두에게 send() 한다. 이것이 단체 채팅의 가장 단순한 형태.
//   - 연결이 생기면 목록에 넣고(connection), 닫히면 뺀다(close)
//   - 그런데 와이파이가 갑자기 끊기거나 노트북 덮개를 닫으면 close 신호가 안 올 수 있다.
//     그래서 서버가 주기적으로 ping을 보내고, pong(대답)이 없는 연결은 죽은 것으로 보고 정리한다(하트비트).
// ─────────────────────────────────────────────────────────────────────

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = process.env.PORT || 8080;
const HEARTBEAT_MS = Number(process.env.HEARTBEAT_MS) || 10000; // 10초마다 살아 있는지 확인

// 1) 일반 HTTP 서버 — 요청 하나에 응답 하나, 응답이 끝나면 이 요청은 끝
const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(path.join(__dirname, 'index.html')).pipe(res);
    return;
  }
  if (req.url === '/api/time') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ now: new Date().toLocaleTimeString('ko-KR') }));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('없는 주소예요');
});

// 핸드셰이크 엿보기 (P0-1): WebSocket 연결 요청은 'upgrade' 이벤트로 들어온다
server.on('upgrade', (req) => {
  console.log(`\n[핸드셰이크] ${req.method} ${req.url}  Upgrade: ${req.headers.upgrade}  Key: ${req.headers['sec-websocket-key']}`);
});

// 2) WebSocket 서버 — 같은 HTTP 서버(같은 포트)에 붙인다
const wss = new WebSocketServer({ server });

// ★ 서버가 직접 관리하는 연결 목록. Map<socket, { id, alive }>
//   (ws 라이브러리도 wss.clients에 같은 목록을 갖고 있지만, 원리를 보려고 직접 만든다)
const clients = new Map();
let nextId = 1;

// 주고받는 메시지는 JSON 문자열로 정한다 → 종류(type)로 "채팅"인지 "안내"인지 구분할 수 있다
//   { type: 'welcome', id, online }      나에게만: 내 번호
//   { type: 'chat', from, text, at }     모두에게: 누군가 보낸 채팅
//   { type: 'system', text, online }     모두에게: 입장·퇴장 안내와 현재 접속자 수
function sendTo(socket, payload) {
  // 이미 닫히는 중인 연결에 보내면 오류가 나므로, 열려 있을 때만 보낸다
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
}

function broadcast(payload) {
  const text = JSON.stringify(payload); // 한 번만 문자열로 만들고 모두에게 같은 것을 보낸다
  let sent = 0;
  for (const socket of clients.keys()) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(text);
      sent++;
    }
  }
  return sent;
}

// 목록에서 빼는 일은 이 함수 하나로만 한다 (close·하트비트 어느 쪽에서 끊겨도 같은 처리)
function removeClient(socket, reason) {
  const info = clients.get(socket);
  if (!info) return; // 이미 정리됨 (close가 두 번 와도 안전)
  clients.delete(socket);
  console.log(`[정리] #${info.id} 목록에서 뺌 (${reason}) → 남은 접속자 ${clients.size}명`);
  broadcast({ type: 'system', text: `#${info.id}님이 나갔어요`, online: clients.size });
}

wss.on('connection', (socket, req) => {
  const info = { id: nextId++, alive: true };
  clients.set(socket, info); // ★ 목록에 추가
  console.log(`[연결] #${info.id} 연결됨 (${req.socket.remoteAddress}) → 접속자 ${clients.size}명`);

  sendTo(socket, { type: 'welcome', id: info.id, online: clients.size });
  broadcast({ type: 'system', text: `#${info.id}님이 들어왔어요`, online: clients.size });

  // 하트비트: 브라우저는 ping을 받으면 자동으로 pong을 돌려준다 (화면 코드가 할 일 없음)
  socket.on('pong', () => { info.alive = true; });

  socket.on('message', (data, isBinary) => {
    if (isBinary) return; // 이 실습은 글자만 다룬다
    const text = data.toString().trim().slice(0, 1000); // 빈 글자·너무 긴 글자 막기
    if (!text) return;
    console.log(`[받음] #${info.id}: ${text}`);
    // ★ 보낸 사람을 포함해 모두에게 보낸다. 보낸 사람은 "서버가 받아서 모두에게 뿌렸다"는 것을 확인할 수 있다
    const count = broadcast({ type: 'chat', from: info.id, text, at: Date.now() });
    console.log(`[브로드캐스트] ${count}명에게 보냄`);
  });

  // 정상적으로 닫힌 경우 (탭 닫기, 새로고침, "연결 끊기" 버튼)
  socket.on('close', (code) => removeClient(socket, `닫힘 코드 ${code}`));

  // 연결 하나의 오류가 서버 전체를 멈추지 않게 한다
  socket.on('error', (err) => console.log(`[오류] #${info.id}: ${err.message}`));
});

// ★ 하트비트: 주기적으로 모두에게 ping. 지난번 ping에 대답이 없었던 연결은 죽은 것으로 보고 끊는다
const heartbeat = setInterval(() => {
  for (const [socket, info] of clients) {
    if (!info.alive) {
      console.log(`[하트비트] #${info.id} 대답 없음 → 강제 종료`);
      socket.terminate(); // 상대에게 묻지 않고 바로 끊음 → close 이벤트가 와서 removeClient가 실행됨
      removeClient(socket, '하트비트 응답 없음'); // close가 늦게 오더라도 목록에서는 바로 뺀다
      continue;
    }
    info.alive = false; // 다음 확인 전까지 pong이 오면 다시 true가 된다
    socket.ping();
  }
}, HEARTBEAT_MS);

wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, () => {
  console.log(`실습 서버 실행 중: http://localhost:${PORT}`);
  console.log('브라우저 탭 두 개에서 위 주소를 열어 보세요. 끄려면 Ctrl + C');
});
