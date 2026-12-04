const test   = require('node:test');
const assert = require('node:assert/strict');
const {
  SCHEMA_VERSION,
  ValidationError,
  buildMigrationPatch,
  isTrashExpired,
  validateUpdate,
  newTodo,
  nextDueDate,
  buildNextInstance,
  todayKeyKST,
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

test('검증: 완료 직전 상태(진행·보류)를 reopenStatus로 기억, 완료 해제 시 삭제', () => {
  assert.equal(validateUpdate({ status: 'done' }, { status: 'doing' }, NOW).reopenStatus, 'doing');
  assert.equal(validateUpdate({ status: 'done' }, { status: 'hold' }, NOW).reopenStatus, 'hold');
  assert.equal(validateUpdate({ status: 'done' }, { status: 'todo' }, NOW).reopenStatus, null);
  // 이미 완료였으면 기억한 값을 건드리지 않음
  assert.ok(!('reopenStatus' in validateUpdate({ status: 'done' }, { status: 'done', reopenStatus: 'doing' }, NOW)));
  assert.equal(validateUpdate({ status: 'doing' }, { status: 'done', reopenStatus: 'doing' }, NOW).reopenStatus, null);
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

// ── 태그·프로젝트 (2차) ──
test('태그: # 제거, 공백·중복 제거, 비면 null', () => {
  assert.deepEqual(validateUpdate({ tags: ['#업무', ' 업무 ', '개인', ''] }, {}, NOW).tags, ['업무', '개인']);
  assert.equal(validateUpdate({ tags: [] }, {}, NOW).tags, null);
  assert.throws(() => validateUpdate({ tags: 'a' }, {}, NOW), ValidationError);
  assert.throws(() => validateUpdate({ tags: ['a'.repeat(21)] }, {}, NOW), ValidationError);
  assert.throws(() => validateUpdate({ tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }, {}, NOW), ValidationError);
});

test('프로젝트: 공백 정리, 빈 값은 null', () => {
  assert.equal(validateUpdate({ project: '  신제품  ' }, {}, NOW).project, '신제품');
  assert.equal(validateUpdate({ project: '' }, {}, NOW).project, null);
  assert.throws(() => validateUpdate({ project: 3 }, {}, NOW), ValidationError);
});

// ── 반복 (2차) ──
test('반복 설정 검증', () => {
  assert.deepEqual(validateUpdate({ recurrence: { freq: 'weekly' } }, {}, NOW).recurrence, { freq: 'weekly', interval: 1 });
  assert.deepEqual(validateUpdate({ recurrence: { freq: 'weekdays', interval: 5 } }, {}, NOW).recurrence, { freq: 'weekdays', interval: 1 });
  assert.equal(validateUpdate({ recurrence: null }, {}, NOW).recurrence, null);
  assert.throws(() => validateUpdate({ recurrence: { freq: 'yearly' } }, {}, NOW), ValidationError);
  assert.throws(() => validateUpdate({ recurrence: { freq: 'daily', interval: 0 } }, {}, NOW), ValidationError);
});

test('다음 마감일: 매일/평일/매주/매월(말일 보정)', () => {
  const now = new Date('2026-12-03T05:00:00Z'); // KST 12/3 (목)
  assert.equal(nextDueDate('2026-12-03', { freq: 'daily', interval: 1 }, now), '2026-12-04');
  assert.equal(nextDueDate('2026-12-04', { freq: 'weekdays', interval: 1 }, now), '2026-12-07'); // 금 → 월
  assert.equal(nextDueDate('2026-12-03', { freq: 'weekly', interval: 2 }, now), '2026-12-17');
  assert.equal(nextDueDate('2027-01-31', { freq: 'monthly', interval: 1 }, now), '2027-02-28');
  assert.equal(nextDueDate('2026-12-31', { freq: 'monthly', interval: 1 }, now), '2027-01-31');
});

test('다음 마감일: 오래 밀린 반복은 오늘 이후로 건너뜀, 마감일 없으면 오늘 기준', () => {
  const now = new Date('2026-12-03T05:00:00Z');
  assert.equal(nextDueDate('2026-11-01', { freq: 'weekly', interval: 1 }, now), '2026-12-06');
  assert.equal(nextDueDate('', { freq: 'daily', interval: 1 }, now), '2026-12-04');
});

test('KST 오늘: UTC 15시 이후는 다음 날', () => {
  assert.equal(todayKeyKST(new Date('2026-12-03T14:59:00Z')), '2026-12-03');
  assert.equal(todayKeyKST(new Date('2026-12-03T15:00:00Z')), '2026-12-04');
});

test('다음 회차: 내용 복사, 하위 할일 체크 해제, 상태는 대기', () => {
  const now = new Date('2026-12-03T05:00:00Z');
  const done = {
    title: '주간 회의', notes: '안건', important: true, status: 'done', done: true,
    dueDate: '2026-12-03', recurrence: { freq: 'weekly', interval: 1 }, tags: ['업무'], project: '팀',
    subtasks: { a: { title: '자료', done: true, order: 0 } }, authorName: '홍길동',
  };
  const next = buildNextInstance(done, { authorId: 'u1' }, now);
  assert.equal(next.title, '주간 회의');
  assert.equal(next.status, 'todo');
  assert.equal(next.done, false);
  assert.equal(next.dueDate, '2026-12-10');
  assert.deepEqual(next.subtasks, { a: { title: '자료', done: false, order: 0 } });
  assert.deepEqual(next.tags, ['업무']);
  assert.equal(next.project, '팀');
  assert.ok(!('completedAt' in next) && !('nextSpawnedId' in next));
});

// ── 생성 ──
test('생성: 새 할일은 최신 스키마로', () => {
  const t = newTodo({ authorName: '홍길동', authorId: 'u1' }, NOW);
  assert.equal(t.status, 'todo');
  assert.equal(t.done, false);
  assert.equal(t.schemaVersion, SCHEMA_VERSION);
});
