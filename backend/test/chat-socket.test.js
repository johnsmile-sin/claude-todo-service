// 소켓 연결 테스트 (C3) — 인증 미들웨어, 요청 → ack 변환, 연결 시 처리 (가짜 소켓)
const test   = require('node:test');
const assert = require('node:assert/strict');
const { createAuthMiddleware, handleRequest, handleSignal, onConnection } = require('../src/chat/chat-socket');
const { createChatService, ChatError } = require('../src/chat/chat-service');
const { createMemoryStore } = require('../src/chat/chat-store-memory');

const runAuth = (mw, auth) => new Promise((resolve) => {
  const socket = { handshake: { auth }, data: {} };
  mw(socket, (err) => resolve({ err, uid: socket.data.uid }));
});

test('핸드셰이크: 토큰 없음 AUTH_REQUIRED, 잘못된 토큰 AUTH_INVALID, 올바른 토큰은 uid 저장', async () => {
  const mw = createAuthMiddleware(async (token) => {
    if (token === 'good') return { uid: 'u1' };
    throw new Error('bad token');
  });
  assert.equal((await runAuth(mw, {})).err.data.code, 'AUTH_REQUIRED');
  assert.equal((await runAuth(mw, { token: 123 })).err.data.code, 'AUTH_REQUIRED');
  assert.equal((await runAuth(mw, { token: 'bad' })).err.data.code, 'AUTH_INVALID');
  const ok = await runAuth(mw, { token: 'good' });
  assert.equal(ok.err, undefined);
  assert.equal(ok.uid, 'u1');
});

test('요청 → ack: 성공 { ok, data }, 검증 실패·규칙 위반·예상 못한 오류는 코드 + 한국어 문구', async () => {
  const svc = {
    listRooms: async () => [{ id: 'team:t1' }],
    openRoom: async () => { throw new ChatError('NOT_A_MEMBER'); },
    sendMessage: async () => { throw new Error('db down'); },
  };
  assert.deepEqual(await handleRequest(svc, 'room:list', 'u1', {}), { ok: true, data: { rooms: [{ id: 'team:t1' }] } });
  assert.deepEqual(await handleRequest(svc, 'room:open', 'u1', { roomId: 'team:t1' }),
    { ok: false, error: { code: 'NOT_A_MEMBER', message: '이 대화방에 참여하고 있지 않아요' } });
  assert.equal((await handleRequest(svc, 'room:open', 'u1', { roomId: '../x' })).error.code, 'INVALID_PAYLOAD');
  assert.equal((await handleRequest(svc, 'message:send', 'u1', { roomId: 'team:t1', clientMsgId: 'abcd-1234', content: '' })).error.code, 'MESSAGE_EMPTY');
  const origError = console.error;
  console.error = () => {};
  try {
    assert.equal((await handleRequest(svc, 'message:send', 'u1', { roomId: 'team:t1', clientMsgId: 'abcd-1234', content: 'hi' })).error.code, 'SERVER_ERROR');
  } finally {
    console.error = origError;
  }
});

test('입력 중 신호는 응답이 없고, 잘못된 값은 조용히 무시', async () => {
  const calls = [];
  const svc = { typingStart: async (uid, p) => calls.push([uid, p.roomId]) };
  await handleSignal(svc, 'typing:start', 'u1', { roomId: 'team:t1' });
  await handleSignal(svc, 'typing:start', 'u1', { roomId: 'nope' });
  assert.deepEqual(calls, [['u1', 'team:t1']]);
});

test('연결: user:{uid} 소켓룸에만 들어가고, session:ready를 받고, 요청에 ack로 답한다', async () => {
  const store = createMemoryStore();
  store._setTeam('t1', { name: '팀', members: { u1: { name: '민지' } } });
  const svc = createChatService({ store });
  const handlers = {};
  const emitted = [];
  const joined = [];
  const socket = {
    data: { uid: 'u1' },
    join: (r) => joined.push(r),
    on: (ev, fn) => { handlers[ev] = fn; },
    emit: (ev, payload) => emitted.push([ev, payload]),
  };
  await onConnection(svc, socket);
  assert.deepEqual(joined, ['user:u1']);
  assert.equal(emitted[0][0], 'session:ready');
  assert.deepEqual(emitted[0][1].rooms.map((r) => r.id), ['team:t1']);

  const reply = await new Promise((resolve) => handlers['message:send']({ roomId: 'team:t1', clientMsgId: 'abcd-0001', content: '안녕' }, resolve));
  assert.equal(reply.ok, true);
  assert.equal(reply.data.message.sender.uid, 'u1'); // 클라이언트가 보낸 값이 아니라 소켓의 uid
  const listReply = await new Promise((resolve) => handlers['room:list'](resolve)); // payload 없이 ack만
  assert.equal(listReply.ok, true);
  assert.equal(typeof handlers.disconnect, 'function');
});
