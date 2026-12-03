const test   = require('node:test');
const assert = require('node:assert/strict');
const {
  SCHEMA_VERSION,
  ValidationError,
  buildMigrationPatch,
  isTrashExpired,
  validateUpdate,
  newTodo,
} = require('../src/lib/todo-schema');

const NOW = new Date('2026-12-03T05:00:00.000Z');

// ── 이전 ──
test('이전: 완료된 할일 → done 상태, 완료 시각은 updatedAt으로', () => {
  const patch = buildMigrationPatch({ done: true, updatedAt: '2026-11-01T00:00:00.000Z', createdAt: '2026-10-01T00:00:00.000Z' });
  assert.deepEqual(patch, { schemaVersion: SCHEMA_VERSION, status: 'done', completedAt: '2026-11-01T00:00:00.000Z' });
});

test('이전: updatedAt이 없으면 createdAt으로 완료 시각 채움', () => {
  const patch = buildMigrationPatch({ done: true, createdAt: '2026-10-01T00:00:00.000Z' });
  assert.equal(patch.completedAt, '2026-10-01T00:00:00.000Z');
});

test('이전: 미완료 할일 → todo 상태, 완료 시각 없음', () => {
  assert.deepEqual(buildMigrationPatch({ done: false }), { schemaVersion: SCHEMA_VERSION, status: 'todo' });
  assert.deepEqual(buildMigrationPatch({}), { schemaVersion: SCHEMA_VERSION, status: 'todo' });
});

test('이전: 이미 이전된 할일은 건드리지 않음', () => {
  assert.equal(buildMigrationPatch({ schemaVersion: SCHEMA_VERSION, status: 'doing' }), null);
});

test('이전: 진행·보류는 이전으로 생기지 않음', () => {
  const patch = buildMigrationPatch({ done: false, updatedAt: '2026-11-01T00:00:00.000Z' });
  assert.ok(!['doing', 'hold'].includes(patch.status));
});

test('이전: done 필드는 지우지 않음 (패치에 done 없음)', () => {
  assert.ok(!('done' in buildMigrationPatch({ done: true, updatedAt: 'x' })));
});

test('이전: status와 done이 어긋나면 status 기준으로 done 맞춤', () => {
  const patch = buildMigrationPatch({ status: 'done', done: false, updatedAt: '2026-11-01T00:00:00.000Z' });
  assert.equal(patch.done, true);
  assert.equal(patch.completedAt, '2026-11-01T00:00:00.000Z');
  assert.equal(buildMigrationPatch({ status: 'hold', done: true }).done, false);
});

// ── 휴지통 ──
test('휴지통: 30일 초과만 만료', () => {
  const day = 24 * 60 * 60 * 1000;
  const now = NOW.getTime();
  assert.equal(isTrashExpired({ deletedAt: new Date(now - 31 * day).toISOString() }, now), true);
  assert.equal(isTrashExpired({ deletedAt: new Date(now - 29 * day).toISOString() }, now), false);
  assert.equal(isTrashExpired({}, now), false);
});

// ── 검증 ──
test('검증: 허용되지 않은 필드는 거부', () => {
  assert.throws(() => validateUpdate({ authorId: 'hack' }, {}, NOW), ValidationError);
  assert.throws(() => validateUpdate({ updatedAt: 'x' }, {}, NOW), ValidationError);
});

test('검증: 잘못된 상태·날짜·타입 거부', () => {
  assert.throws(() => validateUpdate({ status: 'finished' }, {}, NOW), ValidationError);
  assert.throws(() => validateUpdate({ dueDate: '2026/12/03' }, {}, NOW), ValidationError);
  assert.throws(() => validateUpdate({ important: 'yes' }, {}, NOW), ValidationError);
  assert.throws(() => validateUpdate({ title: 'a'.repeat(201) }, {}, NOW), ValidationError);
});

test('검증: 빈 마감일은 허용 (마감일 지우기)', () => {
  assert.equal(validateUpdate({ dueDate: '' }, {}, NOW).dueDate, '');
});

test('검증: status=done → done=true, 완료 시각 기록', () => {
  const out = validateUpdate({ status: 'done' }, { status: 'doing' }, NOW);
  assert.equal(out.done, true);
  assert.equal(out.completedAt, NOW.toISOString());
});

test('검증: 이미 완료 상태면 기존 완료 시각 유지', () => {
  const out = validateUpdate({ status: 'done' }, { status: 'done', completedAt: '2026-11-01T00:00:00.000Z' }, NOW);
  assert.equal(out.completedAt, '2026-11-01T00:00:00.000Z');
});

test('검증: 완료 해제 → done=false, 완료 시각 삭제(null)', () => {
  const out = validateUpdate({ status: 'hold' }, { status: 'done', completedAt: 'x' }, NOW);
  assert.equal(out.done, false);
  assert.equal(out.completedAt, null);
});

test('검증: 예전 화면이 done만 보내도 status 동기화', () => {
  assert.equal(validateUpdate({ done: true }, {}, NOW).status, 'done');
  assert.equal(validateUpdate({ done: false }, { status: 'done' }, NOW).status, 'todo');
});

test('검증: status와 done이 같이 오면 status가 우선', () => {
  const out = validateUpdate({ status: 'doing', done: true }, {}, NOW);
  assert.equal(out.status, 'doing');
  assert.equal(out.done, false);
});

test('검증: 상태를 안 바꾸면 done/completedAt을 건드리지 않음', () => {
  const out = validateUpdate({ title: '회의' }, {}, NOW);
  assert.ok(!('done' in out) && !('completedAt' in out) && !('status' in out));
  assert.equal(out.updatedAt, NOW.toISOString());
});

test('검증: 하위 할일 정규화와 거부', () => {
  const out = validateUpdate({ subtasks: { a1: { title: '자료', done: 1, order: 2, extra: 'x' } } }, {}, NOW);
  assert.deepEqual(out.subtasks, { a1: { title: '자료', done: false, order: 2 } });
  assert.throws(() => validateUpdate({ subtasks: [] }, {}, NOW), ValidationError);
  assert.throws(() => validateUpdate({ subtasks: { 'a/b': { title: 'x' } } }, {}, NOW), ValidationError);
});

test('검증: deletedAt — 휴지통 이동과 복원', () => {
  assert.equal(validateUpdate({ deletedAt: NOW.toISOString() }, {}, NOW).deletedAt, NOW.toISOString());
  assert.equal(validateUpdate({ deletedAt: null }, {}, NOW).deletedAt, null);
  assert.throws(() => validateUpdate({ deletedAt: 'yesterday' }, {}, NOW), ValidationError);
});

// ── 생성 ──
test('생성: 새 할일은 최신 스키마로', () => {
  const t = newTodo({ authorName: '홍길동', authorId: 'u1' }, NOW);
  assert.equal(t.status, 'todo');
  assert.equal(t.done, false);
  assert.equal(t.schemaVersion, SCHEMA_VERSION);
});
