// store.js 테스트 — fetch/localStorage를 가짜로 바꿔서 실행 (C4 변경·되돌림, C6 갱신 충돌)
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => 'token', setItem() {}, removeItem() {} };
globalThis.window = { location: { href: '' } };

// 응답을 테스트마다 바꿀 수 있는 가짜 fetch
let nextResponse;
let resolveFetch = null;
globalThis.fetch = (url, opts) => {
  const res = nextResponse;
  return new Promise((resolve) => {
    const respond = () => resolve({ status: res.status, json: async () => res.body });
    if (res.manual) resolveFetch = respond; else respond();
  });
};

const store = await import('../memo-app/store.js');

const seed = () => store.replaceFromServer([
  { id: 'a', title: 'A', status: 'todo', done: false, important: false },
]);

test('mutate 성공: 화면 반영 + 서버 확정 값 적용', async () => {
  seed();
  nextResponse = { status: 200, body: { success: true, updates: { status: 'done', done: true, completedAt: '2026-12-03T00:00:00.000Z' } } };
  const ok = await store.mutate('a', { status: 'done' });
  assert.equal(ok, true);
  assert.equal(store.getTodo('a').done, true);
  assert.equal(store.getTodo('a').completedAt, '2026-12-03T00:00:00.000Z');
});

test('mutate 실패: 이전 값으로 되돌리고 오류 알림', async () => {
  seed();
  let errorMsg = null;
  store.setErrorHandler((m) => { errorMsg = m; });
  nextResponse = { status: 500, body: { message: '할일 수정에 실패했습니다' } };
  const ok = await store.mutate('a', { status: 'done' });
  assert.equal(ok, false);
  assert.equal(store.getTodo('a').status, 'todo');
  assert.equal(store.getTodo('a').done, false);
  assert.equal(errorMsg, '할일 수정에 실패했습니다');
});

test('실행 취소: 이전 값으로 서버에 되돌림', async () => {
  seed();
  nextResponse = { status: 200, body: { success: true } };
  await store.mutate('a', { important: true }, { undoLabel: '중요 표시' });
  assert.equal(store.getTodo('a').important, true);
  assert.equal(store.peekUndo().label, '중요 표시');
  await store.undo();
  assert.equal(store.getTodo('a').important, false);
});

test('갱신 충돌: 저장 중인 할일은 5초 갱신이 덮어쓰지 않음', async () => {
  seed();
  nextResponse = { status: 200, body: { success: true }, manual: true };
  const p = store.mutate('a', { title: '새 제목' });          // 서버 응답 대기 중
  store.replaceFromServer([{ id: 'a', title: 'A', status: 'todo' }]); // 예전 값으로 갱신 시도
  assert.equal(store.getTodo('a').title, '새 제목');
  resolveFetch();
  await p;
  store.replaceFromServer([{ id: 'a', title: '새 제목', status: 'todo' }]);
  assert.equal(store.getTodo('a').title, '새 제목');
});

test('반복 할일 완료: 서버가 만든 다음 회차를 목록에 추가하고 알림', async () => {
  seed();
  let notified = null;
  store.setSpawnHandler((t) => { notified = t; });
  nextResponse = { status: 200, body: { success: true, updates: { status: 'done', done: true },
    spawned: { id: 'next1', title: 'A', status: 'todo', dueDate: '2026-12-10' } } };
  await store.mutate('a', { status: 'done' });
  assert.equal(store.getTodo('next1').dueDate, '2026-12-10');
  assert.equal(notified.id, 'next1');
});

test('갱신 충돌: 편집 중(keepLocal)인 할일도 유지', () => {
  seed();
  store.patchLocal('a', { title: '입력 중' });
  store.replaceFromServer([{ id: 'a', title: 'A' }], { keepLocal: new Set(['a']) });
  assert.equal(store.getTodo('a').title, '입력 중');
});

test('갱신 충돌: 삭제 요청 중인 할일은 다시 나타나지 않음', async () => {
  seed();
  nextResponse = { status: 200, body: { success: true }, manual: true };
  store.removeLocal('a');
  const p = store.track('a', fetch('x'));
  store.replaceFromServer([{ id: 'a', title: 'A' }]);
  assert.equal(store.getTodo('a'), undefined);
  resolveFetch();
  await p;
});
