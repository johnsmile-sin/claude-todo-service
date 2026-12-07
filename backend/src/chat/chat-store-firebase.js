// 채팅 저장소 — Firebase Realtime Database 구현 (운영). 인터페이스: chat-store.js
// 기존 adminDb 대신 admin.database()를 직접 쓴다: 트랜잭션과 정렬·개수 제한 조회가 필요해서
// 서비스 계정 권한이라 보안 규칙을 거치지 않는다 → 권한 확인은 chat-service가 먼저 한다

const { assertStore, seqKey } = require('./chat-store');

function createFirebaseStore(db) {
  const ref = (path) => db.ref(path);
  const val = async (path) => (await ref(path).once('value')).val();

  // 조회 결과 → 오래된 → 최신 순 배열 (키에서 seq 복원)
  const toList = (snap) => {
    const out = [];
    snap.forEach((child) => { out.push({ ...child.val(), seq: Number(child.key) }); });
    return out;
  };
  const page = (list, limit, fromEnd) => {
    const hasMore = list.length > limit;
    if (!hasMore) return { messages: list, hasMore };
    return { messages: fromEnd ? list.slice(list.length - limit) : list.slice(0, limit), hasMore };
  };

  const store = {
    async getRoom(roomId) {
      return val(`chatRooms/${roomId}`);
    },

    async ensureDmRoom(roomId, uids, now) {
      // 없을 때만 만든다 (두 사람이 동시에 시작해도 방은 하나)
      const result = await ref(`chatRooms/${roomId}`).transaction((cur) => {
        if (cur) return undefined; // 이미 있음 → 그대로
        return { type: 'dm', memberIds: { [uids[0]]: true, [uids[1]]: true }, lastSeq: 0, createdAt: now };
      });
      const room = result.snapshot.val();
      // 두 사람의 DM 목록에 등록 (같은 값이라 여러 번 써도 안전)
      await ref().update({
        [`userChats/${uids[0]}/${roomId}/joinedAt`]: room.createdAt,
        [`userChats/${uids[1]}/${roomId}/joinedAt`]: room.createdAt,
      });
      return room;
    },

    async reserveClientMsgId(roomId, clientMsgId) {
      const result = await ref(`chatClientIds/${roomId}/${clientMsgId}`).transaction((cur) => (cur === null ? 'pending' : undefined));
      if (result.committed) return { status: 'reserved' };
      const v = result.snapshot.val();
      return v === 'pending' ? { status: 'pending' } : { status: 'done', seq: v };
    },

    async releaseClientMsgId(roomId, clientMsgId) {
      await ref(`chatClientIds/${roomId}/${clientMsgId}`).transaction((cur) => (cur === 'pending' ? null : undefined));
    },

    async appendMessage(roomId, msg, roomInit = {}) {
      const { lastMessage, ...stored } = msg;
      // ① 방 번호를 트랜잭션으로 +1 (팀 방은 첫 메시지 때 방 정보를 만든다)
      const result = await ref(`chatRooms/${roomId}`).transaction((cur) => {
        const room = cur || { ...roomInit, lastSeq: 0, createdAt: msg.createdAt };
        room.lastSeq = (room.lastSeq || 0) + 1;
        if (lastMessage) room.lastMessage = lastMessage; // undefined 값은 Firebase에 쓸 수 없다
        return room;
      });
      if (!result.committed) throw new Error('seq transaction aborted');
      const room = result.snapshot.val();
      const seq = room.lastSeq;
      // ② 메시지 저장 + 중복 방지 색인에 seq 기록 (한 번에)
      await ref().update({
        [`chatMessages/${roomId}/${seqKey(seq)}`]: stored,
        [`chatClientIds/${roomId}/${msg.clientMsgId}`]: seq,
      });
      return { seq, room };
    },

    async getMessage(roomId, seq) {
      const m = await val(`chatMessages/${roomId}/${seqKey(seq)}`);
      return m ? { ...m, seq } : null;
    },

    async getLatest(roomId, limit) {
      const snap = await ref(`chatMessages/${roomId}`).orderByKey().limitToLast(limit + 1).once('value');
      return page(toList(snap), limit, true);
    },

    async getBefore(roomId, beforeSeq, limit) {
      if (beforeSeq <= 1) return { messages: [], hasMore: false };
      const snap = await ref(`chatMessages/${roomId}`).orderByKey().endAt(seqKey(beforeSeq - 1)).limitToLast(limit + 1).once('value');
      return page(toList(snap), limit, true);
    },

    async getAfter(roomId, afterSeq, limit) {
      const snap = await ref(`chatMessages/${roomId}`).orderByKey().startAt(seqKey(afterSeq + 1)).limitToFirst(limit + 1).once('value');
      return page(toList(snap), limit, false);
    },

    async getUserChats(uid) {
      return (await val(`userChats/${uid}`)) || {};
    },

    async setLastReadSeq(uid, roomId, seq) {
      const result = await ref(`userChats/${uid}/${roomId}/lastReadSeq`).transaction((cur) => (cur == null || seq > cur ? seq : undefined));
      return result.committed;
    },

    async getLastReadSeqs(roomId, uids) {
      const values = await Promise.all(uids.map((u) => val(`userChats/${u}/${roomId}/lastReadSeq`)));
      return Object.fromEntries(uids.map((u, i) => [u, values[i] == null ? null : values[i]]));
    },

    async getTeam(teamId) {
      return val(`teams/${teamId}`);
    },

    async getUserTeamIds(uid) {
      return Object.keys((await val(`userTeams/${uid}`)) || {});
    },

    async getUserName(uid) {
      return (await val(`users/${uid}/name`)) || '';
    },
  };
  return assertStore(store);
}

module.exports = { createFirebaseStore };
