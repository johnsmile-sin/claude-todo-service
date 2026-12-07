// 채팅 저장소 인터페이스 — chat-service는 이 메서드만 쓴다
//   테스트: chat-store-memory.js  /  운영: chat-store-firebase.js (Realtime Database, 서비스 계정)
//
// 저장 구조 (docs/chat/03-event-protocol.md 7장, 보안 규칙에 없음 = 클라이언트 직접 접근 차단)
//   chatRooms/{roomId}                    { type, teamId?, memberIds?{uid:true}, lastSeq, lastMessage?, createdAt }
//   chatMessages/{roomId}/{seq 10자리}     { clientMsgId, senderId, senderName, content, createdAt }
//   chatClientIds/{roomId}/{clientMsgId}  'pending' | seq      — 재전송 중복 방지
//   userChats/{uid}/{roomId}              { lastReadSeq?, joinedAt? }  — 내 DM 목록 + 읽은 위치
//
// ── 왜 트랜잭션이 필요한가 ──
// 두 사람이 동시에 보내면 서버가 거의 같은 순간에 "lastSeq를 읽고 +1 해서 저장"을 두 번 한다.
// 그냥 읽고 쓰면 둘 다 5를 읽어 둘 다 6을 쓰게 되고, 메시지 하나가 다른 메시지를 덮어쓴다.
// 트랜잭션은 "읽은 뒤 그사이 값이 바뀌었으면 처음부터 다시"를 DB가 보장해 6과 7이 겹치지 않게 한다.
// clientMsgId 자리 잡기도 같은 이유: "있는지 보고 없으면 쓰기"를 한 번에 해야 재전송이 두 번 저장되지 않는다.

// 메서드 (모두 async)
//   getRoom(roomId)                                  → room | null
//   ensureDmRoom(roomId, uids, now)                  → room   (없으면 만들고, 두 사람 userChats에 등록)
//   reserveClientMsgId(roomId, clientMsgId)          → { status: 'reserved' } | { status: 'pending' } | { status: 'done', seq }
//   releaseClientMsgId(roomId, clientMsgId)          → 저장 실패 시 'pending' 자리 풀기
//   appendMessage(roomId, msg, roomInit)             → { seq, room }  (seq 트랜잭션 + 메시지 + clientMsgId 기록)
//   getMessage(roomId, seq)                          → msg(+seq) | null
//   getLatest(roomId, limit)                         → { messages, hasMore }  오래된 → 최신 순
//   getBefore(roomId, beforeSeq, limit)              → { messages, hasMore }
//   getAfter(roomId, afterSeq, limit)                → { messages, hasMore }
//   getUserChats(uid)                                → { [roomId]: { lastReadSeq?, joinedAt? } }
//   setLastReadSeq(uid, roomId, seq)                 → true(저장) | false(기존 값이 같거나 큼)
//   getLastReadSeqs(roomId, uids)                    → { [uid]: lastReadSeq | null }  (읽음 표시용)
//   -- 기존 앱 데이터 읽기 (팀·이름) --
//   getTeam(teamId)                                  → { name, members: { uid: { name } } } | null
//   getUserTeamIds(uid)                              → [teamId]
//   getUserName(uid)                                 → string

const STORE_METHODS = [
  'getRoom', 'ensureDmRoom', 'reserveClientMsgId', 'releaseClientMsgId', 'appendMessage', 'getMessage',
  'getLatest', 'getBefore', 'getAfter', 'getUserChats', 'setLastReadSeq', 'getLastReadSeqs',
  'getTeam', 'getUserTeamIds', 'getUserName',
];

function assertStore(store) {
  for (const m of STORE_METHODS) {
    if (typeof store[m] !== 'function') throw new Error(`chat store: ${m} 메서드가 없습니다`);
  }
  return store;
}

// seq → 10자리 키 ("0000000042"). 키 순서 = 메시지 순서
const seqKey = (seq) => String(seq).padStart(10, '0');

// 팀 삭제 시 함께 지울 경로 (routes/teams.js의 한 번에 지우는 patch에 합친다)
function teamChatDeletePatch(teamId, memberUids) {
  const roomId = `team:${teamId}`;
  const patch = {
    [`chatRooms/${roomId}`]: null,
    [`chatMessages/${roomId}`]: null,
    [`chatClientIds/${roomId}`]: null,
  };
  for (const uid of memberUids) patch[`userChats/${uid}/${roomId}`] = null;
  return patch;
}

module.exports = { STORE_METHODS, assertStore, seqKey, teamChatDeletePatch };
