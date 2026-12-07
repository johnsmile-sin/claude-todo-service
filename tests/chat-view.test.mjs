// 채팅 화면 테스트 (C7) — 가짜 DOM + 가짜 채팅 클라이언트로 chat-view.js의 흐름을 실행
// (실제 모양·색은 브라우저에서 확인. 여기서는 동작·보안 규칙·접근성 속성을 확인)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeDocument } from './helpers/fake-dom.mjs';

// ── 가짜 브라우저 ──
const document = createFakeDocument();
globalThis.document = document;
globalThis.window = { location: { href: '' } };
const storage = new Map([['idToken', 'tok'], ['uid', 'u1']]);
globalThis.localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) };
const userBar = document.createElement('div');
userBar.className = 'user-bar';
userBar.appendChild(Object.assign(document.createElement('button'), {})).setAttribute('id', 'btnReminders');
document.body.appendChild(userBar);
let todoEscape = 0; // 할일 화면(app.js)의 Escape 처리가 불렸는지
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') todoEscape++; });

// ── 가짜 채팅 클라이언트 ──
const calls = [];
const handlers = {};
let sendImpl = null;
const at = (h, m = 0) => new Date(2026, 11, 7, h, m).getTime();
const msg = (seq, uid, content, roomId = 'team:t1', time = at(9, seq)) =>
  ({ id: `${roomId}:${seq}`, roomId, seq, clientMsgId: `c-${roomId}-${seq}`, sender: { uid, name: uid === 'u1' ? '민지' : '준호' }, content, createdAt: time });
const fakeClient = {
  connect: async () => { calls.push(['connect']); },
  on: (ev, fn) => { (handlers[ev] ||= []).push(fn); },
  listRooms: async () => { calls.push(['listRooms']); return currentRooms; },
  openRoom: async (roomId) => {
    calls.push(['openRoom', roomId]);
    return {
      room: currentRooms.find((r) => r.id === roomId),
      members: [{ uid: 'u1', name: '민지', online: true }, { uid: 'u2', name: '준호', online: false }],
      messages: [msg(1, 'u2', '<b>굵게?</b> 글자 그대로'), msg(2, 'u1', '네\n두 줄')],
      hasMore: false,
    };
  },
  closeRoom: () => calls.push(['closeRoom']),
  loadHistory: async () => ({ messages: [], hasMore: false }),
  sendMessage: (roomId, content, clientMsgId) => { calls.push(['send', roomId, content, clientMsgId]); return sendImpl(roomId, content, clientMsgId); },
  markRead: async (roomId, seq) => { calls.push(['markRead', roomId, seq]); },
  openDm: async ({ email }) => {
    calls.push(['openDm', email]);
    if (email === 'nobody@x.com') throw Object.assign(new Error('가입하지 않은 이메일이에요'), { code: 'USER_NOT_FOUND' });
    return { id: 'dm:u1:u3', type: 'dm', name: '서연', lastSeq: 0, lastMessage: null, unread: 0, createdAt: at(10) };
  },
  startTyping: (r) => calls.push(['startTyping', r]),
  stopTyping: (r) => calls.push(['stopTyping', r]),
};
const fire = (ev, data) => (handlers[ev] || []).forEach((fn) => fn(data));
let currentRooms = [
  { id: 'team:t1', type: 'team', name: '[테스트] 개발팀', lastSeq: 2, lastMessage: { content: '네', senderName: '민지', createdAt: at(9, 2) }, unread: 0, createdAt: 1 },
  { id: 'dm:u1:u2', type: 'dm', name: '준호', lastSeq: 2, lastMessage: { content: '안녕', senderName: '준호', createdAt: at(8) }, unread: 2, createdAt: 1 },
];

const { initChat } = await import('../memo-app/chat-view.js');
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const key = (node, k, extra = {}) => node.dispatchEvent({ type: 'keydown', key: k, ...extra });

initChat({ uid: 'u1', name: '민지', clientFactory: () => fakeClient });

test('헤더: 채팅 버튼이 알림 버튼 앞에 생기고, 처음엔 배지가 없다', () => {
  assert.equal(userBar.children[0].id, 'btnChat');
  assert.equal($('#btnChat').getAttribute('aria-label'), '채팅');
  assert.ok($('.chat-badge').classList.contains('hidden'));
  assert.ok(calls.some(([c]) => c === 'connect'));
  assert.equal($('#chatDrawer').getAttribute('aria-hidden'), 'true');
  assert.equal($('#chatDrawer').inert, true);
});

test('연결 후 방 목록을 받으면 안 읽은 수 배지와 화면 낭독 이름이 바뀐다', () => {
  fire('status', 'connected');
  fire('session', { user: { uid: 'u1', name: '민지' }, rooms: currentRooms });
  assert.equal($('.chat-badge').textContent, '2');
  assert.ok(!$('.chat-badge').classList.contains('hidden'));
  assert.equal($('#btnChat').getAttribute('aria-label'), '채팅, 안 읽은 메시지 2개');
  assert.ok($('.chat-status').classList.contains('hidden')); // 연결됨이면 상태 줄 숨김
});

test('서랍 열기: 방 목록 (최근 순, 미리보기, 안 읽은 수), 포커스는 이메일 입력', async () => {
  $('#btnChat').click();
  await tick();
  assert.ok($('#chatDrawer').classList.contains('open'));
  assert.equal($('#chatDrawer').inert, false);
  assert.equal($('#btnChat').getAttribute('aria-expanded'), 'true');
  const items = $$('.chat-room-item');
  assert.deepEqual(items.map((b) => b.querySelector('.chat-room-name').textContent), ['[테스트] 개발팀', '준호']);
  assert.equal(items[1].querySelector('.chat-unread').textContent, '2');
  assert.equal(items[0].querySelector('.chat-room-preview').textContent, '민지: 네');
  assert.equal(items[1].getAttribute('aria-label'), '준호, 안 읽은 메시지 2개');
  assert.equal(document.activeElement.id, 'chatDmEmail');
});

test('방 열기: 날짜 구분선, 메시지는 글자 그대로(HTML 해석 안 함), 내 메시지 표시, 읽음 처리', async () => {
  $$('.chat-room-item')[0].click();
  await tick(350);
  assert.equal($('.chat-title').textContent, '[테스트] 개발팀');
  assert.equal($('.chat-sub').textContent, '2명 · 1명 접속 중');
  assert.equal($('.chat-date').textContent, '12월 7일 (월)');
  const bubbles = $$('.chat-bubble');
  assert.equal(bubbles[0].textContent, '<b>굵게?</b> 글자 그대로');
  assert.equal(bubbles[0].innerHTML, ''); // innerHTML로 넣지 않았다
  assert.equal(bubbles[0].children.length, 0);
  assert.equal($$('.chat-msg.mine .chat-bubble').map((b) => b.textContent).join('|'), '네\n두 줄');
  assert.equal($('.chat-sender').textContent, '준호'); // 팀 방: 남의 메시지에 이름
  assert.ok(calls.some(([c, r, s]) => c === 'markRead' && r === 'team:t1' && s === 2));
  assert.equal(document.activeElement.id, 'chatInput');
  assert.ok(!$('.chat-room-view').classList.contains('hidden'));
  assert.ok($('.chat-list-view').classList.contains('hidden'));
});

test('읽음 표시: 상대가 안 읽은 내 메시지에 "1", 상대가 읽으면 실시간으로 사라짐', () => {
  const mineMeta = () => $$('.chat-msg.mine .chat-read-count');
  assert.equal(mineMeta().length, 1);
  assert.equal(mineMeta()[0].textContent, '1');
  assert.equal(mineMeta()[0].getAttribute('aria-label'), '읽지 않은 사람 1명');
  assert.equal($$('.chat-read-count').length, mineMeta().length); // 남의 메시지에는 표시 안 함
  fire('read', { roomId: 'dm:u1:u2', uid: 'u2', lastReadSeq: 99 }); // 다른 방 → 무시
  assert.equal(mineMeta().length, 1);
  fire('read', { roomId: 'team:t1', uid: 'u2', lastReadSeq: 2 });
  assert.equal(mineMeta().length, 0);
});

test('Enter로 보내기: 보내는 중 → 전송됨, Shift+Enter·한글 조합 중 Enter는 보내지 않음', async () => {
  let resolveSend;
  sendImpl = (roomId, content, cid) => new Promise((r) => { resolveSend = () => r({ ...msg(3, 'u1', content), clientMsgId: cid }); });
  const input = $('#chatInput');
  input.value = '줄바꿈';
  key(input, 'Enter', { shiftKey: true });
  key(input, 'Enter', { isComposing: true });
  assert.equal(calls.filter(([c]) => c === 'send').length, 0);

  input.value = '  3시에 해요  ';
  key(input, 'Enter');
  const sent = calls.filter(([c]) => c === 'send');
  assert.equal(sent.length, 1);
  assert.equal(sent[0][2], '3시에 해요');
  assert.equal(input.value, '');
  assert.equal($('.chat-msg.pending .chat-sending').textContent, '보내는 중…');
  resolveSend();
  await tick();
  assert.equal($$('.chat-msg.pending').length, 0);
  assert.equal($$('.chat-msg.mine').length, 2);
});

test('전송 실패 → "다시 보내기"는 같은 clientMsgId로 재전송', async () => {
  sendImpl = async () => { throw Object.assign(new Error('응답이 없어요'), { code: 'TIMEOUT' }); };
  $('#chatInput').value = '실패할 메시지';
  key($('#chatInput'), 'Enter');
  await tick();
  assert.equal($('.chat-failed').textContent, '전송 실패');
  const firstCid = calls.filter(([c]) => c === 'send').at(-1)[3];
  sendImpl = async (roomId, content, cid) => ({ ...msg(4, 'u1', content), clientMsgId: cid });
  $('.chat-retry').click();
  await tick();
  assert.equal(calls.filter(([c]) => c === 'send').at(-1)[3], firstCid);
  assert.equal($$('.chat-failed').length, 0);
});

test('입력하면 입력 중 신호, 다른 사람 입력 중 표시, 새 메시지 수신', async () => {
  const input = $('#chatInput');
  input.value = '입력 중';
  input.dispatchEvent({ type: 'input' });
  assert.deepEqual(calls.at(-1), ['startTyping', 'team:t1']);
  input.value = '';
  input.dispatchEvent({ type: 'input' });
  assert.deepEqual(calls.at(-1), ['stopTyping', 'team:t1']);

  fire('typing', { roomId: 'team:t1', users: [{ uid: 'u2', name: '준호' }] });
  assert.equal($('.chat-typing').textContent, '준호님이 입력 중…');
  fire('message', msg(5, 'u2', '좋아요'));
  assert.equal($('.chat-typing').textContent, ''); // 보낸 사람의 입력 중 표시는 사라짐
  assert.equal($$('.chat-bubble').at(-1).textContent, '좋아요');
  assert.equal($('.chat-badge').textContent, '2'); // 보고 있는 방이라 늘지 않음
});

test('다른 방의 새 메시지는 배지를 늘리고, 접속 상태 변경은 헤더에 반영', () => {
  fire('message', msg(3, 'u2', 'DM 왔어요', 'dm:u1:u2', at(11)));
  assert.equal($('.chat-badge').textContent, '3');
  fire('presence', { uid: 'u2', online: true });
  assert.equal($('.chat-sub').textContent, '2명 · 2명 접속 중');
});

test('연결이 끊기면 상태 줄과 보내기 버튼 비활성', () => {
  fire('status', 'reconnecting');
  assert.equal($('.chat-status').textContent, '다시 연결 중…');
  assert.ok(!$('.chat-status').classList.contains('hidden'));
  assert.equal($('.chat-send').disabled, true);
  fire('status', 'connected');
  assert.equal($('.chat-send').disabled, false);
});

test('Esc: 대화 → 목록 → 닫기, 할일 화면의 Esc 처리로 넘어가지 않음, 닫으면 채팅 버튼으로 포커스', async () => {
  key($('#chatInput'), 'Escape');
  assert.ok(!$('.chat-list-view').classList.contains('hidden'));
  assert.equal($('.chat-title').textContent, '채팅');
  key($('#chatDmEmail'), 'Escape');
  assert.ok(!$('#chatDrawer').classList.contains('open'));
  assert.equal($('#chatDrawer').inert, true);
  assert.equal(document.activeElement.id, 'btnChat');
  assert.equal(todoEscape, 0);
});

test('이메일로 DM 시작: 성공하면 방이 열리고, 실패하면 오류 알림', async () => {
  $('#btnChat').click();
  await tick();
  const form = $('.chat-dm-form');
  $('#chatDmEmail').value = 'nobody@x.com';
  form.dispatchEvent({ type: 'submit' });
  await tick();
  assert.equal(document.querySelector('.toast-text').textContent, '가입하지 않은 이메일이에요');

  $('#chatDmEmail').value = 'seoyeon@x.com';
  form.dispatchEvent({ type: 'submit' });
  await tick(10);
  assert.ok(calls.some(([c, e]) => c === 'openDm' && e === 'seoyeon@x.com'));
  assert.ok(calls.some(([c, r]) => c === 'openRoom' && r === 'dm:u1:u3'));
  assert.equal($('#chatDmEmail').value, '');
});

test('인증 실패면 토큰을 지우고 로그인 화면으로', () => {
  fire('auth-failed', { code: 'AUTH_INVALID' });
  assert.equal(window.location.href, 'index.html');
  assert.equal(localStorage.getItem('idToken'), null);
});
