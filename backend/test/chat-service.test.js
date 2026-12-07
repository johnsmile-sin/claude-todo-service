// 채팅 규칙 테스트 (C4 방·메시지, C5 DM·접속 상태·입력 중) — 메모리 저장소 + 가짜 시간
const test   = require('node:test');
const assert = require('node:assert/strict');
const { mock } = require('node:test');
const { createMemoryStore } = require('../src/chat/chat-store-memory');
const { createChatService, ChatError } = require('../src/chat/chat-service');

const TEAM_ROOM = 'team:t1';
let clock;

// 팀 t1: u1(민지), u2(준호) / u3(서연)은 팀 밖 / 이메일 → uid
function setup() {
  clock = 1_000_000;
  const store = createMemoryStore();
  store._setTeam('t1', { name: '[테스트] 개발팀', members: { u1: { name: '민지', email: 'a@x.com' }, u2: { name: '준호', email: 'b@x.com' } } });
  store._setUser('u1', { name: '민지' });
  store._setUser('u2', { name: '준호' });
  store._setUser('u3', { name: '서연' });
  const emails = { 'a@x.com': 'u1', 'b@x.com': 'u2', 'c@x.com': 'u3' };
  const sent = [];      // notify 기록 { uids, event, payload }
  const sentEach = [];  // notifyEach 기록 { uid, event, payload }
  const svc = createChatService({
    store,
    notify: (uids, event, payload) => sent.push({ uids: [...uids].sort(), event, payload }),
    notifyEach: (uid, event, payload) => sentEach.push({ uid, event, payload }),
    findUserByEmail: async (email) => (emails[email] ? { uid: emails[email] } : null),
    findUserByUid: async (uid) => (['u1', 'u2', 'u3', 'u4'].includes(uid) ? { uid } : null),
    now: () => clock,
    pendingWait: { tries: 20, ms: 5 },
  });
  return { store, svc, sent, sentEach };
}

let n = 0;
const cid = () => `cid-${String(++n).padStart(6, '0')}`;
const say = (svc, uid, content = '안녕', roomId = TEAM_ROOM) => { clock += 1000; return svc.sendMessage(uid, { roomId, clientMsgId: cid(), content }); };
const code = async (p) => { try { await p; return 'OK'; } catch (e) { assert.ok(e instanceof ChatError, e.message); return e.code; } };

// ── C4: 방·메시지 ──
test('방 목록: 팀에 속하면 팀 채팅방이 자동으로 보인다 (메시지 전에도)', async () => {
  const { svc } = setup();
  const rooms = await svc.listRooms('u1');
  assert.equal(rooms.length, 1);
  assert.deepEqual(
    { id: rooms[0].id, type: rooms[0].type, name: rooms[0].name, lastSeq: rooms[0].lastSeq, unread: rooms[0].unread, lastMessage: rooms[0].lastMessage },
    { id: TEAM_ROOM, type: 'team', name: '[테스트] 개발팀', lastSeq: 0, unread: 0, lastMessage: null });
  assert.deepEqual(await svc.listRooms('u3'), []);
});

test('room:open: 멤버 이름·접속 상태 (이메일 없음), 팀원 아니면 NOT_A_MEMBER, 없는 팀은 ROOM_NOT_FOUND', async () => {
  const { svc } = setup();
  const r = await svc.openRoom('u1', { roomId: TEAM_ROOM });
  assert.deepEqual(r.members.map((m) => [m.uid, m.name, m.online]), [['u1', '민지', false], ['u2', '준호', false]]);
  assert.ok(!JSON.stringify(r).includes('@'), '이메일이 응답에 들어가면 안 됨');
  assert.deepEqual([r.messages, r.hasMore], [[], false]);
  assert.equal(await code(svc.openRoom('u3', { roomId: TEAM_ROOM })), 'NOT_A_MEMBER');
  assert.equal(await code(svc.openRoom('u1', { roomId: 'team:nope' })), 'ROOM_NOT_FOUND');
});

test('message:send: 보낸 사람은 서버가 채우고, 현재 멤버 모두에게 message:new·room:updated', async () => {
  const { svc, sent } = setup();
  const { message } = await say(svc, 'u1', '첫 메시지');
  assert.equal(message.id, 'team:t1:1');
  assert.equal(message.seq, 1);
  assert.deepEqual(message.sender, { uid: 'u1', name: '민지' });
  const events = sent.map((s) => [s.event, s.uids.join(',')]);
  // 보낸 사람은 자기 메시지까지 읽은 것 → read:update
  assert.deepEqual(events, [['message:new', 'u1,u2'], ['room:updated', 'u1,u2'], ['read:update', 'u1,u2']]);
  assert.deepEqual(sent[2].payload, { roomId: TEAM_ROOM, uid: 'u1', lastReadSeq: 1 });
  assert.deepEqual(sent[1].payload, { roomId: TEAM_ROOM, lastSeq: 1, lastMessage: { content: '첫 메시지', senderName: '민지', createdAt: clock } });
  assert.equal(await code(say(svc, 'u3')), 'NOT_A_MEMBER');
});

test('11번째 연속 메시지는 RATE_LIMITED, 10초 지나면 다시 보낼 수 있다', async () => {
  const { svc } = setup();
  for (let i = 0; i < 10; i++) await svc.sendMessage('u1', { roomId: TEAM_ROOM, clientMsgId: cid(), content: `m${i}` });
  assert.equal(await code(svc.sendMessage('u1', { roomId: TEAM_ROOM, clientMsgId: cid(), content: 'm10' })), 'RATE_LIMITED');
  clock += 10_000;
  assert.equal(await code(svc.sendMessage('u1', { roomId: TEAM_ROOM, clientMsgId: cid(), content: 'm11' })), 'OK');
});

test('팀에서 빠진 사람에게는 message:new가 가지 않고, 방도 열 수 없다', async () => {
  const { store, svc, sent } = setup();
  await say(svc, 'u1');
  store._setTeam('t1', { name: '[테스트] 개발팀', members: { u1: { name: '민지' } } }); // u2 나감
  sent.length = 0;
  await say(svc, 'u1', '나간 뒤 메시지');
  for (const s of sent) assert.ok(!s.uids.includes('u2'), `${s.event}가 u2에게 감`);
  assert.equal(await code(svc.openRoom('u2', { roomId: TEAM_ROOM })), 'NOT_A_MEMBER');
  assert.equal(await code(svc.sync('u2', { roomId: TEAM_ROOM, afterSeq: 0 })), 'NOT_A_MEMBER');
  assert.deepEqual(await svc.listRooms('u2'), []);
});

test('새 팀원: 예전 메시지가 있어도 안 읽은 수 0, 처음 연 뒤 새 메시지부터 센다', async () => {
  const { store, svc } = setup();
  for (let i = 0; i < 5; i++) await say(svc, 'u1');
  store._setTeam('t1', { name: '[테스트] 개발팀', members: { u1: { name: '민지' }, u2: { name: '준호' }, u4: { name: '하늘' } } });
  assert.equal((await svc.listRooms('u4'))[0].unread, 0);
  await svc.openRoom('u4', { roomId: TEAM_ROOM });
  await say(svc, 'u1');
  assert.equal((await svc.listRooms('u4'))[0].unread, 1);
});

test('안 읽은 수는 서버에 저장: 읽으면 줄고, 더 작은 번호로는 되돌아가지 않는다', async () => {
  const { svc } = setup();
  await svc.openRoom('u2', { roomId: TEAM_ROOM });
  await say(svc, 'u1'); await say(svc, 'u1'); await say(svc, 'u1');
  assert.equal((await svc.listRooms('u2'))[0].unread, 3);
  await svc.read('u2', { roomId: TEAM_ROOM, seq: 2 });
  assert.equal((await svc.listRooms('u2'))[0].unread, 1);
  await svc.read('u2', { roomId: TEAM_ROOM, seq: 1 });
  assert.equal((await svc.listRooms('u2'))[0].unread, 1);
  await svc.read('u2', { roomId: TEAM_ROOM, seq: 999 }); // 마지막 번호보다 크면 마지막 번호까지만
  assert.equal((await svc.listRooms('u2'))[0].unread, 0);
});

test('이전 메시지 30개씩, 놓친 메시지는 hasMore와 함께', async () => {
  const { svc } = setup();
  for (let i = 1; i <= 45; i++) { clock += 10_000; await svc.sendMessage('u1', { roomId: TEAM_ROOM, clientMsgId: cid(), content: `m${i}` }); }
  const open = await svc.openRoom('u2', { roomId: TEAM_ROOM });
  assert.deepEqual([open.messages.length, open.messages[0].seq, open.hasMore], [30, 16, true]);
  const older = await svc.history('u2', { roomId: TEAM_ROOM, beforeSeq: 16 });
  assert.deepEqual([older.messages.length, older.messages[0].seq, older.hasMore], [15, 1, false]);
  const missed = await svc.sync('u2', { roomId: TEAM_ROOM, afterSeq: 40 });
  assert.deepEqual(missed.messages.map((m) => m.content), ['m41', 'm42', 'm43', 'm44', 'm45']);
  assert.equal(missed.hasMore, false);
});

test('같은 clientMsgId 재전송: 메시지 1개, 같은 응답, 알림도 한 번', async () => {
  const { svc, sent } = setup();
  const p = { roomId: TEAM_ROOM, clientMsgId: 'retry-0001', content: '한 번만' };
  const a = await svc.sendMessage('u1', p);
  const b = await svc.sendMessage('u1', p);
  assert.deepEqual(a, b);
  assert.equal(sent.filter((s) => s.event === 'message:new').length, 1);
});

test('같은 clientMsgId를 동시에 보내도 메시지 1개, 두 요청 모두 같은 메시지를 받는다', async () => {
  const { svc } = setup();
  const p = { roomId: TEAM_ROOM, clientMsgId: 'same-0001', content: '동시' };
  const [a, b] = await Promise.all([svc.sendMessage('u1', p), svc.sendMessage('u1', p)]);
  assert.deepEqual(a, b);
  assert.equal((await svc.sync('u1', { roomId: TEAM_ROOM, afterSeq: 0 })).messages.length, 1);
});

// ── C5: DM ──
test('DM: 이메일로 시작, 두 사람 모두 room:added, 상대 이름이 방 이름', async () => {
  const { svc, sentEach } = setup();
  const { room } = await svc.openDm('u1', { email: ' C@X.com ' });
  assert.equal(room.id, 'dm:u1:u3');
  assert.equal(room.name, '서연');
  assert.deepEqual(sentEach.map((s) => [s.uid, s.event, s.payload.room.name]), [['u1', 'room:added', '서연'], ['u3', 'room:added', '민지']]);
  assert.ok((await svc.listRooms('u3')).some((r) => r.id === 'dm:u1:u3'));
});

test('DM: 같은 두 사람은 누가 시작해도 같은 방, 두 번째부터는 room:added 없음', async () => {
  const { svc, sentEach } = setup();
  const a = await svc.openDm('u1', { email: 'c@x.com' });
  const b = await svc.openDm('u3', { uid: 'u1' });
  assert.equal(a.room.id, b.room.id);
  assert.equal(sentEach.length, 2);
});

test('DM 오류: 자기 자신 CANNOT_DM_SELF, 없는 이메일 USER_NOT_FOUND, 잘못된 이메일 INVALID_PAYLOAD', async () => {
  const { svc } = setup();
  assert.equal(await code(svc.openDm('u1', { email: 'a@x.com' })), 'CANNOT_DM_SELF');
  assert.equal(await code(svc.openDm('u1', { email: 'nobody@x.com' })), 'USER_NOT_FOUND');
  assert.equal(await code(svc.openDm('u1', { uid: 'ghost' })), 'USER_NOT_FOUND');
  assert.equal(await code(svc.openDm('u1', { email: 'not-an-email' })), 'INVALID_PAYLOAD');
});

test('DM 메시지: 두 사람에게만, 받은 사람 안 읽은 수 증가, 제3자는 NOT_A_MEMBER', async () => {
  const { svc, sent } = setup();
  const { room } = await svc.openDm('u1', { email: 'c@x.com' });
  sent.length = 0;
  await say(svc, 'u1', 'DM 안녕', room.id);
  assert.deepEqual(sent.find((s) => s.event === 'message:new').uids, ['u1', 'u3']);
  assert.equal((await svc.listRooms('u3')).find((r) => r.id === room.id).unread, 1);
  assert.equal(await code(svc.openRoom('u2', { roomId: room.id })), 'NOT_A_MEMBER');
  assert.equal(await code(svc.openRoom('u2', { roomId: 'dm:u2:u3' })), 'ROOM_NOT_FOUND'); // 아직 없는 DM
});

test('방 목록은 마지막 메시지 시각 순', async () => {
  const { svc } = setup();
  const { room } = await svc.openDm('u1', { email: 'b@x.com' });
  await say(svc, 'u1', '팀', TEAM_ROOM);
  await say(svc, 'u1', 'DM', room.id);
  assert.deepEqual((await svc.listRooms('u1')).map((r) => r.id), [room.id, TEAM_ROOM]);
  await say(svc, 'u1', '팀2', TEAM_ROOM);
  assert.deepEqual((await svc.listRooms('u1')).map((r) => r.id), [TEAM_ROOM, room.id]);
});

// ── C5: 입력 중·접속 상태 (가짜 시간) ──
const flush = () => new Promise((r) => setImmediate(r));

test('입력 중: 시작하면 알림, 5초 지나면 자동 해제, 전송하면 즉시 해제', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { svc, sent } = setup();
  const typingEvents = () => sent.filter((s) => s.event === 'typing:update').map((s) => s.payload.users.map((u) => u.name).join(','));

  await svc.typingStart('u1', { roomId: TEAM_ROOM });
  await svc.typingStart('u1', { roomId: TEAM_ROOM }); // 반복 start는 알림 없이 만료만 연장
  assert.deepEqual(typingEvents(), ['민지']);
  t.mock.timers.tick(4999);
  assert.deepEqual(typingEvents(), ['민지']);
  t.mock.timers.tick(1);
  assert.deepEqual(typingEvents(), ['민지', '']);

  await svc.typingStart('u2', { roomId: TEAM_ROOM });
  await svc.typingStop('u2', { roomId: TEAM_ROOM });
  await svc.typingStart('u1', { roomId: TEAM_ROOM });
  await say(svc, 'u1');
  assert.deepEqual(typingEvents(), ['민지', '', '준호', '', '민지', '']);
  assert.equal(await code(svc.typingStart('u3', { roomId: TEAM_ROOM })), 'NOT_A_MEMBER');
});

test('접속 상태: 연결 시 online, 끊기고 5초 뒤 offline, 5초 안에 다시 연결하면 offline 없음', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { svc, sent } = setup();
  const presence = () => sent.filter((s) => s.event === 'presence:update').map((s) => `${s.payload.uid}:${s.payload.online}>${s.uids.join(',')}`);

  await svc.connect('u1');
  assert.deepEqual(presence(), ['u1:true>u2']); // 팀원에게만 (u3 제외)
  assert.equal(svc.isOnline('u1'), true);

  // 새로고침: 끊김 → 2초 뒤 다시 연결 → offline 알림 없음
  svc.disconnect('u1');
  t.mock.timers.tick(2000);
  await svc.connect('u1');
  t.mock.timers.tick(5000);
  await flush();
  assert.deepEqual(presence(), ['u1:true>u2']);

  // 탭 두 개 중 하나만 닫으면 여전히 online
  await svc.connect('u1');
  svc.disconnect('u1');
  t.mock.timers.tick(6000);
  await flush();
  assert.equal(svc.isOnline('u1'), true);

  // 모두 닫고 5초 → offline
  svc.disconnect('u1');
  t.mock.timers.tick(4999);
  await flush();
  assert.equal(svc.isOnline('u1'), true);
  t.mock.timers.tick(1);
  await flush(); await flush();
  assert.equal(svc.isOnline('u1'), false);
  assert.deepEqual(presence(), ['u1:true>u2', 'u1:false>u2']);
});

test('접속 상태는 DM 상대에게도 알린다, session은 내 정보와 방 목록', async () => {
  const { svc, sent } = setup();
  await svc.openDm('u3', { email: 'b@x.com' });
  await svc.connect('u3');
  assert.deepEqual(sent.filter((s) => s.event === 'presence:update').map((s) => s.uids), [['u2']]);
  const s = await svc.session('u3');
  assert.deepEqual(s.user, { uid: 'u3', name: '서연', online: true });
  assert.deepEqual(s.rooms.map((r) => r.id), ['dm:u2:u3']);
});

// ── 다음 1: 상대 읽음 표시 ──
test('읽음 표시: 방을 열면 멤버마다 읽은 위치·팀에 들어온 시각을 준다', async () => {
  const { store, svc } = setup();
  store._setTeam('t1', { name: '[테스트] 개발팀', members: { u1: { name: '민지', joinedAt: '2026-12-01T00:00:00.000Z' }, u2: { name: '준호', joinedAt: '2026-12-05T00:00:00.000Z' } } });
  await say(svc, 'u1'); await say(svc, 'u1');
  const r = await svc.openRoom('u1', { roomId: TEAM_ROOM });
  const byUid = Object.fromEntries(r.members.map((m) => [m.uid, m]));
  assert.equal(byUid.u1.lastReadSeq, 2);             // 보낸 사람은 자기 메시지까지 읽음
  assert.equal(byUid.u2.lastReadSeq, 0);             // 준호는 아직 안 읽음
  assert.equal(byUid.u2.joinedAt, Date.parse('2026-12-05T00:00:00.000Z'));
});

test('읽음 표시: 상대가 읽으면 방 멤버에게 read:update, 이미 읽은 위치 이하로는 알리지 않는다', async () => {
  const { svc, sent } = setup();
  await svc.openRoom('u2', { roomId: TEAM_ROOM });
  await say(svc, 'u1'); await say(svc, 'u1');
  sent.length = 0;
  await svc.read('u2', { roomId: TEAM_ROOM, seq: 2 });
  const reads = sent.filter((s) => s.event === 'read:update');
  assert.deepEqual(reads.map((s) => [s.uids.join(','), s.payload]), [['u1,u2', { roomId: TEAM_ROOM, uid: 'u2', lastReadSeq: 2 }]]);
  await svc.read('u2', { roomId: TEAM_ROOM, seq: 1 });
  await svc.read('u2', { roomId: TEAM_ROOM, seq: 2 });
  assert.equal(sent.filter((s) => s.event === 'read:update').length, 1);
});

test('읽음 표시: 새 팀원이 팀 방을 처음 열 때도 알린다, DM도 같은 방식', async () => {
  const { svc, sent } = setup();
  await say(svc, 'u1');
  sent.length = 0;
  await svc.openRoom('u2', { roomId: TEAM_ROOM });
  assert.deepEqual(sent.filter((s) => s.event === 'read:update').map((s) => s.payload), [{ roomId: TEAM_ROOM, uid: 'u2', lastReadSeq: 1 }]);

  const { room } = await svc.openDm('u1', { email: 'c@x.com' });
  await say(svc, 'u1', 'DM', room.id);
  const dmOpen = await svc.openRoom('u1', { roomId: room.id });
  assert.equal(dmOpen.members.find((m) => m.uid === 'u3').lastReadSeq, 0);
  sent.length = 0;
  await svc.read('u3', { roomId: room.id, seq: 1 });
  assert.deepEqual(sent.find((s) => s.event === 'read:update').uids, ['u1', 'u3']);
});
