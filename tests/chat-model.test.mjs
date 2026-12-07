// 채팅 계산 테스트 (C6) — 방 정렬·안 읽은 수·메시지 병합·날짜 구분선
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sortRooms, totalUnread, upsertRoom, applyRoomUpdate, applyNewMessage, markRoomRead,
  mergeMessages, pendingMessage, setPendingStatus, lastConfirmedSeq, firstConfirmedSeq,
  withDateDividers, formatTime, typingText, newClientMsgId, STATUS_LABELS, unreadReaders,
} from '../memo-app/chat-model.js';
import { isValidClientMsgId } from '../memo-app/chat-protocol.js';

const room = (id, at, extra = {}) => ({ id, lastSeq: 0, unread: 0, createdAt: 1, lastMessage: at ? { content: id, senderName: 'x', createdAt: at } : null, ...extra });
const msg = (roomId, seq, uid = 'u2', at = 1000 + seq, content = `m${seq}`) =>
  ({ id: `${roomId}:${seq}`, roomId, seq, clientMsgId: `cid-${roomId}-${seq}`, sender: { uid, name: uid === 'u1' ? '민지' : '준호' }, content, createdAt: at });

test('방 정렬: 마지막 메시지가 최근인 순, 메시지 없는 방은 만든 시각', () => {
  const rooms = [room('a', 100), room('b', 300), room('c', null, { createdAt: 200 })];
  assert.deepEqual(sortRooms(rooms).map((r) => r.id), ['b', 'c', 'a']);
  assert.equal(totalUnread([room('a', 1, { unread: 2 }), room('b', 1, { unread: 3 })]), 5);
});

test('새 메시지: 다른 방·남이 보낸 것만 안 읽은 수 +1, 같은 메시지 두 번은 한 번만', () => {
  let rooms = [room('team:t1', 100, { lastSeq: 4 }), room('dm:u1:u2', 50)];
  rooms = applyNewMessage(rooms, msg('dm:u1:u2', 1), { activeRoomId: 'team:t1', myUid: 'u1' });
  assert.equal(rooms[0].id, 'dm:u1:u2'); // 맨 위로
  assert.equal(rooms[0].unread, 1);
  rooms = applyNewMessage(rooms, msg('dm:u1:u2', 1), { activeRoomId: 'team:t1', myUid: 'u1' });
  assert.equal(rooms.find((r) => r.id === 'dm:u1:u2').unread, 1);
  rooms = applyNewMessage(rooms, msg('team:t1', 5), { activeRoomId: 'team:t1', myUid: 'u1' }); // 보고 있는 방
  assert.equal(rooms.find((r) => r.id === 'team:t1').unread, 0);
  rooms = applyNewMessage(rooms, msg('dm:u1:u2', 2, 'u1'), { activeRoomId: null, myUid: 'u1' }); // 내가 보낸 것
  assert.equal(rooms.find((r) => r.id === 'dm:u1:u2').unread, 1);
  assert.equal(rooms.find((r) => r.id === 'dm:u1:u2').lastMessage.content, 'm2');
  rooms = applyNewMessage(rooms, msg('team:t1', 3), { activeRoomId: null, myUid: 'u1' }); // 이미 반영된 번호
  assert.equal(rooms.find((r) => r.id === 'team:t1').unread, 0);
  assert.equal(totalUnread(markRoomRead(rooms, 'dm:u1:u2')), 0);
});

test('room:updated는 마지막 메시지만, room:added는 추가 또는 교체', () => {
  let rooms = [room('a', 100, { lastSeq: 3, unread: 2 })];
  rooms = applyRoomUpdate(rooms, { roomId: 'a', lastSeq: 4, lastMessage: { content: '새', senderName: 'x', createdAt: 200 } });
  assert.deepEqual([rooms[0].lastSeq, rooms[0].lastMessage.content, rooms[0].unread], [4, '새', 2]);
  rooms = applyRoomUpdate(rooms, { roomId: 'a', lastSeq: 2, lastMessage: { content: '옛', senderName: 'x', createdAt: 1 } }); // 늦게 온 옛 정보
  assert.equal(rooms[0].lastMessage.content, '새');
  rooms = upsertRoom(rooms, room('b', 500));
  assert.deepEqual(rooms.map((r) => r.id), ['b', 'a']);
  rooms = upsertRoom(rooms, { ...room('b', 500), name: '바뀜' });
  assert.equal(rooms.length, 2);
  assert.equal(rooms[0].name, '바뀜');
});

test('메시지 병합: id로 중복 제거, seq 순, 보내는 중은 뒤에 두고 확정되면 사라진다', () => {
  const me = { uid: 'u1', name: '민지' };
  const p = pendingMessage({ roomId: 'r', clientMsgId: 'cid-new', content: '보내는 중', me, now: 5000 });
  let list = mergeMessages([msg('r', 2), msg('r', 1)], [msg('r', 2), p]);
  assert.deepEqual(list.map((m) => m.seq), [1, 2, null]);
  assert.equal(list[2].status, 'sending');
  list = setPendingStatus(list, 'cid-new', 'failed');
  assert.equal(list[2].status, 'failed');
  const confirmed = { ...msg('r', 3, 'u1'), clientMsgId: 'cid-new' };
  list = mergeMessages(list, [confirmed]);
  assert.deepEqual(list.map((m) => m.seq), [1, 2, 3]);
  assert.equal(lastConfirmedSeq(list), 3);
  assert.equal(firstConfirmedSeq(list), 1);
  assert.equal(lastConfirmedSeq([p]), 0);
  assert.equal(firstConfirmedSeq([p]), null);
});

test('날짜 구분선: 날짜가 바뀌는 곳에만 "12월 7일 (월)" 형식', () => {
  const at = (d, h) => new Date(2026, 11, d, h, 0).getTime();
  const items = withDateDividers([msg('r', 1, 'u2', at(7, 9)), msg('r', 2, 'u2', at(7, 23)), msg('r', 3, 'u2', at(8, 0))]);
  assert.deepEqual(items.map((i) => (i.type === 'date' ? i.label : i.message.seq)), ['12월 7일 (월)', 1, 2, '12월 8일 (화)', 3]);
});

test('시간·입력 중 문구·상태 문구', () => {
  assert.equal(formatTime(new Date(2026, 11, 7, 15, 5).getTime()), '오후 3:05');
  assert.equal(formatTime(new Date(2026, 11, 7, 0, 30).getTime()), '오전 12:30');
  assert.equal(formatTime(new Date(2026, 11, 7, 12, 0).getTime()), '오후 12:00');
  assert.equal(typingText([{ uid: 'u1', name: '민지' }], 'u1'), '');
  assert.equal(typingText([{ uid: 'u2', name: '준호' }], 'u1'), '준호님이 입력 중…');
  assert.equal(typingText([{ uid: 'u2', name: '준호' }, { uid: 'u3', name: '서연' }, { uid: 'u1', name: '민지' }], 'u1'), '준호님 외 1명이 입력 중…');
  for (const s of ['connecting', 'connected', 'disconnected', 'reconnecting', 'waking']) assert.ok(STATUS_LABELS[s]);
});

test('클라이언트 메시지 ID는 프로토콜 형식에 맞고 겹치지 않는다', () => {
  const ids = new Set(Array.from({ length: 100 }, newClientMsgId));
  assert.equal(ids.size, 100);
  for (const id of ids) assert.ok(isValidClientMsgId(id), id);
});

test("읽음 표시: 안 읽은 사람 수 — 보낸 사람·나중에 들어온 사람 제외, 보내는 중은 0", () => {
  const m = msg("team:t1", 5, "u1", 1000);
  const members = [
    { uid: "u1", lastReadSeq: 5, joinedAt: 0 },   // 보낸 사람
    { uid: "u2", lastReadSeq: 4, joinedAt: 0 },   // 안 읽음
    { uid: "u3", lastReadSeq: 5, joinedAt: 0 },   // 읽음
    { uid: "u4", lastReadSeq: 0, joinedAt: 2000 }, // 메시지 뒤에 들어옴
    { uid: "u5" },                                  // 기록 없음 = 안 읽음
  ];
  assert.equal(unreadReaders(m, members), 2);
  assert.equal(unreadReaders({ ...m, seq: null }, members), 0);
  assert.equal(unreadReaders(m, members.map((x) => ({ ...x, lastReadSeq: 9 }))), 0);
});
