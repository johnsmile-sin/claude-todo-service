// 채팅 화면 — 헤더 아이콘 + 안 읽은 수 배지, 서랍(데스크톱 오른쪽 / 모바일 전체 화면)
// 연결·요청: chat-client.js / 계산: chat-model.js / 아이콘: icons.js / 알림: toast.js
// 사용자 입력(메시지·이름)은 항상 textContent로만 넣는다 (innerHTML 금지)

import { icon } from './icons.js';
import { showToast } from './toast.js';
import { BASE_URL, getToken, refreshSession, clearToken } from './api.js';
import { createChatClient } from './chat-client.js';
import { LIMITS } from './chat-protocol.js';
import {
  sortRooms, totalUnread, upsertRoom, applyRoomUpdate, applyNewMessage, markRoomRead,
  mergeMessages, pendingMessage, setPendingStatus, lastConfirmedSeq, firstConfirmedSeq,
  withDateDividers, formatTime, typingText, STATUS_LABELS, newClientMsgId, unreadReaders,
} from './chat-model.js';
import { initialOf } from './todo-model.js';

// ── 상태 ──
let client = null;
let me = { uid: '', name: '' };
let rooms = [];
let status = 'idle';
let isOpen = false;
let view = 'list';            // 'list' | 'room'
let active = null;            // { room, members: Map(uid → { name, online }), messages, hasMore, typing: [], loadingOlder }
let opening = 0;              // 방 열기 순서 (늦게 온 응답 무시)

// ── DOM ──
const $ = {};

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v; // 고정 아이콘 마크업 전용
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of [].concat(children)) if (c) node.appendChild(c);
  return node;
}

function buildDom() {
  // 헤더 버튼: 알림 버튼 앞
  $.btn = el('button', {
    class: 'icon-btn chat-btn', id: 'btnChat', type: 'button', title: '채팅',
    'aria-label': '채팅', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': 'chatDrawer',
    html: icon('chat'), onclick: () => (isOpen ? close() : open()),
  });
  $.badge = el('span', { class: 'chat-badge hidden', 'aria-hidden': 'true' });
  $.btn.appendChild($.badge);
  const bar = document.querySelector('.user-bar');
  bar.insertBefore($.btn, bar.firstChild);

  // 서랍
  $.title = el('h2', { class: 'chat-title', id: 'chatTitle', text: '채팅' });
  $.sub = el('span', { class: 'chat-sub' });
  $.back = el('button', { class: 'chat-icon-btn hidden', type: 'button', 'aria-label': '대화 목록으로', html: icon('back'), onclick: backToList });
  const closeBtn = el('button', { class: 'chat-icon-btn', type: 'button', 'aria-label': '채팅 닫기', html: icon('x'), onclick: close });
  $.status = el('div', { class: 'chat-status hidden', role: 'status' });

  // 방 목록 화면
  $.dmInput = el('input', { class: 'chat-dm-input', id: 'chatDmEmail', type: 'email', placeholder: '이메일로 1:1 대화 시작', autocomplete: 'off', maxlength: String(LIMITS.EMAIL_MAX) });
  const dmForm = el('form', { class: 'chat-dm-form', onsubmit: onStartDm }, [
    el('label', { class: 'sr-only', for: 'chatDmEmail', text: '대화할 사람의 이메일' }),
    $.dmInput,
    el('button', { class: 'chat-dm-btn', type: 'submit', text: '시작' }),
  ]);
  $.roomList = el('ul', { class: 'chat-rooms', 'aria-label': '대화방 목록' });
  $.listView = el('div', { class: 'chat-list-view' }, [dmForm, $.roomList]);

  // 대화 화면
  $.older = el('button', { class: 'chat-older hidden', type: 'button', text: '이전 메시지 보기', onclick: loadOlder });
  $.messages = el('div', { class: 'chat-messages', role: 'log', 'aria-label': '메시지', tabindex: '0' });
  $.messages.addEventListener('scroll', () => { if ($.messages.scrollTop < 40) loadOlder(); });
  $.typing = el('div', { class: 'chat-typing', 'aria-live': 'polite' });
  $.input = el('textarea', {
    class: 'chat-input', id: 'chatInput', rows: '1', maxlength: String(LIMITS.MESSAGE_MAX),
    placeholder: '메시지 입력 (Enter 전송 · Shift+Enter 줄바꿈)',
  });
  $.input.addEventListener('keydown', onInputKey);
  $.input.addEventListener('input', onInput);
  $.send = el('button', { class: 'chat-send', type: 'submit', 'aria-label': '보내기', html: icon('send') });
  const compose = el('form', { class: 'chat-compose', onsubmit: (e) => { e.preventDefault(); sendCurrent(); } }, [
    el('label', { class: 'sr-only', for: 'chatInput', text: '메시지' }), $.input, $.send,
  ]);
  $.roomView = el('div', { class: 'chat-room-view hidden' }, [$.messages, $.typing, compose]);
  $.messages.before($.older);

  $.drawer = el('aside', {
    class: 'chat-drawer', id: 'chatDrawer', role: 'dialog', 'aria-labelledby': 'chatTitle', 'aria-hidden': 'true',
  }, [
    el('div', { class: 'chat-panel' }, [
      el('header', { class: 'chat-head' }, [$.back, el('div', { class: 'chat-head-text' }, [$.title, $.sub]), closeBtn]),
      $.status,
      $.listView,
      $.roomView,
    ]),
  ]);
  $.drawer.inert = true;
  // Escape는 서랍 안에서 처리하고 할일 화면(app.js)으로 넘기지 않는다
  $.drawer.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    if (view === 'room') backToList(); else close();
  });
  document.body.appendChild($.drawer);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) markActiveRead(); });
}

// ── 서랍 열고 닫기 ──
function open() {
  isOpen = true;
  $.drawer.classList.add('open');
  $.drawer.setAttribute('aria-hidden', 'false');
  $.drawer.inert = false;
  $.btn.setAttribute('aria-expanded', 'true');
  refreshRooms(); // 팀이 새로 생겼을 수 있다
  if (view === 'room') { markActiveRead(); $.input.focus(); } else $.dmInput.focus();
}

function close() {
  isOpen = false;
  $.drawer.classList.remove('open');
  $.drawer.setAttribute('aria-hidden', 'true');
  $.drawer.inert = true;
  $.btn.setAttribute('aria-expanded', 'false');
  if (active) client.stopTyping(active.room.id);
  $.btn.focus();
}

// 지금 화면에서 보고 있는 방 (서랍이 닫혔거나 탭이 가려졌으면 없음)
const viewingRoomId = () => (isOpen && view === 'room' && active && !document.hidden ? active.room.id : null);

// ── 렌더링 ──
function renderBadge() {
  const n = totalUnread(rooms);
  $.badge.textContent = n > 99 ? '99+' : String(n);
  $.badge.classList.toggle('hidden', n === 0);
  $.btn.setAttribute('aria-label', n ? `채팅, 안 읽은 메시지 ${n}개` : '채팅');
}

function renderStatus() {
  const show = status !== 'connected' && status !== 'idle';
  $.status.classList.toggle('hidden', !show);
  $.status.textContent = show ? STATUS_LABELS[status] || '' : '';
  $.status.dataset.state = status;
  $.send.disabled = status !== 'connected';
}

function roomAvatar(room) {
  if (room.type === 'team') return el('span', { class: 'chat-avatar team', 'aria-hidden': 'true', html: icon('users') });
  return el('span', { class: 'chat-avatar', 'aria-hidden': 'true', text: initialOf(room.name) });
}

function renderRooms() {
  renderBadge();
  $.roomList.replaceChildren();
  if (!rooms.length) {
    $.roomList.appendChild(el('li', { class: 'chat-empty', text: status === 'connected'
      ? '아직 대화방이 없어요. 팀에 참여하거나 이메일로 1:1 대화를 시작해 보세요.'
      : '대화방을 불러오는 중…' }));
    return;
  }
  for (const room of rooms) {
    const preview = room.lastMessage ? `${room.lastMessage.senderName}: ${room.lastMessage.content}` : '아직 메시지가 없어요';
    const label = `${room.name}${room.type === 'team' ? ' 팀 채팅' : ''}${room.unread ? `, 안 읽은 메시지 ${room.unread}개` : ''}`;
    const btn = el('button', { class: 'chat-room-item', type: 'button', 'aria-label': label, onclick: () => openRoom(room.id) }, [
      roomAvatar(room),
      el('span', { class: 'chat-room-main' }, [
        el('span', { class: 'chat-room-top' }, [
          el('span', { class: 'chat-room-name', text: room.name }),
          room.lastMessage ? el('span', { class: 'chat-room-time', text: formatTime(room.lastMessage.createdAt) }) : null,
        ]),
        el('span', { class: 'chat-room-bottom' }, [
          el('span', { class: 'chat-room-preview', text: preview }),
          room.unread ? el('span', { class: 'chat-unread', text: room.unread > 99 ? '99+' : String(room.unread) }) : null,
        ]),
      ]),
    ]);
    $.roomList.appendChild(el('li', {}, [btn]));
  }
}

function renderHeader() {
  const inRoom = view === 'room' && active;
  $.back.classList.toggle('hidden', !inRoom);
  $.listView.classList.toggle('hidden', !!inRoom);
  $.roomView.classList.toggle('hidden', !inRoom);
  if (!inRoom) {
    $.title.textContent = '채팅';
    $.sub.textContent = '';
    return;
  }
  $.title.textContent = active.room.name;
  const members = [...active.members.values()];
  if (active.room.type === 'dm') {
    const other = [...active.members].find(([uid]) => uid !== me.uid);
    const online = other && other[1].online;
    $.sub.replaceChildren(el('span', { class: `chat-dot${online ? ' on' : ''}`, 'aria-hidden': 'true' }), document.createTextNode(online ? '접속 중' : '오프라인'));
  } else {
    const onlineCount = members.filter((m) => m.online).length;
    $.sub.textContent = `${members.length}명 · ${onlineCount}명 접속 중`;
  }
}

function messageNode(m) {
  const mine = m.sender.uid === me.uid;
  const showName = !mine && active.room.type === 'team';
  const meta = [];
  if (m.seq == null && m.status === 'failed') {
    meta.push(el('span', { class: 'chat-failed', text: '전송 실패' }));
    meta.push(el('button', { class: 'chat-retry', type: 'button', text: '다시 보내기', onclick: () => resend(m.clientMsgId) }));
  } else if (m.seq == null) {
    meta.push(el('span', { class: 'chat-sending', text: '보내는 중…' }));
  } else {
    // 내 메시지: 아직 읽지 않은 사람 수 (모두 읽으면 사라짐)
    const unread = mine ? unreadReaders(m, [...active.members].map(([uid, v]) => ({ uid, ...v }))) : 0;
    if (unread > 0) {
      meta.push(el('span', {
        class: 'chat-read-count',
        text: String(unread),
        title: `읽지 않은 사람 ${unread}명`,
        'aria-label': `읽지 않은 사람 ${unread}명`,
      }));
    }
    meta.push(el('time', { class: 'chat-time', text: formatTime(m.createdAt) }));
  }
  return el('div', { class: `chat-msg${mine ? ' mine' : ''}${m.seq == null ? ' pending' : ''}` }, [
    showName ? el('span', { class: 'chat-sender', text: m.sender.name }) : null,
    mine ? el('span', { class: 'sr-only', text: '나:' }) : (showName ? null : el('span', { class: 'sr-only', text: `${m.sender.name}:` })),
    el('div', { class: 'chat-bubble', text: m.content }),
    el('div', { class: 'chat-meta' }, meta),
  ]);
}

const nearBottom = () => $.messages.scrollHeight - $.messages.scrollTop - $.messages.clientHeight < 80;
const toBottom = () => { $.messages.scrollTop = $.messages.scrollHeight; };

function renderMessages({ keepBottom = false, keepOffset = null } = {}) {
  if (!active) return;
  const wasBottom = nearBottom();
  $.messages.replaceChildren();
  if (!active.messages.length) {
    $.messages.appendChild(el('p', { class: 'chat-empty', text: '첫 메시지를 보내 보세요.' }));
  }
  for (const item of withDateDividers(active.messages)) {
    if (item.type === 'date') {
      $.messages.appendChild(el('div', { class: 'chat-date', role: 'separator' }, [el('span', { text: item.label })]));
    } else {
      $.messages.appendChild(messageNode(item.message));
    }
  }
  $.older.classList.toggle('hidden', !active.hasMore);
  if (keepOffset != null) $.messages.scrollTop = $.messages.scrollHeight - keepOffset;
  else if (keepBottom || wasBottom) toBottom();
}

function renderTyping() {
  $.typing.textContent = active ? typingText(active.typing, me.uid) : '';
}

// ── 방 목록 ──
async function refreshRooms() {
  if (status !== 'connected') return;
  try {
    rooms = sortRooms(await client.listRooms());
    renderRooms();
  } catch { /* 연결 문제는 상태 줄에 표시된다 */ }
}

// ── 방 열기 ──
async function openRoom(roomId) {
  const seq = ++opening;
  try {
    const data = await client.openRoom(roomId);
    if (seq !== opening) return;
    active = {
      room: data.room,
      members: new Map(data.members.map((m) => [m.uid, { name: m.name, online: m.online, lastReadSeq: m.lastReadSeq || 0, joinedAt: m.joinedAt || 0 }])),
      messages: data.messages,
      hasMore: data.hasMore,
      typing: [],
      loadingOlder: false,
    };
    view = 'room';
    rooms = upsertRoom(rooms, { ...data.room });
    renderHeader();
    renderTyping();
    renderMessages({ keepBottom: true });
    markActiveRead();
    $.input.focus();
  } catch (err) {
    showToast(err.message || '대화방을 열지 못했어요', { type: 'error' });
    refreshRooms();
  }
}

function backToList() {
  if (active) client.stopTyping(active.room.id);
  client.closeRoom();
  active = null;
  view = 'list';
  renderHeader();
  renderRooms();
  $.dmInput.focus();
}

async function loadOlder() {
  if (!active || !active.hasMore || active.loadingOlder) return;
  const before = firstConfirmedSeq(active.messages);
  if (!before) return;
  const roomId = active.room.id;
  active.loadingOlder = true;
  try {
    const data = await client.loadHistory(roomId, before);
    if (!active || active.room.id !== roomId) return;
    const offset = $.messages.scrollHeight - $.messages.scrollTop;
    active.messages = mergeMessages(data.messages, active.messages);
    active.hasMore = data.hasMore;
    renderMessages({ keepOffset: offset }); // 보던 위치 유지
  } catch (err) {
    showToast(err.message, { type: 'error' });
  } finally {
    if (active) active.loadingOlder = false;
  }
}

// 보고 있는 방의 마지막 메시지까지 읽음 처리
let readTimer = null;
function markActiveRead() {
  const roomId = viewingRoomId();
  if (!roomId) return;
  const seq = lastConfirmedSeq(active.messages);
  rooms = markRoomRead(rooms, roomId);
  renderBadge();
  clearTimeout(readTimer);
  readTimer = setTimeout(() => { if (seq > 0) client.markRead(roomId, seq).catch(() => {}); }, 300); // 연달아 와도 한 번만
}

// ── 보내기 ──
function onInputKey(e) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { // 한글 조합 중 Enter는 무시
    e.preventDefault();
    sendCurrent();
  }
}

function onInput() {
  // 줄 수에 맞춰 높이 조절 (최대 5줄 정도)
  $.input.style.height = 'auto';
  $.input.style.height = `${Math.min($.input.scrollHeight, 120)}px`;
  if (!active) return;
  if ($.input.value.trim()) client.startTyping(active.room.id);
  else client.stopTyping(active.room.id);
}

function sendCurrent() {
  if (!active) return;
  const content = $.input.value.trim();
  if (!content) return;
  if (status !== 'connected') {
    showToast('연결되면 보낼 수 있어요', { type: 'error' });
    return;
  }
  $.input.value = '';
  onInput();
  const clientMsgId = newClientMsgId();
  active.messages = mergeMessages(active.messages, [pendingMessage({ roomId: active.room.id, clientMsgId, content, me, now: Date.now() })]);
  renderMessages({ keepBottom: true });
  deliver(active.room.id, content, clientMsgId);
}

async function deliver(roomId, content, clientMsgId) {
  try {
    const message = await client.sendMessage(roomId, content, clientMsgId);
    if (active && active.room.id === roomId) {
      active.messages = mergeMessages(active.messages, [message]);
      renderMessages();
    }
  } catch (err) {
    if (active && active.room.id === roomId) {
      active.messages = setPendingStatus(active.messages, clientMsgId, 'failed');
      renderMessages();
    }
    if (err.code !== 'TIMEOUT') showToast(err.message, { type: 'error' });
  }
}

function resend(clientMsgId) {
  if (!active) return;
  const m = active.messages.find((x) => x.seq == null && x.clientMsgId === clientMsgId);
  if (!m) return;
  active.messages = setPendingStatus(active.messages, clientMsgId, 'sending');
  renderMessages();
  deliver(active.room.id, m.content, clientMsgId); // 같은 ID → 서버가 한 번만 저장
}

// ── DM 시작 ──
async function onStartDm(e) {
  e.preventDefault();
  const email = $.dmInput.value.trim();
  if (!email) { $.dmInput.focus(); return; }
  try {
    const room = await client.openDm({ email });
    $.dmInput.value = '';
    rooms = upsertRoom(rooms, room);
    renderRooms();
    openRoom(room.id);
  } catch (err) {
    showToast(err.message, { type: 'error' });
  }
}

// ── 서버 이벤트 ──
function wireClient() {
  client.on('status', (s) => {
    status = s;
    renderStatus();
    if (!rooms.length) renderRooms();
  });
  client.on('session', (data) => {
    if (data.user && data.user.name) me.name = data.user.name;
    rooms = sortRooms(data.rooms || []);
    renderRooms();
  });
  client.on('message', (m) => {
    if (!rooms.some((r) => r.id === m.roomId)) refreshRooms(); // 처음 보는 방 (새 팀 등)
    rooms = applyNewMessage(rooms, m, { activeRoomId: viewingRoomId(), myUid: me.uid });
    if (active && m.roomId === active.room.id) {
      active.messages = mergeMessages(active.messages, [m]);
      active.typing = active.typing.filter((u) => u.uid !== m.sender.uid);
      renderTyping();
      renderMessages();
      markActiveRead();
    }
    if (view === 'list') renderRooms(); else renderBadge();
  });
  client.on('room:added', (room) => { rooms = upsertRoom(rooms, room); renderRooms(); });
  client.on('room:updated', (u) => {
    rooms = applyRoomUpdate(rooms, u);
    if (view === 'list') renderRooms();
  });
  client.on('presence', ({ uid, online }) => {
    if (active && active.members.has(uid)) {
      active.members.get(uid).online = online;
      renderHeader();
    }
  });
  // 누군가 읽음 → 내 메시지의 '안 읽은 사람 수' 갱신
  client.on('read', ({ roomId, uid, lastReadSeq }) => {
    if (!active || active.room.id !== roomId || !active.members.has(uid)) return;
    const member = active.members.get(uid);
    if (lastReadSeq <= (member.lastReadSeq || 0)) return;
    member.lastReadSeq = lastReadSeq;
    renderMessages();
  });
  client.on('typing', ({ roomId, users }) => {
    if (active && active.room.id === roomId) { active.typing = users; renderTyping(); }
  });
  client.on('synced', ({ roomId, messages }) => {
    if (!active || active.room.id !== roomId) return;
    active.messages = mergeMessages(active.messages, messages);
    renderMessages();
    markActiveRead();
  });
  client.on('resync', ({ roomId }) => { if (active && active.room.id === roomId) openRoom(roomId); });
  client.on('room-error', ({ roomId, message }) => {
    if (active && active.room.id === roomId) {
      showToast(message, { type: 'error' });
      backToList();
      refreshRooms();
    }
  });
  client.on('auth-failed', () => {
    clearToken();
    window.location.href = 'index.html';
  });
}

// ── 시작 (app.js에서 로그인 확인 후 한 번) ──
export function initChat({ uid, name, clientFactory = createChatClient } = {}) {
  if (client) return;
  me = { uid, name };
  buildDom();
  client = clientFactory({ url: BASE_URL, getToken, refreshToken: refreshSession });
  wireClient();
  renderRooms();
  renderStatus();
  client.connect().catch((err) => {
    console.error('[chat] 연결 준비 실패', err);
    status = 'disconnected';
    renderStatus();
  });
}
