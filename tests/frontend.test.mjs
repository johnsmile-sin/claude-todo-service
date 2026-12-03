// 프론트엔드 순수 함수 테스트 — 실행: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  toDateKey, todayKey, addDays, diffDays, weekRange, isInRange, dueInfo, formatDueLabel, formatDateShort,
} from '../memo-app/date-utils.js';
import {
  statusOf, isDone, selectVisible, summarize, compareTodos, dueBadgeClass, firstLine, displayTitle, splitByDone, countOverdue, filterCounts,
  subtaskList, subtaskMap, progressOf, parseListItems, trashDaysLeft,
  tagsOf, normalizeTag, allTags, allProjects, matchesScope, NO_PROJECT,
  recurrenceKey, recurrenceLabel, dueReminders,
} from '../memo-app/todo-model.js';

// ── 마감 알림 (2차-5) ──
test('알림 대상: 지연 → 오늘 → 내일 순, 완료·휴지통·모레 이후 제외', () => {
  const today = '2026-12-03';
  const list = [
    { id: 'eve',   dueDate: '2026-12-04' },
    { id: 'later', dueDate: '2026-12-05' },
    { id: 'today', dueDate: '2026-12-03' },
    { id: 'late',  dueDate: '2026-12-01' },
    { id: 'done',  dueDate: '2026-12-03', status: 'done' },
    { id: 'trash', dueDate: '2026-12-03', deletedAt: '2026-12-02T00:00:00Z' },
    { id: 'none' },
  ];
  const r = dueReminders(list, today);
  assert.deepEqual(r.map(x => `${x.todo.id}:${x.kind}`), ['late:overdue', 'today:today', 'eve:eve']);
  assert.equal(r[0].days, -2);
});

// ── 반복 (2차-3) ──
test('반복 선택지 ↔ 저장 형식', () => {
  assert.equal(recurrenceKey(null), '');
  assert.equal(recurrenceKey({ freq: 'weekly', interval: 1 }), 'weekly');
  assert.equal(recurrenceKey({ freq: 'weekly', interval: 2 }), 'biweekly');
  assert.equal(recurrenceKey({ freq: 'daily', interval: 3 }), 'custom');
  assert.equal(recurrenceLabel({ freq: 'weekdays', interval: 1 }), '평일(월~금)');
  assert.equal(recurrenceLabel({ freq: 'daily', interval: 3 }), '3일마다');
  assert.equal(recurrenceLabel(null), '');
});

// ── 태그·프로젝트 (2차-1) ──
test('태그: Firebase 배열/객체 형식 모두 읽기, 정규화', () => {
  assert.deepEqual(tagsOf({ tags: ['a', 'b'] }), ['a', 'b']);
  assert.deepEqual(tagsOf({ tags: { 0: 'a', 1: 'b' } }), ['a', 'b']);
  assert.deepEqual(tagsOf({}), []);
  assert.equal(normalizeTag('  ##업무 '), '업무');
});

test('태그·프로젝트 목록: 사용 빈도순, 휴지통 제외', () => {
  const list = [
    { tags: ['개인'], project: 'B' },
    { tags: ['업무', '개인'], project: 'A' },
    { tags: ['업무'], project: 'A' },
    { tags: ['업무'], project: 'C', deletedAt: '2026-12-01T00:00:00Z' },
  ];
  assert.deepEqual(allTags(list), ['개인', '업무']); // 2:2 동률 → 가나다순
  assert.deepEqual(allProjects(list), ['A', 'B']);
});

test('범위: 프로젝트·프로젝트 없음·태그', () => {
  const a = { project: 'A', tags: ['업무'] };
  const none = { tags: [] };
  assert.equal(matchesScope(a, { project: 'A' }), true);
  assert.equal(matchesScope(a, { project: 'B' }), false);
  assert.equal(matchesScope(none, { project: NO_PROJECT }), true);
  assert.equal(matchesScope(a, { project: NO_PROJECT }), false);
  assert.equal(matchesScope(a, { tag: '업무' }), true);
  assert.equal(matchesScope(none, { tag: '업무' }), false);
});

test('검색: #태그는 태그만, 일반 검색은 프로젝트·태그 포함', () => {
  const list = [
    { id: 'a', title: '업무 정리', tags: [] },
    { id: 'b', title: '보고서', tags: ['업무'] },
    { id: 'c', title: '기획', project: '신제품' },
  ];
  const ids = (query) => selectVisible(list, { query, today: '2026-12-03' }).map(t => t.id).sort();
  assert.deepEqual(ids('#업무'), ['b']);
  assert.deepEqual(ids('업무'), ['a', 'b']);
  assert.deepEqual(ids('신제품'), ['c']);
});

// ── 휴지통 (1차-5) ──
test('휴지통 탭: 휴지통 항목만, 최근 삭제 순', () => {
  const list = [
    { id: 'live', title: 'a' },
    { id: 'old', title: 'b', deletedAt: '2026-11-20T00:00:00Z' },
    { id: 'new', title: 'c', deletedAt: '2026-12-02T00:00:00Z' },
  ];
  assert.deepEqual(selectVisible(list, { filter: 'trash', today: '2026-12-03' }).map(t => t.id), ['new', 'old']);
  assert.deepEqual(selectVisible(list, { filter: 'all', today: '2026-12-03' }).map(t => t.id), ['live']);
  assert.equal(filterCounts(list, '2026-12-03').trash, 2);
});

test('휴지통: 영구 삭제까지 남은 일수', () => {
  const now = Date.parse('2026-12-03T00:00:00Z');
  assert.equal(trashDaysLeft({ deletedAt: '2026-12-03T00:00:00Z' }, now), 30);
  assert.equal(trashDaysLeft({ deletedAt: '2026-11-23T00:00:00Z' }, now), 20);
  assert.equal(trashDaysLeft({ deletedAt: '2026-10-01T00:00:00Z' }, now), 0);
});

// ── 하위 할일 (1차-4) ──
test('하위 할일: 순서대로 정렬, 저장 형식 왕복', () => {
  const todo = { subtasks: { b: { title: '둘', done: true, order: 1 }, a: { title: '하나', done: false, order: 0 } } };
  const list = subtaskList(todo);
  assert.deepEqual(list.map(s => s.id), ['a', 'b']);
  const reversed = subtaskMap([list[1], list[0]]);
  assert.deepEqual(reversed, { b: { title: '둘', done: true, order: 0 }, a: { title: '하나', done: false, order: 1 } });
  assert.equal(subtaskMap([]), null); // 비면 필드 삭제
  assert.deepEqual(subtaskList({}), []);
});

test('진행률: 완료 비율(%) 반올림', () => {
  const todo = { subtasks: { a: { done: true, order: 0 }, b: { done: false, order: 1 }, c: { done: false, order: 2 } } };
  assert.deepEqual(progressOf(todo), { done: 1, total: 3, pct: 33 });
  assert.deepEqual(progressOf({}), { done: 0, total: 0, pct: 0 });
});

test('메모에서 목록 줄만 추출', () => {
  const notes = [
    '회의 준비 메모',
    '1. 자료 조사',
    '2) 초안 작성',
    '- 팀 검토',
    '* 공유',
    '• 보고',
    '[ ] 회의실 예약',
    '[x] 이미 한 일',
    '□ 정리',
    '그냥 문장 - 중간 대시',
    '3.붙어쓴 번호',
  ].join('\n');
  assert.deepEqual(parseListItems(notes),
    ['자료 조사', '초안 작성', '팀 검토', '공유', '보고', '회의실 예약', '이미 한 일', '정리']);
  assert.deepEqual(parseListItems(''), []);
});

test('검색: 하위 할일 제목도 포함', () => {
  const list = [{ id: 'a', title: '프로젝트', notes: '', subtasks: { x: { title: '견적서 발송', order: 0 } } }];
  assert.equal(selectVisible(list, { query: '견적', today: '2026-12-03' }).length, 1);
});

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
