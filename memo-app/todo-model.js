// 할일 목록 계산 — 화면(DOM)과 무관한 순수 함수
// 목록 처리 순서: 휴지통 제외 → 검색 → 필터 → 정렬

import { dueInfo, weekRange, isInRange } from './date-utils.js';

export const STATUSES = ['todo', 'doing', 'hold', 'done'];
export const STATUS_LABELS = { todo: '대기', doing: '진행', hold: '보류', done: '완료' };

// 서버에서 이전이 끝났더라도, 예전 형식이 섞여 올 수 있으므로 화면에서도 한 번 더 맞춘다
export function statusOf(todo) {
  if (STATUSES.includes(todo.status)) return todo.status;
  return todo.done ? 'done' : 'todo';
}

// 메모의 첫 줄 (빈 줄 건너뜀, 50자 제한)
export function firstLine(text) {
  const line = (text || '').split('\n').map(l => l.trim()).find(Boolean) || '';
  return line.length > 50 ? line.slice(0, 50) + '…' : line;
}

// 목록에 보일 제목: 제목 → 메모 첫 줄 → '제목 없음'
export function displayTitle(todo) {
  return todo.title || firstLine(todo.notes) || '제목 없음';
}

export const isDone    = (t) => statusOf(t) === 'done';
export const isTrashed = (t) => !!t.deletedAt;

// 필터 목록 — 새 필터(태그 등)는 여기에 추가한다
// 각 필터: (todo, ctx) => boolean, ctx = { today }
// '오늘'·'이번 주'는 마감일 기준, 이번 주 = 월~일 (사용자 시간대)
export const FILTERS = {
  all:       () => true,
  important: (t) => !!t.important,
  today:     (t, { today }) => t.dueDate === today,
  week:      (t, { today }) => isInRange(t.dueDate, weekRange(today)),
  overdue:   (t, { today }) => isOverdue(t, today),
  done:      (t) => isDone(t),
};

export const FILTER_LABELS = {
  all: '전체', important: '⭐ 중요', today: '오늘', week: '이번 주', overdue: '지연', done: '완료',
};

// 필터별 결과가 없을 때 안내 문구
export const FILTER_EMPTY = {
  all:       '할일이 없습니다',
  important: '중요 표시한 할일이 없어요',
  today:     '오늘 마감인 할일이 없어요',
  week:      '이번 주 마감인 할일이 없어요',
  overdue:   '지연된 할일이 없어요 👍',
  done:      '완료한 할일이 없어요',
};

// 탭에 표시할 개수: 완료 탭은 완료 개수, 나머지는 '남은(미완료)' 개수
export function filterCounts(todos, today) {
  const live = todos.filter(t => !isTrashed(t));
  const ctx = { today };
  const out = {};
  for (const [key, fn] of Object.entries(FILTERS)) {
    out[key] = live.filter(t => fn(t, ctx) && (key === 'done' || !isDone(t))).length;
  }
  return out;
}

export function matchesQuery(todo, q) {
  if (!q) return true;
  return (todo.title || '').toLowerCase().includes(q) ||
         (todo.notes || '').toLowerCase().includes(q);
}

// 상태 정렬 순위: 대기·진행 → 보류(막힌 일) → 완료
const STATUS_RANK = { todo: 0, doing: 0, hold: 1, done: 2 };

// 정렬: 상태 순위 → 중요 먼저 → 마감일 빠른 순(없으면 뒤) → 최근 생성 순
export function compareTodos(a, b) {
  const ar = STATUS_RANK[statusOf(a)], br = STATUS_RANK[statusOf(b)];
  if (ar !== br) return ar - br;
  if (!!a.important !== !!b.important) return a.important ? -1 : 1;
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate.localeCompare(b.dueDate);
  }
  return (b.createdAt || '').localeCompare(a.createdAt || '');
}

export function selectVisible(todos, { query = '', filter = 'all', today }) {
  const q   = query.trim().toLowerCase();
  const fn  = FILTERS[filter] || FILTERS.all;
  const ctx = { today };
  return todos
    .filter(t => !isTrashed(t))
    .filter(t => matchesQuery(t, q))
    .filter(t => fn(t, ctx))
    .sort(compareTodos);
}

// 목록 상단 요약 숫자 (휴지통 제외 전체 기준)
export function summarize(todos) {
  const live = todos.filter(t => !isTrashed(t));
  return {
    undone:    live.filter(t => !isDone(t)).length,
    important: live.filter(t => t.important && !isDone(t)).length,
    doing:     live.filter(t => statusOf(t) === 'doing').length,
    hold:      live.filter(t => statusOf(t) === 'hold').length,
  };
}

export function countOverdue(todos, today) {
  return todos.filter(t => isOverdue(t, today)).length;
}

// 목록을 진행 중(완료 아님)과 완료로 나눈다 — 정렬 순서는 유지
export function splitByDone(list) {
  const active = [], done = [];
  for (const t of list) (isDone(t) ? done : active).push(t);
  return { active, done };
}

// 마감일 배지 색상 규칙 (목록·편집 화면 공통)
// 지남=빨강 / 오늘=노랑 / 1~3일=주황 / 그 이후=회색 / 완료=초록
export function dueBadgeClass(todo, today) {
  if (isDone(todo)) return 'due-done';
  const { kind } = dueInfo(todo.dueDate, today);
  if (kind === 'overdue') return 'due-overdue';
  if (kind === 'today')   return 'due-today';
  if (kind === 'soon')    return 'due-soon';
  return '';
}

// 지연 여부 (완료·휴지통 제외)
export function isOverdue(todo, today) {
  return !isDone(todo) && !isTrashed(todo) && dueInfo(todo.dueDate, today).kind === 'overdue';
}
