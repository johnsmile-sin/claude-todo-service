// 채팅 계산 — 방 정렬, 안 읽은 수, 메시지 병합, 날짜 구분선 (순수 함수, tests/chat-model.test.mjs)
// DOM·소켓을 모른다 → chat-view.js와 다른 앱이 함께 쓴다

import { toDateKey, formatDateShort } from './date-utils.js';

const lastAt = (r) => (r.lastMessage && r.lastMessage.createdAt) || r.createdAt || 0;

// 방 목록: 마지막 메시지 시각이 최근인 순
export function sortRooms(rooms) {
  return [...rooms].sort((a, b) => lastAt(b) - lastAt(a));
}

export function totalUnread(rooms) {
  return rooms.reduce((sum, r) => sum + (r.unread || 0), 0);
}

// 방 하나를 바꾼 새 배열 (없으면 그대로)
function updateRoom(rooms, roomId, fn) {
  return rooms.map((r) => (r.id === roomId ? fn(r) : r));
}

// room:added / 새로 받은 방 정보 → 있으면 교체, 없으면 추가
export function upsertRoom(rooms, room) {
  return sortRooms(rooms.some((r) => r.id === room.id) ? updateRoom(rooms, room.id, () => room) : [...rooms, room]);
}

// room:updated → 마지막 메시지만 갱신 (안 읽은 수는 message:new에서 센다)
export function applyRoomUpdate(rooms, { roomId, lastSeq, lastMessage }) {
  return sortRooms(updateRoom(rooms, roomId, (r) => (lastSeq >= (r.lastSeq || 0) ? { ...r, lastSeq, lastMessage } : r)));
}

// message:new → 보고 있지 않은 방이고 남이 보낸 메시지면 안 읽은 수 +1
// 이미 반영된 메시지(seq가 지금 lastSeq 이하)는 다시 세지 않는다 (서버는 message:new를 room:updated보다 먼저 보낸다)
export function applyNewMessage(rooms, message, { activeRoomId = null, myUid = '' } = {}) {
  return sortRooms(updateRoom(rooms, message.roomId, (r) => {
    if (message.seq <= (r.lastSeq || 0)) return r;
    const counts = message.roomId !== activeRoomId && message.sender.uid !== myUid;
    return {
      ...r,
      lastSeq: message.seq,
      lastMessage: { content: message.content.replace(/\s+/g, ' ').slice(0, 50), senderName: message.sender.name, createdAt: message.createdAt },
      unread: (r.unread || 0) + (counts ? 1 : 0),
    };
  }));
}

export function markRoomRead(rooms, roomId) {
  return updateRoom(rooms, roomId, (r) => ({ ...r, unread: 0 }));
}

// ── 메시지 ──
// 확정 메시지(seq 있음)는 id로 중복 제거 후 seq 순.
// 보내는 중·실패(pending: seq 없음)는 맨 뒤에 두고, 같은 clientMsgId의 확정 메시지가 오면 없앤다.
export function mergeMessages(existing, incoming) {
  const confirmed = new Map();
  const pending = [];
  for (const m of [...existing, ...incoming]) {
    if (m.seq != null) confirmed.set(m.id, m);
    else pending.push(m);
  }
  const confirmedIds = new Set([...confirmed.values()].map((m) => m.clientMsgId));
  const pendingByCid = new Map();
  for (const p of pending) if (!confirmedIds.has(p.clientMsgId)) pendingByCid.set(p.clientMsgId, p); // 같은 ID는 마지막 상태로
  return [...[...confirmed.values()].sort((a, b) => a.seq - b.seq), ...pendingByCid.values()];
}

// 보내는 중 메시지 (화면에 먼저 보여 줄 것)
export function pendingMessage({ roomId, clientMsgId, content, me, now }) {
  return { id: `pending:${clientMsgId}`, roomId, seq: null, clientMsgId, sender: { uid: me.uid, name: me.name }, content, createdAt: now, status: 'sending' };
}

export function setPendingStatus(messages, clientMsgId, status) {
  return messages.map((m) => (m.seq == null && m.clientMsgId === clientMsgId ? { ...m, status } : m));
}

export function lastConfirmedSeq(messages) {
  let max = 0;
  for (const m of messages) if (m.seq != null && m.seq > max) max = m.seq;
  return max;
}

export function firstConfirmedSeq(messages) {
  const m = messages.find((x) => x.seq != null);
  return m ? m.seq : null;
}

// 읽음 표시: 이 메시지를 아직 읽지 않은 사람 수 (보낸 사람 제외, 메시지 뒤에 방에 들어온 사람 제외)
// members: [{ uid, lastReadSeq, joinedAt }]
export function unreadReaders(message, members) {
  if (message.seq == null) return 0; // 보내는 중인 메시지는 아직 셀 수 없다
  let n = 0;
  for (const m of members) {
    if (m.uid === message.sender.uid) continue;
    if ((m.joinedAt || 0) > message.createdAt) continue;
    if ((m.lastReadSeq || 0) < message.seq) n++;
  }
  return n;
}

// 날짜 구분선 넣기: [{ type: 'date', key, label } | { type: 'message', message }]
export function withDateDividers(messages) {
  const out = [];
  let prev = null;
  for (const m of messages) {
    const key = toDateKey(new Date(m.createdAt));
    if (key !== prev) {
      out.push({ type: 'date', key, label: formatDateShort(key) });
      prev = key;
    }
    out.push({ type: 'message', message: m });
  }
  return out;
}

// '오후 3:05'
export function formatTime(ms) {
  const d = new Date(ms);
  const h = d.getHours();
  return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// 입력 중 문구 (나는 빼고)
export function typingText(users, myUid) {
  const others = users.filter((u) => u.uid !== myUid);
  if (!others.length) return '';
  if (others.length === 1) return `${others[0].name}님이 입력 중…`;
  return `${others[0].name}님 외 ${others.length - 1}명이 입력 중…`;
}

export const STATUS_LABELS = Object.freeze({
  connecting: '연결 중…',
  connected: '연결됨',
  disconnected: '연결 끊김',
  reconnecting: '다시 연결 중…',
  waking: '서버 깨우는 중… (최대 1분)',
});

// 클라이언트 메시지 ID (chat-protocol의 isValidClientMsgId 형식)
export function newClientMsgId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
