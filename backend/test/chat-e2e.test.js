// 채팅 통합 테스트 (C8) — 실제 Socket.IO 서버 + 실제 memo-app/chat-client.js + 실제 브라우저용 Socket.IO 클라이언트 파일
// 저장소만 메모리. docs/chat/02-mvp-scope.md 완료 기준 중 자동으로 확인할 수 있는 것
const test   = require('node:test');
const assert = require('node:assert/strict');
const http   = require('node:http');
const fs     = require('node:fs');
const path   = require('node:path');
const { pathToFileURL } = require('node:url');
const { attachChat } = require('../src/chat/chat-socket');
const { createChatService } = require('../src/chat/chat-service');
const { createMemoryStore } = require('../src/chat/chat-store-memory');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await wait(20); }
  throw new Error('시간 안에 조건을 만족하지 못함');
}

let server, chat, store, url, io, createChatClient;
const clients = [];

test.before(async () => {
  // 브라우저가 받는 것과 같은 파일 (백엔드가 /socket.io/socket.io.esm.min.js로 제공하는 파일)
  const pkgDir = path.dirname(require.resolve('socket.io/package.json'));
  const src = fs.readFileSync(path.join(pkgDir, 'client-dist/socket.io.esm.min.js'), 'utf8');
  ({ io } = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64')));
  ({ createChatClient } = await import(pathToFileURL(path.join(__dirname, '../../memo-app/chat-client.js')).href));

  store = createMemoryStore();
  // 팀 A: 민지(u1)·준호(u2) / 팀 B: 서연(u3)
  store._setTeam('tA', { name: '[테스트] A팀', members: { u1: { name: '민지' }, u2: { name: '준호' } } });
  store._setTeam('tB', { name: '[테스트] B팀', members: { u3: { name: '서연' } } });
  for (const [u, n] of [['u1', '민지'], ['u2', '준호'], ['u3', '서연']]) store._setUser(u, { name: n });
  const emails = { 'minji@test.com': 'u1', 'junho@test.com': 'u2', 'seoyeon@test.com': 'u3' };

  server = http.createServer();
  chat = attachChat(server, {
    allowedOrigins: [],
    verifyIdToken: async (t) => { if (!/^tok-u\d$/.test(t)) throw new Error('expired'); return { uid: t.slice(4) }; },
    createService: (n) => createChatService({ store, ...n, findUserByEmail: async (e) => (emails[e] ? { uid: emails[e] } : null) }),
  });
  await new Promise((r) => server.listen(0, r));
  url = `http://localhost:${server.address().port}`;
});

test.after(async () => {
  clients.forEach((c) => c.disconnect());
  chat.io.close();
  await new Promise((r) => server.close(r));
});

// 브라우저 한 개(탭)처럼 동작하는 클라이언트
async function open(uid, { token = `tok-${uid}`, refresh = async () => null } = {}) {
  let current = token;
  const c = createChatClient({
    url, getToken: () => current,
    refreshToken: async () => { const t = await refresh(); if (t) current = t; return t; },
    loadIo: async () => (u, opts) => io(u, { ...opts, transports: ['websocket'], reconnectionDelay: 100, reconnectionDelayMax: 200 }),
  });
  c.got = { message: [], synced: [], session: [], status: [], read: [], 'auth-failed': [] };
  for (const ev of Object.keys(c.got)) c.on(ev, (d) => c.got[ev].push(d));
  clients.push(c);
  await c.connect();
  return c;
}
const ready = (c, n = 1) => until(() => c.got.session.length >= n);

test('완료 기준 1: 같은 팀 두 계정이 팀 채팅방에서 실시간으로 대화한다', async () => {
  const a = await open('u1');
  const b = await open('u2');
  await ready(a); await ready(b);
  assert.deepEqual(a.got.session[0].rooms.map((r) => r.id), ['team:tA']);
  await a.openRoom('team:tA');
  await b.openRoom('team:tA');
  const sent = await a.sendMessage('team:tA', '준호님 안녕하세요');
  assert.equal(sent.seq, 1);
  const got = await until(() => b.got.message.find((m) => m.content === '준호님 안녕하세요'));
  assert.deepEqual(got.sender, { uid: 'u1', name: '민지' });
  await b.sendMessage('team:tA', '네 안녕하세요');
  await until(() => a.got.message.find((m) => m.content === '네 안녕하세요'));
  a.disconnect(); b.disconnect();
});

test('완료 기준 2: 팀이 다른 두 계정이 이메일로 DM을 시작해 대화한다', async () => {
  const a = await open('u1');
  const c = await open('u3');
  await ready(a); await ready(c);
  const room = await c.openDm({ email: 'MINJI@test.com ' });
  assert.equal(room.id, 'dm:u1:u3');
  assert.equal(room.name, '민지');
  await c.sendMessage(room.id, '처음 인사드려요');
  await until(() => a.got.message.find((m) => m.roomId === room.id));
  const rooms = await a.listRooms();
  assert.equal(rooms[0].id, 'dm:u1:u3');
  assert.equal(rooms[0].name, '서연');
  assert.equal(rooms[0].unread, 1);
  await assert.rejects(c.openDm({ email: 'nobody@test.com' }), (e) => e.code === 'USER_NOT_FOUND');
  a.disconnect(); c.disconnect();
});

test('완료 기준 3: 새로고침·다른 기기에서도 이전 메시지와 안 읽은 수가 같다', async () => {
  const phone = await open('u1');
  await ready(phone);
  const laptop = await open('u1');
  await ready(laptop);
  const [r1, r2] = [await phone.listRooms(), await laptop.listRooms()];
  assert.deepEqual(r1.map((r) => [r.id, r.unread]), r2.map((r) => [r.id, r.unread]));
  const dm = r1.find((r) => r.id === 'dm:u1:u3');
  assert.equal(dm.unread, 1);
  const opened = await laptop.openRoom('dm:u1:u3');
  assert.deepEqual(opened.messages.map((m) => m.content), ['처음 인사드려요']);
  await laptop.markRead('dm:u1:u3', opened.messages.at(-1).seq);
  assert.equal((await phone.listRooms()).find((r) => r.id === 'dm:u1:u3').unread, 0); // 다른 기기에도 반영
  phone.disconnect(); laptop.disconnect();
});

test('완료 기준 4: 연결이 끊겼다 돌아오면 "다시 연결 중" 후 놓친 메시지가 채워진다', async () => {
  const a = await open('u1');
  const b = await open('u2');
  await ready(a); await ready(b);
  await b.openRoom('team:tA');
  const before = b.got.session.length;
  // 네트워크 끊김 흉내: 서버 쪽에서 준호의 연결(전송 계층)을 닫는다
  for (const s of await chat.io.in('user:u2').fetchSockets()) s.conn.close();
  await until(() => b.got.status.includes('disconnected'));
  await a.sendMessage('team:tA', '끊긴 동안 보낸 1');
  await a.sendMessage('team:tA', '끊긴 동안 보낸 2');
  await until(() => b.got.session.length > before); // 다시 연결
  assert.ok(b.got.status.includes('reconnecting'));
  const synced = await until(() => b.got.synced.find((s) => s.messages.length));
  assert.deepEqual(synced.messages.map((m) => m.content).filter((t) => t.startsWith('끊긴')), ['끊긴 동안 보낸 1', '끊긴 동안 보낸 2']);
  a.disconnect(); b.disconnect();
});

test('완료 기준 5: 팀에서 나간 사람은 그 팀 채팅방을 볼 수 없고 새 메시지도 받지 않는다', async () => {
  const a = await open('u1');
  const b = await open('u2');
  await ready(a); await ready(b);
  store._setTeam('tA', { name: '[테스트] A팀', members: { u1: { name: '민지' } } }); // 준호 내보냄
  await a.sendMessage('team:tA', '준호님 나간 뒤 메시지');
  await wait(200);
  assert.ok(!b.got.message.some((m) => m.content === '준호님 나간 뒤 메시지'));
  assert.ok(!(await b.listRooms()).some((r) => r.id === 'team:tA'));
  await assert.rejects(b.openRoom('team:tA'), (e) => e.code === 'NOT_A_MEMBER');
  store._setTeam('tA', { name: '[테스트] A팀', members: { u1: { name: '민지' }, u2: { name: '준호' } } }); // 원래대로
  a.disconnect(); b.disconnect();
});

test('토큰이 만료된 채로 연결하면 갱신 후 다시 연결된다 (로그인 유지)', async () => {
  let refreshed = 0;
  const a = await open('u1', { token: 'expired-token', refresh: async () => { refreshed++; return 'tok-u1'; } });
  await ready(a);
  assert.equal(refreshed, 1);
  assert.equal(a.getStatus(), 'connected');
  const bad = await open('u2', { token: 'expired-token', refresh: async () => null });
  await until(() => bad.got['auth-failed'].length);
  a.disconnect(); bad.disconnect();
});

test("읽음 표시: 상대가 방을 열어 읽으면 보낸 사람에게 실시간으로 알려진다", async () => {
  const a = await open("u1");
  const b = await open("u2");
  await ready(a); await ready(b);
  await a.openRoom("team:tA");
  const sent = await a.sendMessage("team:tA", "읽으면 1이 사라져요");
  const opened = await a.openRoom("team:tA");
  const junho = opened.members.find((m) => m.uid === "u2");
  assert.ok(junho.lastReadSeq < sent.seq, "준호는 아직 안 읽음");
  const before = a.got.read.length;
  const bOpen = await b.openRoom("team:tA");
  await b.markRead("team:tA", bOpen.messages.at(-1).seq);
  const read = await until(() => a.got.read.slice(before).find((r) => r.uid === "u2" && r.lastReadSeq >= sent.seq));
  assert.equal(read.roomId, "team:tA");
  a.disconnect(); b.disconnect();
});
