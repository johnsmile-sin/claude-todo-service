// 채팅 프로토콜 테스트 — 서버(CommonJS)와 브라우저(ES 모듈) 사본이 같은 값을 내보내는지 + 동작 확인
const test   = require('node:test');
const assert = require('node:assert/strict');
const path   = require('node:path');
const { pathToFileURL } = require('node:url');
const P = require('../src/chat/chat-protocol');

const browserUrl = pathToFileURL(path.join(__dirname, '../../memo-app/chat-protocol.js')).href;

test('서버·브라우저 사본이 같은 이름·같은 값·같은 함수를 내보낸다', async () => {
  const B = await import(browserUrl);
  const serverKeys = Object.keys(P).sort();
  const browserKeys = Object.keys(B).filter((k) => k !== 'default').sort();
  assert.deepEqual(serverKeys, browserKeys);
  for (const key of serverKeys) {
    if (typeof P[key] === 'function') {
      assert.equal(P[key].toString(), B[key].toString(), `함수 ${key}의 내용이 다름`);
    } else {
      assert.deepEqual(P[key], B[key], `값 ${key}이 다름`);
    }
  }
});

test('에러 코드마다 한국어 문구가 있다', () => {
  for (const code of Object.values(P.ERRORS)) {
    assert.ok(P.ERROR_MESSAGES[code], `${code} 문구 없음`);
    assert.equal(P.errorMessage(code), P.ERROR_MESSAGES[code]);
  }
  assert.equal(P.errorMessage('모르는코드'), P.ERROR_MESSAGES.SERVER_ERROR);
});

test('03 문서의 제한값', () => {
  assert.equal(P.LIMITS.MESSAGE_MAX, 1000);
  assert.equal(P.LIMITS.PAGE_SIZE, 30);
  assert.equal(P.LIMITS.SYNC_MAX, 200);
  assert.deepEqual(P.LIMITS.RATE_LIMIT, { count: 10, perMs: 10000 });
});

test('방 ID: DM은 누가 시작해도 같은 ID, 해석은 원래 값으로', () => {
  assert.equal(P.dmRoomId('bbb', 'aaa'), 'dm:aaa:bbb');
  assert.equal(P.dmRoomId('aaa', 'bbb'), 'dm:aaa:bbb');
  assert.deepEqual(P.parseRoomId('dm:aaa:bbb'), { type: 'dm', uids: ['aaa', 'bbb'] });
  assert.equal(P.teamRoomId('-Nx1_a'), 'team:-Nx1_a');
  assert.deepEqual(P.parseRoomId('team:-Nx1_a'), { type: 'team', teamId: '-Nx1_a' });
});

test('방 ID: 잘못된 형식은 null', () => {
  for (const bad of [null, 1, '', 'team:', 'team:a:b', 'dm:bbb:aaa', 'dm:aaa:aaa', 'dm:aaa', 'x:abc', 'team:a.b', 'team:a/b', 'team:' + 'a'.repeat(41)]) {
    assert.equal(P.parseRoomId(bad), null, String(bad));
  }
});

test('메시지 정리: 앞뒤 공백 제거, 줄바꿈 통일 / 미리보기 50자 한 줄', () => {
  assert.equal(P.normalizeContent('  안녕\r\n반가워 \r '), '안녕\n반가워');
  assert.equal(P.previewOf('첫 줄\n둘째 줄'), '첫 줄 둘째 줄');
  assert.equal(P.previewOf('가'.repeat(80)).length, 50);
});

test('payload 검증: message:send', () => {
  const ok = P.validatePayload('message:send', { roomId: 'dm:a:b', clientMsgId: 'abcd-1234-efgh', content: ' 안녕 ' });
  assert.deepEqual(ok, { ok: true, value: { roomId: 'dm:a:b', clientMsgId: 'abcd-1234-efgh', content: '안녕' } });
  assert.equal(P.validatePayload('message:send', { roomId: 'dm:a:b', clientMsgId: 'abcd-1234', content: '   ' }).code, 'MESSAGE_EMPTY');
  assert.equal(P.validatePayload('message:send', { roomId: 'dm:a:b', clientMsgId: 'abcd-1234', content: 'a'.repeat(1001) }).code, 'MESSAGE_TOO_LONG');
  assert.equal(P.validatePayload('message:send', { roomId: 'dm:a:b', clientMsgId: 'abcd-1234', content: 'a'.repeat(1000) }).ok, true);
  assert.equal(P.validatePayload('message:send', { roomId: 'dm:a:b', clientMsgId: 'short', content: 'hi' }).code, 'INVALID_PAYLOAD');
  assert.equal(P.validatePayload('message:send', { roomId: 'bad', clientMsgId: 'abcd-1234', content: 'hi' }).code, 'INVALID_PAYLOAD');
  assert.equal(P.validatePayload('message:send', { roomId: 'dm:a:b', clientMsgId: 'abcd-1234', content: 5 }).code, 'INVALID_PAYLOAD');
});

test('payload 검증: 번호·방·DM·알 수 없는 이벤트', () => {
  assert.equal(P.validatePayload('room:list').ok, true);
  assert.equal(P.validatePayload('room:list', 'x').ok, false);
  assert.equal(P.validatePayload('room:history', { roomId: 'team:t1', beforeSeq: 31 }).ok, true);
  assert.equal(P.validatePayload('room:history', { roomId: 'team:t1', beforeSeq: 0 }).ok, false);
  assert.equal(P.validatePayload('room:sync', { roomId: 'team:t1', afterSeq: 0 }).ok, true);
  assert.equal(P.validatePayload('room:sync', { roomId: 'team:t1', afterSeq: 1.5 }).ok, false);
  assert.equal(P.validatePayload('room:read', { roomId: 'team:t1', seq: '3' }).ok, false);
  assert.deepEqual(P.validatePayload('dm:open', { email: ' A@B.com ' }).value, { email: 'A@B.com' });
  assert.deepEqual(P.validatePayload('dm:open', { uid: 'u1' }).value, { uid: 'u1' });
  assert.equal(P.validatePayload('dm:open', {}).ok, false);
  assert.equal(P.validatePayload('typing:start', { roomId: 'team:t1' }).ok, true);
  assert.equal(P.validatePayload('unknown:event', {}).ok, false);
});
