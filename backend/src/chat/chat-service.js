// 채팅 규칙 — 권한 확인, 방 목록, 메시지 전송, DM, 접속 상태, 입력 중 (docs/chat/03-event-protocol.md)
// 소켓을 모른다: 저장소(store)와 알림 함수(notify)를 받아서 쓴다 → 메모리 저장소로 테스트
//
// 알림은 방 단위 소켓룸이 아니라 "지금 멤버 명단"의 각 사람(user:{uid})에게 보낸다.
// 팀에서 나간 사람은 명단에 없으므로 다음 메시지부터 받지 못하고, 새 팀원은 바로 받는다.

const P = require('./chat-protocol');
const { normalizeEmail } = require('../lib/team-schema');

class ChatError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const NO_NAME = '이름 없음';

function createChatService({
  store,
  notify = () => {},                 // (uids[], event, payload) — 여러 사람에게 같은 내용
  notifyEach = () => {},             // (uid, event, payload) — 한 사람에게
  findUserByEmail = async () => null, // email → { uid } | null
  findUserByUid = async () => null,   // uid → { uid } | null
  now = () => Date.now(),
  timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t) },
  pendingWait = { tries: 30, ms: 100 }, // 같은 메시지가 처리 중일 때 기다리는 시간 (최대 3초)
}) {
  // ── 메모리 상태 (서버 재시작 시 사라져도 되는 것만) ──
  const sockets = new Map();      // uid → 연결 수
  const offlineTimers = new Map(); // uid → 오프라인 처리 예약
  const typing = new Map();       // roomId → Map(uid → { name, timer })
  const sendLog = new Map();      // uid → [보낸 시각] (도배 제한)

  // ── 방 권한 ──
  // 결과: { roomId, type, teamId?, team?, room(채팅 방 기록, 팀 방은 첫 메시지 전엔 null), memberIds[] }
  async function access(uid, roomId) {
    const parsed = P.parseRoomId(roomId);
    if (!parsed) throw new ChatError(P.ERRORS.ROOM_NOT_FOUND);
    if (parsed.type === 'team') {
      // 요청마다 팀원인지 확인 → 팀에서 나간 사람 차단
      const team = await store.getTeam(parsed.teamId);
      if (!team) throw new ChatError(P.ERRORS.ROOM_NOT_FOUND);
      if (!team.members || !team.members[uid]) throw new ChatError(P.ERRORS.NOT_A_MEMBER);
      const room = await store.getRoom(roomId);
      return { roomId, type: 'team', teamId: parsed.teamId, team, room, memberIds: Object.keys(team.members) };
    }
    if (!parsed.uids.includes(uid)) throw new ChatError(P.ERRORS.NOT_A_MEMBER);
    const room = await store.getRoom(roomId);
    if (!room) throw new ChatError(P.ERRORS.ROOM_NOT_FOUND);
    return { roomId, type: 'dm', room, memberIds: parsed.uids };
  }

  async function nameOf(uid, team) {
    const fromTeam = team && team.members && team.members[uid] && team.members[uid].name;
    return fromTeam || (await store.getUserName(uid)) || NO_NAME;
  }

  // 안 읽은 수: 팀 방은 읽은 기록이 없으면 0 (새 팀원에게 예전 메시지를 "안 읽음"으로 보이지 않게)
  function unreadOf(type, lastSeq, lastReadSeq) {
    if (lastReadSeq == null) return type === 'team' ? 0 : lastSeq;
    return Math.max(0, lastSeq - lastReadSeq);
  }

  // 화면에 보낼 Room (03 문서 2장)
  async function roomView(uid, acc, chatEntry) {
    const lastSeq = (acc.room && acc.room.lastSeq) || 0;
    const name = acc.type === 'team'
      ? acc.team.name
      : await nameOf(acc.memberIds.find((m) => m !== uid) || uid);
    return {
      id: acc.roomId,
      type: acc.type,
      name,
      memberIds: acc.memberIds,
      lastSeq,
      lastMessage: (acc.room && acc.room.lastMessage) || null,
      unread: unreadOf(acc.type, lastSeq, chatEntry && chatEntry.lastReadSeq),
      createdAt: (acc.room && acc.room.createdAt) || 0,
    };
  }

  const toMessage = (roomId, m) => ({
    id: `${roomId}:${m.seq}`,
    roomId,
    seq: m.seq,
    clientMsgId: m.clientMsgId,
    sender: { uid: m.senderId, name: m.senderName },
    content: m.content,
    createdAt: m.createdAt,
  });

  const sortRooms = (rooms) => rooms.sort((a, b) =>
    ((b.lastMessage && b.lastMessage.createdAt) || b.createdAt) - ((a.lastMessage && a.lastMessage.createdAt) || a.createdAt));

  // ── 방 목록 ──
  async function listRooms(uid) {
    const [teamIds, chats] = await Promise.all([store.getUserTeamIds(uid), store.getUserChats(uid)]);
    const teamRooms = await Promise.all(teamIds.map(async (teamId) => {
      try {
        const acc = await access(uid, P.teamRoomId(teamId));
        return roomView(uid, acc, chats[acc.roomId]);
      } catch (err) {
        if (err instanceof ChatError) return null; // 끊어진 색인 (팀 삭제·탈퇴)
        throw err;
      }
    }));
    const dmRooms = await Promise.all(Object.keys(chats).filter((id) => id.startsWith('dm:')).map(async (roomId) => {
      try {
        return await roomView(uid, await access(uid, roomId), chats[roomId]);
      } catch (err) {
        if (err instanceof ChatError) return null;
        throw err;
      }
    }));
    return sortRooms([...teamRooms, ...dmRooms].filter(Boolean));
  }

  // 팀원이 팀에 들어온 시각 (그 전 메시지는 그 사람의 "안 읽음"으로 세지 않는다). DM은 처음부터
  function joinedAtOf(acc, uid) {
    const m = acc.team && acc.team.members && acc.team.members[uid];
    return (m && Date.parse(m.joinedAt)) || 0;
  }

  // 멤버: 이름·접속 상태 + 읽음 표시용 읽은 위치·들어온 시각
  async function membersOf(acc) {
    const reads = await store.getLastReadSeqs(acc.roomId, acc.memberIds);
    return Promise.all(acc.memberIds.map(async (m) => ({
      uid: m,
      name: await nameOf(m, acc.team),
      online: isOnline(m),
      lastReadSeq: reads[m] == null ? 0 : reads[m],
      joinedAt: joinedAtOf(acc, m),
    })));
  }

  // 읽은 위치를 저장하고, 앞으로 나아갔으면 방 멤버에게 알린다 (상대 화면의 '안 읽은 사람 수' 갱신)
  async function saveRead(uid, acc, seq) {
    if (await store.setLastReadSeq(uid, acc.roomId, seq)) {
      notify(acc.memberIds, P.EVENTS.READ_UPDATE, { roomId: acc.roomId, uid, lastReadSeq: seq });
    }
  }

  // ── 방 열기·이전 메시지·놓친 메시지·읽음 ──
  async function openRoom(uid, { roomId }) {
    const acc = await access(uid, roomId);
    const [chats, page, members] = await Promise.all([
      store.getUserChats(uid),
      store.getLatest(roomId, P.LIMITS.PAGE_SIZE),
      membersOf(acc),
    ]);
    const entry = chats[roomId];
    const room = await roomView(uid, acc, entry);
    // 팀 방에 처음 들어온 사람: 지금 위치를 읽은 위치로 저장 (6.5)
    if (acc.type === 'team' && (!entry || entry.lastReadSeq == null)) {
      await saveRead(uid, acc, room.lastSeq);
    }
    return { room, members, messages: page.messages.map((m) => toMessage(roomId, m)), hasMore: page.hasMore };
  }

  async function history(uid, { roomId, beforeSeq }) {
    await access(uid, roomId);
    const page = await store.getBefore(roomId, beforeSeq, P.LIMITS.PAGE_SIZE);
    return { messages: page.messages.map((m) => toMessage(roomId, m)), hasMore: page.hasMore };
  }

  async function sync(uid, { roomId, afterSeq }) {
    await access(uid, roomId);
    const page = await store.getAfter(roomId, afterSeq, P.LIMITS.SYNC_MAX);
    return { messages: page.messages.map((m) => toMessage(roomId, m)), hasMore: page.hasMore };
  }

  async function read(uid, { roomId, seq }) {
    const acc = await access(uid, roomId);
    const lastSeq = (acc.room && acc.room.lastSeq) || 0;
    await saveRead(uid, acc, Math.min(seq, lastSeq));
    return {};
  }

  // ── DM ──
  async function openDm(uid, payload) {
    let other;
    if (payload.email !== undefined) {
      let email;
      try { email = normalizeEmail(payload.email); } catch { throw new ChatError(P.ERRORS.INVALID_PAYLOAD); }
      other = await findUserByEmail(email);
    } else {
      other = await findUserByUid(payload.uid);
    }
    // 없는 이메일인지 여부 외에는 아무 정보도 주지 않는다
    if (!other || !P.isValidId(other.uid)) throw new ChatError(P.ERRORS.USER_NOT_FOUND);
    if (other.uid === uid) throw new ChatError(P.ERRORS.CANNOT_DM_SELF);

    const roomId = P.dmRoomId(uid, other.uid);
    const existed = await store.getRoom(roomId);
    await store.ensureDmRoom(roomId, P.parseRoomId(roomId).uids, now());
    const acc = await access(uid, roomId);
    const mine = await roomView(uid, acc, null);
    if (!existed) {
      // 새로 생긴 DM: 두 사람 모두 방 목록에 추가 (이름은 각자 상대 이름)
      notifyEach(uid, P.EVENTS.ROOM_ADDED, { room: mine });
      notifyEach(other.uid, P.EVENTS.ROOM_ADDED, { room: await roomView(other.uid, acc, null) });
    }
    return { room: mine };
  }

  // ── 메시지 전송 ──
  function checkRate(uid) {
    const { count, perMs } = P.LIMITS.RATE_LIMIT;
    const t = now();
    const recent = (sendLog.get(uid) || []).filter((at) => t - at < perMs);
    if (recent.length >= count) {
      sendLog.set(uid, recent);
      throw new ChatError(P.ERRORS.RATE_LIMITED);
    }
    recent.push(t);
    sendLog.set(uid, recent);
  }

  const sleep = (ms) => new Promise((r) => timers.set(r, ms));

  async function existingMessage(roomId, clientMsgId, seq) {
    const m = await store.getMessage(roomId, seq);
    if (!m) throw new ChatError(P.ERRORS.SERVER_ERROR);
    return { message: toMessage(roomId, m) };
  }

  async function sendMessage(uid, { roomId, clientMsgId, content }) {
    const acc = await access(uid, roomId);
    checkRate(uid);

    // ① clientMsgId 자리 잡기 (6.1): 이미 저장됐으면 그 메시지를, 처리 중이면 끝날 때까지 기다린다
    let r = await store.reserveClientMsgId(roomId, clientMsgId);
    for (let i = 0; r.status === 'pending' && i < pendingWait.tries; i++) {
      await sleep(pendingWait.ms);
      r = await store.reserveClientMsgId(roomId, clientMsgId);
    }
    if (r.status === 'done') return existingMessage(roomId, clientMsgId, r.seq);
    if (r.status !== 'reserved') throw new ChatError(P.ERRORS.SERVER_ERROR); // 아직 처리 중 → 클라이언트가 같은 ID로 재전송

    // ② 번호 매겨 저장 (보낸 사람은 토큰의 uid로 서버가 채운다)
    const senderName = await nameOf(uid, acc.team);
    const createdAt = now();
    const lastMessage = { content: P.previewOf(content), senderName, createdAt };
    let saved;
    try {
      saved = await store.appendMessage(roomId,
        { clientMsgId, senderId: uid, senderName, content, createdAt, lastMessage },
        acc.type === 'team' ? { type: 'team', teamId: acc.teamId } : {});
    } catch (err) {
      await store.releaseClientMsgId(roomId, clientMsgId).catch(() => {});
      throw err;
    }

    // ③ 알림: 지금 멤버 명단의 각 사람에게
    const message = toMessage(roomId, { seq: saved.seq, clientMsgId, senderId: uid, senderName, content, createdAt });
    stopTypingNow(uid, roomId, acc.memberIds);
    notify(acc.memberIds, P.EVENTS.MESSAGE_NEW, { message });
    notify(acc.memberIds, P.EVENTS.ROOM_UPDATED, { roomId, lastSeq: saved.seq, lastMessage });
    // 보낸 사람은 여기까지 읽은 것 (내 방 목록에 내 메시지가 '안 읽음'으로 쌓이지 않고, 상대 메시지의 읽음 표시도 갱신)
    await saveRead(uid, acc, saved.seq).catch((err) => console.error('[chat read]', err.message));
    return { message };
  }

  // ── 입력 중 (6.4) ──
  function typingUsers(roomId) {
    return [...(typing.get(roomId) || new Map())].map(([u, v]) => ({ uid: u, name: v.name }));
  }

  function stopTypingNow(uid, roomId, memberIds) {
    const map = typing.get(roomId);
    if (!map || !map.has(uid)) return;
    timers.clear(map.get(uid).timer);
    map.delete(uid);
    if (!map.size) typing.delete(roomId);
    notify(memberIds, P.EVENTS.TYPING_UPDATE, { roomId, users: typingUsers(roomId) });
  }

  async function typingStart(uid, { roomId }) {
    const acc = await access(uid, roomId);
    if (!typing.has(roomId)) typing.set(roomId, new Map());
    const map = typing.get(roomId);
    const prev = map.get(uid);
    if (prev) timers.clear(prev.timer);
    // 서버: 5초 지나면 자동 해제 (stop을 못 보내고 끊긴 경우)
    const timer = timers.set(() => stopTypingNow(uid, roomId, acc.memberIds), P.LIMITS.TYPING_EXPIRE_MS);
    map.set(uid, { name: prev ? prev.name : await nameOf(uid, acc.team), timer });
    if (!prev) notify(acc.memberIds, P.EVENTS.TYPING_UPDATE, { roomId, users: typingUsers(roomId) });
  }

  async function typingStop(uid, { roomId }) {
    const acc = await access(uid, roomId);
    stopTypingNow(uid, roomId, acc.memberIds);
  }

  // ── 접속 상태 (6.3): 마지막 연결이 끊기고 5초 지나면 offline ──
  function isOnline(uid) {
    return (sockets.get(uid) || 0) > 0 || offlineTimers.has(uid);
  }

  // 나와 방을 함께 쓰는 사람들 (팀원 + DM 상대)
  async function contactsOf(uid) {
    const set = new Set();
    const [teamIds, chats] = await Promise.all([store.getUserTeamIds(uid), store.getUserChats(uid)]);
    const teams = await Promise.all(teamIds.map((id) => store.getTeam(id)));
    for (const t of teams) if (t && t.members && t.members[uid]) Object.keys(t.members).forEach((m) => set.add(m));
    for (const roomId of Object.keys(chats)) {
      const parsed = P.parseRoomId(roomId);
      if (parsed && parsed.type === 'dm') parsed.uids.forEach((m) => set.add(m));
    }
    set.delete(uid);
    return [...set];
  }

  async function announcePresence(uid, online) {
    try {
      notify(await contactsOf(uid), P.EVENTS.PRESENCE_UPDATE, { uid, online });
    } catch (err) {
      console.error('[chat presence]', err.message);
    }
  }

  async function connect(uid) {
    const wasOnline = isOnline(uid);
    sockets.set(uid, (sockets.get(uid) || 0) + 1);
    if (offlineTimers.has(uid)) { // 새로고침: 유예 시간 안에 다시 연결
      timers.clear(offlineTimers.get(uid));
      offlineTimers.delete(uid);
    }
    if (!wasOnline) await announcePresence(uid, true);
  }

  function disconnect(uid) {
    const left = Math.max(0, (sockets.get(uid) || 0) - 1);
    if (left > 0) { sockets.set(uid, left); return; }
    sockets.delete(uid);
    if (offlineTimers.has(uid)) return;
    offlineTimers.set(uid, timers.set(() => {
      offlineTimers.delete(uid);
      if ((sockets.get(uid) || 0) > 0) return;
      // 입력 중 표시도 정리
      for (const [roomId, map] of typing) {
        if (map.has(uid)) {
          timers.clear(map.get(uid).timer);
          map.delete(uid);
          if (!map.size) typing.delete(roomId);
          access(uid, roomId).then((acc) => notify(acc.memberIds, P.EVENTS.TYPING_UPDATE, { roomId, users: typingUsers(roomId) })).catch(() => {});
        }
      }
      announcePresence(uid, false);
    }, P.LIMITS.OFFLINE_GRACE_MS));
  }

  // 연결 직후 보낼 내 정보 + 방 목록
  async function session(uid) {
    return { user: { uid, name: await nameOf(uid), online: true }, rooms: await listRooms(uid) };
  }

  return {
    listRooms, openRoom, history, sync, read, openDm, sendMessage, typingStart, typingStop,
    connect, disconnect, isOnline, session,
  };
}

module.exports = { createChatService, ChatError };
