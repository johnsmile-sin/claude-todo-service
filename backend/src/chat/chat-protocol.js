// 채팅 프로토콜 — 이벤트 이름·에러 코드·제한값·방 ID·payload 검증 (docs/chat/03-event-protocol.md)
// 브라우저 사본: memo-app/chat-protocol.js (ES 모듈). 내보내는 값이 같아야 한다 → backend/test/chat-protocol.test.js
// 이 파일을 고치면 브라우저 사본도 똑같이 고친다.

const EVENTS = Object.freeze({
  // C→S 요청 (ack로 응답)
  ROOM_LIST: 'room:list',
  ROOM_OPEN: 'room:open',
  ROOM_HISTORY: 'room:history',
  ROOM_SYNC: 'room:sync',
  ROOM_READ: 'room:read',
  DM_OPEN: 'dm:open',
  MESSAGE_SEND: 'message:send',
  // C→S 알림 (ack 없음)
  TYPING_START: 'typing:start',
  TYPING_STOP: 'typing:stop',
  // S→C 알림
  SESSION_READY: 'session:ready',
  ROOM_ADDED: 'room:added',
  ROOM_UPDATED: 'room:updated',
  MESSAGE_NEW: 'message:new',
  PRESENCE_UPDATE: 'presence:update',
  TYPING_UPDATE: 'typing:update',
  READ_UPDATE: 'read:update',       // 누군가 읽은 위치가 바뀜 → 내 메시지의 '안 읽은 사람 수' 갱신
});

const ERRORS = Object.freeze({
  INVALID_PAYLOAD: 'INVALID_PAYLOAD',
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  AUTH_INVALID: 'AUTH_INVALID',
  ROOM_NOT_FOUND: 'ROOM_NOT_FOUND',
  NOT_A_MEMBER: 'NOT_A_MEMBER',
  USER_NOT_FOUND: 'USER_NOT_FOUND',
  CANNOT_DM_SELF: 'CANNOT_DM_SELF',
  MESSAGE_EMPTY: 'MESSAGE_EMPTY',
  MESSAGE_TOO_LONG: 'MESSAGE_TOO_LONG',
  RATE_LIMITED: 'RATE_LIMITED',
  SERVER_ERROR: 'SERVER_ERROR',
});

// 화면에 보여 줄 문구 (코드는 보여 주지 않는다)
const ERROR_MESSAGES = Object.freeze({
  INVALID_PAYLOAD: '요청 형식이 올바르지 않아요',
  AUTH_REQUIRED: '로그인이 필요해요',
  AUTH_INVALID: '로그인이 만료되었어요. 다시 로그인해 주세요',
  ROOM_NOT_FOUND: '대화방을 찾을 수 없어요',
  NOT_A_MEMBER: '이 대화방에 참여하고 있지 않아요',
  USER_NOT_FOUND: '가입하지 않은 이메일이에요',
  CANNOT_DM_SELF: '자기 자신과는 대화할 수 없어요',
  MESSAGE_EMPTY: '메시지를 입력해 주세요',
  MESSAGE_TOO_LONG: '메시지는 1000자까지 보낼 수 있어요',
  RATE_LIMITED: '메시지를 너무 빨리 보내고 있어요. 잠시 후 다시 보내 주세요',
  SERVER_ERROR: '잠시 문제가 생겼어요. 다시 시도해 주세요',
});

const LIMITS = Object.freeze({
  MESSAGE_MAX: 1000,
  PAGE_SIZE: 30,
  SYNC_MAX: 200,
  PREVIEW_MAX: 50,
  TYPING_THROTTLE_MS: 2000,
  TYPING_IDLE_MS: 3000,
  TYPING_EXPIRE_MS: 5000,
  OFFLINE_GRACE_MS: 5000,
  ACK_TIMEOUT_MS: 5000,
  WAKE_NOTICE_MS: 5000,
  RATE_LIMIT: Object.freeze({ count: 10, perMs: 10000 }),
  EMAIL_MAX: 254,
});

function errorMessage(code) {
  return ERROR_MESSAGES[code] || ERROR_MESSAGES.SERVER_ERROR;
}

// ── ID ──
// 팀 ID(Firebase push 키)와 uid 모두 이 형식. Realtime Database 키로 안전한 문자만
function isValidId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(id);
}

// 클라이언트가 만드는 메시지 ID (UUID 등)
function isValidClientMsgId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(id);
}

// ── 방 ID ──
// 팀: "team:{teamId}", DM: "dm:{작은uid}:{큰uid}" → 같은 두 사람은 누가 시작해도 같은 방
function teamRoomId(teamId) {
  return `team:${teamId}`;
}

function dmRoomId(uidA, uidB) {
  const [a, b] = [uidA, uidB].sort();
  return `dm:${a}:${b}`;
}

// 방 ID 해석. 형식이 틀리면 null
function parseRoomId(roomId) {
  if (typeof roomId !== 'string') return null;
  const parts = roomId.split(':');
  if (parts[0] === 'team' && parts.length === 2 && isValidId(parts[1])) {
    return { type: 'team', teamId: parts[1] };
  }
  if (parts[0] === 'dm' && parts.length === 3 && isValidId(parts[1]) && isValidId(parts[2]) && parts[1] < parts[2]) {
    return { type: 'dm', uids: [parts[1], parts[2]] };
  }
  return null;
}

function isValidRoomId(roomId) {
  return parseRoomId(roomId) !== null;
}

// ── 메시지 ──
// 앞뒤 공백 제거, 줄바꿈은 \n으로 통일 (줄바꿈 자체는 허용)
function normalizeContent(content) {
  return String(content).replace(/\r\n?/g, '\n').trim();
}

// 방 목록 미리보기: 줄바꿈을 공백으로, 앞 50자
function previewOf(content) {
  return normalizeContent(content).replace(/\s+/g, ' ').slice(0, LIMITS.PREVIEW_MAX);
}

// ── payload 검증 ──
// 결과: { ok: true, value } (정리된 값) | { ok: false, code }
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isSeq = (v, min) => Number.isSafeInteger(v) && v >= min;
const okv = (value) => ({ ok: true, value });
const bad = (code) => ({ ok: false, code: code || 'INVALID_PAYLOAD' });

function validatePayload(event, payload) {
  if (payload === undefined) payload = {};
  if (!isObj(payload)) return bad();
  const p = payload;
  switch (event) {
    case EVENTS.ROOM_LIST:
      return okv({});
    case EVENTS.ROOM_OPEN:
    case EVENTS.TYPING_START:
    case EVENTS.TYPING_STOP:
      return isValidRoomId(p.roomId) ? okv({ roomId: p.roomId }) : bad();
    case EVENTS.ROOM_HISTORY:
      return isValidRoomId(p.roomId) && isSeq(p.beforeSeq, 1) ? okv({ roomId: p.roomId, beforeSeq: p.beforeSeq }) : bad();
    case EVENTS.ROOM_SYNC:
      return isValidRoomId(p.roomId) && isSeq(p.afterSeq, 0) ? okv({ roomId: p.roomId, afterSeq: p.afterSeq }) : bad();
    case EVENTS.ROOM_READ:
      return isValidRoomId(p.roomId) && isSeq(p.seq, 0) ? okv({ roomId: p.roomId, seq: p.seq }) : bad();
    case EVENTS.DM_OPEN:
      if (typeof p.email === 'string' && p.email.trim() && p.email.length <= LIMITS.EMAIL_MAX) return okv({ email: p.email.trim() });
      if (isValidId(p.uid)) return okv({ uid: p.uid });
      return bad();
    case EVENTS.MESSAGE_SEND: {
      if (!isValidRoomId(p.roomId) || !isValidClientMsgId(p.clientMsgId) || typeof p.content !== 'string') return bad();
      const content = normalizeContent(p.content);
      if (!content) return bad('MESSAGE_EMPTY');
      if (content.length > LIMITS.MESSAGE_MAX) return bad('MESSAGE_TOO_LONG');
      return okv({ roomId: p.roomId, clientMsgId: p.clientMsgId, content });
    }
    default:
      return bad();
  }
}

module.exports = {
  EVENTS,
  ERRORS,
  ERROR_MESSAGES,
  LIMITS,
  errorMessage,
  isValidId,
  isValidClientMsgId,
  teamRoomId,
  dmRoomId,
  parseRoomId,
  isValidRoomId,
  normalizeContent,
  previewOf,
  validatePayload,
};
