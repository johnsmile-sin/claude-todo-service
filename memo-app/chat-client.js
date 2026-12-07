// 채팅 클라이언트 — 연결·재연결·토큰 갱신·ack·놓친 메시지 복구 (DOM 없음 → 다른 화면·앱에서 재사용)
// 사용 예: docs/chat/chat-client.md / 화면: chat-view.js / 계산: chat-model.js
//
// 상태(status): connecting → connected ⇄ disconnected / reconnecting,  첫 연결이 5초 넘게 걸리면 waking(Render 깨우는 중)
// 이벤트(on): status, session, message, room:added, room:updated, presence, typing, read, synced, resync, room-error, auth-failed

import { EVENTS, ERRORS, LIMITS, errorMessage } from './chat-protocol.js';
import { newClientMsgId } from './chat-model.js';

export class ChatRequestError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// Socket.IO 클라이언트는 백엔드가 제공하는 파일을 그대로 쓴다 (빌드·CDN 불필요)
const defaultLoadIo = async (url) => (await import(`${url}/socket.io/socket.io.esm.min.js`)).io;

export function createChatClient({
  url,                                 // 백엔드 주소 (api.js의 BASE_URL)
  getToken,                            // () => 지금 idToken
  refreshToken = async () => null,     // () => 새 idToken | null (api.js의 refreshSession)
  loadIo = defaultLoadIo,
  now = () => Date.now(),
  timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t) },
}) {
  const listeners = new Map();
  let socket = null;
  let status = 'idle';
  let wakeTimer = null;
  let everConnected = false;
  let authRetried = false;      // 토큰 갱신 후 재시도는 한 번만 (무한 반복 방지)
  let openRoom = null;          // { roomId, lastSeq } — 재연결 후 놓친 메시지를 받을 방
  const typing = new Map();     // roomId → { sentAt, idleTimer }

  function fire(event, data) {
    for (const fn of listeners.get(event) || []) {
      try { fn(data); } catch (err) { console.error(`[chat ${event}]`, err); }
    }
  }
  function setStatus(next) {
    if (next === status) return;
    status = next;
    fire('status', next);
  }

  // ack 요청: 5초 안에 답이 없으면 TIMEOUT, 서버 오류는 코드 + 한국어 문구
  function request(event, payload = {}) {
    if (!socket) return Promise.reject(new ChatRequestError('NOT_CONNECTED', '채팅 서버에 연결되지 않았어요'));
    return new Promise((resolve, reject) => {
      socket.timeout(LIMITS.ACK_TIMEOUT_MS).emit(event, payload, (err, res) => {
        if (err) return reject(new ChatRequestError('TIMEOUT', '응답이 없어요. 다시 시도해 주세요'));
        if (!res || !res.ok) {
          const code = (res && res.error && res.error.code) || ERRORS.SERVER_ERROR;
          return reject(new ChatRequestError(code, (res && res.error && res.error.message) || errorMessage(code)));
        }
        resolve(res.data);
      });
    });
  }

  const seen = (seq) => { if (openRoom && seq > openRoom.lastSeq) openRoom.lastSeq = seq; };

  // 재연결 후: 열려 있던 방의 놓친 메시지 받기. 너무 많으면(hasMore) 화면이 방을 다시 연다
  async function resync() {
    if (!openRoom) return;
    const { roomId, lastSeq } = openRoom;
    try {
      const data = await request(EVENTS.ROOM_SYNC, { roomId, afterSeq: lastSeq });
      if (!openRoom || openRoom.roomId !== roomId) return;
      if (data.hasMore) { fire('resync', { roomId }); return; }
      data.messages.forEach((m) => seen(m.seq));
      fire('synced', { roomId, messages: data.messages });
    } catch (err) {
      fire('room-error', { roomId, code: err.code, message: err.message });
    }
  }

  async function connect() {
    if (socket) return;
    const io = await loadIo(url);
    if (socket) return;
    setStatus('connecting');
    wakeTimer = timers.set(() => { if (status !== 'connected') setStatus('waking'); }, LIMITS.WAKE_NOTICE_MS);

    // auth를 함수로 넘겨 연결·재연결 때마다 그 순간의 최신 토큰을 보낸다
    socket = io(url, { auth: (cb) => cb({ token: getToken() || '' }) });

    socket.on('connect', () => {
      if (wakeTimer) { timers.clear(wakeTimer); wakeTimer = null; }
      everConnected = true;
      authRetried = false;
      setStatus('connected');
    });
    socket.on('disconnect', (reason) => {
      setStatus('disconnected');
      if (reason === 'io server disconnect') socket.connect(); // 서버가 끊은 경우는 자동 재연결이 안 됨
    });
    socket.io.on('reconnect_attempt', () => setStatus(everConnected ? 'reconnecting' : 'waking'));
    socket.on('connect_error', async (err) => {
      const code = err && err.data && err.data.code;
      if (code === ERRORS.AUTH_INVALID || code === ERRORS.AUTH_REQUIRED) {
        // 서버가 토큰을 거부 → 갱신 후 한 번 다시 연결 (이 경우 Socket.IO는 스스로 재연결하지 않는다)
        const token = !authRetried ? await refreshToken() : null;
        authRetried = true;
        if (token) { socket.connect(); return; }
        setStatus('disconnected');
        fire('auth-failed', { code });
        return;
      }
      // 네트워크 문제: Socket.IO가 알아서 다시 시도한다
      if (everConnected) setStatus('reconnecting');
    });

    socket.on(EVENTS.SESSION_READY, (data) => {
      fire('session', data);
      resync();
    });
    socket.on(EVENTS.MESSAGE_NEW, ({ message }) => {
      if (openRoom && message.roomId === openRoom.roomId) seen(message.seq);
      fire('message', message);
    });
    socket.on(EVENTS.ROOM_ADDED, ({ room }) => fire('room:added', room));
    socket.on(EVENTS.ROOM_UPDATED, (data) => fire('room:updated', data));
    socket.on(EVENTS.PRESENCE_UPDATE, (data) => fire('presence', data));
    socket.on(EVENTS.TYPING_UPDATE, (data) => fire('typing', data));
    socket.on(EVENTS.READ_UPDATE, (data) => fire('read', data)); // { roomId, uid, lastReadSeq }
  }

  function disconnect() {
    if (wakeTimer) { timers.clear(wakeTimer); wakeTimer = null; }
    for (const t of typing.values()) timers.clear(t.idleTimer);
    typing.clear();
    if (socket) { socket.disconnect(); socket = null; }
    openRoom = null;
    setStatus('idle');
  }

  // ── 입력 중: 최대 2초에 1번 start, 3초 입력 없으면 stop ──
  function startTyping(roomId) {
    if (!socket) return;
    const t = typing.get(roomId) || { sentAt: -Infinity, idleTimer: null }; // 처음에는 바로 보낸다
    if (now() - t.sentAt >= LIMITS.TYPING_THROTTLE_MS) {
      socket.emit(EVENTS.TYPING_START, { roomId });
      t.sentAt = now();
    }
    if (t.idleTimer) timers.clear(t.idleTimer);
    t.idleTimer = timers.set(() => stopTyping(roomId), LIMITS.TYPING_IDLE_MS);
    typing.set(roomId, t);
  }

  function stopTyping(roomId, { silent = false } = {}) {
    const t = typing.get(roomId);
    if (!t) return;
    timers.clear(t.idleTimer);
    typing.delete(roomId);
    if (!silent && socket) socket.emit(EVENTS.TYPING_STOP, { roomId });
  }

  return {
    connect,
    disconnect,
    getStatus: () => status,
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => this.off(event, fn);
    },
    off(event, fn) {
      const set = listeners.get(event);
      if (set) set.delete(fn);
    },

    listRooms: () => request(EVENTS.ROOM_LIST).then((d) => d.rooms),
    async openRoom(roomId) {
      const data = await request(EVENTS.ROOM_OPEN, { roomId });
      openRoom = { roomId, lastSeq: data.messages.reduce((max, m) => Math.max(max, m.seq), 0) };
      return data;
    },
    closeRoom() {
      if (openRoom) stopTyping(openRoom.roomId);
      openRoom = null;
    },
    loadHistory: (roomId, beforeSeq) => request(EVENTS.ROOM_HISTORY, { roomId, beforeSeq }),
    // 같은 clientMsgId로 다시 부르면 재전송 (서버가 한 번만 저장)
    async sendMessage(roomId, content, clientMsgId = newClientMsgId()) {
      stopTyping(roomId, { silent: true }); // 서버가 전송과 함께 입력 중을 해제한다
      const { message } = await request(EVENTS.MESSAGE_SEND, { roomId, clientMsgId, content });
      if (openRoom && openRoom.roomId === roomId) seen(message.seq);
      return message;
    },
    markRead: (roomId, seq) => request(EVENTS.ROOM_READ, { roomId, seq }),
    openDm: (target) => request(EVENTS.DM_OPEN, target).then((d) => d.room), // { email } 또는 { uid }
    startTyping,
    stopTyping,
  };
}
