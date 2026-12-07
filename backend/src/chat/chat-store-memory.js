// 채팅 저장소 — 메모리 구현 (테스트용). 인터페이스: chat-store.js
// 각 메서드는 await 없이 읽고 쓰므로 자바스크립트에서 중간에 끼어들 수 없다 = 트랜잭션과 같은 효과

const { assertStore } = require('./chat-store');

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function createMemoryStore() {
  const rooms = new Map();      // roomId → room
  const messages = new Map();   // roomId → Map(seq → msg)
  const clientIds = new Map();  // roomId → Map(clientMsgId → 'pending' | seq)
  const userChats = new Map();  // uid → Map(roomId → { lastReadSeq?, joinedAt? })
  // 기존 앱 데이터 (테스트에서 채움)
  const teams = new Map();      // teamId → { name, members: { uid: { name } } }
  const users = new Map();      // uid → { name }

  const mapOf = (outer, key) => {
    if (!outer.has(key)) outer.set(key, new Map());
    return outer.get(key);
  };
  const page = (list, limit, fromEnd) => {
    const hasMore = list.length > limit;
    const messagesOut = hasMore ? (fromEnd ? list.slice(list.length - limit) : list.slice(0, limit)) : list;
    return { messages: messagesOut.map(clone), hasMore };
  };
  const sorted = (roomId) => [...(messages.get(roomId) || new Map()).values()].sort((a, b) => a.seq - b.seq);

  const store = {
    async getRoom(roomId) {
      return clone(rooms.get(roomId)) || null;
    },

    async ensureDmRoom(roomId, uids, now) {
      if (!rooms.has(roomId)) {
        rooms.set(roomId, { type: 'dm', memberIds: { [uids[0]]: true, [uids[1]]: true }, lastSeq: 0, createdAt: now });
      }
      const room = rooms.get(roomId);
      for (const uid of uids) {
        const entry = mapOf(userChats, uid).get(roomId) || {};
        if (!entry.joinedAt) mapOf(userChats, uid).set(roomId, { ...entry, joinedAt: room.createdAt });
      }
      return clone(room);
    },

    async reserveClientMsgId(roomId, clientMsgId) {
      const ids = mapOf(clientIds, roomId);
      if (!ids.has(clientMsgId)) {
        ids.set(clientMsgId, 'pending');
        return { status: 'reserved' };
      }
      const v = ids.get(clientMsgId);
      return v === 'pending' ? { status: 'pending' } : { status: 'done', seq: v };
    },

    async releaseClientMsgId(roomId, clientMsgId) {
      const ids = mapOf(clientIds, roomId);
      if (ids.get(clientMsgId) === 'pending') ids.delete(clientMsgId);
    },

    async appendMessage(roomId, msg, roomInit = {}) {
      const room = rooms.get(roomId) || { ...roomInit, lastSeq: 0, createdAt: msg.createdAt };
      const seq = (room.lastSeq || 0) + 1;
      room.lastSeq = seq;
      room.lastMessage = msg.lastMessage;
      rooms.set(roomId, room);
      const { lastMessage, ...stored } = msg;
      mapOf(messages, roomId).set(seq, { ...stored, seq });
      mapOf(clientIds, roomId).set(msg.clientMsgId, seq);
      return { seq, room: clone(room) };
    },

    async getMessage(roomId, seq) {
      return clone((messages.get(roomId) || new Map()).get(seq)) || null;
    },

    async getLatest(roomId, limit) {
      return page(sorted(roomId), limit, true);
    },

    async getBefore(roomId, beforeSeq, limit) {
      return page(sorted(roomId).filter((m) => m.seq < beforeSeq), limit, true);
    },

    async getAfter(roomId, afterSeq, limit) {
      return page(sorted(roomId).filter((m) => m.seq > afterSeq), limit, false);
    },

    async getUserChats(uid) {
      return Object.fromEntries([...(userChats.get(uid) || new Map())].map(([k, v]) => [k, clone(v)]));
    },

    async setLastReadSeq(uid, roomId, seq) {
      const chats = mapOf(userChats, uid);
      const entry = chats.get(roomId) || {};
      if (entry.lastReadSeq != null && entry.lastReadSeq >= seq) return false;
      chats.set(roomId, { ...entry, lastReadSeq: seq });
      return true;
    },

    async getLastReadSeqs(roomId, uids) {
      return Object.fromEntries(uids.map((u) => {
        const entry = (userChats.get(u) || new Map()).get(roomId);
        return [u, entry && entry.lastReadSeq != null ? entry.lastReadSeq : null];
      }));
    },

    async getTeam(teamId) {
      return clone(teams.get(teamId)) || null;
    },

    async getUserTeamIds(uid) {
      return [...teams].filter(([, t]) => t.members && t.members[uid]).map(([id]) => id);
    },

    async getUserName(uid) {
      return (users.get(uid) || {}).name || '';
    },

    // ── 테스트 도우미 (인터페이스 밖) ──
    _setTeam(teamId, team) { teams.set(teamId, clone(team)); },
    _deleteTeam(teamId) { teams.delete(teamId); },
    _setUser(uid, user) { users.set(uid, clone(user)); },
    _clientIds(roomId) { return Object.fromEntries(clientIds.get(roomId) || []); },
    _messageCount(roomId) { return (messages.get(roomId) || new Map()).size; },
  };
  return assertStore(store);
}

module.exports = { createMemoryStore };
