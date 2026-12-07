// chat-client 테스트 (C6) — 가짜 Socket.IO로 연결 상태·토큰 갱신·ack·재연결 복구·입력 중 확인
import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatClient, ChatRequestError } from '../memo-app/chat-client.js';

// 가짜 Socket.IO: 서버 응답(responders)과 이벤트(fire)를 테스트가 조종한다
function fakeIo(responders = {}) {
  const sockets = [];
  const io = (url, opts) => {
    const handlers = {};
    const mgr = {};
    const s = {
      url, opts, emitted: [], connectCalls: 0, disconnected: false,
      on(ev, fn) { (handlers[ev] ||= []).push(fn); },
      io: { on(ev, fn) { (mgr[ev] ||= []).push(fn); } },
      emit(ev, p) { s.emitted.push([ev, p]); },
      timeout() {
        return {
          emit(ev, p, cb) {
            s.emitted.push([ev, p]);
            const r = responders[ev];
            if (r === 'timeout') queueMicrotask(() => cb(new Error('operation has timed out')));
            else if (r) queueMicrotask(() => cb(null, r(p)));
          },
        };
      },
      connect() { s.connectCalls++; },
      disconnect() { s.disconnected = true; },
      fire(ev, ...args) { for (const fn of handlers[ev] || []) fn(...args); },
      fireMgr(ev, ...args) { for (const fn of mgr[ev] || []) fn(...args); },
      token() { let t; opts.auth((v) => { t = v.token; }); return t; },
    };
    sockets.push(s);
    return s;
  };
  return { io, sockets };
}

const flush = () => new Promise((r) => setImmediate(r));

async function setup({ responders, token = 'tok-1', refresh = async () => null, now } = {}) {
  const fake = fakeIo(responders);
  let current = token;
  const statuses = [];
  const client = createChatClient({
    url: 'http://server',
    getToken: () => current,
    refreshToken: async () => { const t = await refresh(); if (t) current = t; return t; },
    loadIo: async () => fake.io,
    ...(now ? { now } : {}),
  });
  client.on('status', (s) => statuses.push(s));
  await client.connect();
  return { client, socket: fake.sockets[0], statuses, setToken: (t) => { current = t; } };
}

test('연결: 연결 중 → 연결됨, 연결할 때마다 그 순간의 최신 토큰을 보낸다', async () => {
  const { socket, statuses, setToken } = await setup();
  assert.equal(socket.url, 'http://server');
  assert.equal(socket.token(), 'tok-1');
  setToken('tok-2');
  assert.equal(socket.token(), 'tok-2'); // 재연결 때는 새 토큰
  socket.fire('connect');
  assert.deepEqual(statuses, ['connecting', 'connected']);
});

test('첫 연결이 5초 넘게 걸리면 "서버 깨우는 중"', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { socket, statuses } = await setup();
  t.mock.timers.tick(5000);
  assert.deepEqual(statuses, ['connecting', 'waking']);
  socket.fire('connect');
  assert.deepEqual(statuses, ['connecting', 'waking', 'connected']);
});

test('연결 끊김 → 다시 연결 중 → 연결됨', async () => {
  const { socket, statuses } = await setup();
  socket.fire('connect');
  socket.fire('disconnect', 'transport close');
  socket.fireMgr('reconnect_attempt', 1);
  socket.fire('connect');
  assert.deepEqual(statuses, ['connecting', 'connected', 'disconnected', 'reconnecting', 'connected']);
  socket.fire('disconnect', 'io server disconnect'); // 서버가 끊으면 직접 다시 연결
  assert.equal(socket.connectCalls, 1);
});

test('AUTH_INVALID: 토큰을 한 번 갱신하고 다시 연결, 또 거부되면 auth-failed', async () => {
  let refreshCalls = 0;
  const { client, socket } = await setup({ refresh: async () => { refreshCalls++; return 'tok-new'; } });
  const failed = [];
  client.on('auth-failed', (e) => failed.push(e.code));
  const authErr = () => Object.assign(new Error('AUTH_INVALID'), { data: { code: 'AUTH_INVALID' } });

  socket.fire('connect_error', authErr());
  await flush();
  assert.equal(refreshCalls, 1);
  assert.equal(socket.connectCalls, 1);
  assert.equal(socket.token(), 'tok-new');

  socket.fire('connect_error', authErr()); // 새 토큰도 거부
  await flush();
  assert.equal(refreshCalls, 1);
  assert.equal(socket.connectCalls, 1);
  assert.deepEqual(failed, ['AUTH_INVALID']);
});

test('연결에 성공하면 토큰 갱신 기회가 다시 생긴다', async () => {
  let refreshCalls = 0;
  const { socket } = await setup({ refresh: async () => { refreshCalls++; return `tok-${refreshCalls}`; } });
  const authErr = () => Object.assign(new Error('x'), { data: { code: 'AUTH_INVALID' } });
  socket.fire('connect_error', authErr()); await flush();
  socket.fire('connect');
  socket.fire('connect_error', authErr()); await flush(); // 1시간 뒤 재연결 때 또 만료
  assert.equal(refreshCalls, 2);
});

test('요청: 성공은 data, 서버 오류는 코드·문구, 5초 무응답은 TIMEOUT', async () => {
  const { client } = await setup({
    responders: {
      'room:list': () => ({ ok: true, data: { rooms: [{ id: 'team:t1' }] } }),
      'room:open': () => ({ ok: false, error: { code: 'NOT_A_MEMBER', message: '이 대화방에 참여하고 있지 않아요' } }),
      'dm:open': 'timeout',
    },
  });
  assert.deepEqual(await client.listRooms(), [{ id: 'team:t1' }]);
  await assert.rejects(client.openRoom('team:t1'), (e) => e instanceof ChatRequestError && e.code === 'NOT_A_MEMBER' && e.message === '이 대화방에 참여하고 있지 않아요');
  await assert.rejects(client.openDm({ email: 'a@b.c' }), (e) => e.code === 'TIMEOUT');
});

test('재연결 후 열린 방은 화면의 마지막 번호 이후를 room:sync로 받는다', async () => {
  let hasMore = false;
  const { client, socket } = await setup({
    responders: {
      'room:open': () => ({ ok: true, data: { room: {}, members: [], messages: [{ seq: 4, roomId: 'team:t1' }, { seq: 5, roomId: 'team:t1' }], hasMore: false } }),
      'room:sync': (p) => ({ ok: true, data: { messages: [{ seq: p.afterSeq + 1, roomId: 'team:t1' }], hasMore } }),
      'message:send': (p) => ({ ok: true, data: { message: { seq: 7, roomId: p.roomId, clientMsgId: p.clientMsgId } } }),
    },
  });
  const synced = [];
  const resync = [];
  client.on('synced', (e) => synced.push(e.messages.map((m) => m.seq)));
  client.on('resync', (e) => resync.push(e.roomId));

  await client.openRoom('team:t1');
  socket.fire('message:new', { message: { seq: 6, roomId: 'team:t1' } });
  socket.fire('session:ready', { user: {}, rooms: [] }); // 재연결
  await flush();
  assert.deepEqual(socket.emitted.find(([ev]) => ev === 'room:sync')[1], { roomId: 'team:t1', afterSeq: 6 });
  assert.deepEqual(synced, [[7]]);

  const sent = await client.sendMessage('team:t1', '안녕', 'my-cid-0001');
  assert.equal(sent.clientMsgId, 'my-cid-0001');
  hasMore = true;
  socket.fire('session:ready', { user: {}, rooms: [] });
  await flush();
  assert.deepEqual(resync, ['team:t1']); // 놓친 게 너무 많으면 방을 다시 열라고 알림

  client.closeRoom();
  const before = socket.emitted.length;
  socket.fire('session:ready', { user: {}, rooms: [] });
  await flush();
  assert.equal(socket.emitted.length, before); // 열린 방이 없으면 sync 안 함
});

test('서버 알림을 이벤트로 전달 (message, room:added, room:updated, presence, typing)', async () => {
  const { client, socket } = await setup();
  const got = [];
  for (const ev of ['message', 'room:added', 'room:updated', 'presence', 'typing', 'read', 'session']) client.on(ev, (d) => got.push(ev));
  socket.fire('message:new', { message: { seq: 1, roomId: 'x' } });
  socket.fire('room:added', { room: {} });
  socket.fire('room:updated', {});
  socket.fire('presence:update', {});
  socket.fire('typing:update', {});
  socket.fire('read:update', { roomId: 'x', uid: 'u2', lastReadSeq: 1 });
  assert.deepEqual(got, ['message', 'room:added', 'room:updated', 'presence', 'typing', 'read']);
});

test('입력 중: 2초에 한 번만 start, 3초 입력이 없으면 stop, 전송하면 stop 없이 정리', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 0;
  const { client, socket } = await setup({ now: () => clock, responders: { 'message:send': (p) => ({ ok: true, data: { message: { seq: 1, roomId: p.roomId } } }) } });
  const typingEvents = () => socket.emitted.filter(([ev]) => ev.startsWith('typing:')).map(([ev]) => ev);

  client.startTyping('r1'); clock += 500;
  client.startTyping('r1'); clock += 1000;
  client.startTyping('r1');
  assert.deepEqual(typingEvents(), ['typing:start']);
  clock += 600;
  client.startTyping('r1');
  assert.deepEqual(typingEvents(), ['typing:start', 'typing:start']);
  t.mock.timers.tick(3000);
  assert.deepEqual(typingEvents(), ['typing:start', 'typing:start', 'typing:stop']);

  clock += 5000;
  client.startTyping('r1');
  await client.sendMessage('r1', 'hi', 'cid-000001');
  t.mock.timers.tick(5000);
  assert.deepEqual(typingEvents(), ['typing:start', 'typing:start', 'typing:stop', 'typing:start']);
});

test('연결 전 요청은 NOT_CONNECTED, disconnect하면 소켓을 닫는다', async () => {
  const client = createChatClient({ url: 'x', getToken: () => 't', loadIo: async () => fakeIo().io });
  await assert.rejects(client.listRooms(), (e) => e.code === 'NOT_CONNECTED');
  const { client: c2, socket } = await setup();
  c2.disconnect();
  assert.equal(socket.disconnected, true);
  assert.equal(c2.getStatus(), 'idle');
});
