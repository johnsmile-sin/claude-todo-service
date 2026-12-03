// 프론트엔드 순수 함수 테스트 — 실행: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  toDateKey, todayKey, addDays, diffDays, weekRange, isInRange, dueInfo, formatDueLabel, formatDateShort,
} from '../memo-app/date-utils.js';
import {
  statusOf, isDone, selectVisible, summarize, compareTodos, dueBadgeClass, firstLine, displayTitle, splitByDone, countOverdue, filterCounts,
} from '../memo-app/todo-model.js';

// ── 날짜 도구 (C2) ──
test('오늘: 로컬 자정~오전 9시에도 하루 전으로 밀리지 않음 (기존 UTC 버그)', () => {
  const earlyMorning = new Date(2026, 11, 3, 1, 30); // 로컬 12월 3일 01:30
  assert.equal(todayKey(earlyMorning), '2026-12-03');
  assert.equal(toDateKey(new Date(2026, 0, 5)), '2026-01-05');
});

test('날짜 더하기·차이: 월·연 경계', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(diffDays('2026-12-03', '2026-12-06'), 3);
  assert.equal(diffDays('2026-12-03', '2026-11-30'), -3);
});

test('이번 주: 월~일', () => {
  // 2026-12-03은 목요일
  assert.deepEqual(weekRange('2026-12-03'), { start: '2026-11-30', end: '2026-12-06' });
  // 월요일 당일
  assert.deepEqual(weekRange('2026-11-30'), { start: '2026-11-30', end: '2026-12-06' });
  // 일요일: 범위 끝이 오늘 (정의된 정상 동작)
  assert.deepEqual(weekRange('2026-12-06'), { start: '2026-11-30', end: '2026-12-06' });
});

test('범위 포함 여부', () => {
  const r = { start: '2026-11-30', end: '2026-12-06' };
  assert.equal(isInRange('2026-12-06', r), true);
  assert.equal(isInRange('2026-12-07', r), false);
  assert.equal(isInRange('', r), false);
});

test('마감일 구분', () => {
  const today = '2026-12-03';
  assert.deepEqual(dueInfo('', today), { kind: 'none', days: null });
  assert.equal(dueInfo('2026-12-01', today).kind, 'overdue');
  assert.equal(dueInfo('2026-12-03', today).kind, 'today');
  assert.equal(dueInfo('2026-12-06', today).kind, 'soon');
  assert.equal(dueInfo('2026-12-07', today).kind, 'later');
});

test('D-day 표시 문구', () => {
  const today = '2026-12-03';
  assert.equal(formatDueLabel('2026-12-03', today), 'D-Day');
  assert.equal(formatDueLabel('2026-12-04', today), 'D-1');
  assert.equal(formatDueLabel('2026-12-25', today), 'D-22');
  assert.equal(formatDueLabel('2026-11-30', today), '3일 지남');
  assert.equal(formatDueLabel('2027-01-02', today), 'D-30');           // 연도 경계
  assert.equal(formatDueLabel('2026-11-30', today, { done: true }), '11월 30일'); // 완료는 날짜만
  assert.equal(formatDueLabel('', today), '');
});

test('날짜 짧은 표기: 요일 포함', () => {
  assert.equal(formatDateShort('2026-12-03'), '12월 3일 (목)');
  assert.equal(formatDateShort('2026-12-06'), '12월 6일 (일)');
});

// ── 목록 계산 (C3) ──
const T = (o) => ({ title: '', notes: '', dueDate: '', important: false, createdAt: '2026-12-01T00:00:00Z', ...o });

test('상태: 예전 형식(done만)도 해석', () => {
  assert.equal(statusOf({ done: true }), 'done');
  assert.equal(statusOf({ done: false }), 'todo');
  assert.equal(statusOf({ status: 'hold', done: false }), 'hold');
  assert.equal(isDone({ status: 'doing' }), false);
});

test('목록: 휴지통 항목은 제외', () => {
  const list = [T({ id: 'a' }), T({ id: 'b', deletedAt: '2026-12-01T00:00:00Z' })];
  assert.deepEqual(selectVisible(list, { today: '2026-12-03' }).map(t => t.id), ['a']);
});

test('목록: 검색 + 중요 필터', () => {
  const list = [
    T({ id: 'a', title: '회의 준비', important: true }),
    T({ id: 'b', title: '회의록' }),
    T({ id: 'c', notes: '장보기' }),
  ];
  assert.deepEqual(selectVisible(list, { query: '회의', today: '2026-12-03' }).map(t => t.id).sort(), ['a', 'b']);
  assert.deepEqual(selectVisible(list, { query: '회의', filter: 'important', today: '2026-12-03' }).map(t => t.id), ['a']);
  assert.deepEqual(selectVisible(list, { query: '장보기', today: '2026-12-03' }).map(t => t.id), ['c']);
});

test('정렬: 미완료 → 중요 → 마감일 빠른 순 → 최근 생성', () => {
  const list = [
    T({ id: 'done',  status: 'done', important: true }),
    T({ id: 'late',  dueDate: '2026-12-20' }),
    T({ id: 'soon',  dueDate: '2026-12-05' }),
    T({ id: 'star',  important: true }),
    T({ id: 'new',   createdAt: '2026-12-02T00:00:00Z' }),
    T({ id: 'old',   createdAt: '2026-11-01T00:00:00Z' }),
  ];
  assert.deepEqual([...list].sort(compareTodos).map(t => t.id), ['star', 'soon', 'late', 'new', 'old', 'done']);
});

test('요약: 휴지통·완료 제외 중요 개수, 진행·보류 개수', () => {
  const list = [
    T({ id: 'a', important: true }),
    T({ id: 'b', important: true, status: 'done' }),
    T({ id: 'c', important: true, deletedAt: '2026-12-01T00:00:00Z' }),
    T({ id: 'd', status: 'doing' }),
    T({ id: 'e', status: 'hold' }),
  ];
  assert.deepEqual(summarize(list), { undone: 3, important: 1, doing: 1, hold: 1 });
});

test('정렬: 보류는 대기·진행 아래, 완료 위', () => {
  const list = [
    T({ id: 'done', status: 'done' }),
    T({ id: 'hold', status: 'hold', important: true }),
    T({ id: 'todo', status: 'todo' }),
    T({ id: 'doing', status: 'doing', createdAt: '2026-11-01T00:00:00Z' }),
  ];
  assert.deepEqual([...list].sort(compareTodos).map(t => t.id), ['todo', 'doing', 'hold', 'done']);
});

test('완료 섹션 분리: 순서 유지', () => {
  const list = [T({ id: 'a' }), T({ id: 'b', status: 'done' }), T({ id: 'c', status: 'hold' })];
  const { active, done } = splitByDone(list);
  assert.deepEqual(active.map(t => t.id), ['a', 'c']);
  assert.deepEqual(done.map(t => t.id), ['b']);
});

test('마감 배지 색상', () => {
  const today = '2026-12-03';
  assert.equal(dueBadgeClass(T({ dueDate: '2026-12-01' }), today), 'due-overdue');
  assert.equal(dueBadgeClass(T({ dueDate: '2026-12-03' }), today), 'due-today');
  assert.equal(dueBadgeClass(T({ dueDate: '2026-12-01', status: 'done' }), today), 'due-done');
  assert.equal(dueBadgeClass(T({ dueDate: '2026-12-05' }), today), 'due-soon');
  assert.equal(dueBadgeClass(T({ dueDate: '2026-12-10' }), today), '');
});

test('스마트 필터: 오늘 / 이번 주(월~일) / 지연 / 완료', () => {
  const today = '2026-12-03'; // 목요일, 이번 주 = 11/30(월) ~ 12/6(일)
  const list = [
    T({ id: 'today',   dueDate: '2026-12-03' }),
    T({ id: 'sun',     dueDate: '2026-12-06' }),
    T({ id: 'nextMon', dueDate: '2026-12-07' }),
    T({ id: 'mon',     dueDate: '2026-11-30' }),             // 이번 주이면서 지연
    T({ id: 'lastWk',  dueDate: '2026-11-29' }),             // 지난주 일요일, 지연
    T({ id: 'doneOld', dueDate: '2026-11-29', status: 'done' }),
    T({ id: 'nodue' }),
  ];
  const ids = (filter) => selectVisible(list, { filter, today }).map(t => t.id).sort();
  assert.deepEqual(ids('today'),   ['today']);
  assert.deepEqual(ids('week'),    ['mon', 'sun', 'today']);
  assert.deepEqual(ids('overdue'), ['lastWk', 'mon']);
  assert.deepEqual(ids('done'),    ['doneOld']);
});

test('필터 탭 개수: 완료 탭만 완료 개수, 나머지는 미완료만', () => {
  const today = '2026-12-03';
  const list = [
    T({ id: 'a', dueDate: '2026-12-03' }),
    T({ id: 'b', dueDate: '2026-12-03', status: 'done' }),
    T({ id: 'c', important: true, deletedAt: '2026-12-01T00:00:00Z' }),
  ];
  const c = filterCounts(list, today);
  assert.equal(c.today, 1);
  assert.equal(c.done, 1);
  assert.equal(c.important, 0);
  assert.equal(c.all, 1);
});

test('지연 개수: 완료·휴지통·마감 없음 제외', () => {
  const today = '2026-12-03';
  const list = [
    T({ id: 'a', dueDate: '2026-12-01' }),
    T({ id: 'b', dueDate: '2026-12-01', status: 'done' }),
    T({ id: 'c', dueDate: '2026-12-01', deletedAt: '2026-12-02T00:00:00Z' }),
    T({ id: 'd', dueDate: '2026-12-01', status: 'hold' }),
    T({ id: 'e' }),
  ];
  assert.equal(countOverdue(list, today), 2);
});

test('제목 표시: 제목 → 메모 첫 줄 → 제목 없음', () => {
  assert.equal(displayTitle(T({ title: '보고서' })), '보고서');
  assert.equal(displayTitle(T({ notes: '\n  첫 줄\n둘째 줄' })), '첫 줄');
  assert.equal(displayTitle(T({})), '제목 없음');
  assert.equal(firstLine('a'.repeat(60)).length, 51); // 50자 + '…'
});
