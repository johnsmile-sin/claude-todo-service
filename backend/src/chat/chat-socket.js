// Socket.IO 연결 — 토큰 인증, 이벤트 → chat-service 호출, ack 응답 (docs/chat/03-event-protocol.md 3·4장)
// 규칙은 chat-service에 있고, 여기는 "소켓 ↔ 서비스" 연결만 한다

const P = require('./chat-protocol');
const { ChatError } = require('./chat-service');

// ── 핸드셰이크 인증 ──
// 클라이언트: io(URL, { auth: (cb) => cb({ token }) }) → socket.handshake.auth.token
function createAuthMiddleware(verifyIdToken) {
  return async (socket, next) => {
    const token = socket.handshake && socket.handshake.auth && socket.handshake.auth.token;
    const fail = (code) => {
      const err = new Error(code);
      err.data = { code }; // 클라이언트 connect_error에서 err.data.code로 받는다
      next(err);
    };
    if (typeof token !== 'string' || !token) return fail(P.ERRORS.AUTH_REQUIRED);
    try {
      const decoded = await verifyIdToken(token);
      socket.data.uid = decoded.uid;
      next();
    } catch {
      fail(P.ERRORS.AUTH_INVALID);
    }
  };
}

// ── 요청 처리: 검증 → 서비스 → { ok, data } | { ok: false, error } ──
const REQUESTS = {
  [P.EVENTS.ROOM_LIST]: (svc, uid) => svc.listRooms(uid).then((rooms) => ({ rooms })),
  [P.EVENTS.ROOM_OPEN]: (svc, uid, p) => svc.openRoom(uid, p),
  [P.EVENTS.ROOM_HISTORY]: (svc, uid, p) => svc.history(uid, p),
  [P.EVENTS.ROOM_SYNC]: (svc, uid, p) => svc.sync(uid, p),
  [P.EVENTS.ROOM_READ]: (svc, uid, p) => svc.read(uid, p),
  [P.EVENTS.DM_OPEN]: (svc, uid, p) => svc.openDm(uid, p),
  [P.EVENTS.MESSAGE_SEND]: (svc, uid, p) => svc.sendMessage(uid, p),
};
const SIGNALS = {
  [P.EVENTS.TYPING_START]: (svc, uid, p) => svc.typingStart(uid, p),
  [P.EVENTS.TYPING_STOP]: (svc, uid, p) => svc.typingStop(uid, p),
};

const errorReply = (code) => ({ ok: false, error: { code, message: P.errorMessage(code) } });

async function handleRequest(service, event, uid, payload) {
  const v = P.validatePayload(event, payload);
  if (!v.ok) return errorReply(v.code);
  try {
    return { ok: true, data: await REQUESTS[event](service, uid, v.value) };
  } catch (err) {
    if (err instanceof ChatError) return errorReply(err.code);
    console.error(`[chat ${event}]`, err.message);
    return errorReply(P.ERRORS.SERVER_ERROR);
  }
}

async function handleSignal(service, event, uid, payload) {
  const v = P.validatePayload(event, payload);
  if (!v.ok) return;
  try {
    await SIGNALS[event](service, uid, v.value);
  } catch (err) {
    if (!(err instanceof ChatError)) console.error(`[chat ${event}]`, err.message);
  }
}

// 연결 하나에 이벤트 등록. 소켓은 user:{uid} 소켓룸에만 들어간다 (방 단위 소켓룸 없음)
async function onConnection(service, socket) {
  const uid = socket.data.uid;
  socket.join(`user:${uid}`);

  for (const event of Object.keys(REQUESTS)) {
    socket.on(event, async (payload, ack) => {
      if (typeof payload === 'function') { ack = payload; payload = {}; } // payload 없이 ack만 보낸 경우
      const reply = await handleRequest(service, event, uid, payload);
      if (typeof ack === 'function') ack(reply);
    });
  }
  for (const event of Object.keys(SIGNALS)) {
    socket.on(event, (payload) => { handleSignal(service, event, uid, payload); });
  }
  socket.on('disconnect', () => service.disconnect(uid));

  try {
    await service.connect(uid);
    socket.emit(P.EVENTS.SESSION_READY, await service.session(uid));
  } catch (err) {
    console.error('[chat session]', err.message);
    socket.emit(P.EVENTS.SESSION_READY, { user: { uid, name: '', online: true }, rooms: [] });
  }
}

// Socket.IO 서버를 기존 HTTP 서버(app.listen의 결과)에 붙인다
function attachChat(httpServer, { allowedOrigins, verifyIdToken, createService }) {
  const { Server } = require('socket.io');
  const io = new Server(httpServer, {
    cors: { origin: (origin, cb) => cb(null, !origin || allowedOrigins.includes(origin)), credentials: true },
  });
  const toRooms = (uids) => uids.map((u) => `user:${u}`);
  const service = createService({
    notify: (uids, event, payload) => { if (uids.length) io.to(toRooms(uids)).emit(event, payload); },
    notifyEach: (uid, event, payload) => io.to(`user:${uid}`).emit(event, payload),
  });
  io.use(createAuthMiddleware(verifyIdToken));
  io.on('connection', (socket) => { onConnection(service, socket); });
  return { io, service };
}

module.exports = { attachChat, createAuthMiddleware, handleRequest, handleSignal, onConnection, REQUESTS, SIGNALS };
