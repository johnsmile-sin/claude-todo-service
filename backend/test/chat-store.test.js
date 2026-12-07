// 채팅 저장소 테스트 — 메모리 구현으로 인터페이스 동작 확인 (C2)
const test   = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryStore } = require('../src/chat/chat-store-memory');
const { seqKey, teamChatDeletePatch, assertStore } = require('../src/chat/chat-store');

const ROOM = 'team:t1';
const msg = (clientMsgId, content = '안녕', at = 1000) => ({
  clientMsgId, senderId: 'u1', senderName: '민지', content, createdAt: at,
  lastMessage: { content, senderName: '민지', createdAt: at },
});

// 서비스가 하는 순서 그대로: 자리 잡기 → 저장
async function send(store, roomId, clientMsgId, content) {
  const r = await store.reserveClientMsgId(roomId, clientMsgId);
  if (r.status !== 'reserved') return r;
  const { seq } = await store.appendMessage(roomId, msg(clientMsgId, content), { type: 'team', teamId: 't1' });
  return { status: 'saved', seq };
}

test('seq는 방마다 1부터 증가하고, 팀 방은 첫 메시지 때 만들어진다', async () => {
  const s = createMemoryStore();
  assert.equal(await s.getRoom(ROOM), null);
  assert.equal((await send(s, ROOM, 'cid-0001')).seq, 1);
  assert.equal((await send(s, ROOM, 'cid-0002')).seq, 2);
  assert.equal((await send(s, 'team:t2', 'cid-0001')).seq, 1); // 다른 방은 따로
  const room = await s.getRoom(ROOM);
  assert.equal(room.type, 'team');
  assert.equal(room.teamId, 't1');
  assert.equal(room.lastSeq, 2);
  assert.deepEqual(room.lastMessage, { content: '안녕', senderName: '민지', createdAt: 1000 });
});

test('같은 clientMsgId를 두 번 저장해도 메시지는 1개 (두 번째는 기존 seq를 알려 줌)', async () => {
  const s = createMemoryStore();
  await send(s, ROOM, 'cid-dup1');
  const again = await send(s, ROOM, 'cid-dup1');
  assert.deepEqual(again, { status: 'done', seq: 1 });
  assert.equal(s._messageCount(ROOM), 1);
});

test('같은 clientMsgId를 동시에 보내도 메시지는 1개 (하나는 pending)', async () => {
  const s = createMemoryStore();
  const results = await Promise.all([send(s, ROOM, 'cid-same'), send(s, ROOM, 'cid-same'), send(s, ROOM, 'cid-same')]);
  assert.equal(results.filter((r) => r.status === 'saved').length, 1);
  assert.ok(results.some((r) => r.status === 'pending' || r.status === 'done'));
  assert.equal(s._messageCount(ROOM), 1);
});

test('서로 다른 메시지를 동시에 저장해도 seq가 겹치지 않는다', async () => {
  const s = createMemoryStore();
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => send(s, ROOM, `cid-${String(i).padStart(4, '0')}`)));
  const seqs = results.map((r) => r.seq).sort((a, b) => a - b);
  assert.deepEqual(seqs, Array.from({ length: 20 }, (_, i) => i + 1));
  assert.equal(s._messageCount(ROOM), 20);
});

test('저장 실패 시 pending 자리를 풀면 다시 보낼 수 있다', async () => {
  const s = createMemoryStore();
  assert.equal((await s.reserveClientMsgId(ROOM, 'cid-fail')).status, 'reserved');
  assert.equal((await s.reserveClientMsgId(ROOM, 'cid-fail')).status, 'pending');
  await s.releaseClientMsgId(ROOM, 'cid-fail');
  assert.equal((await s.reserveClientMsgId(ROOM, 'cid-fail')).status, 'reserved');
});

test('페이지 조회: 최근 30개, 그 이전 30개, 이후 조회 — 모두 오래된 → 최신 순', async () => {
  const s = createMemoryStore();
  for (let i = 1; i <= 75; i++) await send(s, ROOM, `cid-${String(i).padStart(4, '0')}`, `m${i}`);

  const latest = await s.getLatest(ROOM, 30);
  assert.equal(latest.messages.length, 30);
  assert.deepEqual([latest.messages[0].seq, latest.messages[29].seq], [46, 75]);
  assert.equal(latest.hasMore, true);

  const before = await s.getBefore(ROOM, 46, 30);
  assert.deepEqual([before.messages[0].seq, before.messages[29].seq], [16, 45]);
  assert.equal(before.hasMore, true);

  const first = await s.getBefore(ROOM, 16, 30);
  assert.equal(first.messages.length, 15);
  assert.equal(first.hasMore, false);

  const after = await s.getAfter(ROOM, 70, 200);
  assert.deepEqual(after.messages.map((m) => m.seq), [71, 72, 73, 74, 75]);
  assert.equal(after.hasMore, false);

  const afterLimited = await s.getAfter(ROOM, 0, 10);
  assert.equal(afterLimited.messages.length, 10);
  assert.equal(afterLimited.hasMore, true);

  const one = await s.getMessage(ROOM, 7);
  assert.equal(one.content, 'm7');
  assert.equal(one.lastMessage, undefined); // 방 미리보기는 메시지에 저장하지 않음
});

test('lastReadSeq는 기존 값보다 클 때만 저장', async () => {
  const s = createMemoryStore();
  assert.equal(await s.setLastReadSeq('u1', ROOM, 5), true);
  assert.equal(await s.setLastReadSeq('u1', ROOM, 3), false);
  assert.equal(await s.setLastReadSeq('u1', ROOM, 5), false);
  assert.equal(await s.setLastReadSeq('u1', ROOM, 8), true);
  assert.deepEqual(await s.getUserChats('u1'), { [ROOM]: { lastReadSeq: 8 } });
});

test('DM 방: 한 번만 만들어지고 두 사람 목록에 등록', async () => {
  const s = createMemoryStore();
  const a = await s.ensureDmRoom('dm:a:b', ['a', 'b'], 100);
  const b = await s.ensureDmRoom('dm:a:b', ['a', 'b'], 999);
  assert.deepEqual(a, b);
  assert.equal(a.createdAt, 100);
  assert.deepEqual(a.memberIds, { a: true, b: true });
  assert.deepEqual(await s.getUserChats('a'), { 'dm:a:b': { joinedAt: 100 } });
  assert.deepEqual(await s.getUserChats('b'), { 'dm:a:b': { joinedAt: 100 } });
});

test('도우미: 10자리 키, 팀 삭제 patch, 인터페이스 확인', () => {
  assert.equal(seqKey(42), '0000000042');
  assert.ok(seqKey(9) < seqKey(10)); // 문자열 순서 = 숫자 순서
  assert.deepEqual(teamChatDeletePatch('t1', ['u1', 'u2']), {
    'chatRooms/team:t1': null,
    'chatMessages/team:t1': null,
    'chatClientIds/team:t1': null,
    'userChats/u1/team:t1': null,
    'userChats/u2/team:t1': null,
  });
  assert.throws(() => assertStore({}), /getRoom/);
});

test('Firebase 구현도 인터페이스 메서드를 모두 가진다', () => {
  const { createFirebaseStore } = require('../src/chat/chat-store-firebase');
  const fakeDb = { ref: () => ({}) };
  assert.doesNotThrow(() => createFirebaseStore(fakeDb));
});

// ── Firebase 구현을 가짜 Realtime Database로 실행 (실제 DB 없이 코드 경로 확인) ──
const { createFirebaseStore } = require('../src/chat/chat-store-firebase');
const { createFakeRtdb } = require('./helpers/fake-rtdb');

test('[Firebase] seq 증가·팀 방 생성·10자리 키로 저장', async () => {
  const db = createFakeRtdb();
  const s = createFirebaseStore(db);
  assert.equal((await send(s, ROOM, 'cid-0001', '첫')).seq, 1);
  assert.equal((await send(s, ROOM, 'cid-0002', '둘')).seq, 2);
  const dump = db._dump();
  assert.equal(dump.chatRooms[ROOM].lastSeq, 2);
  assert.equal(dump.chatRooms[ROOM].teamId, 't1');
  assert.equal(dump.chatMessages[ROOM]['0000000002'].content, '둘');
  assert.equal(dump.chatMessages[ROOM]['0000000002'].lastMessage, undefined);
  assert.equal(dump.chatClientIds[ROOM]['cid-0002'], 2);
});

test('[Firebase] clientMsgId 중복·pending·해제', async () => {
  const s = createFirebaseStore(createFakeRtdb());
  await send(s, ROOM, 'cid-dup1');
  assert.deepEqual(await send(s, ROOM, 'cid-dup1'), { status: 'done', seq: 1 });
  assert.equal((await s.reserveClientMsgId(ROOM, 'cid-p')).status, 'reserved');
  assert.equal((await s.reserveClientMsgId(ROOM, 'cid-p')).status, 'pending');
  await s.releaseClientMsgId(ROOM, 'cid-p');
  assert.equal((await s.reserveClientMsgId(ROOM, 'cid-p')).status, 'reserved');
});

test('[Firebase] 페이지 조회 (최근·이전·이후)', async () => {
  const s = createFirebaseStore(createFakeRtdb());
  for (let i = 1; i <= 75; i++) await send(s, ROOM, `cid-${String(i).padStart(4, '0')}`, `m${i}`);
  const latest = await s.getLatest(ROOM, 30);
  assert.deepEqual([latest.messages[0].seq, latest.messages[29].seq, latest.hasMore], [46, 75, true]);
  const before = await s.getBefore(ROOM, 16, 30);
  assert.deepEqual([before.messages.length, before.messages[0].seq, before.hasMore], [15, 1, false]);
  assert.deepEqual(await s.getBefore(ROOM, 1, 30), { messages: [], hasMore: false });
  const after = await s.getAfter(ROOM, 70, 200);
  assert.deepEqual(after.messages.map((m) => m.seq), [71, 72, 73, 74, 75]);
  assert.equal((await s.getMessage(ROOM, 7)).content, 'm7');
  assert.equal(await s.getMessage(ROOM, 999), null);
});

test('[Firebase] lastReadSeq·DM 방·기존 앱 데이터 읽기', async () => {
  const db = createFakeRtdb();
  const s = createFirebaseStore(db);
  assert.equal(await s.setLastReadSeq('u1', ROOM, 5), true);
  assert.equal(await s.setLastReadSeq('u1', ROOM, 3), false);
  const a = await s.ensureDmRoom('dm:a:b', ['a', 'b'], 100);
  const b = await s.ensureDmRoom('dm:a:b', ['a', 'b'], 999);
  assert.equal(a.createdAt, 100);
  assert.equal(b.createdAt, 100);
  assert.deepEqual(await s.getUserChats('b'), { 'dm:a:b': { joinedAt: 100 } });

  await db.ref('teams/t1').set({ name: '팀', members: { u1: { name: '민지', email: 'x@y.z' } } });
  await db.ref('userTeams/u1').set({ t1: true });
  await db.ref('users/u1').set({ name: '민지', email: 'x@y.z' });
  assert.equal((await s.getTeam('t1')).name, '팀');
  assert.deepEqual(await s.getUserTeamIds('u1'), ['t1']);
  assert.deepEqual(await s.getUserTeamIds('nobody'), []);
  assert.equal(await s.getUserName('u1'), '민지');
  assert.equal(await s.getUserName('nobody'), '');
});

test('읽음 표시용: 여러 멤버의 읽은 위치를 한 번에 (메모리·Firebase)', async () => {
  for (const s of [createMemoryStore(), createFirebaseStore(createFakeRtdb())]) {
    await s.setLastReadSeq('u1', ROOM, 4);
    assert.deepEqual(await s.getLastReadSeqs(ROOM, ['u1', 'u2']), { u1: 4, u2: null });
  }
});
